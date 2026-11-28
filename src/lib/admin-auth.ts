import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { ApiError } from "./http";

/* ==========================================================
   运营后台鉴权
   - 密码只来自环境变量 ADMIN_PASSWORD，不落库
   - 会话使用 HMAC 签名 Cookie，不新增会话表
   - 未配置密码时后台整体不可用，避免默认口令进生产
   ========================================================== */

const COOKIE_NAME = "qmyj_admin";
const SESSION_TTL_MS = 8 * 60 * 60 * 1000;

function adminPassword(): string {
  return (process.env.ADMIN_PASSWORD || "").trim();
}

/* 会话签名密钥：未单独配置时退回密码本身；生产建议单独设置 */
function sessionSecret(): string {
  return (process.env.ADMIN_SESSION_SECRET || adminPassword()).trim();
}

export function adminConfigured(): boolean {
  return !!adminPassword();
}

function sign(payload: string): string {
  return createHmac("sha256", sessionSecret()).update(payload).digest("base64url");
}

/* 定长比较，避免按字节比较泄露密码长度信息 */
function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/* 校验后台密码；未配置时直接抛 503，让部署方看到明确提示 */
export function verifyAdminPassword(input: string): boolean {
  const expected = adminPassword();
  if (!expected) {
    throw new ApiError(
      503,
      "ADMIN_NOT_CONFIGURED",
      "后台未启用：请设置 ADMIN_PASSWORD 环境变量后重启服务"
    );
  }
  return safeEqual(input, expected);
}

/* 登录成功写入 httpOnly Cookie，前端 JS 无法读取会话内容 */
export async function createAdminSession(): Promise<void> {
  const expiresAt = String(Date.now() + SESSION_TTL_MS);
  const token = `${expiresAt}.${sign(expiresAt)}`;
  const store = await cookies();
  store.set(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.COOKIE_SECURE === "true",
    path: "/",
    maxAge: Math.floor(SESSION_TTL_MS / 1000)
  });
}

export async function destroyAdminSession(): Promise<void> {
  const store = await cookies();
  store.delete(COOKIE_NAME);
}

/* 会话有效性：签名一致且未过期才算登录 */
export async function isAdminAuthenticated(): Promise<boolean> {
  if (!adminConfigured()) return false;
  const store = await cookies();
  const token = store.get(COOKIE_NAME)?.value;
  if (!token) return false;

  const [expiresAt, signature] = token.split(".");
  if (!expiresAt || !signature) return false;
  if (!Number.isFinite(Number(expiresAt)) || Number(expiresAt) < Date.now()) return false;
  return safeEqual(signature, sign(expiresAt));
}

/* 后台接口统一守卫：未登录返回 401，由前端跳回登录页 */
export async function assertAdmin(): Promise<void> {
  if (!(await isAdminAuthenticated())) {
    throw new ApiError(401, "ADMIN_UNAUTHORIZED", "请先登录运营后台");
  }
}
