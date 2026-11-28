import { z } from "zod";
import { assertAdmin } from "@/lib/admin-auth";
import { fenToYuan, getAlipayClient } from "@/lib/alipay";
import { handleRouteError, ok, readJson, ApiError } from "@/lib/http";
import { getPlan } from "@/lib/plans";
import { repository } from "@/lib/repositories";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const refundSchema = z.object({
  reason: z.string().trim().min(2, "请填写退款原因").max(200, "退款原因过长"),
  operator: z.string().trim().max(40).optional()
});

/* 退款查询建议与退款请求至少间隔 10 秒，避免查到尚未落账的中间态 */
const REFUND_QUERY_DELAY_MS = 10_000;

/* 每笔订单的退款请求号固定推导：重复提交复用同一 out_request_no，避免重复退款 */
function refundRequestNo(orderNo: string): string {
  return `RF${orderNo}`;
}

/* 后台退款：支付宝订单走真实退款接口，其他通道保留本地退款登记 */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    await assertAdmin();
    const { id } = await context.params;
    const body = refundSchema.parse(await readJson(request));

    const order = await repository.getOrderById(id);
    if (!order) throw new ApiError(404, "ORDER_NOT_FOUND", "订单不存在");

    let providerRefundNo: string | undefined;
    let notice = "已登记本地退款，用户档位保留。当前未调用支付通道退款接口，若需真实退款请到支付宝商家后台处理。";

    if (order.provider === "alipay") {
      if (order.status !== "paid") {
        throw new ApiError(409, "ORDER_NOT_PAID", "只有已支付订单可以退款");
      }

      const { sdk } = getAlipayClient();
      const outRequestNo = refundRequestNo(order.orderNo);
      const result = await sdk.exec("alipay.trade.refund", {
        bizContent: {
          out_trade_no: order.orderNo,
          refund_amount: fenToYuan(order.amountFen),
          refund_reason: body.reason,
          out_request_no: outRequestNo
        }
      });

      if (result.code !== "10000") {
        throw new ApiError(
          502,
          "ALIPAY_REFUND_FAILED",
          result.sub_msg || result.msg || "支付宝退款失败"
        );
      }

      /* code=10000 只代表受理成功；fund_change=Y 才通常表示资金已变化 */
      if (result.fund_change !== "Y") {
        await new Promise((resolve) => setTimeout(resolve, REFUND_QUERY_DELAY_MS));
        const queried = await sdk.exec("alipay.trade.fastpay.refund.query", {
          bizContent: { out_trade_no: order.orderNo, out_request_no: outRequestNo }
        });
        const confirmed = queried.code === "10000" && queried.refund_status === "REFUND_SUCCESS";
        if (!confirmed) {
          throw new ApiError(
            409,
            "REFUND_UNCONFIRMED",
            "支付宝退款结果待确认，请稍后重试；同一订单重试不会重复退款"
          );
        }
      }

      providerRefundNo = outRequestNo;
      notice = "已通过支付宝退款接口完成退款，用户档位保留。";
    }

    const { order: refunded, refund } = await repository.refundOrder({
      orderId: id,
      reason: body.reason,
      operator: body.operator || "admin",
      providerRefundNo
    });

    const plan = getPlan(refunded.planId);
    return ok({
      order: {
        ...refunded,
        planName: plan ? plan.name : refunded.planId,
        amount: refunded.amountFen / 100
      },
      refund: { ...refund, amount: refund.amountFen / 100 },
      notice
    });
  } catch (error) {
    return handleRouteError(error);
  }
}

/* 退款查询：用同一 out_request_no 确认退款最终状态，不作为退款完成的即时依据 */
export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    await assertAdmin();
    const { id } = await context.params;

    const order = await repository.getOrderById(id);
    if (!order) throw new ApiError(404, "ORDER_NOT_FOUND", "订单不存在");
    if (order.provider !== "alipay") {
      throw new ApiError(400, "NOT_ALIPAY_ORDER", "该订单不是支付宝支付，无法查询支付宝退款");
    }

    const { sdk } = getAlipayClient();
    const result = await sdk.exec("alipay.trade.fastpay.refund.query", {
      bizContent: { out_trade_no: order.orderNo, out_request_no: refundRequestNo(order.orderNo) }
    });

    if (result.code !== "10000") {
      throw new ApiError(
        502,
        "ALIPAY_REFUND_QUERY_FAILED",
        result.sub_msg || result.msg || "支付宝退款查询失败"
      );
    }

    return ok({
      outRequestNo: refundRequestNo(order.orderNo),
      refundStatus: result.refund_status ?? "UNKNOWN",
      refundAmount: result.refund_amount ?? null
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
