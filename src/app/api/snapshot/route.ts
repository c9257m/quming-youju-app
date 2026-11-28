import { engine, engineData } from "@/lib/engine";
import { resolveCityLongitude } from "@/lib/city-lon";
import { handleRouteError, ok, readJson, ApiError } from "@/lib/http";
import { repository } from "@/lib/repositories";
import { assertRateLimit } from "@/lib/rate-limit";
import { getOwnerId } from "@/lib/session";
import { defaultProjectState } from "@/lib/types";
import { snapshotSchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/* 排盘：服务端重算四柱并创建项目，后续所有步骤都绑定在这个项目上 */
export async function POST(request: Request) {
  try {
    assertRateLimit(request, "snapshot", { limit: 10 });
    const ownerId = await getOwnerId();
    const { intake } = snapshotSchema.parse(await readJson(request));

    if (!engineData.surnameMap[intake.surname]) {
      throw new ApiError(400, "SURNAME_NOT_FOUND", "该姓氏尚未收录，请更换为字库已收录的姓氏");
    }
    /* 出生地必填：有城市、手填经度或明确选择不校正，三者满足其一 */
    const hasLon = String(intake.lon).trim() !== "" && !Number.isNaN(Number(intake.lon));
    if (!intake.city && !hasLon && !intake.noCorrect) {
      throw new ApiError(400, "CITY_REQUIRED", "出生地为必填项；境外可手填经度，或勾选不校正");
    }
    /* 城市经度本地优先、未收录才查模型；解析成功后写入进程内城市表，
       后续 generate / pools 等重算快照的路由会得到完全相同的时柱 */
    if (!intake.noCorrect && !hasLon) {
      const resolved = await resolveCityLongitude(intake.city);
      if (!resolved) {
        throw new ApiError(400, "CITY_LON_MISSING", "该出生地暂未收录经度，请手填经度或勾选不校正");
      }
    }

    const snapshot = engine.buildSnapshot(intake);
    const fallbackTone = (engineData.surnameQuality[intake.surname] || engineData.defaultQuality)
      .recommended[0];
    const directions = engine.buildDirections(snapshot.schools, fallbackTone);
    const defaultDirection = directions.list.find((item: any) => item.id === directions.defaultId);
    const schoolId = defaultDirection
      ? defaultDirection.schoolIds[0]
      : snapshot.schools[0]?.id ?? null;

    const state = defaultProjectState();
    state.intake = intake;
    state.snapshot = snapshot;
    state.directionId = directions.defaultId || null;
    state.schoolId = schoolId;

    const project = await repository.createProject(ownerId, state);

    return ok({
      projectId: project.id,
      snapshot,
      directions,
      directionId: state.directionId,
      schoolId: state.schoolId,
      plan: project.plan
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
