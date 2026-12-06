import { z } from "zod";
import { assertAdmin } from "@/lib/admin-auth";
import { loadBillingSettings, saveBillingSettings } from "@/lib/billing";
import { handleRouteError, ok, readJson } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/* 读取收费开关：后台页面打开时同步当前状态 */
export async function GET() {
  try {
    await assertAdmin();
    return ok({ settings: loadBillingSettings() });
  } catch (error) {
    return handleRouteError(error);
  }
}

const billingUpdateSchema = z.object({
  enabled: z.boolean()
});

/* 切换收费：保存后立即对下单、支付与档位判定生效 */
export async function PUT(request: Request) {
  try {
    await assertAdmin();
    const body = billingUpdateSchema.parse(await readJson(request));
    return ok({ settings: saveBillingSettings({ enabled: body.enabled }) });
  } catch (error) {
    return handleRouteError(error);
  }
}
