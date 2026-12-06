/* 项目状态结构与默认值：服务端与前端共享同一份形状定义 */

export interface Intake {
  surname: string;
  gender: string;
  date: string;
  time: string;
  precision: "A" | "B" | "C";
  hourBranch: string;
  city: string;
  lon: string;
  noCorrect: boolean;
  cesarean: boolean;
  notes: string;
}

/* 大模型生成的报告结论：按姓名各存一份，关闭或调用失败时保持为空，页面回退本地字段 */
export interface ReportNarrative {
  text: string;
  model: string;
  generatedAt: string;
}

/* 排盘快照的 AI 解读：key 为排盘结论签名，输入或取用方向变化后缓存自动失效 */
export interface SnapshotInsight {
  key: string;
  text: string;
  model: string;
  generatedAt: string;
}

/* AI 荐字：与本地字库条目同构，额外标记来源与是否被字库收录。
   inLib=false 时 level=0，表示该字超出本地字库，释义与笔画由大模型补充 */
export interface AiCharEntry {
  c: string;
  py: string;
  tone: number;
  initial: string;
  final: string;
  strokes: number;
  level: number;
  el: string;
  prom: number;
  meaning: string;
  source: string;
  tags: string[];
  role: string;
  flag: string;
  poly: boolean;
  ai: true;
  inLib: boolean;
  reason: string;
}

/* 按「姓氏 + 定调 + 取用五行 + 父母期待」缓存一次 AI 荐字结果，避免每次进筛字都调用大模型 */
export interface AiPoolEntry {
  chars: string[];
  model: string;
  generatedAt: string;
  status: "ok" | "fallback";
  /* 荐字批次版本：版本不一致时视为旧缓存并重算 */
  v?: number;
}

/* 起名方向：本地气质原型与 AI 推荐方向共用同一结构，
   这样字池、组名与报告都能按同一套 tags / avoid / promLimit 规则处理 */
export interface NameTone {
  id: string;
  name: string;
  desc: string;
  tags: string[];
  avoid: string[];
  promLimit: number;
  charPref: string;
  structurePref: string;
  pingzePref: string;
  /* 示例字：AI 方向用于展示；本地原型留空时由界面用标签代替 */
  examples: string[];
  /* 推荐理由：只对 AI 方向有值 */
  why: string;
  /* 是否来自大模型；本地回退时为 false */
  ai: boolean;
}

/* 某个排盘 + 期待描述对应的一批起名方向；key 用于判断期待是否变化 */
export interface AiToneEntry {
  key: string;
  status: "ok" | "fallback";
  model: string;
  generatedAt: string;
  list: NameTone[];
}

export interface ProjectState {
  intake: Intake;
  snapshot: any | null;
  schoolId: string | null;
  directionId: string | null;
  toneId: string | null;
  /* 父母期待（选填）：参与 AI 筛字与荐字理由，最长 60 字 */
  expectation?: string;
  selected: string[];
  round: number;
  reviewRounds: number;
  reviewSignature: string;
  generation: any | null;
  /* 历轮生成过的候选：用于再次生成时避重，并标记无法避免的重复项 */
  candidateHistory?: { round: number; names: string[] }[];
  /* 跨轮候选池：多轮组名共享同一份盲评与报告来源，每项带所属轮次 round */
  candidatePool?: any[];
  shortlist: string[];
  reviews: any[] | null;
  finalists: string[];
  /* 当前正在查看的独立报告姓名；每个通过盲评的候选都可以各有一份 */
  reportName: string | null;
  reportNarratives: Record<string, ReportNarrative>;
  /* 排盘快照的 AI 解读：生成快照后自动生成，成功结果按签名常驻复用 */
  snapshotInsight: SnapshotInsight | null;
  plan: string | null;
  /* AI 荐字元数据与按方向缓存：由服务端写入，前端只读取展示 */
  aiChars?: Record<string, AiCharEntry>;
  aiPools?: Record<string, AiPoolEntry>;
  /* AI 推荐起名方向：由服务端写入；为空时前端回退本地六种气质原型 */
  aiTones?: AiToneEntry | null;
}

export function defaultIntake(): Intake {
  return {
    surname: "叶",
    gender: "女",
    date: "2026-03-08",
    time: "14:22",
    precision: "A",
    hourBranch: "未时",
    city: "杭州",
    lon: "",
    noCorrect: false,
    cesarean: false,
    notes: ""
  };
}

export function defaultProjectState(): ProjectState {
  return {
    intake: defaultIntake(),
    snapshot: null,
    schoolId: null,
    directionId: null,
    toneId: null,
    expectation: "",
    selected: [],
    round: 1,
    reviewRounds: 0,
    reviewSignature: "",
    generation: null,
    candidatePool: [],
    shortlist: [],
    reviews: null,
    finalists: [],
    reportName: null,
    reportNarratives: {},
    snapshotInsight: null,
    plan: null,
    aiChars: {},
    aiPools: {},
    aiTones: null
  };
}

/* 前端可以同步到服务端的字段白名单：生成结果、评审结果、plan、评审次数均由服务端写入 */
export const CLIENT_STATE_FIELDS = [
  "intake",
  "snapshot",
  "schoolId",
  "directionId",
  "toneId",
  "expectation",
  "selected",
  "round",
  "shortlist",
  "finalists",
  "reportName"
] as const;
