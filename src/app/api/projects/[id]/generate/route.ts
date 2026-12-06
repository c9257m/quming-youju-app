import { engine, engineData } from "@/lib/engine";
import { ensureCityCacheLoaded } from "@/lib/city-lon";
import { ApiError, handleRouteError, ok, readJson } from "@/lib/http";
import {
  composeCandidateNames,
  enrichCandidateInsights,
  loadLlmSettings,
  type ComposedCandidates
} from "@/lib/llm";
import { assertRateLimit } from "@/lib/rate-limit";
import { repository } from "@/lib/repositories";
import { getOwnerId } from "@/lib/session";
import { resolveTone } from "@/lib/tones";
import { isPaidPlan, maxGenerationRounds } from "@/lib/tiers";
import { generateSchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/* 组名：用服务端保存的出生信息重算字池，拒绝使用前端传入的取用结论 */
export async function POST(request: Request, context: RouteContext) {
  try {
    assertRateLimit(request, "generate", { limit: 12 });
    const ownerId = await getOwnerId();
    const { id } = await context.params;
    const body = generateSchema.parse(await readJson(request));

    const project = await repository.getProjectForOwner(ownerId, id);
    if (!project) throw new ApiError(404, "PROJECT_NOT_FOUND", "项目不存在或已过期");

    const state = project.state;
    if (!state.snapshot) throw new ApiError(409, "SNAPSHOT_REQUIRED", "请先完成排盘");

    const maxRounds = maxGenerationRounds(project.plan);
    if (body.round > maxRounds) {
      throw new ApiError(
        409,
        "ROUND_LIMIT",
        maxRounds === 1 ? "免费档仅 1 轮生成，解锁后可再生成" : "本轮已达生成上限"
      );
    }

    /* AI 推荐方向与本地原型共用同一个 toneId 入口 */
    const tone = resolveTone(state, body.toneId);
    if (!tone) {
      throw new ApiError(400, "TONE_NOT_FOUND", "所选气质不存在");
    }

    // 用存储的出生信息重算，避免前端篡改四柱或取用方向
    /* 先加载经度缓存：AI 查询过的城市在进程重启后也要能算出同一个时柱 */
    await ensureCityCacheLoaded();
    const snapshot = engine.buildSnapshot(state.intake);
    const directions = engine.buildDirections(snapshot.schools, tone);
    const direction =
      directions.list.find((item: any) => item.id === body.directionId) ||
      directions.list[0] ||
      null;
    const school = direction
      ? snapshot.schools.find((item: any) => item.id === direction.schoolIds[0])
      : snapshot.schools.find((item: any) => item.id === state.schoolId) || snapshot.schools[0];
    if (!school) throw new ApiError(409, "SCHOOL_MISSING", "当前排盘没有可用的取用方向");

    const pools = engine.buildPools(state.intake.surname, tone, school.elements);
    const poolSet = new Set<string>(
      [...pools.recommend, ...pools.neutral, ...pools.caution].map((item: any) => item.c)
    );
    /* AI 荐字可能超出本地字库：按同一「姓氏 + 定调 + 五行 + 期待」的缓存补齐可选字。
       key 必须与字池接口一致，否则按期待筛出的 AI 字会在组名时被误判为不可用 */
    const expectation = String(state.expectation || "").replace(/\s+/g, " ").trim().slice(0, 60);
    const aiKeyParts = [state.intake.surname, tone.id, school.elements.join("")];
    if (expectation) aiKeyParts.push(expectation);
    const aiKey = aiKeyParts.join("|");
    const aiChars = state.aiChars || {};
    const aiSelectable: string[] = (state.aiPools?.[aiKey]?.chars || []).filter(
      (char: string) => !!aiChars[char]
    );
    aiSelectable.forEach((char) => poolSet.add(char));
    const selected = body.selected.filter((char) => poolSet.has(char));
    if (selected.length < 3) {
      throw new ApiError(400, "CHARS_INSUFFICIENT", "当前方向可用字不足 3 个，请调整用字或切换方向");
    }

    const memory = (state.reviews || [])
      .filter((review: any) => review.verdict === "kill")
      .map((review: any) => review.name);

    /* 历史候选：跨轮次累积，既用于生成本轮的避重，也用于把仍然重复的名字标出来。
       同名字保留最早出现的轮次，前端据此显示「第 N 轮已出现」 */
    const history: { round: number; names: string[] }[] = Array.isArray(
      (state as any).candidateHistory
    )
      ? (state as any).candidateHistory
      : [];
    const avoidRounds: Record<string, number> = {};
    history.forEach((entry) => {
      (entry.names || []).forEach((name) => {
        const previous = avoidRounds[name];
        if (!previous || entry.round < previous) avoidRounds[name] = entry.round;
      });
    });

    const effectiveRound = Math.max(project.round, body.round);
    if (effectiveRound > maxRounds) {
      throw new ApiError(409, "ROUND_LIMIT", "本轮已达生成上限");
    }

    /* 免费档只允许 1 批候选：用字 / 方向 / 气质任一变化都视为换一批，
       直接拦截，避免用「改字后重新组名」绕过单批上限 */
    if (!isPaidPlan(project.plan) && state.generation) {
      const nextSignature =
        state.intake.surname + "|" + body.toneId + "|" + (direction ? direction.id : "") +
        "|" + selected.join("") + "|" + effectiveRound;
      if (state.generation.signature && state.generation.signature !== nextSignature) {
        throw new ApiError(
          409,
          "FREE_BATCH_LIMIT",
          "免费档仅 1 批候选，解锁后可改字或换方向重新生成"
        );
      }
      // 同一批参数重复提交时回放已有结果，避免覆盖已选名单
      if (state.generation.signature === nextSignature) {
        return ok({
          projectId: project.id,
          round: effectiveRound,
          directionId: state.directionId,
          schoolId: state.schoolId,
          selected: state.selected,
          generation: state.generation,
          candidatePool: (state as any).candidatePool || undefined
        });
      }
    }

    /* AI 组名：模型在已选字与方向合格字内组出候选，本地引擎只做硬校验与配额补缺。
       未开启、调用失败或有效候选不足 3 个时，整批回退本地模板 */
    const llmSettings = await loadLlmSettings();
    const composeRequested = llmSettings.enabled && llmSettings.features.nameCompose;
    let composed: ComposedCandidates | null = null;
    if (composeRequested) {
      /* 已选字排在最前：模型的注意力优先落在用户真正勾过的字上 */
      const allowedOrder = selected.concat(
        Array.from(poolSet).filter((char) => selected.indexOf(char) < 0)
      );
      const allowedChars = allowedOrder
        .map((char) => {
          const entry: any = aiChars[char] || engineData.charMap[char];
          if (!entry || !entry.py || char === state.intake.surname) return null;
          return {
            c: char,
            py: String(entry.py),
            meaning: String(entry.meaning || "").slice(0, 14)
          };
        })
        .filter((item): item is { c: string; py: string; meaning: string } => !!item)
        /* 控制在 24 个字以内：字表越长，推理耗时与输出占用越高 */
        .slice(0, 24);
      const sceneQuota = Math.min(
        4,
        engineData.surnameIdioms.filter((item: any) => item[0] === state.intake.surname).length
      );
      composed = await composeCandidateNames(llmSettings, {
        surname: state.intake.surname,
        surnamePinyin: (engineData.surnameMap[state.intake.surname] || {}).py || "",
        toneName: tone.name || body.toneId,
        toneTags: tone.tags || [],
        elements: school.elements,
        expectation,
        selected,
        allowedChars,
        quotas: { scene: sceneQuota, verb: 4, pair: 4, func: 2, single: 2 },
        avoidNames: Array.from(new Set([...Object.keys(avoidRounds), ...memory]))
      });
    }

    const generation = engine.generateCandidates({
      surname: state.intake.surname,
      selected,
      toneId: tone.id,
      tone,
      elements: school.elements,
      round: effectiveRound,
      memory,
      /* 历史轮次已出现过的名字，尽量避开；避不开时引擎会带上 repeatRound */
      avoidRounds,
      /* AI 荐字的元数据，不修改全局字库 */
      extraChars: aiChars,
      /* AI 组名结果：先占配额，本地模板只补缺口 */
      aiNames: composed ? composed.names : []
    });
    // 与前端 expectedSignature 对齐，避免同一批参数被误判为过期而重复生成
    generation.signature =
      state.intake.surname + "|" + body.toneId + "|" + (direction ? direction.id : "") +
      "|" + selected.join("") + "|" + effectiveRound;

    /* AI 组名成功时已带成立理由，不再重复调用候选解读；
       组名关闭或失败时保持原逻辑：本地出候选，AI 只补解读 */
    if (composed) {
      generation.llm = {
        status: "ok",
        model: composed.model,
        generatedAt: composed.generatedAt,
        compose: "ok"
      };
    } else if (llmSettings.enabled && llmSettings.features.candidateInsight) {
      const toneName = tone.name || body.toneId;
      const enrichment = await enrichCandidateInsights(llmSettings, {
        surname: state.intake.surname,
        toneName,
        elements: school.elements,
        candidates: generation.candidates.map((candidate: any) => ({
          name: candidate.name,
          template: engine.templateName(candidate.template),
          meaning: candidate.meaning,
          source: candidate.source,
          pattern: candidate.pattern
        }))
      });
      if (enrichment) {
        generation.candidates = generation.candidates.map((candidate: any) => ({
          ...candidate,
          insight: enrichment.insights[candidate.name] || ""
        }));
        generation.llm = {
          status: "ok",
          model: enrichment.model,
          generatedAt: enrichment.generatedAt,
          compose: composeRequested ? "fallback" : undefined
        };
      } else {
        generation.llm = {
          status: "fallback",
          model: llmSettings.model,
          generatedAt: new Date().toISOString(),
          compose: composeRequested ? "fallback" : undefined
        };
      }
    } else if (composeRequested) {
      generation.llm = {
        status: "fallback",
        model: llmSettings.model,
        generatedAt: new Date().toISOString(),
        compose: "fallback"
      };
    }

    /* 把本轮候选并入历史：同一轮换了方向重生成时按并集保留，
       否则旧名字会从避重名单里消失，下一次又冒出来 */
    const roundNames = generation.candidates.map((candidate: any) => candidate.name);
    const previousOfRound = history.find((entry) => entry.round === effectiveRound);
    const mergedRoundNames = Array.from(
      new Set([...(previousOfRound?.names || []), ...roundNames])
    );
    const candidateHistory = history
      .filter((entry) => entry.round !== effectiveRound)
      .concat([{ round: effectiveRound, names: mergedRoundNames }])
      .sort((a, b) => a.round - b.round);

    /* 跨轮候选池：多轮组名的结果共享同一份盲评与报告来源。
       同名候选保留最早出现的那份记录，既避免重复堆叠，也保证报告查得到旧轮候选 */
    const previousPool: any[] = Array.isArray((state as any).candidatePool)
      ? (state as any).candidatePool
      : [];
    const poolByName = new Map<string, any>();
    previousPool.forEach((candidate: any) => {
      if (candidate && candidate.name) poolByName.set(candidate.name, candidate);
    });
    generation.candidates.forEach((candidate: any) => {
      if (!candidate || !candidate.name || poolByName.has(candidate.name)) return;
      poolByName.set(candidate.name, {
        name: candidate.name,
        given: candidate.given,
        template: candidate.template,
        pattern: candidate.pattern,
        prom: candidate.prom,
        promLabel: candidate.promLabel,
        dupLevel: candidate.dupLevel,
        dupBasis: candidate.dupBasis,
        loudness: candidate.loudness,
        soft: candidate.soft,
        meaning: candidate.meaning,
        source: candidate.source,
        round: effectiveRound
      });
    });
    const candidatePool = Array.from(poolByName.values());

    const next = {
      ...state,
      snapshot,
      toneId: body.toneId,
      directionId: direction ? direction.id : null,
      schoolId: school.id,
      selected,
      round: effectiveRound,
      generation,
      candidateHistory,
      candidatePool,
      /* 多轮选择共享同一份盲评名单：再生成不清空已选，全部选完后一并送审。
         请求带了短名单时以请求为准，避免状态同步延迟覆盖刚勾选的候选 */
      shortlist: Array.isArray(body.shortlist) ? body.shortlist : (Array.isArray(state.shortlist) ? state.shortlist : [])
    };
    await repository.persistServerState(project.id, next);

    return ok({
      projectId: project.id,
      round: effectiveRound,
      directionId: next.directionId,
      schoolId: next.schoolId,
      selected,
      generation,
      candidatePool
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
