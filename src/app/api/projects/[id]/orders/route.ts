import { orderDto } from "@/lib/dto";
import { isBillingEnabled } from "@/lib/billing";
import { ApiError, handleRouteError, ok, readJson } from "@/lib/http";
import { getPlan, resolvePlanAmountFen } from "@/lib/plans";
import { paymentMode } from "@/lib/payment";
import { assertRateLimit } from "@/lib/rate-limit";
import { repository } from "@/lib/repositories";
import { getOwnerId } from "@/lib/session";
import { orderSchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/* 创建订单：金额只从服务端档位表读取，前端传什么都不影响价格 */
export async function POST(request: Request, context: RouteContext) {
  try {
    assertRateLimit(request, "orders", { limit: 5 });
    const ownerId = await getOwnerId();
    const { id } = await context.params;
    const { planId } = orderSchema.parse(await readJson(request));

    const project = await repository.getProjectForOwner(ownerId, id);
    if (!project) throw new ApiError(404, "PROJECT_NOT_FOUND", "项目不存在或已过期");

    /* 后台关闭收费时不再允许建单，避免出现无法支付的待支付订单 */
    if (!isBillingEnabled()) {
      throw new ApiError(409, "BILLING_DISABLED", "当前为免费开放期，无需购买，直接使用即可");
    }

    const plan = getPlan(planId);
    if (!plan || plan.price <= 0) {
      throw new ApiError(400, "PLAN_NOT_FOUND", "档位不存在");
    }

    /* 组名页「解锁查看全部」允许先购买完整报告；报告仍在盲评后生成，
       其他档位保持「先评审再付款」的限制 */
    if (!project.state.reviews && !(plan.id === "full" && project.state.generation)) {
      throw new ApiError(409, "REVIEW_REQUIRED", "请先完成盲评再购买报告");
    }

    /* 首单优惠按访客判定：只要该访客没有真实付费订单，当前这单按优惠价结算 */
    const isFirstPayment = !(await repository.hasPaidOrderByOwner(ownerId));
    const amountFen = resolvePlanAmountFen(plan, isFirstPayment);

    const order = await repository.createOrder({
      ownerId,
      projectId: project.id,
      planId: plan.id,
      amountFen,
      provider: paymentMode()
    });

    return ok({ order: orderDto(order), firstPayment: isFirstPayment }, 201);
  } catch (error) {
    return handleRouteError(error);
  }
}
