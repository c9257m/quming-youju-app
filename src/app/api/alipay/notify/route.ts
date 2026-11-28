import {
  fenToYuan,
  getAlipayClient,
  normalizeAmountText
} from "@/lib/alipay";
import { findOrderByOrderNo, insertNotifyEventOnce, settlePaidOrder } from "@/lib/alipay-store";
import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/* 支付宝要求纯文本 success / fail，不能返回 JSON */
function text(body: "success" | "fail") {
  return new NextResponse(body, {
    status: 200,
    headers: { "content-type": "text/plain; charset=utf-8" }
  });
}

/* 记录脱敏日志：只保留定位字段，绝不输出 sign 或完整参数 */
function logWarn(message: string, params: Record<string, string>) {
  console.warn("[alipay-notify]", message, {
    out_trade_no: params.out_trade_no,
    trade_status: params.trade_status,
    app_id: params.app_id
  });
}

/* 校验通知的业务归属：app_id、订单号、金额、收款方全部以本地配置和订单为准 */
function businessFieldsMatch(
  order: { orderNo: string; amountFen: number },
  params: Record<string, string>,
  config: { appId: string; sellerId: string | null }
): boolean {
  if (params.app_id !== config.appId) return false;
  if (params.out_trade_no !== order.orderNo) return false;
  if (normalizeAmountText(params.total_amount) !== normalizeAmountText(fenToYuan(order.amountFen))) {
    return false;
  }
  /* 配置里有商家 PID 时，通知的 seller_id 必须完全一致 */
  if (config.sellerId && params.seller_id !== config.sellerId) return false;
  return true;
}

/* 付款成功判定：必须是成功状态，且不是退款、关单、分账等事件 */
function isPaidTradeNotification(params: Record<string, string>): boolean {
  const paid = params.trade_status === "TRADE_SUCCESS" || params.trade_status === "TRADE_FINISHED";
  return paid && !params.out_biz_no && !params.gmt_refund && !params.refund_fee;
}

/* 异步通知入口：支付宝 POST 表单通知，必须按表单参数处理并使用当前项目 SDK 验签 */
export async function POST(request: Request) {
  let params: Record<string, string> = {};
  try {
    const form = await request.formData();
    form.forEach((value, key) => {
      params[key] = String(value);
    });

    const { sdk, config } = getAlipayClient();

    /* 用通知中的 app_id 选择本地验签上下文，但不信任通知内容本身 */
    if (params.app_id !== config.appId) {
      logWarn("app_id mismatch", params);
      return text("fail");
    }

    if (!sdk.checkNotifySignV2(params)) {
      logWarn("signature check failed", params);
      return text("fail");
    }

    const order = await findOrderByOrderNo(params.out_trade_no || "");
    if (!order || !businessFieldsMatch(order, params, config)) {
      logWarn("business check failed", params);
      return text("fail");
    }

    /* 幂等：重复通知直接确认，避免重复发货或重复记账 */
    const inserted = insertNotifyEventOnce({
      orderNo: order.orderNo,
      notifyId: params.notify_id || null,
      tradeNo: params.trade_no || null,
      tradeStatus: params.trade_status || "UNKNOWN",
      rawParams: params
    });
    if (!inserted) return text("success");

    if (isPaidTradeNotification(params)) {
      await settlePaidOrder(order, params.trade_no || null);
    }
    /* 非付款成功事件（退款、关闭、分账等）只落库留存，绝不把订单改成已支付 */

    return text("success");
  } catch (error) {
    /* 配置缺失、SDK 异常等情况统一记录脱敏原因并返回 fail，由支付宝按策略重试 */
    logWarn("notify handler exception", params);
    console.error("[alipay-notify] unexpected error", error instanceof Error ? error.message : error);
    return text("fail");
  }
}
