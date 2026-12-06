import { engine, engineData } from "@/lib/engine";
import { ensureCityCacheLoaded } from "@/lib/city-lon";
import { ApiError, handleRouteError, ok, readJson } from "@/lib/http";
import { loadLlmSettings, recommendNameTones } from "@/lib/llm";
import { assertRateLimit } from "@/lib/rate-limit";
import { repository } from "@/lib/repositories";
import { getOwnerId } from "@/lib/session";
import { localToneList } from "@/lib/tones";
import type { AiToneEntry, NameTone, ProjectState } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/* 失败结果只缓存 10 分钟：避免模型临时不可用时，用户一整天都只能看到本地原型 */
const FALLBACK_TTL = 10 * 60 * 1000;
/* 父母期待是自由文本，截断后只作为方向生成的参考，不落库 */
const EXPECTATION_LIMIT = 120;
/* 方向缓存版本：示例字算法调整后旧缓存里的示例字不再可信，键里带版本号让历史项目重新生成 */
const TONE_KEY_VERSION = "v2";

/* 方向缓存键：姓氏、性别、期待与排盘取用任一变化都要重新推荐 */
function buildToneKey(state: ProjectState, expectation: string, snapshot: any): string {
  return [
    TONE_KEY_VERSION,
    state.intake.surname,
    state.intake.gender,
    expectation,
    snapshot.precision || "",
    snapshot.strength?.dayEl || "",
    snapshot.strength?.label || "",
    (snapshot.schools || [])
      .map((school: any) => `${school.id}:${(school.elements || []).join("")}`)
      .join("|")
  ].join("#");
}

/* 姓氏质感里的本地气质 id 转成可读名称，避免把内部 id 直接塞给模型 */
function toneNames(ids: string[]): string[] {
  return (ids || []).map((id) => {
    const tone = engineData.toneMap[id];
    return tone ? String(tone.name).split(" · ")[0] : id;
  });
}

/* 候选示例字排序：字池原序只由取用五行与显性度决定，与方向无关，
   直接取头部会让每个方向拿到同一串字，所以先按方向标签命中数排序，再保留字池原序 */
function rankPoolCandidates(pools: any, tags: string[]): string[] {
  return (pools.recommend || [])
    .concat(pools.neutral || [])
    .map((item: any, index: number) => ({
      char: String(item.c),
      tagHits: (item.tags || []).filter((tag: string) => tags.indexOf(tag) >= 0).length,
      index
    }))
    .sort((a: any, b: any) => b.tagHits - a.tagHits || a.index - b.index)
    .map((item: any) => item.char);
}

/* 示例字必须真实出现在该方向的字池里：
   否则用户进筛字后找不到卡片上的字，会误以为方向无效。
   同时跨方向去重，避免所有方向卡片展示同一串示例字 */
function withPoolExamples(list: NameTone[], surname: string, elements: string[]): NameTone[] {
  const used = new Set<string>();
  return list.map((tone) => {
    const pools = engine.buildPools(surname, tone, elements);
    const available = rankPoolCandidates(pools, tone.tags || []);
    const seen = new Set<string>();
    const picked: string[] = [];
    const accept = (char: string) => {
      if (picked.length >= 4) return;
      if (seen.has(char) || used.has(char) || surname.indexOf(char) >= 0) return;
      seen.add(char);
      picked.push(char);
    };

    /* 先保留模型给的示例字里确实可用的部分，再按方向标签匹配度补足 */
    tone.examples.forEach((char) => {
      if (available.indexOf(char) >= 0) accept(char);
    });
    for (const char of available) {
      if (picked.length >= 3) break;
      accept(char);
    }
    picked.forEach((char) => used.add(char));
    return { ...tone, examples: picked.length ? picked : tone.examples.slice(0, 4) };
  });
}

/* 生成并落库一批起名方向：AI 优先，关闭或失败时回退本地六种原型。
   force=true 时忽略缓存，用于用户手动「换一批方向」 */
async function resolveToneEntry(
  state: ProjectState,
  ownerId: string,
  projectId: string,
  expectation: string,
  force: boolean
): Promise<AiToneEntry> {
  /* 先加载经度缓存：AI 查询过的城市在进程重启后也要能算出同一个时柱 */
  await ensureCityCacheLoaded();
  const snapshot = engine.buildSnapshot(state.intake);
  const key = buildToneKey(state, expectation, snapshot);

  const cached = state.aiTones;
  const fallbackFresh =
    !!cached &&
    cached.status === "fallback" &&
    Date.now() - Date.parse(cached.generatedAt) < FALLBACK_TTL;
  if (!force && cached && cached.key === key && (cached.status === "ok" || fallbackFresh)) {
    return cached;
  }

  const settings = await loadLlmSettings();
  const quality = engineData.surnameQuality[state.intake.surname] || engineData.defaultQuality;
  const fallbackTone =
    engineData.toneMap[quality.recommended[0]] || engineData.tones[0];
  /* 票型只用于告诉模型取用方向是否存在分歧，不参与方向本身的生成 */
  const directions = engine.buildDirections(snapshot.schools, fallbackTone);

  const recommendation = await recommendNameTones(settings, {
    surname: state.intake.surname,
    surnamePinyin: (engineData.surnameMap[state.intake.surname] || {}).py || "",
    surnameQuality: {
      label: quality.label,
      desc: quality.desc,
      recommended: toneNames(quality.recommended),
      conflict: toneNames(quality.conflict)
    },
    gender: state.intake.gender,
    expectation,
    snapshot: {
      precisionLabel: snapshot.precisionLabel,
      dayElement: snapshot.strength.dayEl,
      strengthLabel: snapshot.strength.label,
      wuxing: snapshot.wuxing,
      schools: (snapshot.schools || []).map((school: any) => ({
        name: school.name,
        elements: school.elements
      })),
      consensus: !!snapshot.consensus,
      voteSummary: directions.voteSummary
    },
    count: 4
  });

  const entry: AiToneEntry = recommendation
    ? {
        key,
        status: "ok",
        model: recommendation.model,
        generatedAt: recommendation.generatedAt,
        list: recommendation.list
      }
    : {
        key,
        status: "fallback",
        model: settings.model,
        generatedAt: new Date().toISOString(),
        list: localToneList()
      };

  /* 示例字按默认方向的实际字池校准，保证卡片上出现的字在筛字页能找到 */
  const chosen =
    directions.list.find((item: any) => item.id === directions.defaultId) || directions.list[0];
  const school =
    (snapshot.schools || []).find((item: any) => item.id === chosen?.schoolIds?.[0]) ||
    snapshot.schools[0];
  entry.list = withPoolExamples(entry.list, state.intake.surname, school?.elements || []);

  /* 方向生成耗时较长，落库前重读项目，避免覆盖这期间前端保存的进度 */
  const latest = await repository.getProjectForOwner(ownerId, projectId);
  const latestState = latest ? latest.state : state;
  const next: ProjectState = { ...latestState, aiTones: entry };
  /* 原选中的 AI 方向已不在新列表里：清掉选择，避免后续进筛字时报方向不存在 */
  if (next.toneId?.startsWith("ai-") && !entry.list.some((tone) => tone.id === next.toneId)) {
    next.toneId = null;
    next.selected = [];
  }
  await repository.persistServerState(projectId, next);
  return entry;
}

/* 读取方向：命中缓存直接返回，首次进入第二步时按需调用模型 */
export async function GET(request: Request, context: RouteContext) {
  try {
    assertRateLimit(request, "tones", { limit: 30 });
    const ownerId = await getOwnerId();
    const { id } = await context.params;

    const project = await repository.getProjectForOwner(ownerId, id);
    if (!project) throw new ApiError(404, "PROJECT_NOT_FOUND", "项目不存在或已过期");
    if (!project.state.snapshot) throw new ApiError(409, "SNAPSHOT_REQUIRED", "请先完成排盘");

    const url = new URL(request.url);
    const expectation = (url.searchParams.get("expectation") || "")
      .trim()
      .slice(0, EXPECTATION_LIMIT);
    const entry = await resolveToneEntry(project.state, ownerId, project.id, expectation, false);
    return ok({
      key: entry.key,
      status: entry.status,
      model: entry.model,
      generatedAt: entry.generatedAt,
      list: entry.list
    });
  } catch (error) {
    return handleRouteError(error);
  }
}

/* 重新推荐：忽略已有缓存，按当前期待重新请求模型 */
export async function POST(request: Request, context: RouteContext) {
  try {
    assertRateLimit(request, "tones-refresh", { limit: 6 });
    const ownerId = await getOwnerId();
    const { id } = await context.params;

    const project = await repository.getProjectForOwner(ownerId, id);
    if (!project) throw new ApiError(404, "PROJECT_NOT_FOUND", "项目不存在或已过期");
    if (!project.state.snapshot) throw new ApiError(409, "SNAPSHOT_REQUIRED", "请先完成排盘");

    const body = (await readJson(request)) as { expectation?: unknown };
    const expectation = String(body?.expectation ?? "")
      .trim()
      .slice(0, EXPECTATION_LIMIT);
    const entry = await resolveToneEntry(project.state, ownerId, project.id, expectation, true);
    return ok({
      key: entry.key,
      status: entry.status,
      model: entry.model,
      generatedAt: entry.generatedAt,
      list: entry.list
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
