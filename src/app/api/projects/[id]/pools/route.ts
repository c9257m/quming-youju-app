import { engine, engineData } from "@/lib/engine";
import { ensureCityCacheLoaded } from "@/lib/city-lon";
import { ApiError, handleRouteError, ok } from "@/lib/http";
import { loadLlmSettings, recommendNameChars } from "@/lib/llm";
import { assertRateLimit } from "@/lib/rate-limit";
import { repository } from "@/lib/repositories";
import { getOwnerId } from "@/lib/session";
import { resolveTone } from "@/lib/tones";
import type { AiCharEntry, AiPoolEntry } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/* 荐字批次版本：荐字策略变化（如推荐数量 8 → 16）时递增，
   让旧缓存失效重算，避免用户继续看到旧批次的 8 字结果 */
const AI_POOL_VERSION = 2;
/* AI 荐字直接补齐筛字页的全部名额，页面不再展示重复度高的字库补用 */
const AI_RECOMMEND_COUNT = 16;

/* 期待描述参与 AI 荐字与缓存 key：统一压缩空白并截断，保证前后端算出同一个 key */
function normalizeExpectation(value: unknown): string {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
}

/* 字池下发：字池由「出生信息 + 定调 + 取用方向」推导，属于付费边界内的结果，
   只在服务端计算，前端不再打包规则引擎做本地复算 */
export async function GET(request: Request, context: RouteContext) {
  try {
    assertRateLimit(request, "pools", { limit: 60 });
    const ownerId = await getOwnerId();
    const { id } = await context.params;

    const project = await repository.getProjectForOwner(ownerId, id);
    if (!project) throw new ApiError(404, "PROJECT_NOT_FOUND", "项目不存在或已过期");

    const state = project.state;
    if (!state.snapshot) throw new ApiError(409, "SNAPSHOT_REQUIRED", "请先完成排盘");

    const url = new URL(request.url);
    const toneId = url.searchParams.get("toneId") || state.toneId;
    /* refresh=1：前端在「AI 荐字回退」提示里点重试时下发，无视失败缓存强制再调一次 */
    const forceRefresh = url.searchParams.get("refresh") === "1";
    /* AI 推荐方向与本地原型共用同一个 toneId 入口；解析不到说明方向已失效 */
    const tone = resolveTone(state, toneId);
    if (!tone) {
      throw new ApiError(400, "TONE_REQUIRED", "请先选定气质");
    }

    // 用服务端保存的出生信息重算，拒绝使用前端传入的排盘结论
    /* 先加载经度缓存：AI 查询过的城市在进程重启后也要能算出同一个时柱 */
    await ensureCityCacheLoaded();
    const snapshot = engine.buildSnapshot(state.intake);
    const directions = engine.buildDirections(snapshot.schools, tone);

    const requestedId = url.searchParams.get("directionId") || state.directionId;
    const direction =
      directions.list.find((item: any) => item.id === requestedId) ||
      directions.list.find((item: any) => item.id === directions.defaultId) ||
      directions.list[0] ||
      null;

    const school =
      (direction
        ? snapshot.schools.find((item: any) => item.id === direction.schoolIds[0])
        : null) ||
      snapshot.schools.find((item: any) => item.id === state.schoolId) ||
      snapshot.schools[0];
    if (!school) throw new ApiError(409, "SCHOOL_MISSING", "当前排盘没有可用的取用方向");

    const pools = engine.buildPools(state.intake.surname, tone, school.elements);
    /* 父母期待优先取本次请求携带的值，避免前端同步延迟导致沿用旧期待；
       为空时不进入 key，让未填写期待的用户继续复用已有缓存 */
    const expectation = normalizeExpectation(
      url.searchParams.get("expectation") ?? state.expectation
    );
    const keyParts = [state.intake.surname, tone.id, school.elements.join("")];
    if (expectation) keyParts.push(expectation);
    const key = keyParts.join("|");

    /* AI 荐字：优先复用同一「姓氏 + 定调 + 五行 + 期待」的缓存；
       失败结果缓存 10 分钟，避免每次进筛字都重复等待与计费 */
    const aiPools: Record<string, AiPoolEntry> = { ...(state.aiPools || {}) };
    const aiChars: Record<string, AiCharEntry> = { ...(state.aiChars || {}) };
    let cached: AiPoolEntry | undefined = aiPools[key];
    const fallbackFresh =
      cached &&
      cached.status === "fallback" &&
      Date.now() - Date.parse(cached.generatedAt) < 10 * 60 * 1000;
    /* 成功结果永久复用；失败结果只保留 10 分钟，过期后允许再试一次；
       前端显式重试时跳过缓存，避免用户点了重试仍拿到同一份失败结果 */
    const needsRefresh =
      forceRefresh ||
      !cached ||
      cached.v !== AI_POOL_VERSION ||
      (cached.status === "fallback" && !fallbackFresh);

    if (needsRefresh) {
      const llmSettings = await loadLlmSettings();
      /* 给模型一份本地初筛后的可用字，优先在字库内挑，保证能顺利组名 */
      const hints = pools.recommend
        .concat(pools.neutral)
        .slice(0, 80)
        .map((item: any) => `${item.c}·${item.py}·${String(item.meaning || "").slice(0, 12)}`);
      const recommendation = await recommendNameChars(llmSettings, {
        surname: state.intake.surname,
        surnamePinyin: (engineData.surnameMap[state.intake.surname] || {}).py || "",
        toneName: tone.name,
        toneTags: tone.tags,
        elements: school.elements,
        expectation,
        promLimit: tone.promLimit,
        count: AI_RECOMMEND_COUNT,
        libraryHints: hints,
        library: engineData.charMap
      });
      if (recommendation) {
        recommendation.chars.forEach((char) => {
          aiChars[char.c] = char;
        });
        cached = {
          chars: recommendation.chars.map((char) => char.c),
          model: recommendation.model,
          generatedAt: recommendation.generatedAt,
          status: "ok",
          v: AI_POOL_VERSION
        };
      } else {
        cached = {
          chars: [],
          model: llmSettings.model,
          generatedAt: new Date().toISOString(),
          status: "fallback",
          v: AI_POOL_VERSION
        };
      }
      aiPools[key] = cached;
      /* 荐字调用耗时较长，落库前重读一次项目快照，避免覆盖这期间用户在前端保存的进度 */
      const latest = await repository.getProjectForOwner(ownerId, project.id);
      const latestState = latest ? latest.state : state;
      await repository.persistServerState(project.id, {
        ...latestState,
        aiChars: { ...(latestState.aiChars || {}), ...aiChars },
        aiPools: { ...(latestState.aiPools || {}), ...aiPools }
      });
    }

    const ai =
      cached && cached.status === "ok"
        ? cached.chars.map((char) => aiChars[char]).filter(Boolean)
        : [];
    /* AI 已推荐的字不再在本地分组里重复出现，页面只保留一个「AI 推荐用字」组 */
    const aiSet = new Set(ai.map((char: any) => char.c));
    const localPools = {
      recommend: pools.recommend.filter((item: any) => !aiSet.has(item.c)),
      neutral: pools.neutral.filter((item: any) => !aiSet.has(item.c)),
      caution: pools.caution.filter((item: any) => !aiSet.has(item.c)),
      blocked: pools.blocked
    };

    return ok({
      key,
      /* 前端据此判断本地缓存的字池是否过期，避免继续展示旧批次的 8 字结果 */
      version: AI_POOL_VERSION,
      tone: { id: tone.id, name: tone.name, promLimit: tone.promLimit, tags: tone.tags },
      expectation,
      directionId: direction ? direction.id : null,
      schoolId: school.id,
      directions,
      pools: { ...localPools, ai },
      ai: cached
        ? { status: cached.status, model: cached.model, generatedAt: cached.generatedAt }
        : { status: "off", model: "", generatedAt: "" },
      aiChars
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
