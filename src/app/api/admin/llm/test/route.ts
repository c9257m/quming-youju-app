import { assertAdmin } from "@/lib/admin-auth";
import { handleRouteError, ok } from "@/lib/http";
import { loadLlmSettings, testLlmConnection } from "@/lib/llm";
import { assertRateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/* 连通性测试：一次最小请求，结果同时写回配置的 lastTest 字段 */
export async function POST(request: Request) {
  try {
    await assertAdmin();
    assertRateLimit(request, "admin-llm-test", { limit: 10, windowMs: 60_000 });
    const settings = await loadLlmSettings();
    const result = await testLlmConnection(settings);
    return ok(result);
  } catch (error) {
    return handleRouteError(error);
  }
}
