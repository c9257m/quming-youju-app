import { engine } from "@/lib/engine";
import { ApiError, handleRouteError, ok, readJson } from "@/lib/http";
import { enrichReviews, loadLlmSettings } from "@/lib/llm";
import { repository } from "@/lib/repositories";
import { assertRateLimit } from "@/lib/rate-limit";
import { getOwnerId } from "@/lib/session";
import { maxReportCandidates, maxReviewRounds, maxShortlistSize } from "@/lib/tiers";
import { reviewSchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/* 盲评：只从服务端已生成的候选中挑选，保持与生成环节的上下文隔离 */
export async function POST(request: Request, context: RouteContext) {
  try {
    assertRateLimit(request, "review", { limit: 12 });
    const ownerId = await getOwnerId();
    const { id } = await context.params;
    const body = reviewSchema.parse(await readJson(request));

    const project = await repository.getProjectForOwner(ownerId, id);
    if (!project) throw new ApiError(404, "PROJECT_NOT_FOUND", "项目不存在或已过期");

    const state = project.state;
    if (!state.generation || !Array.isArray(state.generation.candidates)) {
      throw new ApiError(409, "GENERATION_REQUIRED", "请先生成候选名");
    }
    if (body.round !== state.round) {
      throw new ApiError(409, "ROUND_MISMATCH", "评审轮次与当前进度不一致，请重新进入评审");
    }

    /* 评审签名只认同名集合：多轮选择共享同一份名单，轮次变化不应触发重复评审 */
    const signature = body.names.slice().sort().join("|");
    // 同一批候选重复进入评审直接复用结果，不重复消耗额度
    if (state.reviews && state.reviewSignature === signature) {
      return ok({
        reviews: state.reviews,
        reviewRounds: state.reviewRounds,
        /* 缓存命中同样要带上报告结论，否则前端重新进入盲评会丢掉已生成的 00 总结结论 */
        reportNarratives: state.reportNarratives || {},
        cached: true
      });
    }

    const limit = maxReviewRounds(project.plan);
    if (state.reviewRounds >= limit) {
      throw new ApiError(
        409,
        "REVIEW_LIMIT",
        limit === 1 ? "免费档仅 1 轮评审，解锁完整报告后可重新评审" : "本轮已达评审上限"
      );
    }

    /* 盲评送审数量：免费档 3 个，支付解锁后不限制；上限由本批候选总数天然约束 */
    const shortlistLimit = maxShortlistSize(project.plan);
    if (body.names.length > shortlistLimit) {
      throw new ApiError(409, "SHORTLIST_LIMIT", `当前档位最多同时送审 ${shortlistLimit} 个候选`);
    }

    /* 多轮候选池：盲评可以选中任意历史轮次的候选，不再只认当前批次。
       旧项目没有候选池时回退到当前生成结果 */
    const candidatePool: any[] =
      Array.isArray((state as any).candidatePool) && (state as any).candidatePool.length
        ? (state as any).candidatePool
        : state.generation.candidates;
    const wanted = new Set(body.names);
    const items = candidatePool.filter((candidate: any) => wanted.has(candidate.name));
    if (!items.length) {
      throw new ApiError(400, "CANDIDATE_NOT_FOUND", "所选候选不属于当前批次，请重新生成后再试");
    }

    let reviews = engine.reviewNames(items, {
      surname: state.intake.surname,
      blacklist: true,
      /* AI 荐字不在字库里，评审时同样需要注入其元数据 */
      extraChars: state.aiChars || {}
    });

    /* 规则评审先定 verdict，大模型只追加补充意见与报告结论；
       调用失败或内容违规时整段丢弃，页面继续显示规则评审结果 */
    let reportNarratives = { ...(state.reportNarratives || {}) };
    let llmMeta: Record<string, unknown> | null = null;
    const llmSettings = await loadLlmSettings();
    if (
      llmSettings.enabled &&
      (llmSettings.features.reviewNote || llmSettings.features.reportNarrative)
    ) {
      const enrichment = await enrichReviews(llmSettings, {
        surname: state.intake.surname,
        reviews: reviews.map((review: any) => ({
          name: review.name,
          verdict: review.verdict,
          meaning: review.meaning,
          source: review.source,
          pattern: review.pattern,
          issues: review.issues || []
        }))
      });
      if (enrichment) {
        reviews = reviews.map((review: any) => {
          const extra = enrichment.notes[review.name];
          return extra ? { ...review, llm: extra } : review;
        });
        reportNarratives = { ...reportNarratives, ...enrichment.narratives };
        llmMeta = {
          status: "ok",
          model: enrichment.model,
          generatedAt: enrichment.generatedAt
        };
      } else {
        llmMeta = {
          status: "fallback",
          model: llmSettings.model,
          generatedAt: new Date().toISOString()
        };
      }
    }

    /* 默认报告名单只收「通过」项，需修改的名字由用户手动勾选加入，与前端保持一致；
       报告候选数按档位封顶，不随盲评名单放开 */
    const reportLimit = maxReportCandidates(project.plan);
    const finalists = reviews
      .filter((review: any) => review.verdict === "pass")
      .map((review: any) => review.name)
      .slice(0, reportLimit);

    const next = {
      ...state,
      reviews,
      reviewSignature: signature,
      reviewRounds: state.reviewRounds + 1,
      finalists,
      reportNarratives,
      llm: llmMeta,
      /* 送审名单就是当前已选名单：随评审一起落库，避免被并发的状态同步覆盖 */
      shortlist: body.names.slice()
    };
    await repository.persistServerState(project.id, next);

    return ok({
      reviews,
      reviewRounds: next.reviewRounds,
      finalists,
      reportNarratives,
      llm: llmMeta,
      cached: false
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
