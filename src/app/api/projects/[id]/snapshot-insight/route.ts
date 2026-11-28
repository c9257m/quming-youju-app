import { engine, engineData } from "@/lib/engine";
import { ensureCityCacheLoaded } from "@/lib/city-lon";
import { ApiError, handleRouteError, ok } from "@/lib/http";
import { generateSnapshotInsight, loadLlmSettings } from "@/lib/llm";
import { assertRateLimit } from "@/lib/rate-limit";
import { repository } from "@/lib/repositories";
import { getOwnerId } from "@/lib/session";
import { resolveTone } from "@/lib/tones";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

const ELEMENTS = ["木", "火", "土", "金", "水"];

/* 排盘解读缓存键：四柱五行、日主强弱、五行计数或取用方向任一变化都重新生成 */
function insightKey(snapshot: any, directions: any): string {
  return [
    snapshot.version,
    snapshot.precision,
    snapshot.strength?.dayEl || "",
    snapshot.strength?.label || "",
    ELEMENTS.map((el) => snapshot.wuxing?.[el] ?? 0).join(","),
    (snapshot.schools || [])
      .map((school: any) => `${school.id}:${(school.elements || []).join("")}`)
      .join("|"),
    (directions?.list || [])
      .map((direction: any) => `${direction.id}:${(direction.elements || []).join("")}`)
      .join("|"),
    directions?.consensus ? "consensus" : "split"
  ].join("#");
}

/* 排盘解读：服务端重算排盘后生成，生成快照时前端自动调用；成功结果按签名落库复用 */
export async function POST(request: Request, context: RouteContext) {
  try {
    assertRateLimit(request, "snapshotInsight", { limit: 10 });
    const ownerId = await getOwnerId();
    const { id } = await context.params;

    const project = await repository.getProjectForOwner(ownerId, id);
    if (!project) throw new ApiError(404, "PROJECT_NOT_FOUND", "项目不存在或已过期");

    const state = project.state;
    if (!state.snapshot) throw new ApiError(409, "SNAPSHOT_REQUIRED", "请先完成排盘");

    /* 未启用时明确返回 off，前端据此提示，不发起模型请求 */
    const llmSettings = await loadLlmSettings();
    if (!llmSettings.enabled || !llmSettings.features.snapshotInsight) {
      return ok({ status: "off", insight: null });
    }

    // 用存储的出生信息重算，避免前端传入被篡改的排盘结论
    /* 先加载经度缓存：AI 查询过的城市在进程重启后也要能算出同一个时柱 */
    await ensureCityCacheLoaded();
    const snapshot = engine.buildSnapshot(state.intake);
    const fallbackTone = (engineData.surnameQuality[state.intake.surname] ||
      engineData.defaultQuality).recommended[0];
    const directions = engine.buildDirections(
      snapshot.schools,
      resolveTone(state, state.toneId || fallbackTone)
    );
    const key = insightKey(snapshot, directions);

    if (state.snapshotInsight?.key === key && state.snapshotInsight.text) {
      return ok({ status: "ok", insight: state.snapshotInsight, cached: true });
    }

    const insight = await generateSnapshotInsight(llmSettings, {
      precision: snapshot.precision,
      precisionLabel: snapshot.precisionLabel,
      dayElement: snapshot.strength.dayEl,
      strengthLabel: snapshot.strength.label,
      strengthBasis: snapshot.strength.basis,
      pillarElements: snapshot.pillars.map((pillar: any) => ({ k: pillar.k, el: pillar.el })),
      wuxing: snapshot.wuxing,
      schools: snapshot.schools.map((school: any) => ({
        name: school.name,
        elements: school.elements,
        reason: school.reason
      })),
      consensus: !!snapshot.consensus,
      voteSummary: directions.voteSummary,
      directions: directions.list.map((direction: any) => ({
        label: direction.label,
        elements: direction.elements,
        why: direction.why
      })),
      reportNote: snapshot.reportNote || ""
    });
    if (!insight) return ok({ status: "fallback", insight: null });

    const record = {
      key,
      text: insight.text,
      model: insight.model,
      generatedAt: insight.generatedAt
    };
    /* 模型调用耗时较长，落库前重读一次项目，避免覆盖这期间用户保存的进度 */
    const latest = await repository.getProjectForOwner(ownerId, project.id);
    const latestState = latest ? latest.state : state;
    await repository.persistServerState(project.id, { ...latestState, snapshotInsight: record });

    return ok({ status: "ok", insight: record, cached: false });
  } catch (error) {
    return handleRouteError(error);
  }
}
