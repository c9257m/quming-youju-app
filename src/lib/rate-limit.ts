import { ApiError } from "./http";

/* 进程内滑动窗口限流：
   - 部署为单实例时可直接生效；多实例或 Serverless 下每个实例各算一份，
     需要在 Nginx / Redis 层再做一次全局限流，README 有说明
   - key 由「桶名 + 客户端 IP」组成，桶名区分不同接口，互不挤占额度
*/

interface WindowState {
  count: number;
  resetAt: number;
}

interface RateLimitOptions {
  /* 窗口内允许的请求次数 */
  limit: number;
  /* 窗口长度，默认 60 秒 */
  windowMs?: number;
}

const stores = new Map<string, WindowState>();
const MAX_KEYS = 10000;
let lastSweep = 0;

/* 从反向代理头里取真实客户端 IP；Nginx 需配置 proxy_set_header X-Forwarded-For */
export function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  return request.headers.get("x-real-ip") || "unknown";
}

/* 清理过期窗口，避免长时间运行后 Map 无限增长 */
function sweep(now: number): void {
  if (now - lastSweep < 60_000 && stores.size < MAX_KEYS) return;
  lastSweep = now;
  for (const [key, state] of stores) {
    if (state.resetAt <= now) stores.delete(key);
  }
}

/* 读取环境变量覆盖的额度，便于部署时按流量调参 */
function limitFromEnv(bucket: string, fallback: number): number {
  const raw = process.env[`RATE_LIMIT_${bucket.toUpperCase()}`];
  const parsed = raw ? Number.parseInt(raw, 10) : NaN;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/* 在路由入口调用：超限抛 429，并带上 Retry-After 让客户端知道何时重试 */
export function assertRateLimit(
  request: Request,
  bucket: string,
  options: RateLimitOptions
): void {
  const now = Date.now();
  sweep(now);

  const windowMs = options.windowMs ?? 60_000;
  const limit = limitFromEnv(bucket, options.limit);
  const key = `${bucket}:${clientIp(request)}`;

  let state = stores.get(key);
  if (!state || state.resetAt <= now) {
    state = { count: 0, resetAt: now + windowMs };
    stores.set(key, state);
  }

  state.count += 1;
  if (state.count > limit) {
    const retryAfter = Math.max(1, Math.ceil((state.resetAt - now) / 1000));
    throw new ApiError(429, "RATE_LIMITED", "请求过于频繁，请稍后再试", {
      "Retry-After": String(retryAfter),
      "X-RateLimit-Limit": String(limit),
      "X-RateLimit-Reset": String(Math.ceil(state.resetAt / 1000))
    });
  }
}
