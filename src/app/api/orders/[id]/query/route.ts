import { getAlipayClient, fenToYuan, mapTradeStatus, normalizeAmountText } from "@/lib/alipay";
import { settlePaidOrder } from "@/lib/alipay-store";
import { orderDto } from "@/lib/dto";
import { ApiError, handleRouteError, ok } from "@/lib/http";
import { repository } from "@/lib/repositories";
import { getOwnerId } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/* 主动查单：未收到异步通知或支付状态未知时，用 alipay.trade.query 补偿确认 */
export async function POST(_request: Request, context: RouteContext) {
  try {
    const ownerId = await getOwnerId();
    const { id } = await context.params;

    const order = await repository.getOrderForOwner(ownerId, id);
    if (!order) throw new ApiError(404, "ORDER_NOT_FOUND", "订单不存在");

    /* 本地已终结的订单不再查单；已退款按已支付业务态返回 */
    if (order.status === "paid" || order.status === "refunded") {
      const project = await repository.getProjectForOwner(ownerId, order.projectId);
      return ok({
        order: orderDto(order),
        businessState: "PAID",
        alipayStatus: null,
        plan: project?.plan ?? null
      });
    }

    const { sdk } = getAlipayClient();
    const result = await sdk.exec("alipay.trade.query", {
      bizContent: { out_trade_no: order.orderNo }
    });

    /* 调用成功只代表查询请求成功，业务状态必须按 trade_status 显式映射 */
    if (result.code !== "10000") {
      return ok({
        order: orderDto(order),
        businessState: "UNKNOWN",
        alipayStatus: null,
        alipayCode: result.sub_code || result.code
      });
    }

    const businessState = mapTradeStatus(result.trade_status);
    if (businessState !== "PAID") {
      return ok({
        order: orderDto(order),
        businessState,
        alipayStatus: result.trade_status ?? null
      });
    }

    /* 金额必须与本地订单一致，否则不结算，避免串单 */
    const expected = normalizeAmountText(fenToYuan(order.amountFen));
    const actual = normalizeAmountText(result.total_amount);
    if (actual !== expected) {
      return ok({
        order: orderDto(order),
        businessState: "UNKNOWN",
        alipayStatus: result.trade_status ?? null,
        amountMismatch: true
      });
    }

    await settlePaidOrder(order, typeof result.trade_no === "string" ? result.trade_no : null);
    const settled = await repository.getOrderForOwner(ownerId, order.id);
    const project = await repository.getProjectForOwner(ownerId, order.projectId);
    return ok({
      order: settled ? orderDto(settled) : orderDto(order),
      businessState: "PAID",
      alipayStatus: result.trade_status ?? null,
      plan: project?.plan ?? null
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
