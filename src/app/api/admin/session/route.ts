import { adminConfigured, destroyAdminSession, isAdminAuthenticated } from "@/lib/admin-auth";
import { handleRouteError, ok } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/* 后台会话状态：前端据此决定显示登录页还是控制台 */
export async function GET() {
  try {
    return ok({
      authenticated: await isAdminAuthenticated(),
      configured: adminConfigured()
    });
  } catch (error) {
    return handleRouteError(error);
  }
}

/* 退出登录：清除 Cookie 即可，服务端不维护会话表 */
export async function DELETE() {
  try {
    await destroyAdminSession();
    return ok({ authenticated: false });
  } catch (error) {
    return handleRouteError(error);
  }
}
