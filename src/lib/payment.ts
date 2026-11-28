import { buildPagePayForm } from "./alipay";

export type PaymentMode = "mock" | "alipay";

export interface PaymentIntent {
  mode: PaymentMode;
  /* alipay 模式返回需要渲染并自动提交的 HTML 表单，不是跳转 URL */
  paymentHtml?: string;
}

/* 支付通道开关：默认 mock；切换 alipay 时必须存在有效的沙箱配置 */
export function paymentMode(): PaymentMode {
  return (process.env.PAYMENT_MODE || "mock").toLowerCase() === "alipay" ? "alipay" : "mock";
}

export interface PaymentOrderInput {
  orderNo: string;
  amountFen: number;
  planId: string;
  subject: string;
}

export interface PaymentRequestContext {
  returnUrl: string;
  notifyUrl?: string;
}

/* 下单入口：mock 模式由调用方直接结算；alipay 模式返回页面跳转表单 */
export function createPaymentIntent(
  order: PaymentOrderInput,
  context: PaymentRequestContext
): PaymentIntent {
  if (paymentMode() === "alipay") {
    return {
      mode: "alipay",
      paymentHtml: buildPagePayForm({
        orderNo: order.orderNo,
        amountFen: order.amountFen,
        subject: order.subject,
        returnUrl: context.returnUrl,
        notifyUrl: context.notifyUrl
      })
    };
  }
  return { mode: "mock" };
}
