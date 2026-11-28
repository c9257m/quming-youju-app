import { resolveCityLongitude } from "@/lib/city-lon";
import { solarCorrection } from "@/lib/engine/display.js";
import { ApiError, handleRouteError, ok } from "@/lib/http";
import { assertRateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/* 出生地经度查询：本地城市表与历史缓存优先，未收录时才调用大模型。
   前端只用于展示校正提示，排盘时服务端会再解析一次，不信任客户端回传。
   date / time / precision 用于计算均时差，保证提示分钟数与排盘一致 */
export async function GET(request: Request) {
  try {
    assertRateLimit(request, "geo-city", { limit: 40 });
    const query = new URL(request.url).searchParams;
    const city = (query.get("city") || "").trim();
    if (!city) {
      throw new ApiError(400, "CITY_REQUIRED", "请提供出生地城市名");
    }

    const resolved = await resolveCityLongitude(city);
    if (!resolved) {
      return ok({ found: false, city });
    }

    /* 解析成功后城市已在进程内表中，直接复用排盘同一套校正算法 */
    const birth = {
      date: (query.get("date") || "").trim(),
      time: (query.get("time") || "").trim(),
      precision: (query.get("precision") || "").trim()
    };
    const correction = solarCorrection(city, "", false, birth);
    return ok({
      found: true,
      city,
      lon: resolved.lon,
      minutes: correction.skipped ? resolved.minutes : correction.minutes,
      lonMinutes: correction.skipped ? resolved.minutes : correction.lonMinutes,
      eotMinutes: correction.skipped ? 0 : correction.eotMinutes,
      source: correction.skipped ? resolved.source : correction.source,
      cached: resolved.cached
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
