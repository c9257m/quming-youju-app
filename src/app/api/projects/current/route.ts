import { orderDto, projectDto } from "@/lib/dto";
import { isBillingEnabled } from "@/lib/billing";
import { handleRouteError, ok } from "@/lib/http";
import { repository } from "@/lib/repositories";
import { getOwnerId } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/* 恢复最近一次项目，供首页「继续上次的起名」使用 */
export async function GET() {
  try {
    const ownerId = await getOwnerId();
    /* 首单资格与是否有项目无关：新访客没有项目也应看到优惠价 */
    const firstPay = !(await repository.hasPaidOrderByOwner(ownerId));
    const project = await repository.getLatestProject(ownerId);
    if (!project) {
      return ok({
        projectId: null,
        state: null,
        plan: null,
        order: null,
        firstPay,
        /* 新访客也要知道当前是否收费，首页才能决定是否展示价格与收银台 */
        billingEnabled: isBillingEnabled()
      });
    }
    const latestOrder = await repository.getLatestPaidOrder(project.id);
    return ok({
      ...projectDto(project),
      order: latestOrder ? orderDto(latestOrder) : null,
      firstPay,
      updatedAt: project.updatedAt
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
