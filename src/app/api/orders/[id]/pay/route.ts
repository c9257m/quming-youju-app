import { orderDto } from "@/lib/dto";
import { isBillingEnabled } from "@/lib/billing";
import { ApiError, handleRouteError, ok, publicBaseUrl } from "@/lib/http";
import { createPaymentIntent } from "@/lib/payment";
import { getPlan } from "@/lib/plans";
import { assertRateLimit } from "@/lib/rate-limit";
import { repository } from "@/lib/repositories";
import { getOwnerId } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/* 确认支付：mock 模式在服务端完成结算；alipay 模式返回需要浏览器渲染并提交的支付表单 */
export async function POST(request: Request, context: RouteContext) {
  try {
    assertRateLimit(request, "pay", { limit: 10 });
    const ownerId = await getOwnerId();
    const { id } = await context.params;

    /* 后台关闭收费后，历史待支付订单也不再结算：功能已全部免费开放 */
    if (!isBillingEnabled()) {
      throw new ApiError(409, "BILLING_DISABLED", "当前为免费开放期，无需支付");
    }

    const order = await repository.getOrderForOwner(ownerId, id);
    if (!order) throw new ApiError(404, "ORDER_NOT_FOUND", "订单不存在");

    const project = await repository.getProjectForOwner(ownerId, order.projectId);
    if (!project) throw new ApiError(404, "PROJECT_NOT_FOUND", "项目不存在");

    if (order.status === "paid") {
      return ok({ order: orderDto(order), plan: project.plan, mode: order.provider });
    }
    /* 已退款订单不能再次结算：后台退款后档位保留，但订单本身已终结 */
    if (order.status === "refunded") {
      throw new ApiError(409, "ORDER_REFUNDED", "该订单已退款，不能重复支付");
    }
    if (order.status === "closed") {
      throw new ApiError(409, "ORDER_CLOSED", "该订单已关闭，请重新下单");
    }

    /* 下单时享受了首单优惠，但付款前访客已有其他已支付订单：
       拒绝用旧订单继续享受优惠价，要求重新下单 */
    const plan = getPlan(order.planId);
    if (
      plan &&
      order.amountFen > 0 &&
      order.amountFen < plan.amountFen &&
      (await repository.hasPaidOrderByOwner(ownerId))
    ) {
      throw new ApiError(409, "FIRST_PAY_EXPIRED", "首单优惠已使用，请重新下单");
    }

    /* 同步回跳地址必须落在项目真实存在的 GET 路由上 */
    const returnUrl = process.env.ALIPAY_RETURN_URL?.trim() || `${publicBaseUrl(request)}/pay/result`;
    /* notify_url 可选：没有公网地址时省略，由服务端主动查单兜底 */
    const notifyUrl = process.env.ALIPAY_NOTIFY_URL?.trim() || undefined;

    const intent = createPaymentIntent(
      {
        orderNo: order.orderNo,
        amountFen: order.amountFen,
        planId: order.planId,
        subject: "取名有据 · 姓名文化参考报告"
      },
      { returnUrl, notifyUrl }
    );

    if (intent.mode === "alipay") {
      return ok({
        order: orderDto(order),
        mode: "alipay",
        paymentHtml: intent.paymentHtml
      });
    }

    const settled = await repository.settleOrder({
      ownerId,
      orderId: order.id,
      provider: "mock",
      providerTradeNo: "MOCK" + Date.now()
    });

    return ok({
      order: orderDto(settled.order),
      plan: settled.project.plan,
      mode: "mock"
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
