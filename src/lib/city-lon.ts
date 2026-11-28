/* ==========================================================
   出生地经度解析
   - 本地优先：内置城市表 + 已查询过的持久缓存
   - 都未命中才调用大模型，成功后写入 SQLite 缓存与进程内城市表
   - 查询失败不抛错，返回 null 由调用方提示用户手填经度或选择不校正
   ========================================================== */
import { DB } from "./engine/db.js";
import { cityCandidates, findCityKey, normalizeCityName } from "./engine/display.js";
import { loadLlmSettings, lookupCityLongitude } from "./llm";
import { repository } from "./repositories";

const CACHE_KEY = "city_lon_cache";

export interface CityLonEntry {
  lon: number;
  /* 模型归一后的城市名，便于后台核对 */
  city: string;
  country: string;
  /* 写入缓存时的来源标记 */
  source: string;
  at: string;
  model: string;
}

export interface ResolvedCityLon {
  lon: number;
  minutes: number;
  /* 界面展示的来源：城市经度库 / AI 查询 / 手动经度 */
  source: string;
  cached: boolean;
}

/* db.js 是 JS 模块，字段在运行时动态挂载，这里放宽类型后读写 */
const db = DB as any;

/* 进程内只加载一次持久缓存；加载失败时清空，允许下次重试 */
let cacheLoading: Promise<void> | null = null;
/* 同一城市的并发查询合并成一次模型调用，避免重复计费 */
const inflight = new Map<string, Promise<ResolvedCityLon | null>>();

/* 经度换算成相对 120°E 的分钟差，与 display.js 的算法保持一致 */
function toMinutes(lon: number): number {
  return Math.round((lon - 120) * 4);
}

/* 读取持久缓存；解析失败按空缓存处理，不影响排盘主流程 */
async function readCache(): Promise<Record<string, CityLonEntry>> {
  try {
    const raw = await repository.getSetting(CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, CityLonEntry>) : {};
  } catch (error) {
    console.warn("[city-lon] 读取经度缓存失败", error);
    return {};
  }
}

/* 把缓存写回持久层；失败只告警，不阻断本次排盘 */
async function writeCache(map: Record<string, CityLonEntry>): Promise<void> {
  try {
    await repository.putSetting(CACHE_KEY, JSON.stringify(map));
  } catch (error) {
    console.warn("[city-lon] 写入经度缓存失败", error);
  }
}

/* 把持久缓存注入进程内城市表：进程重启后无需再次向模型查询同一城市。
   已存在于内置表或已注入的键不覆盖，保证内置数据优先 */
export async function ensureCityCacheLoaded(): Promise<void> {
  if (!cacheLoading) {
    cacheLoading = (async () => {
      const map = await readCache();
      Object.keys(map).forEach((key) => {
        const entry = map[key];
        if (!entry || typeof entry.lon !== "number" || db.cityMap[key] !== undefined) return;
        db.cityMap[key] = entry.lon;
        db.cityLonMeta[key] = { source: "AI 查询", at: entry.at };
      });
    })().catch((error) => {
      console.warn("[city-lon] 城市经度缓存加载失败", error);
      cacheLoading = null;
    });
  }
  return cacheLoading;
}

/* 解析出生地经度：本地命中直接返回，未命中才查模型。
   返回 null 表示既没有本地数据也没有查到大模型结果 */
export async function resolveCityLongitude(rawCity: string): Promise<ResolvedCityLon | null> {
  const city = String(rawCity || "").trim();
  if (!city) return null;

  await ensureCityCacheLoaded();

  const localKey = findCityKey(city);
  if (localKey && typeof db.cityMap[localKey] === "number") {
    const meta = db.cityLonMeta[localKey];
    return {
      lon: db.cityMap[localKey],
      minutes: toMinutes(db.cityMap[localKey]),
      source: (meta && meta.source) || "城市经度库",
      cached: !!meta
    };
  }

  /* 未收录时按最宽松的候选键去重：同一个城市连续输入不会触发多次模型调用 */
  const probeKeys = cityCandidates(city);
  const cacheKey = probeKeys[probeKeys.length - 1] || normalizeCityName(city) || city;
  const running = inflight.get(cacheKey);
  if (running) return running;

  const task = (async (): Promise<ResolvedCityLon | null> => {
    const settings = await loadLlmSettings();
    const ai = await lookupCityLongitude(settings, city);
    if (!ai) return null;

    const entry: CityLonEntry = {
      lon: ai.lon,
      city: ai.city,
      country: ai.country,
      source: "AI 查询",
      at: new Date().toISOString(),
      model: ai.model
    };
    /* 同时登记用户输入的候选键与模型归一后的城市名，
       让「佛山」「佛山市」这类写法都能命中同一条结果；内置城市不覆盖 */
    const aiKey = normalizeCityName(ai.city);
    const keys = probeKeys.slice();
    if (aiKey && keys.indexOf(aiKey) < 0) keys.push(aiKey);
    const map = await readCache();
    keys.forEach((key) => {
      if (db.cityMap[key] === undefined) {
        db.cityMap[key] = ai.lon;
        /* 后续命中走本地分支；统一标注「AI 查询」，与首次查询保持同一文案 */
        db.cityLonMeta[key] = { source: "AI 查询", at: entry.at };
      }
      map[key] = entry;
    });
    await writeCache(map);

    return { lon: ai.lon, minutes: toMinutes(ai.lon), source: "AI 查询", cached: false };
  })()
    .catch((error) => {
      console.warn("[city-lon] 经度查询异常", error);
      return null;
    })
    .finally(() => {
      inflight.delete(cacheKey);
    });

  inflight.set(cacheKey, task);
  return task;
}
