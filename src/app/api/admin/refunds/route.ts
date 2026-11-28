import { assertAdmin } from "@/lib/admin-auth";
import { handleRouteError, ok } from "@/lib/http";
import { repository } from "@/lib/repositories";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/* 退款记录：按时间倒序，供后台追溯操作原因与操作人 */
export async function GET(request: Request) {
  try {
    await assertAdmin();
    const url = new URL(request.url);
    const parsed = Number.parseInt(url.searchParams.get("limit") || "100", 10);
    const limit = Number.isFinite(parsed) ? Math.min(Math.max(parsed, 1), 200) : 100;
    const items = await repository.listRefunds(limit);
    return ok({
      items: items.map((refund) => ({ ...refund, amount: refund.amountFen / 100 }))
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
