/* 纯展示层规则：只做文案与状态映射，不参与字池、组名、评审等付费计算。
   前端只允许引用本文件；规则引擎 engine.js 只在服务端使用。 */
import { DB } from "./db.js";

export const ELEMENTS = ["木", "火", "土", "金", "水"];
export const EL_COLOR = {
  木: "#5f7d54",
  火: "#b4543d",
  土: "#a8863f",
  金: "#8b8f99",
  水: "#4a6f96"
};

/* 显性度档位：界面只允许出现「藏 / 半藏 / 直白」，分数不对外展示 */
export function promBand(prom) {
  if (typeof prom !== "number" || isNaN(prom)) return "藏";
  if (prom <= 40) return "藏";
  if (prom <= 70) return "半藏";
  return "直白";
}

/* 红线词过滤：命中即改写，返回改写结果与命中词，供页面决定是否提示 */
export function redlineFilter(text) {
  let out = String(text == null ? "" : text);
  const hits = [];
  (DB.redlineRules || []).forEach(function (rule) {
    if (out.indexOf(rule[0]) >= 0) {
      hits.push(rule[0]);
      out = out.split(rule[0]).join(rule[1]);
    }
  });
  return { text: out, hits: hits };
}

/* 行政区后缀，按长度从长到短排列，剥离时先匹配长后缀 */
const CITY_SUFFIXES = ["特别行政区", "自治区", "自治州", "自治县", "地区", "省", "市", "盟", "县", "区"];

/* 地名归一：去空白、去「中国」前缀并转小写，
   让「广州市」「广东省广州市」「GuangZhou」尽量落到同一个查询键 */
export function normalizeCityName(raw) {
  return String(raw == null ? "" : raw)
    .replace(/[\s\u3000]/g, "")
    .replace(/^中国/, "")
    .toLowerCase();
}

/* 地名候选键：从精确到宽松，兼容「广东省广州市」「佛山市」这类带行政级的输入。
   只做字符串裁剪，不做拼音或模糊匹配，避免把不同城市误判成同一个 */
export function cityCandidates(raw) {
  const base = normalizeCityName(raw);
  if (!base) return [];
  const out = [];
  const push = function (value) {
    if (value && value.length >= 2 && out.indexOf(value) < 0) out.push(value);
  };
  push(base);
  /* 「广东省广州市」先剥掉省级前缀，再继续剥市级后缀 */
  const provinceSplit = base.match(/^(.{2,8}?(?:省|自治区|特别行政区))(.+)$/);
  let rest = provinceSplit ? provinceSplit[2] : base;
  for (let i = 0; i < 2; i += 1) {
    const suffix = CITY_SUFFIXES.find(function (item) {
      return rest.length > item.length + 1 && rest.endsWith(item);
    });
    if (!suffix) break;
    rest = rest.slice(0, -suffix.length);
    push(rest);
  }
  return out;
}

/* 在本地城市表里找命中的键；找不到返回空串，交给服务端做 AI 查询 */
export function findCityKey(city) {
  const list = cityCandidates(city);
  for (let i = 0; i < list.length; i += 1) {
    if (DB.cityMap[list[i]] !== undefined) return list[i];
  }
  return "";
}

/* 均时差：真太阳时与地方平太阳时的差，按一年中的第几天近似计算（误差约 ±1 分钟）。
   2 月中旬约 -14 分钟、11 月初约 +16 分钟，足以把出生时间推过时辰边界，必须计入。
   没有合法日期时返回 0，退化为仅经度时差 */
export function equationOfTime(dateStr, hour, minute) {
  const matched = String(dateStr == null ? "" : dateStr).trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (!matched) return 0;
  const y = Number(matched[1]), m = Number(matched[2]), d = Number(matched[3]);
  if (!y || m < 1 || m > 12 || d < 1 || d > 31) return 0;
  const dayIndex = Math.floor((Date.UTC(y, m - 1, d) - Date.UTC(y, 0, 1)) / 86400000) + 1;
  const h = typeof hour === "number" && isFinite(hour) ? hour : 12;
  const mi = typeof minute === "number" && isFinite(minute) ? minute : 0;
  /* 用带时刻的连续日序，保证跨日边界也连续 */
  const t = dayIndex + (h * 60 + mi) / 1440;
  const b = (2 * Math.PI * (t - 81)) / 364;
  return 9.87 * Math.sin(2 * b) - 7.53 * Math.cos(b) - 1.5 * Math.sin(b);
}

/* 真太阳时校正 = 经度时差 (lon-120)*4 + 均时差
   noCorrect 为真时尊重用户「本次不校正」的选择，不再回退到城市经度库
   DB.cityLonMeta 记录经度来源（内置库 / AI 查询缓存），决定界面上的来源文案
   birth 传入 { date, time, precision }，用于计算均时差；缺省时均时差按 0 处理 */
export function solarCorrection(city, manualLon, noCorrect, birth) {
  if (noCorrect) {
    return { lon: null, minutes: 0, lonMinutes: 0, eotMinutes: 0, source: "用户选择不校正", skipped: true };
  }
  const emptyLon =
    manualLon === "" ||
    manualLon === null ||
    manualLon === undefined ||
    (typeof manualLon === "string" && manualLon.trim() === "");
  let lon = typeof manualLon === "number" ? manualLon : Number(manualLon);
  let source = "手动经度";
  if (emptyLon || isNaN(lon)) {
    const key = findCityKey(city);
    lon = key ? DB.cityMap[key] : undefined;
    const meta = key && DB.cityLonMeta ? DB.cityLonMeta[key] : null;
    source = lon === undefined ? "默认 120°E（未校正）" : (meta && meta.source) || "城市经度库";
  }
  if (typeof lon !== "number" || isNaN(lon)) {
    return { lon: 120, minutes: 0, lonMinutes: 0, eotMinutes: 0, source: "默认 120°E（未校正）", skipped: true };
  }
  /* 精度 A 用真实时间，其余精度统一按正午取值；日期缺失时均时差退化为 0 */
  let hour = 12, minute = 0;
  if (birth && birth.precision === "A" && birth.time) {
    const t = String(birth.time).split(":").map(Number);
    if (t.length === 2 && isFinite(t[0]) && isFinite(t[1])) {
      hour = t[0];
      minute = t[1];
    }
  }
  const eot = birth && birth.date ? equationOfTime(birth.date, hour, minute) : 0;
  const lonMinutes = (lon - 120) * 4;
  return {
    lon: lon,
    minutes: Math.round(lonMinutes + eot),
    lonMinutes: Math.round(lonMinutes),
    eotMinutes: Math.round(eot),
    source: eot === 0 ? source : source + " + 均时差",
    skipped: false
  };
}

/* 依据父母期待关键词推荐气质原型（只推荐，不自动选定） */
export function suggestTones(notes) {
  const text = notes || "";
  const rules = [
    { id: "pingshi", words: ["藏", "低调", "平实", "朴素", "不张扬", "真诚"] },
    { id: "shulang", words: ["清", "自然", "疏朗", "飘逸", "轻", "风"] },
    { id: "houzhong", words: ["厚重", "稳", "结实", "沉", "大气稳"] },
    { id: "wenrun", words: ["温", "柔", "暖", "含蓄", "润"] },
    { id: "mingkuai", words: ["干脆", "利落", "明快", "爽", "响亮"] },
    { id: "liaokuo", words: ["辽阔", "大气", "开阔", "远", "天地"] }
  ];
  const hits = [];
  rules.forEach(function (r) {
    if (r.words.some(function (w) { return text.indexOf(w) >= 0; })) hits.push(r.id);
  });
  return hits;
}

/* 模板中文名 */
export function templateName(t) {
  return { scene: "姓氏入景", verb: "动宾结构", pair: "并列意象", func: "虚词衔接", single: "单字名" }[t] || t;
}
