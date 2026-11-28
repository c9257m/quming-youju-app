import { orderDto } from "@/lib/dto";
import { ApiError, handleRouteError, ok } from "@/lib/http";
import { repository } from "@/lib/repositories";
import { assertRateLimit } from "@/lib/rate-limit";
import { getOwnerId } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/* 免费速览：记录一笔 0 元订单，避免免费档在服务端无迹可查 */
export async function POST(request: Request, context: RouteContext) {
  try {
    assertRateLimit(request, "free", { limit: 10 });
    const ownerId = await getOwnerId();
    const { id } = await context.params;

    const project = await repository.getProjectForOwner(ownerId, id);
    if (!project) throw new ApiError(404, "PROJECT_NOT_FOUND", "项目不存在或已过期");
    if (!project.state.reviews) {
      throw new ApiError(409, "REVIEW_REQUIRED", "请先完成盲评再查看报告");
    }

    const order = await repository.createOrder({
      ownerId,
      projectId: project.id,
      planId: "free",
      amountFen: 0,
      provider: "free"
    });
    const settled = await repository.settleOrder({
      ownerId,
      orderId: order.id,
      provider: "free",
      providerTradeNo: null
    });

    return ok({ order: orderDto(settled.order), plan: settled.project.plan }, 201);
  } catch (error) {
    return handleRouteError(error);
  }
}
