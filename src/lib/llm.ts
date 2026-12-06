import { repository } from "./repositories";
import type { AiCharEntry, NameTone, ReportNarrative } from "./types";
import { redlineFilter } from "./engine/display.js";
import { DB } from "./engine/db.js";

/* ==========================================================
   大模型增强层
   - 走 OpenAI 兼容协议，后台可配置 baseUrl / model / apiKey
   - 任何失败都不抛错：返回 null，由调用方继续使用本地字库结果
   - 输出统一清洗：长度截断 + 违规词直接丢弃，避免命理类表述进入产品
   ========================================================== */

const SETTINGS_KEY = "llm";

export interface LlmFeatures {
  /* 排盘快照解读（生成快照后自动触发，结果按签名缓存复用） */
  snapshotInsight: boolean;
  /* 候选名补充解读 */
  candidateInsight: boolean;
  /* 盲评补充意见 */
  reviewNote: boolean;
  /* 报告结论叙述 */
  reportNarrative: boolean;
  /* 筛字环节的 AI 荐字 */
  charRecommend: boolean;
  /* 第二步的 AI 起名方向推荐 */
  toneRecommend: boolean;
  /* 组名环节由模型给出候选名，本地只做硬校验与缺口兜底 */
  nameCompose: boolean;
  /* 出生地经度查询：本地城市表未收录时向模型查询，结果写入持久缓存 */
  cityLookup: boolean;
}

export interface LlmLastTest {
  ok: boolean;
  at: string;
  latencyMs: number;
  message: string;
  model: string;
}

export interface LlmSettings {
  enabled: boolean;
  baseUrl: string;
  model: string;
  apiKey: string;
  temperature: number;
  timeoutMs: number;
  maxTokens: number;
  features: LlmFeatures;
  lastTest: LlmLastTest | null;
}

export const LLM_DEFAULTS: LlmSettings = {
  enabled: false,
  baseUrl: "https://api.deepseek.com/v1",
  model: "deepseek-chat",
  apiKey: "",
  temperature: 0.6,
  /* 推理型模型（如 deepseek-v4 系列）会先消耗大量 reasoning token：
     2K 上限常被思考占满，导致 content 为空；这里默认给到 4K 并放宽超时 */
  timeoutMs: 30000,
  maxTokens: 4096,
  features: { snapshotInsight: true, candidateInsight: true, reviewNote: true, reportNarrative: true, charRecommend: true, toneRecommend: true, nameCompose: true, cityLookup: true },
  lastTest: null
};

/* 数字配置统一夹紧，避免后台误填导致请求挂死或 token 超限 */
function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = typeof value === "number" ? value : Number.parseFloat(String(value ?? ""));
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(Math.max(parsed, min), max);
}

/* 合并默认值并做边界收敛；后台与运行期共用同一套规则 */
export function normalizeLlmSettings(raw: Partial<LlmSettings> | null | undefined): LlmSettings {
  const source = raw || {};
  const features = { ...LLM_DEFAULTS.features, ...(source.features || {}) };
  const lastTest =
    source.lastTest && typeof source.lastTest === "object"
      ? {
          ok: !!source.lastTest.ok,
          at: String(source.lastTest.at || ""),
          latencyMs: clampNumber(source.lastTest.latencyMs, 0, 0, 600000),
          message: String(source.lastTest.message || ""),
          model: String(source.lastTest.model || "")
        }
      : null;
  return {
    enabled: !!source.enabled,
    baseUrl: String(source.baseUrl || LLM_DEFAULTS.baseUrl).trim(),
    model: String(source.model || LLM_DEFAULTS.model).trim(),
    apiKey: typeof source.apiKey === "string" ? source.apiKey.trim() : "",
    temperature: clampNumber(source.temperature, LLM_DEFAULTS.temperature, 0, 2),
    timeoutMs: Math.round(clampNumber(source.timeoutMs, LLM_DEFAULTS.timeoutMs, 3000, 30000)),
    maxTokens: Math.round(clampNumber(source.maxTokens, LLM_DEFAULTS.maxTokens, 256, 4096)),
    features,
    lastTest
  };
}

/* 连通性测试单独存一个键：避免测试动作写出一份不完整的配置，
   覆盖掉纯环境变量部署时的 enabled / baseUrl 兜底 */
const LAST_TEST_KEY = "llm_last_test";

interface StoredLlmSettings {
  settings: LlmSettings;
  /* 是否已有后台保存的配置；没有时才允许环境变量接管 baseUrl / model / enabled */
  stored: boolean;
}

/* 只读数据库中的配置，不掺环境变量；后台保存时基于这一份，避免把环境变量密钥回写进库 */
async function readStoredLlmSettings(): Promise<StoredLlmSettings> {
  try {
    const raw = await repository.getSetting(SETTINGS_KEY);
    const settings = normalizeLlmSettings(raw ? (JSON.parse(raw) as Partial<LlmSettings>) : null);
    const lastTestRaw = await repository.getSetting(LAST_TEST_KEY);
    if (lastTestRaw) {
      try {
        settings.lastTest = normalizeLlmSettings({
          lastTest: JSON.parse(lastTestRaw) as LlmLastTest
        }).lastTest;
      } catch {
        settings.lastTest = null;
      }
    }
    return { settings, stored: !!raw };
  } catch (error) {
    console.warn("[llm] 读取配置失败，使用默认值", error);
    return { settings: { ...LLM_DEFAULTS }, stored: false };
  }
}

/* 运行期配置：数据库优先，缺项由环境变量兜底，方便容器化部署。
   一旦后台保存过配置，就完全以数据库为准，避免环境变量把后台关闭的开关重新打开 */
export async function loadLlmSettings(): Promise<LlmSettings> {
  const { settings, stored } = await readStoredLlmSettings();
  if (!settings.apiKey) settings.apiKey = (process.env.LLM_API_KEY || "").trim();
  if (!stored) {
    if (process.env.LLM_BASE_URL) settings.baseUrl = process.env.LLM_BASE_URL.trim();
    if (process.env.LLM_MODEL) settings.model = process.env.LLM_MODEL.trim();
    if (process.env.LLM_ENABLED === "true") settings.enabled = true;
    /* 超时与 token 上限允许用环境变量微调；越界值由 normalizeLlmSettings 夹紧 */
    if (process.env.LLM_TIMEOUT_MS) settings.timeoutMs = Number(process.env.LLM_TIMEOUT_MS);
    if (process.env.LLM_MAX_TOKENS) settings.maxTokens = Number(process.env.LLM_MAX_TOKENS);
  }
  return normalizeLlmSettings(settings);
}

/* 保存配置：apiKey 为空且未显式清除时保留原值，避免掩码回显把密钥清掉 */
export async function saveLlmSettings(
  patch: Partial<Omit<LlmSettings, "features">> & {
    features?: Partial<LlmFeatures>;
    clearApiKey?: boolean;
  }
): Promise<LlmSettings> {
  const { settings: current } = await readStoredLlmSettings();
  const next = normalizeLlmSettings({
    ...current,
    ...patch,
    features: { ...current.features, ...(patch.features || {}) }
  });
  if (patch.clearApiKey) next.apiKey = "";
  else if (!patch.apiKey) next.apiKey = current.apiKey;
  /* lastTest 走独立键，主配置只保留真正需要的字段 */
  await repository.putSetting(SETTINGS_KEY, JSON.stringify({ ...next, lastTest: null }));
  return next;
}

/* 记录最近一次连通性测试结果，不触碰主配置 */
async function saveLastTest(lastTest: LlmLastTest): Promise<void> {
  await repository.putSetting(LAST_TEST_KEY, JSON.stringify(lastTest));
}

/* 后台回显：密钥只给掩码，前端永远拿不到完整 apiKey */
export function publicLlmSettings(settings: LlmSettings) {
  const key = settings.apiKey;
  const apiKeyMasked = key
    ? key.length <= 8
      ? "****"
      : `${key.slice(0, 3)}****${key.slice(-4)}`
    : "";
  return {
    ...settings,
    apiKey: "",
    apiKeyMasked,
    hasApiKey: !!key,
    ready: settings.enabled && !!key && !!settings.baseUrl && !!settings.model
  };
}

/* 拼接 OpenAI 兼容地址：同时兼容带 /v1 与不带 /v1 的 baseUrl */
function chatCompletionsUrl(baseUrl: string): string {
  const base = baseUrl.replace(/\/+$/, "");
  return base.endsWith("/chat/completions") ? base : `${base}/chat/completions`;
}

/* 从模型返回里提取 JSON：兼容纯 JSON、代码块包裹与前后夹杂说明文字 */
function parseJsonLoose(text: string): unknown {
  const cleaned = text.trim();
  const candidates: string[] = [cleaned];
  const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) candidates.push(fenced[1].trim());

  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate);
    } catch {
      // 继续尝试裁剪首尾括号
    }
  }

  const start = cleaned.search(/[[{]/);
  const end = Math.max(cleaned.lastIndexOf("}"), cleaned.lastIndexOf("]"));
  if (start >= 0 && end > start) {
    try {
      return JSON.parse(cleaned.slice(start, end + 1));
    } catch {
      return null;
    }
  }
  return null;
}

/* 违规表述直接丢弃整段文本：宁可少一段解读，也不让命理类话术进入报告 */
const BANNED_COPY = /(算命|命理|风水|吉凶|转运|改运|旺财|克夫|克妻|玄学)/;

function cleanText(value: unknown, maxLength: number): string {
  if (typeof value !== "string") return "";
  const text = value.replace(/\s+/g, " ").trim();
  if (!text || BANNED_COPY.test(text)) return "";
  return text.length > maxLength ? `${text.slice(0, maxLength).trim()}…` : text;
}

interface LlmMessage {
  role: "system" | "user";
  content: string;
}

interface LlmOk {
  ok: true;
  data: unknown;
  model: string;
  latencyMs: number;
}

interface LlmFail {
  ok: false;
  error: string;
  latencyMs: number;
}

/* 统一请求入口：带超时、错误归类与 JSON 解析；永远不抛异常 */
async function requestLlmJson(
  settings: LlmSettings,
  messages: LlmMessage[],
  options?: { maxTokens?: number; temperature?: number; timeoutMs?: number }
): Promise<LlmOk | LlmFail> {
  const startedAt = Date.now();
  /* 组名属长输出任务，允许放宽到 90s；其余调用仍受后台配置的超时上限约束 */
  const timeoutMs = Math.min(options?.timeoutMs ?? settings.timeoutMs, 90000);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(chatCompletionsUrl(settings.baseUrl), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${settings.apiKey}`
      },
      body: JSON.stringify({
        model: settings.model,
        messages,
        temperature: options?.temperature ?? settings.temperature,
        max_tokens: options?.maxTokens ?? settings.maxTokens,
        stream: false
      }),
      signal: controller.signal
    });

    const raw = await response.text();
    const latencyMs = Date.now() - startedAt;
    if (!response.ok) {
      return {
        ok: false,
        error: `HTTP ${response.status}：${raw.slice(0, 180)}`,
        latencyMs
      };
    }

    let payload: any;
    try {
      payload = JSON.parse(raw);
    } catch {
      return { ok: false, error: "模型返回不是合法 JSON 报文", latencyMs };
    }
    const content = payload?.choices?.[0]?.message?.content;
    if (typeof content !== "string" || !content.trim()) {
      return { ok: false, error: "模型返回内容为空", latencyMs };
    }
    const data = parseJsonLoose(content);
    if (data === null) {
      return { ok: false, error: "模型返回内容无法解析为 JSON", latencyMs };
    }
    return { ok: true, data, model: String(payload.model || settings.model), latencyMs };
  } catch (error) {
    const latencyMs = Date.now() - startedAt;
    const aborted = error instanceof Error && error.name === "AbortError";
    return {
      ok: false,
      error: aborted ? `请求超时（${timeoutMs}ms）` : String((error as Error)?.message || error),
      latencyMs
    };
  } finally {
    clearTimeout(timer);
  }
}

/* 模型返回的 items 可能是数组或包在对象里，统一取出 */
function readItems(data: unknown): any[] {
  if (Array.isArray(data)) return data;
  if (data && typeof data === "object") {
    const record = data as Record<string, unknown>;
    for (const key of ["items", "data", "results", "candidates", "names", "chars", "tones"]) {
      if (Array.isArray(record[key])) return record[key] as any[];
    }
  }
  return [];
}

/* ---------------- 排盘快照解读 ---------------- */

export interface SnapshotInsightInput {
  precision: string;
  precisionLabel: string;
  dayElement: string;
  strengthLabel: string;
  strengthBasis: string[];
  /* 只发送四柱各自的五行属性，不发送干支与原始出生时间 */
  pillarElements: Array<{ k: string; el: string }>;
  wuxing: Record<string, number>;
  schools: Array<{ name: string; elements: string[]; reason: string }>;
  consensus: boolean;
  voteSummary: string;
  directions: Array<{ label: string; elements: string[]; why: string }>;
  reportNote: string;
}

export interface SnapshotInsightResult {
  text: string;
  model: string;
  generatedAt: string;
}

/* 排盘解读只解释结构与取用，不改写任何排盘结论；失败返回 null，页面保持「未生成」 */
export async function generateSnapshotInsight(
  settings: LlmSettings,
  payload: SnapshotInsightInput
): Promise<SnapshotInsightResult | null> {
  if (!settings.enabled || !settings.features.snapshotInsight) return null;
  if (!settings.apiKey || !settings.baseUrl) return null;

  const system = [
    "你是中文姓名文化编辑，为普通家庭解读一张姓名排盘快照。只输出 JSON，不要 Markdown。",
    "输入是固定简化规则算出的客观字段：四柱各自的五行属性、日主五行、强弱判定、五行计数、三派取用与方向票型。",
    "硬性要求：",
    "1. 用 180-260 个汉字，3 句话左右：先说整体结构，再说取用方向，最后说明它对选字与读音的实际影响。",
    "2. 只做结构与文化说明；禁止算命、风水、吉凶、转运、旺财、克夫克妻等表述，不预测人生、不评价好坏。",
    "3. 必须点明这是固定简化规则的结果，仅作取名参考。",
    "4. 只能使用输入中的信息，不编造四柱、方位或典籍。",
    "5. 语气平实具体，避免空话与夸张。",
    '输出格式：{"text":"解读正文"}'
  ].join("\n");

  const result = await requestLlmJson(
    settings,
    [
      { role: "system", content: system },
      { role: "user", content: JSON.stringify(payload) }
    ],
    /* 推理型模型会先消耗大量 reasoning token，沿用配置里的 4K 上限，
       不要在这里压到 1K，否则正文会被思考耗尽而返回空 */
    { temperature: 0.4 }
  );
  if (!result.ok) {
    console.warn("[llm] 排盘解读调用失败", result.error);
    return null;
  }

  const data = result.data as Record<string, unknown> | null;
  const text = cleanText(data && typeof data === "object" ? data.text : "", 460);
  if (!text) {
    console.warn("[llm] 排盘解读未产出可用内容");
    return null;
  }
  return {
    text,
    model: result.model || settings.model,
    generatedAt: new Date().toISOString()
  };
}

/* ---------------- 候选名补充解读 ---------------- */

export interface CandidateInsightInput {
  name: string;
  template: string;
  meaning: string;
  source: string;
  pattern: string;
}

export interface CandidateEnrichment {
  model: string;
  generatedAt: string;
  insights: Record<string, string>;
}

/* 单次请求最多覆盖的候选数：候选越多输出 token 越多、耗时线性上涨，
   分批并行可把总耗时压到单批水平，也降低单次请求超时的概率 */
const CANDIDATE_BATCH_SIZE = 6;

/* 把候选切成若干批，避免一次请求塞入全部候选导致超时 */
function chunkCandidates(candidates: CandidateInsightInput[]): CandidateInsightInput[][] {
  const batches: CandidateInsightInput[][] = [];
  for (let index = 0; index < candidates.length; index += CANDIDATE_BATCH_SIZE) {
    batches.push(candidates.slice(index, index + CANDIDATE_BATCH_SIZE));
  }
  return batches;
}

/* 分批请求候选解读并合并结果；全部失败时返回 null，候选仍保留字库原生的字义与出处 */
export async function enrichCandidateInsights(
  settings: LlmSettings,
  payload: {
    surname: string;
    toneName: string;
    elements: string[];
    candidates: CandidateInsightInput[];
  }
): Promise<CandidateEnrichment | null> {
  if (!settings.enabled || !settings.features.candidateInsight) return null;
  if (!settings.apiKey || !settings.baseUrl || !payload.candidates.length) return null;

  const system = [
    "你是中文姓名文化编辑，服务对象是普通家庭。只输出 JSON，不要 Markdown。",
    "硬性要求：",
    "1. 只做字义、语感、出处与使用场景的文化解读，禁止出现命理、算命、风水、吉凶、转运、旺财、克夫克妻等表述。",
    "2. 不得编造典籍出处，只能引用输入中的 source；没有出处时写“字库释义”。",
    "3. 不评价好坏、不做排名、不预测人生。",
    "4. 每条 insight 控制 40-70 个汉字、2 句话，必须具体到字，不要空话。",
    '输出格式：{"items":[{"name":"姓名","insight":"解读"}]}'
  ].join("\n");

  const batches = chunkCandidates(payload.candidates);
  const results = await Promise.all(
    batches.map((batch) =>
      requestLlmJson(settings, [
        { role: "system", content: system },
        {
          role: "user",
          content: JSON.stringify({
            surname: payload.surname,
            tone: payload.toneName,
            elements: payload.elements,
            candidates: batch.map((item) => ({
              name: item.name,
              template: item.template,
              meaning: item.meaning,
              source: item.source || "字库释义",
              pattern: item.pattern
            }))
          })
        }
      ])
    )
  );

  const allowed = new Set(payload.candidates.map((item) => item.name));
  const insights: Record<string, string> = {};
  let model = "";

  results.forEach((result) => {
    if (!result.ok) {
      console.warn("[llm] 候选解读调用失败，该批回退本地字库", result.error);
      return;
    }
    if (!model) model = result.model;
    readItems(result.data).forEach((item) => {
      const name = typeof item?.name === "string" ? item.name.trim() : "";
      if (!allowed.has(name)) return;
      const insight = cleanText(item?.insight, 120);
      if (insight) insights[name] = insight;
    });
  });

  /* 只要有一批成功就保留这批解读，其余候选继续用字库原生字段 */
  if (!Object.keys(insights).length) {
    console.warn("[llm] 候选解读未产出可用内容，回退本地字库");
    return null;
  }
  return { model: model || settings.model, generatedAt: new Date().toISOString(), insights };
}

/* ---------------- AI 组名 ---------------- */

export interface ComposeCandidatesInput {
  surname: string;
  surnamePinyin?: string;
  toneName: string;
  toneTags?: string[];
  elements: string[];
  /* 父母期待：参与组名时的取舍，与荐字使用同一份文本 */
  expectation?: string;
  /* 用户在筛字页勾选的字：模型组名时必须至少命中一个 */
  selected: string[];
  /* 允许使用的字：已选字 + AI 荐字 + 方向合格字，模型不得越界 */
  allowedChars: Array<{ c: string; py: string; meaning: string }>;
  /* 各结构目标数量，模型按此分配，避免整批都是同一结构 */
  quotas: Record<string, number>;
  /* 已淘汰与历轮出现过的名字，模型需要避开 */
  avoidNames: string[];
}

export interface ComposedCandidate {
  name: string;
  /* 结构标记，由本地复核后采用；不在词表内时按字数归入 pair / single */
  structure: string;
  /* 为什么这个组合成立：字义搭配、声调与气质的对应 */
  insight: string;
}

export interface ComposedCandidates {
  model: string;
  generatedAt: string;
  names: ComposedCandidate[];
}

const COMPOSE_STRUCTURES = ["scene", "verb", "pair", "func", "single"];

/* AI 组名：模型在给定字集内直接给出候选名与成立理由；
   模型只负责「怎么组」，平仄、谐音、黑名单、配额与重名仍由本地引擎复核 */
export async function composeCandidateNames(
  settings: LlmSettings,
  payload: ComposeCandidatesInput
): Promise<ComposedCandidates | null> {
  if (!settings.enabled || !settings.features.nameCompose) return null;
  if (!settings.apiKey || !settings.baseUrl || !payload.allowedChars.length) return null;

  const total = Math.min(
    Object.values(payload.quotas).reduce((sum, value) => sum + (Number(value) || 0), 0),
    16
  );
  if (total < 3) return null;
  /* 单次只让模型组 6 个：实测 8 个时 reasoning 会逼近 6K token 上限，
     一旦被思考占满就返回空内容；6 个稳定在 4K 左右，剩余配额交给本地模板兜底 */
  const requested = Math.min(total, 6);

  const system = [
    "你是中文姓名文化编辑，为普通家庭直接组出候选姓名。只输出 JSON，不要 Markdown，不要解释。",
    "硬性要求：",
    "1. 姓名字段必须包含姓氏并以其开头；双字名的后两字、单字名的后一字，必须全部从 allowedChars 这个字串里取，禁止自造字或使用字串外的字。",
    "2. 每个候选名必须至少包含一个 selected 中的字；单字名的那个字必须在 selected 中。",
    "3. 按 quotas 的优先级分配结构：scene（姓氏入景，仅当姓氏有入景词条时使用）、verb（动宾）、pair（并列意象）、func（虚词衔接）为双字名，single 为单字名；总数不超过 " + requested + " 个。",
    "4. 不得使用 avoidNames 中的姓名，候选之间不得重复。",
    "5. 避免三字同调、全平或全仄、与姓氏声母或韵母连读拗口、负面谐音与常见外号。",
    "6. 禁止出现命理、算命、风水、吉凶、转运、旺财、克夫克妻等表述；不得编造典籍出处。",
    "7. insight 写 12-20 个汉字，具体到字：说明字义如何搭配、读音为什么顺，不评价好坏。",
    '输出格式：{"names":[{"name":"叶知白","structure":"pair","insight":"知取见识、白取澄明，仄平收尾干脆。"}]}'
  ].join("\n");

  const result = await requestLlmJson(
    settings,
    [
      { role: "system", content: system },
      {
        role: "user",
        content: JSON.stringify({
          surname: payload.surname,
          surnamePinyin: payload.surnamePinyin || "",
          tone: payload.toneName,
          toneTags: payload.toneTags || [],
          elements: payload.elements,
          parentsExpectation: payload.expectation || "",
          selected: payload.selected,
          /* 字表用紧凑字串传递：对象形式会让模型忽略边界，改用越界字 */
          allowedChars: payload.allowedChars.map((item) => item.c).join(""),
          selectedDetail: payload.allowedChars
            .filter((item) => payload.selected.includes(item.c))
            .map((item) => `${item.c}(${item.py}，${item.meaning})`),
          quotas: payload.quotas,
          avoidNames: payload.avoidNames.slice(0, 40)
        })
      }
    ],
    /* 推理模型会把上限全部用于思考（实测 6 个候选的 reasoning 在 4.6K-7.2K 间波动），
       预算不足时会返回空内容，这里放宽到 16384，超时同步放到 90s */
    { maxTokens: Math.max(settings.maxTokens, 16384), temperature: 0.7, timeoutMs: 90000 }
  );
  if (!result.ok) {
    console.warn("[llm] AI 组名调用失败，回退本地组名", result.error);
    return null;
  }

  const selectedSet = new Set(payload.selected);
  const avoid = new Set(payload.avoidNames);
  const seen = new Set<string>();
  const names: ComposedCandidate[] = [];

  for (const item of readItems(result.data)) {
    if (names.length >= requested) break;
    const name = typeof item?.name === "string" ? String(item.name).trim() : "";
    if (!name.startsWith(payload.surname)) continue;
    const given = name.slice(payload.surname.length).split("");
    if (given.length < 1 || given.length > 2) continue;
    /* 用字是否在字库、是否属于本方向合格字，交给本地引擎统一复核；
       这里只保证结构合法且命中已选字，避免模型偶发越界就整批作废 */
    if (!given.some((c) => selectedSet.has(c))) continue;
    if (seen.has(name) || avoid.has(name)) continue;

    const rawStructure = String(item?.structure || "").trim().toLowerCase();
    names.push({
      name,
      structure: COMPOSE_STRUCTURES.includes(rawStructure) ? rawStructure : "",
      insight: cleanText(redlineFilter(item?.insight).text, 90)
    });
    seen.add(name);
  }

  /* 有效候选过少说明输出质量不足：整批回退本地组名，避免页面只剩零星几条 */
  if (names.length < 3) {
    console.warn("[llm] AI 组名产出不足，回退本地组名");
    return null;
  }
  return { model: result.model || settings.model, generatedAt: new Date().toISOString(), names };
}

/* ---------------- AI 荐字 ---------------- */

export interface CharRecommendInput {
  surname: string;
  surnamePinyin?: string;
  toneName: string;
  toneTags?: string[];
  elements: string[];
  /* 父母期待：家长希望名字给人的感觉，参与筛字与荐字理由 */
  expectation?: string;
  /* 当前气质的寓意显性度上限，荐字的 prom 不得超过它 */
  promLimit: number;
  count?: number;
  /* 本地初筛后的可用字提示：优先在其中挑选，保证推荐能参与组名 */
  libraryHints?: string[];
  /* 本地字库：命中时直接采用字库的权威字段，未命中则按 AI 元数据收录 */
  library: Record<string, any>;
}

export interface CharRecommendation {
  model: string;
  generatedAt: string;
  chars: AiCharEntry[];
}

/* 拼音首字母表：先匹配双字母声母，避免 zh/ch/sh 被拆成单字母 */
const PINYIN_INITIALS = ["zh", "ch", "sh", "b", "p", "m", "f", "d", "t", "n", "l", "g", "k", "h", "j", "q", "x", "r", "z", "c", "s"];
const PINYIN_PATTERN = /^[a-zA-Zāáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜüńňǹḿ]+$/;

/* 拼音转基础音节并读出调号：用 Unicode 分解，避免手写声调映射表漏字 */
function readPinyin(py: string): { base: string; tone: number } {
  let tone = 0;
  let base = "";
  for (const ch of py.normalize("NFD")) {
    const code = ch.codePointAt(0) || 0;
    if (code >= 0x0300 && code <= 0x036f) {
      if (code === 0x0304) tone = 1;
      else if (code === 0x0301) tone = 2;
      else if (code === 0x030c) tone = 3;
      else if (code === 0x0300) tone = 4;
      continue;
    }
    base += ch;
  }
  return { base: base.toLowerCase(), tone };
}

/* 拆声母与韵母：只用于声韵冲突软校验，允许近似结果 */
function splitPinyin(base: string): { initial: string; final: string } {
  for (const initial of PINYIN_INITIALS) {
    if (base.startsWith(initial)) return { initial, final: base.slice(initial.length) };
  }
  return { initial: "", final: base };
}

/* 显性度既接受数字也接受档位词，最终夹紧到当前气质上限内，避免被硬校验整批淘汰 */
function readProminence(value: unknown, promLimit: number): number {
  let prom: number;
  if (typeof value === "number" && Number.isFinite(value)) {
    prom = value;
  } else {
    const text = String(value ?? "").trim();
    if (text.includes("直白")) prom = 82;
    else if (text.includes("半藏")) prom = 58;
    else if (text.includes("藏")) prom = 28;
    else prom = 50;
  }
  return Math.round(Math.min(Math.max(prom, 0), promLimit));
}

/* AI 荐字：让模型按姓氏、气质与取用五行给出候选字；字库内字采用字库字段，
   字库外字保留 AI 补充的拼音、笔画、释义与出处，由下游以「AI 荐字」标注 */
export async function recommendNameChars(
  settings: LlmSettings,
  payload: CharRecommendInput
): Promise<CharRecommendation | null> {
  if (!settings.enabled || !settings.features.charRecommend) return null;
  if (!settings.apiKey || !settings.baseUrl) return null;

  /* 上限对齐筛字页名额（16）：AI 荐字直接补齐全部名额，不再依赖字库补用 */
  const count = Math.min(Math.max(payload.count || 8, 4), 16);
  const system = [
    "你是中文姓名文化编辑，为普通家庭推荐可做名字的单字。只输出 JSON，不要 Markdown。",
    "硬性要求：",
    "1. 只推荐规范汉字，避免生僻字、异体字与多音难辨字；不做命理、算命、风水、吉凶、转运、旺财、克夫克妻等判断。",
    "2. 每项给出：c（单字）、py（必须带声调符号，如 qīng）、strokes（笔画数）、el（五行之一：木火土金水）、prom（藏/半藏/直白）、meaning（15-30 字释义）、source（出处；没有明确典籍时写“现代汉语常用义”，不得编造）、reason（8-20 字，说明为何适合该姓与该气质；有期待时优先说明如何回应期待）。",
    `3. 寓意显性度 prom 不得超过当前气质上限（${payload.promLimit}/100），宁藏不露。`,
    "4. 尽量输出 count 个互不重复的字，不要用同一个字凑数；避免与姓氏同音、同声母或同韵母连读拗口的字，字与字之间避免重复推荐。",
    "5. 用户会给出 hints（本地已通过气质、结构、笔画初筛的字）。hints 只是参考，优先考虑其中合适的字；如果 hints 之外确实有更贴切的字，可以直接给出，不要求全部来自 hints（字库外的字会由系统单独标注）。",
    "6. 字库外字要像 hints 里的字一样给出完整字段，不要因为是字库外字就省略拼音或释义。",
    "7. 如果 parentsExpectation 不为空，它是家长对名字气质与寓意的具体期待，必须参与筛字：优先挑选能承载该期待的字，主动排除与该期待相悖的字；reason 要写出这个字如何回应期待。若期待与当前气质、显性度上限或姓氏声韵冲突，以气质与字库约束优先，并在 reason 中体现取舍，不得为了迎合期待而违反前述硬性要求。",
    '输出格式：{"chars":[{"c":"清","py":"qīng","strokes":11,"el":"水","prom":"藏","meaning":"清澈，喻纯净","source":"《楚辞·渔父》","reason":"清而不冷，与水行相合"}]}'
  ].join("\n");

  const result = await requestLlmJson(
    settings,
    [
      { role: "system", content: system },
      {
        role: "user",
        content: JSON.stringify({
          surname: payload.surname,
          surnamePinyin: payload.surnamePinyin || "",
          tone: payload.toneName,
          toneTags: payload.toneTags || [],
          elements: payload.elements,
          parentsExpectation: payload.expectation || "",
          hints: payload.libraryHints || [],
          count
        })
      }
    ],
    /* 荐字要输出最多 16 个字的完整 JSON，推理型模型会把大量 token 花在思考上；
       上限提到 8192 并放宽到 60s，尽量一次拿全。
       若模型仍返回空内容，requestLlmJson 判失败，recommendNameChars 返回 null，
       由 pools 路由回退本地字库推荐 —— 这正是「拿不到就走本地」的兜底路径 */
    {
      maxTokens: Math.max(settings.maxTokens, 8192),
      temperature: 0.6,
      timeoutMs: Math.max(settings.timeoutMs, 60000)
    }
  );
  if (!result.ok) {
    console.warn("[llm] AI 荐字调用失败，回退本地推荐", result.error);
    return null;
  }

  const seen = new Set<string>();
  const chars: AiCharEntry[] = [];
  for (const item of readItems(result.data)) {
    if (chars.length >= count) break;
    const raw = typeof item?.c === "string" ? item.c.trim() : "";
    if (!/^[\u4e00-\u9fa5]$/.test(raw)) continue;
    if (payload.surname.includes(raw) || seen.has(raw)) continue;

    const lib = payload.library[raw];
    /* 壁垒清单里的字不进入荐字，避免用户选中后又被硬校验淘汰 */
    if (lib?.flag) continue;

    /* 荐字文案同样走红线词过滤，避免命理类表述从字义进入页面 */
    const reason = cleanText(redlineFilter(item?.reason).text, 40);
    if (lib) {
      seen.add(raw);
      chars.push({ ...lib, ai: true, inLib: true, reason });
    } else {
      const py = typeof item?.py === "string" ? item.py.trim().toLowerCase() : "";
      if (!PINYIN_PATTERN.test(py)) continue;
      const { base, tone } = readPinyin(py);
      if (!base) continue;
      const meaning = cleanText(redlineFilter(item?.meaning).text, 60);
      if (!meaning) continue;
      const { initial, final } = splitPinyin(base);
      const strokes = Math.round(Number(item?.strokes));
      const el = ["木", "火", "土", "金", "水"].includes(String(item?.el)) ? String(item.el) : "";
      chars.push({
        c: raw,
        py,
        tone: tone || (Number(item?.tone) >= 1 && Number(item?.tone) <= 4 ? Number(item.tone) : 0),
        initial,
        final,
        strokes: Number.isFinite(strokes) && strokes > 0 && strokes <= 64 ? strokes : 0,
        level: 0,
        el,
        prom: readProminence(item?.prom, payload.promLimit),
        meaning,
        source: cleanText(redlineFilter(item?.source).text, 40) || "AI 释义",
        tags: [],
        role: "",
        flag: "",
        poly: false,
        ai: true,
        inLib: false,
        reason
      });
      seen.add(raw);
    }
  }

  /* 少于此数说明输出质量不足，宁可回退本地推荐，也不让筛字页只剩两三个字 */
  if (chars.length < 3) {
    console.warn("[llm] AI 荐字产出不足，回退本地推荐");
    return null;
  }
  return { model: result.model || settings.model, generatedAt: new Date().toISOString(), chars };
}

/* ---------------- AI 起名方向 ---------------- */

export interface ToneRecommendInput {
  surname: string;
  surnamePinyin?: string;
  /* 姓氏质感只发结论标签与描述，不发送任何出生时间与地点 */
  surnameQuality?: { label: string; desc: string; recommended: string[]; conflict: string[] };
  gender?: string;
  expectation?: string;
  snapshot: {
    precisionLabel: string;
    dayElement: string;
    strengthLabel: string;
    wuxing: Record<string, number>;
    schools: Array<{ name: string; elements: string[] }>;
    consensus: boolean;
    voteSummary: string;
  };
  count?: number;
}

export interface ToneRecommendation {
  list: NameTone[];
  model: string;
  generatedAt: string;
}

/* 方向标签词表直接取自本地字库：AI 造出的标签必须能驱动筛字，否则会生成空字池 */
let toneTagVocab: string[] | null = null;
function getToneTagVocab(): string[] {
  if (!toneTagVocab) {
    const set = new Set<string>();
    /* db.js 的字库在运行时填充，声明的空对象类型不足以索引，这里显式放宽 */
    const charMap = DB.charMap as Record<string, any>;
    Object.keys(charMap).forEach((key) => {
      const tags = charMap[key].tags || [];
      tags.forEach((tag: string) => set.add(tag));
    });
    toneTagVocab = Array.from(set);
  }
  return toneTagVocab;
}

/* 读取模型返回的标签数组：只保留词表内标签，去重并截断 */
function readVocabList(value: unknown, vocab: string[], limit: number): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  value.forEach((item) => {
    const tag = String(item ?? "").trim();
    if (vocab.indexOf(tag) >= 0 && out.indexOf(tag) < 0) out.push(tag);
  });
  return out.slice(0, limit);
}

/* 内容指纹：方向内容变化时 id 随之变化，字池与荐字缓存自动失效 */
function shortHash(text: string): string {
  let hash = 5381;
  for (let index = 0; index < text.length; index += 1) {
    hash = ((hash << 5) + hash + text.charCodeAt(index)) >>> 0;
  }
  return hash.toString(36).padStart(7, "0").slice(0, 7);
}

/* 示例字：优先采用模型给的字，不足时按方向标签从本地字库补足，
   保证界面上展示的每个字都真实存在于字库且未被拦截 */
function fillExamples(raw: unknown, tags: string[], surname: string, promLimit: number): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const charMap = DB.charMap as Record<string, any>;
  const accept = (char: string) => {
    if (out.length >= 5 || seen.has(char) || surname.indexOf(char) >= 0) return;
    const entry = charMap[char];
    if (!entry || entry.flag) return;
    seen.add(char);
    out.push(char);
  };

  if (Array.isArray(raw)) {
    raw.forEach((item) => {
      if (typeof item === "string") accept(item.trim());
    });
  }

  if (out.length < 3) {
    const tagHits = (entry: any) =>
      (entry.tags || []).filter((tag: string) => tags.indexOf(tag) >= 0).length;
    const pool = Object.keys(charMap)
      .map((key) => charMap[key])
      .filter(
        (entry: any) =>
          !entry.flag &&
          surname.indexOf(entry.c) < 0 &&
          !seen.has(entry.c) &&
          entry.prom <= promLimit
      )
      .sort((a: any, b: any) => tagHits(b) - tagHits(a) || a.prom - b.prom || a.strokes - b.strokes);
    pool.forEach((entry: any) => {
      if (out.length < 4) accept(entry.c);
    });
  }
  return out;
}

/* AI 起名方向：按姓氏质感、父母期待与排盘取用生成 3-5 个互不重复的方向；
   输出必须落在本地标签词表内，失败时返回 null 由调用方回退本地六种原型 */
export async function recommendNameTones(
  settings: LlmSettings,
  payload: ToneRecommendInput
): Promise<ToneRecommendation | null> {
  if (!settings.enabled || !settings.features.toneRecommend) return null;
  if (!settings.apiKey || !settings.baseUrl) return null;

  const vocab = getToneTagVocab();
  const count = Math.min(Math.max(payload.count || 4, 3), 5);
  const system = [
    "你是中文姓名文化编辑，为普通家庭设计若干个「起名方向」。只输出 JSON，不要 Markdown。",
    "每个方向是一组「用字气质 + 结构偏好」的组合，用户选中后会据此筛选可用字。",
    "硬性要求：",
    `1. 输出 ${count} 个方向，彼此必须有明确区别，不能只是换说法。`,
    `2. tags 只能从给定词表中选择 1-4 个：${vocab.join("、")}。`,
    "3. avoid 可选 0-2 个，同样只能来自词表，且不能与 tags 重复。",
    "4. promLimit 为 30-65 的整数：数值越小，寓意越含蓄。",
    "5. name 4-10 个汉字；desc 用 25-45 字描述读起来的感觉；why 用 15-30 字说明为何适合该姓氏与期待。",
    "6. charPref / structurePref / pingzePref 各 10-25 字，写具体可执行的约束。",
    "7. examples 给 3-5 个单字，必须是常见规范汉字，不能包含姓氏用字。",
    "8. 禁止命理、算命、风水、吉凶、转运、旺财、克夫克妻等表述；不评价好坏、不预测人生、不编造典籍。",
    '输出格式：{"tones":[{"name":"清润小满","desc":"字面清淡，读起来有水和草木的余地。","tags":["水","草木"],"avoid":["器物"],"promLimit":40,"charPref":"水与草木类字优先，回避厚重山石","structurePref":"并列意象与姓氏入景优先","pingzePref":"平仄相间，避免三字同调","examples":["清","望","禾"],"why":"叶姓开口度小，清淡用字能让全名更舒展"}]}'
  ].join("\n");

  const result = await requestLlmJson(
    settings,
    [
      { role: "system", content: system },
      {
        role: "user",
        content: JSON.stringify({
          surname: payload.surname,
          surnamePinyin: payload.surnamePinyin || "",
          surnameQuality: payload.surnameQuality || null,
          gender: payload.gender || "",
          expectation: payload.expectation || "",
          snapshot: payload.snapshot,
          count
        })
      }
    ],
    { temperature: 0.7 }
  );
  if (!result.ok) {
    console.warn("[llm] 起名方向调用失败，回退本地原型", result.error);
    return null;
  }

  const list: NameTone[] = [];
  const seenNames = new Set<string>();
  for (const item of readItems(result.data)) {
    if (list.length >= count) break;
    if (!item || typeof item !== "object") continue;

    const name = cleanText(redlineFilter(item?.name).text, 18);
    const desc = cleanText(redlineFilter(item?.desc).text, 90);
    if (!name || !desc || seenNames.has(name)) continue;

    const tags = readVocabList(item?.tags, vocab, 4);
    if (!tags.length) continue;
    const avoid = readVocabList(item?.avoid, vocab, 2).filter((tag) => tags.indexOf(tag) < 0);
    const promLimit = Math.round(clampNumber(item?.promLimit, 45, 30, 65));
    const why = cleanText(redlineFilter(item?.why).text, 60);
    const charPref =
      cleanText(redlineFilter(item?.charPref).text, 60) || `以「${tags.join("、")}」类意象为主`;
    const structurePref =
      cleanText(redlineFilter(item?.structurePref).text, 60) || "并列意象与姓氏入景优先";
    const pingzePref =
      cleanText(redlineFilter(item?.pingzePref).text, 60) || "平仄相间，避免三字同调";

    seenNames.add(name);
    list.push({
      id: `ai-${shortHash(`${name}|${tags.join("")}|${promLimit}`)}`,
      name,
      desc,
      tags,
      avoid,
      promLimit,
      charPref,
      structurePref,
      pingzePref,
      examples: fillExamples(item?.examples, tags, payload.surname, promLimit),
      why,
      ai: true
    });
  }

  /* 少于 3 个说明输出质量不足，直接回退本地原型，避免用户只有一两个方向可选 */
  if (list.length < 3) {
    console.warn("[llm] 起名方向产出不足，回退本地原型");
    return null;
  }
  return { list, model: result.model || settings.model, generatedAt: new Date().toISOString() };
}

/* ---------------- 盲评补充 + 报告结论 ---------------- */

export interface ReviewEnrichInput {
  name: string;
  verdict: "pass" | "fix" | "kill" | string;
  meaning: string;
  source: string;
  pattern: string;
  issues: Array<{ level: string; dim: string; text: string }>;
}

export interface ReviewEnrichment {
  model: string;
  generatedAt: string;
  notes: Record<string, { note: string; suggestion: string }>;
  narratives: Record<string, ReportNarrative>;
}

/* 评审补充单批最多覆盖的姓名数：推理型模型处理 6 个姓名接近 30 秒，
   分批并行能把等待压到单批水平 */
const REVIEW_BATCH_SIZE = 3;

/* 把评审对象切成小批，避免单次输出过长导致截断或超时 */
function chunkReviews(reviews: ReviewEnrichInput[]): ReviewEnrichInput[][] {
  const batches: ReviewEnrichInput[][] = [];
  for (let index = 0; index < reviews.length; index += REVIEW_BATCH_SIZE) {
    batches.push(reviews.slice(index, index + REVIEW_BATCH_SIZE));
  }
  return batches;
}

/* 评审补充只做“解释与建议”，verdict 仍由规则决定，模型无权淘汰候选 */
export async function enrichReviews(
  settings: LlmSettings,
  payload: { surname: string; reviews: ReviewEnrichInput[] }
): Promise<ReviewEnrichment | null> {
  const wantNote = settings.enabled && settings.features.reviewNote;
  const wantNarrative = settings.enabled && settings.features.reportNarrative;
  if ((!wantNote && !wantNarrative) || !settings.apiKey || !payload.reviews.length) return null;

  const system = [
    "你是独立的姓名评审员，只在规则评审之外补充说明。只输出 JSON，不要 Markdown。",
    "硬性要求：",
    "1. 不得改变输入中的 verdict（pass/fix/kill），不得做吉凶、命理、风水、转运、旺财、克夫克妻等判断。",
    "2. note 用 1-2 句指出最值得注意的一点；suggestion 用 1 句给可执行方向，pass 项可留空。",
    "3. narrative 只对非 kill 候选生成，120-200 字：先给一句结论，再讲字义组合、读音书写与使用场景，最后提醒仍需家人实际使用验证。",
    "4. 不得编造典籍出处，只能引用输入中的 source。",
    '输出格式：{"items":[{"name":"姓名","note":"补充意见","suggestion":"修改建议","narrative":"报告结论"}]}'
  ].join("\n");

  const needs = { note: wantNote, narrative: wantNarrative };
  const chunks = chunkReviews(payload.reviews);
  const results = await Promise.all(
    chunks.map((chunk) =>
      requestLlmJson(settings, [
        { role: "system", content: system },
        {
          role: "user",
          content: JSON.stringify({
            surname: payload.surname,
            needs,
            reviews: chunk.map((item) => ({
              name: item.name,
              verdict: item.verdict,
              meaning: item.meaning,
              source: item.source || "字库释义",
              pattern: item.pattern,
              issues: item.issues.map((issue) => `[${issue.level}/${issue.dim}] ${issue.text}`)
            }))
          })
        }
      ])
    )
  );

  const byName = new Map(payload.reviews.map((item) => [item.name, item]));
  const notes: ReviewEnrichment["notes"] = {};
  const narratives: Record<string, ReportNarrative> = {};
  const generatedAt = new Date().toISOString();
  let model = "";

  results.forEach((result) => {
    if (!result.ok) {
      console.warn("[llm] 评审补充调用失败，该批回退规则评审", result.error);
      return;
    }
    if (!model) model = result.model;

    readItems(result.data).forEach((item) => {
      const name = typeof item?.name === "string" ? item.name.trim() : "";
      const review = byName.get(name);
      if (!review) return;

      if (wantNote) {
        const note = cleanText(item?.note, 160);
        const suggestion = cleanText(item?.suggestion, 120);
        if (note || suggestion) notes[name] = { note, suggestion };
      }
      if (wantNarrative && review.verdict !== "kill") {
        const narrative = cleanText(item?.narrative, 320);
        if (narrative) narratives[name] = { text: narrative, model: model || settings.model, generatedAt };
      }
    });
  });

  if (!Object.keys(notes).length && !Object.keys(narratives).length) {
    console.warn("[llm] 评审补充未产出可用内容，回退规则评审");
    return null;
  }
  return { model: model || settings.model, generatedAt, notes, narratives };
}

/* ---------------- 出生地经度查询 ---------------- */

export interface CityLonLookup {
  /* 经度，东经为正、西经为负 */
  lon: number;
  /* 模型归一后的城市名，用于写入缓存键 */
  city: string;
  country: string;
  model: string;
}

/* 城市经度查询：只查地理事实，不做任何命理表述；
   模型不确定时必须返回 found=false，避免把编造的经度写进缓存 */
export async function lookupCityLongitude(
  settings: LlmSettings,
  cityName: string
): Promise<CityLonLookup | null> {
  if (!settings.enabled || !settings.features.cityLookup) return null;
  if (!settings.apiKey || !settings.baseUrl) return null;
  const city = String(cityName || "").trim();
  if (!city) return null;

  const system = [
    "你是地理坐标查询器。用户给出出生地城市名，你返回该城市行政中心的经度。只输出 JSON，不要 Markdown，不要解释。",
    "硬性要求：",
    "1. 经度按东经为正、西经为负，保留两位小数，范围 -180 到 180；中国境内城市通常在 73 到 135 之间。",
    "2. 地名有重名或指向不明确（如只写「朝阳」）时，必须返回 found=false，不要猜测。",
    "3. 不要编造；不确定就返回 found=false。",
    '输出格式：{"found":true,"city":"佛山","country":"中国","lon":113.12}'
  ].join("\n");

  const result = await requestLlmJson(
    settings,
    [
      { role: "system", content: system },
      { role: "user", content: JSON.stringify({ city }) }
    ],
    /* 只查一个数字，压缩 token 与超时，避免排盘请求被长时间阻塞 */
    { maxTokens: 256, temperature: 0, timeoutMs: Math.min(settings.timeoutMs, 15000) }
  );
  if (!result.ok) {
    console.warn("[llm] 城市经度查询失败", result.error);
    return null;
  }

  const data = result.data as Record<string, unknown> | null;
  if (!data || typeof data !== "object") return null;
  if (data.found === false) return null;

  const lon = Number(data.lon);
  /* 越界值一律丢弃：宁可让用户手填经度，也不写入可疑数据 */
  if (!Number.isFinite(lon) || lon < -180 || lon > 180) {
    console.warn("[llm] 城市经度查询返回越界值", data.lon);
    return null;
  }
  const resolvedCity = typeof data.city === "string" ? data.city.trim().slice(0, 20) : "";
  const country = typeof data.country === "string" ? data.country.trim().slice(0, 20) : "";

  return {
    lon: Math.round(lon * 100) / 100,
    city: resolvedCity || city,
    country,
    model: result.model || settings.model
  };
}

/* ---------------- 后台连通性测试 ---------------- */

export interface LlmTestResult {
  ok: boolean;
  latencyMs: number;
  message: string;
  model: string;
  reply: string;
}

/* 用最小请求验证地址、密钥与模型是否可用，并把结果写回配置供后台展示 */
export async function testLlmConnection(settings: LlmSettings): Promise<LlmTestResult> {
  if (!settings.baseUrl || !settings.apiKey || !settings.model) {
    return {
      ok: false,
      latencyMs: 0,
      message: "请先填写 Base URL、API Key 与模型名称",
      model: settings.model,
      reply: ""
    };
  }

  const result = await requestLlmJson(
    settings,
    [
      { role: "system", content: "你是连通性测试助手，只输出 JSON。" },
      { role: "user", content: '请只返回 {"ok":true,"note":"pong"}，不要输出其他内容。' }
    ],
    { maxTokens: 64, temperature: 0, timeoutMs: Math.min(settings.timeoutMs, 15000) }
  );

  const testResult: LlmTestResult = result.ok
    ? {
        ok: true,
        latencyMs: result.latencyMs,
        message: "连接成功",
        model: result.model,
        reply: JSON.stringify(result.data).slice(0, 160)
      }
    : {
        ok: false,
        latencyMs: result.latencyMs,
        message: result.error,
        model: settings.model,
        reply: ""
      };

  /* 只写独立的测试结果键，避免测试动作覆盖主配置 */
  await saveLastTest({
    ok: testResult.ok,
    at: new Date().toISOString(),
    latencyMs: testResult.latencyMs,
    message: testResult.message,
    model: testResult.model
  });

  return testResult;
}
