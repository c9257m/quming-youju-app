import { orderDto } from "@/lib/dto";
import { ApiError, handleRouteError, ok } from "@/lib/http";
import { repository } from "@/lib/repositories";
import { getOwnerId } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/* 查询订单状态：真实支付通道接入后，前端可轮询此接口等待回调结果 */
export async function GET(_request: Request, context: RouteContext) {
  try {
    const ownerId = await getOwnerId();
    const { id } = await context.params;
    const order = await repository.getOrderForOwner(ownerId, id);
    if (!order) throw new ApiError(404, "ORDER_NOT_FOUND", "订单不存在");
    return ok({ order: orderDto(order) });
  } catch (error) {
    return handleRouteError(error);
  }
}
