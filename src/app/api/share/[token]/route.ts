import { ApiError, handleRouteError, ok } from "@/lib/http";
import { repository } from "@/lib/repositories";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ token: string }>;
}

/* 公开读取分享内容：只返回脱敏后的字段 */
export async function GET(_request: Request, context: RouteContext) {
  try {
    const { token } = await context.params;
    const share = await repository.getShare(token);
    if (!share) throw new ApiError(404, "SHARE_NOT_FOUND", "分享链接不存在或已失效");
    return ok({ payload: share.payload });
  } catch (error) {
    return handleRouteError(error);
  }
}
