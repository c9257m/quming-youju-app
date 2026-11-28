import { projectDto } from "@/lib/dto";
import { handleRouteError, ok, readJson, ApiError } from "@/lib/http";
import { repository } from "@/lib/repositories";
import { getOwnerId } from "@/lib/session";
import { maxReportCandidates, maxShortlistSize } from "@/lib/tiers";
import { projectPatchSchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/* 读取项目当前状态（服务端为准） */
export async function GET(_request: Request, context: RouteContext) {
  try {
    const ownerId = await getOwnerId();
    const { id } = await context.params;
    const project = await repository.getProjectForOwner(ownerId, id);
    if (!project) throw new ApiError(404, "PROJECT_NOT_FOUND", "项目不存在或已过期");
    /* 首单优惠资格随项目状态一起下发，供前端展示 9.9 元优惠价 */
    const firstPay = !(await repository.hasPaidOrderByOwner(ownerId));
    return ok({ ...projectDto(project), firstPay });
  } catch (error) {
    return handleRouteError(error);
  }
}

/* 重新开始时归档当前项目：订单与分享记录保留，仅不再作为「继续上次」的目标 */
export async function DELETE(_request: Request, context: RouteContext) {
  try {
    const ownerId = await getOwnerId();
    const { id } = await context.params;
    await repository.archiveProject(ownerId, id);
    return ok({ archived: true });
  } catch (error) {
    return handleRouteError(error);
  }
}

/* 前端同步交互状态：只接收白名单字段，plan 与评审次数不接受前端写入 */
export async function PATCH(request: Request, context: RouteContext) {
  try {
    const ownerId = await getOwnerId();
    const { id } = await context.params;
    const patch = projectPatchSchema.parse(await readJson(request));

    const project = await repository.getProjectForOwner(ownerId, id);
    if (!project) throw new ApiError(404, "PROJECT_NOT_FOUND", "项目不存在或已过期");

    /* 盲评名单按档位校验：免费 3 个，支付解锁后不限；报告候选仍按档位 3 / 6 个 */
    const shortlistLimit = maxShortlistSize(project.plan);
    if (patch.shortlist && patch.shortlist.length > shortlistLimit) {
      throw new ApiError(409, "SHORTLIST_LIMIT", `当前档位最多并行比较 ${shortlistLimit} 个候选`);
    }
    const reportLimit = maxReportCandidates(project.plan);
    if (patch.finalists && patch.finalists.length > reportLimit) {
      throw new ApiError(409, "FINALIST_LIMIT", `当前档位最多保留 ${reportLimit} 个通过候选`);
    }

    const saved = await repository.saveClientState(ownerId, id, patch as Record<string, unknown>);
    return ok(projectDto(saved));
  } catch (error) {
    return handleRouteError(error);
  }
}
