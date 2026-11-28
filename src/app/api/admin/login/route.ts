import { z } from "zod";
import { adminConfigured, createAdminSession, verifyAdminPassword } from "@/lib/admin-auth";
import { ApiError, handleRouteError, ok, readJson } from "@/lib/http";
import { assertRateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const loginSchema = z.object({
  password: z.string().min(1).max(200)
});

/* 后台登录：限流防爆破，成功后写入 HMAC 签名的 httpOnly Cookie */
export async function POST(request: Request) {
  try {
    assertRateLimit(request, "admin-login", { limit: 8, windowMs: 60_000 });
    if (!adminConfigured()) {
      throw new ApiError(
        503,
        "ADMIN_NOT_CONFIGURED",
        "后台未启用：请设置 ADMIN_PASSWORD 环境变量后重启服务"
      );
    }
    const body = loginSchema.parse(await readJson(request));
    if (!verifyAdminPassword(body.password)) {
      throw new ApiError(401, "ADMIN_PASSWORD_WRONG", "密码不正确");
    }
    await createAdminSession();
    return ok({ authenticated: true });
  } catch (error) {
    return handleRouteError(error);
  }
}
