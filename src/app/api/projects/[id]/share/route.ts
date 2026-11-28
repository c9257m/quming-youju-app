import { ApiError, handleRouteError, ok, publicBaseUrl, readJson } from "@/lib/http";
import { repository } from "@/lib/repositories";
import { assertRateLimit } from "@/lib/rate-limit";
import { getOwnerId } from "@/lib/session";
import { buildSharePayload, versionsComplete } from "@/lib/share";
import { assertPaidPlan } from "@/lib/tiers";
import { shareSchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/* 生成分享链接：仅完整报告可用，分享内容由服务端脱敏后落库 */
export async function POST(request: Request, context: RouteContext) {
  try {
    assertRateLimit(request, "share", { limit: 10 });
    const ownerId = await getOwnerId();
    const { id } = await context.params;

    const project = await repository.getProjectForOwner(ownerId, id);
    if (!project) throw new ApiError(404, "PROJECT_NOT_FOUND", "项目不存在或已过期");

    assertPaidPlan(project.plan, "分享视图");
    if (!versionsComplete()) {
      throw new ApiError(409, "VERSIONS_INCOMPLETE", "六项版本信息不完整，暂不能开启分享视图");
    }

    const body = shareSchema.parse(await readJson(request));
    const payload = buildSharePayload(project, body.name);
    /* 每个姓名单独一条分享记录，切换报告不会覆盖之前的链接 */
    const share = await repository.upsertShare(project.id, payload);
    const base = publicBaseUrl(request);

    return ok({
      token: share.token,
      url: `${base.replace(/\/$/, "")}/s/${share.token}`
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
