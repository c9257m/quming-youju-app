import { assertAdmin } from "@/lib/admin-auth";
import { orderDto } from "@/lib/dto";
import { ApiError, handleRouteError, ok } from "@/lib/http";
import { getPlan } from "@/lib/plans";
import { repository } from "@/lib/repositories";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const STATUSES = ["all", "pending", "paid", "refunded", "closed"] as const;
type OrderStatusFilter = (typeof STATUSES)[number];

/* 分页参数兜底：避免负数、超大 pageSize 拖垮查询 */
function intParam(value: string | null, fallback: number, min: number, max: number): number {
  const parsed = value ? Number.parseInt(value, 10) : NaN;
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(Math.max(parsed, min), max);
}

/* 后台订单列表：支持状态、关键词过滤与分页，并返回全量汇总 */
export async function GET(request: Request) {
  try {
    await assertAdmin();

    const url = new URL(request.url);
    const statusRaw = (url.searchParams.get("status") || "all") as OrderStatusFilter;
    if (!STATUSES.includes(statusRaw)) {
      throw new ApiError(400, "INVALID_STATUS", "订单状态筛选项不合法");
    }

    const result = await repository.queryOrders({
      status: statusRaw,
      keyword: (url.searchParams.get("q") || "").trim().slice(0, 60),
      page: intParam(url.searchParams.get("page"), 1, 1, 100000),
      pageSize: intParam(url.searchParams.get("pageSize"), 20, 5, 100)
    });

    const items = result.items.map((order) => {
      const plan = getPlan(order.planId);
      return {
        ...orderDto(order),
        projectId: order.projectId,
        ownerId: order.ownerId,
        planName: plan ? plan.name : order.planId,
        surname: order.surname,
        refund: order.refund
          ? { ...order.refund, amount: order.refund.amountFen / 100 }
          : null
      };
    });

    return ok({
      items,
      total: result.total,
      page: result.page,
      pageSize: result.pageSize,
      summary: {
        ...result.summary,
        revenue: result.summary.revenueFen / 100,
        refundedAmount: result.summary.refundedFen / 100
      }
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
