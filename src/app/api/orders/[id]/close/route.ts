import { getAlipayClient } from "@/lib/alipay";
import { closePendingOrder } from "@/lib/alipay-store";
import { orderDto } from "@/lib/dto";
import { ApiError, handleRouteError, ok } from "@/lib/http";
import { repository } from "@/lib/repositories";
import { getOwnerId } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/* 关闭未支付交易：已支付订单不能关单，必须走退款流程 */
export async function POST(_request: Request, context: RouteContext) {
  try {
    const ownerId = await getOwnerId();
    const { id } = await context.params;

    const order = await repository.getOrderForOwner(ownerId, id);
    if (!order) throw new ApiError(404, "ORDER_NOT_FOUND", "订单不存在");
    if (order.status !== "pending") {
      throw new ApiError(409, "ORDER_NOT_PENDING", "只有待支付订单可以关闭");
    }

    const { sdk } = getAlipayClient();
    const result = await sdk.exec("alipay.trade.close", {
      bizContent: { out_trade_no: order.orderNo }
    });

    /* TRADE_NOT_EXIST 说明用户从未发起支付，本地可直接关闭；其他失败保持待支付 */
    const notExist = result.code === "10000" || result.sub_code === "ACQ.TRADE_NOT_EXIST";
    if (!notExist) {
      throw new ApiError(502, "ALIPAY_CLOSE_FAILED", result.sub_msg || result.msg || "支付宝关单失败");
    }

    closePendingOrder(ownerId, order.id);
    const latest = await repository.getOrderForOwner(ownerId, order.id);
    return ok({ order: orderDto(latest || order) });
  } catch (error) {
    return handleRouteError(error);
  }
}
