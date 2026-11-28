import { NextResponse } from "next/server";
import { ZodError } from "zod";

/* 统一错误类型：status + 机器可读 code + 用户可见文案；headers 用于限流等附加响应头 */
export class ApiError extends Error {
  status: number;
  code: string;
  headers?: Record<string, string>;

  constructor(status: number, code: string, message: string, headers?: Record<string, string>) {
    super(message);
    this.status = status;
    this.code = code;
    this.headers = headers;
  }
}

export function ok(data: unknown, status = 200) {
  return NextResponse.json(data, { status });
}

export function fail(
  status: number,
  code: string,
  message: string,
  headers?: Record<string, string>
) {
  return NextResponse.json({ error: message, code }, { status, headers });
}

/* 路由层统一兜底：校验错误返回 400，未知错误返回 500 且不泄漏内部细节 */
export function handleRouteError(error: unknown) {
  if (error instanceof ApiError) {
    return fail(error.status, error.code, error.message, error.headers);
  }
  if (error instanceof ZodError) {
    const first = error.errors[0];
    return fail(400, "INVALID_INPUT", first ? `${first.path.join(".")}: ${first.message}` : "参数不合法");
  }
  console.error("[api] unhandled error", error);
  return fail(500, "INTERNAL_ERROR", "服务暂时不可用，请稍后重试");
}

/* 对外访问基址：优先 APP_URL，其次反向代理头，最后才是请求自身 origin。
   standalone 模式下 request.url 可能取自容器 HOSTNAME（如 0.0.0.0），
   直接使用会把分享链接写成 http://0.0.0.0:3000，因此需要显式兜底。 */
export function publicBaseUrl(request: Request): string {
  const configured = process.env.APP_URL?.trim();
  if (configured) return configured.replace(/\/+$/, "");

  const headers = request.headers;
  const host = headers.get("x-forwarded-host") || headers.get("host");
  if (host) {
    const proto = headers.get("x-forwarded-proto") || "http";
    return `${proto}://${host}`;
  }
  return new URL(request.url).origin;
}

/* 解析 JSON 请求体，空体返回空对象，避免 JSON.parse 抛错 */
export async function readJson(request: Request): Promise<unknown> {
  const text = await request.text();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new ApiError(400, "INVALID_JSON", "请求体不是合法 JSON");
  }
}
