/* ==========================================================
   app.js · 视图与交互
   单页六阶段流水线：排盘 → 定调 → 筛字 → 组名 → 盲评 → 冰箱贴三日 → 报告
   ========================================================== */
import { DB } from "@/lib/engine/db.js";
import {
  ELEMENTS,
  EL_COLOR,
  promBand,
  redlineFilter,
  solarCorrection,
  suggestTones,
  templateName
} from "@/lib/engine/display.js";
import { lunarCellLabel, solarToLunar } from "@/lib/lunar";
import { speechSupported, speakChinese, stopSpeaking } from "@/lib/speech.js";
import { Api } from "./api.js";

(function () {
  "use strict";

  const STORAGE_KEY = "qmyj.state.v1";
  const STEPS = [
    { id:"snapshot", name:"排盘" },
    { id:"tone", name:"定调" },
    { id:"chars", name:"筛字" },
    { id:"names", name:"组名" },
    { id:"review", name:"盲评" },
    { id:"fridge", name:"冰箱贴三日" }
  ];
  const BACK_MAP = {
    intake:"home", snapshot:"intake", tone:"snapshot", chars:"tone",
    names:"chars", review:"names", pay:"review", fridge:"pay", report:"fridge", home:"home",
    sample:"home"
  };
  const VIEW_TITLES = {
    intake:"录入出生信息", snapshot:"排盘快照", tone:"选择名字气质",
    chars:"筛选用字", names:"候选组名", review:"独立盲评", pay:"选择报告",
    fridge:"冰箱贴三日", report:"独立报告", sample:"示例档案"
  };
  /* 各视图恢复所需的最小数据条件；用于首页「继续上次的起名」逐级回退 */
  const VIEW_REQUIREMENTS = {
    intake: [],
    snapshot: ["snapshot"],
    tone: ["snapshot"],
    chars: ["snapshot", "toneId"],
    names: ["snapshot", "toneId", "selected"],
    review: ["snapshot", "reviews"],
    pay: ["snapshot", "reviews"],
    fridge: ["reviews", "reportName"],
    report: ["reportName"]
  };
  const RESUME_ORDER = ["report","fridge","pay","review","names","chars","tone","snapshot","intake"];
  /* 本轮最多选用的字数；服务端 PATCH / generate 同样按 16 校验 */
  const MAX_SELECTED_CHARS = 16;
  /* 推荐用字数量：AI 荐字直接补齐全部名额，页面不再展示重复度高的字库补用 */
  const RECOMMEND_PICK_COUNT = 16;
  /* AI 不可用时本地建议组只预选 8 个，其余留在「建议补用」里供手动挑选 */
  const FALLBACK_PICK_COUNT = 8;
  /* 字池批次版本：与服务端 AI_POOL_VERSION 保持一致，本地旧缓存版本不符时重新拉取 */
  const POOL_VERSION = 2;

  /* ---------- 图标 ---------- */
  const ICONS = {
    back:'<path d="m15 18-6-6 6-6"/>',
    arrow:'<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>',
    check:'<path d="M20 6 9 17l-5-5"/>',
    x:'<path d="M18 6 6 18M6 6l12 12"/>',
    alert:'<path d="m21.73 18-8-14a2 2 0 0 0-3.46 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
    info:'<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
    download:'<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>',
    share:'<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/>',
    clock:'<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
    leaf:'<path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2c1 2 2 4.18 2 8 0 5.5-4.78 10-10 10Z"/><path d="M2 21c0-3 1.85-5.36 5.08-6C9.5 14.52 12 13 13 12"/>',
    lock:'<rect width="18" height="11" x="3" y="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
    spark:'<path d="m12 3-1.9 5.8L4 10.7l6.1 1.9L12 18.4l1.9-5.8L20 10.7l-6.1-1.9Z"/>',
    shield:'<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1 1 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/>',
    refresh:'<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
    chevron:'<path d="m9 18 6-6-6-6"/>',
    plus:'<path d="M12 5v14M5 12h14"/>',
    calendar:'<rect width="18" height="18" x="3" y="4" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
    pin:'<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/>',
    pen:'<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
    book:'<path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20"/>',
    eye:'<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>',
    scale:'<path d="m16 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z"/><path d="m2 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z"/><path d="M7 21h10M12 3v18M3 7h2c2 0 5-1 7-2 2 1 5 2 7 2h2"/>',
    volume:'<path d="M11 5 6 9H2v6h4l5 4V5Z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.5 5.5a9 9 0 0 1 0 13"/>'
  };

  /* 生成内联 SVG 图标 */
  function icon(name, size) {
    const s = size || 16;
    return '<svg width="' + s + '" height="' + s + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (ICONS[name] || "") + "</svg>";
  }

  /* HTML 转义，避免用户输入破坏结构 */
  function esc(v) {
    return String(v == null ? "" : v)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  /* 每屏顶部的小字编号 */
  function eyebrow(text) {
    return '<div class="eyebrow">' + esc(text) + "</div>";
  }

  /* 出处分两类：典籍原句直接写「出处」；词典兜底的写「释义依据」，
     避免把《现代汉语词典》的义项当成古人原话 */
  function isLexiconSource(source) {
    return String(source || "").indexOf("《现代汉语词典》") === 0;
  }

  /* 每屏唯一的主判断；text 允许传已转义的富文本 */
  function verdict(text, sub) {
    return '<h1 class="verdict-title">' + text + "</h1>" +
      (sub ? '<p class="verdict-sub">' + sub + "</p>" : "");
  }

  /* 一行数据：左标签右值，用细线分隔，替代卡片 */
  function dataRow(k, v) {
    return '<div class="row"><span class="row-k">' + esc(k) + '</span><span class="row-v">' + v + "</span></div>";
  }

  /* 带编号的区块标题 */
  function section(no, title, body, meta) {
    return '<section class="sec"><div class="sec-h"><span>' + esc(no) + "</span><b>" + esc(title) + "</b><span>" + (meta || "") + "</span></div>" +
      '<div class="sec-body">' + body + "</div></section>";
  }

  /* 折叠区：专业依据与长说明统一收起 */
  function fold(summary, body, open) {
    return '<details class="fold"' + (open ? " open" : "") + "><summary>" + esc(summary) + '</summary><div class="fold-b">' + body + "</div></details>";
  }

  /* 底部固定操作条：左侧状态，右侧动作 */
  function footbar(statusHtml, actionsHtml) {
    return '<div class="footbar"><div class="foot-status">' + statusHtml + '</div><div class="foot-actions">' + actionsHtml + "</div></div>";
  }

  /* 结论文案：左侧细竖条 + 文字，不使用彩色胶囊 */
  function verdictTag(text, tone) {
    return '<span class="verdict ' + (tone || "") + '">' + esc(text) + "</span>";
  }

  /* 全局「依据」抽屉：方法论、规则版本与免责统一收口 */
  function openBasis() {
    openSheet(
      eyebrow("依据与边界") +
      '<div class="h2 mt4">所有结论都能追问</div>' +
      '<div class="small mt8" style="color:var(--ink-2);line-height:1.8">本产品输出姓名文化参考、音形义分析与候选集合，不提供命理预测或吉凶判断。排盘为固定简化规则；字库、出处与评审结论均可由同一输入复现。</div>' +
      dataRow("流程", "排盘 → 定调 → 筛字 → 组名 → 盲评 → 冰箱贴三日") +
      dataRow("排盘", "三派并行，默认采用多数派；存在分歧时提供方向卡，切换不消耗轮次") +
      dataRow("字库", "本地字库仅取《通用规范汉字表》一、二级字；AI 荐字可能超出字库，超出的字会单独标注「字库未收录」") +
      dataRow("出处", "有典籍原句的标原句；字库外的 AI 荐字标注「AI 释义 / AI 释义依据」，不虚构古文") +
      dataRow("重名", "按极高 / 高 / 中 / 低四级展示，不编造百分比") +
      dataRow("盲评", "独立通道，不接收生成理由，候选顺序打乱") +
      dataRow("规则", '<span class="mono">' + esc(DB.versions.snapshotRule) + " · " + esc(DB.versions.charlib || DB.versions.charLib || "—") + "</span>") +
      '<div class="disclaimer">' + esc(DB.disclaimer) + "</div>" +
      '<button class="btn block mt16" data-action="close-sheet">知道了</button>'
    );
  }

  /* ---------- 初始状态 ---------- */
  function defaultState() {
    return {
      view: "home",
      lastView: "intake",
      intake: {
        surname: "叶", gender: "女", date: "2026-03-08", time: "14:22",
        precision: "A", hourBranch: "未时", city: "杭州", lon: "", noCorrect: false,
        cesarean: false, notes: ""
      },
      snapshot: null,
      schoolId: null,
      directionId: null,
      directions: null,
      toneId: null,
      /* AI 推荐起名方向：由服务端生成并缓存，为空时回退本地六种气质原型 */
      aiTones: null,
      tonesLoading: false,
      expectation: "",
      selected: [],
      /* 是否已按当前方向自动预选过推荐字：只预选一次，之后交还给用户增删 */
      autoPicked: false,
      /* 自动预选时写入的字序：AI 荐字重试成功后，用它判断用户是否还没动过这份预选 */
      autoPickChars: [],
      /* 字池缓存：只存服务端下发结果，key 用于判断定调/方向是否变化 */
      pools: null,
      /* 字池批次版本：与服务端 AI_POOL_VERSION 对齐，旧版本草稿会清掉字池重取 */
      poolVersion: POOL_VERSION,
      /* AI 荐字元数据：字库外字也在这里，渲染与选中都以它优先 */
      aiChars: {},
      /* 排盘 AI 解读：生成快照后自动请求，失败时保留手动重试入口 */
      snapshotInsight: null,
      snapshotInsightOpen: false,
      snapshotInsightLoading: false,
      poolsLoading: false,
      round: 1,
      reviewRounds: 0,
      reviewSignature: "",
      generation: null,
      /* 跨轮候选池：多轮组名的结果共用一份盲评与报告来源，每项带 round */
      candidatePool: [],
      shortlist: [],
      reviews: null,
      finalists: [],
      /* 按姓名保存的大模型报告结论：由盲评接口下发或打开报告时补拉 */
      reportNarratives: {},
      payPlanId: "full",
      /* 首单优惠资格：由服务端按访客判定，付款成功后置为 false */
      firstPay: false,
      plan: null,
      /* 收费开关：由服务端下发，关闭时前端同步解锁全部档位 */
      billingEnabled: true,
      order: null,
      /* 当前打开的是哪个候选的独立报告 */
      reportName: null,
      /* 家庭投票链接与汇总结果：只在本地缓存，服务端以投票表为准 */
      voteInfo: null,
      shareView: false
    };
  }

  /* 读取本地草稿；坏数据直接回退到初始状态 */
  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      const merged = Object.assign(defaultState(), parsed, { view: parsed.view || "home" });
      merged.intake = Object.assign(defaultState().intake, parsed.intake || {});
      /* 投票链接只在当前会话内有效：刷新后重新拉取，避免展示旧项目的链接与票数 */
      merged.voteInfo = null;
      return merged;
    } catch (e) {
      return null;
    }
  }

  const state = loadState() || defaultState();
  // 原型每次打开都回到首页，避免直接落到缺少上下文的中间步骤
  state.view = "home";
  state.shareView = false;
  if (!state.aiChars) state.aiChars = {};
  if (!Array.isArray(state.candidatePool)) state.candidatePool = [];
  // 排盘解读的展开与加载状态属于界面态：刷新后回到收起，避免卡在 loading
  state.snapshotInsightOpen = false;
  state.snapshotInsightLoading = false;
  /* 字池批次升级：旧草稿缓存的是 8 字批次；版本不符时清掉字池，
     用户没动过自动预选的话一并清空选择，让新批次直接预选 16 个 */
  if (state.poolVersion !== POOL_VERSION) {
    state.pools = null;
    if (state.autoPicked && state.selected.join("|") === (state.autoPickChars || []).join("|")) {
      state.selected = [];
      state.autoPicked = false;
    }
    state.poolVersion = POOL_VERSION;
  }

  /* 字信息查询：AI 荐字可能超出本地字库，统一先查项目缓存再回落到字库 */
  function charOf(c) {
    return (state.aiChars && state.aiChars[c]) || DB.charMap[c];
  }

  /* 候选查询：多轮组名的候选存在跨轮候选池里，报告与轮次标签都从这里取；
     旧项目没有候选池时回退到当前批次的生成结果 */
  function candidateByName(name) {
    const pool = state.candidatePool || [];
    const hit = pool.find(function (c) { return c.name === name; });
    if (hit) return hit;
    const current = state.generation ? state.generation.candidates : [];
    return current.find(function (c) { return c.name === name; }) || null;
  }

  /* 候选所属轮次：旧数据没有轮次字段时回退到当前轮，避免显示成第 0 轮 */
  function candidateRoundOf(name) {
    const hit = candidateByName(name);
    return hit && hit.round ? hit.round : state.round;
  }

  /* 日期弹层与日历游标是纯界面状态，不写入草稿也不同步服务端 */
  let datePopoverOpen = false;
  let calendarCursor = "";
  /* 阶段加载页打开时禁止点击遮罩关闭，避免计算中途打断 */
  let stageGateActive = false;
  /* 排盘解读等待文案的轮播停止函数：重绘前先停，避免旧定时器写进已销毁的节点 */
  let insightTipStop = null;
  /* 服务端明确关闭 AI 排盘解读后，本次会话不再拦截进入快照页，避免每次都白等一次 */
  let snapshotInsightDisabled = false;
  /* 首页字库取样墙的翻页种子：只改变取样位置，不影响字库与用户已选用字 */
  let wallSeed = 0;

  /* 持久化当前状态；同时把业务字段同步到服务端 */
  function save() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) { /* 隐私模式下忽略 */ }
    Api.sync(state);
  }

  /* 是否存在可继续的草稿进度 */
  function hasProgress() {
    return !!(state.snapshot || state.selected.length || state.reviews || state.reportName);
  }

  /* 是否已解锁完整报告：免费档 state.plan === "free"，不能当作已解锁；
     运营后台关闭收费时按最高档位放行 */
  function isFullPlan() {
    return !state.billingEnabled || (!!state.plan && state.plan !== "free");
  }

  /* 免费档只生成 1 批候选：已有结果后再改字、换方向或换气质都属于换一批 */
  function freeBatchLocked() {
    return !isFullPlan() && !!state.generation;
  }

  /* 家族协作版：家庭投票与家族档案是这两个入口的专属能力；
     收费关闭时同样放开 */
  function isFamilyPlan() {
    return !state.billingEnabled || state.plan === "family";
  }

  /* 盲评名单上限：免费档 3 个；支付解锁后不再限制数量，由本批候选总数天然约束 */
  function shortlistLimit() {
    return isFullPlan() ? Infinity : 3;
  }

  /* 报告候选上限：完整报告 3 个，家族协作版 6 个。
     报告产出量仍按档位封顶，不随盲评名单放开，与服务端 maxReportCandidates 一致 */
  function reportLimit() {
    return isFamilyPlan() ? 6 : 3;
  }

  /* 生成与评审轮次上限：免费 1 轮、完整报告 3 轮、家族协作版 5 轮 */
  function generationLimit() {
    if (isFamilyPlan()) return 5;
    return isFullPlan() ? 3 : 1;
  }

  /* 报告名单：只认用户在盲评里勾选的候选。
     不再回退成「全部通过项」，否则按钮显示未加入、后续报告却仍包含全部名字，两处状态会打架 */
  function reportableNames() {
    const passed = passedNames();
    return (state.finalists || []).filter(function (n) { return passed.indexOf(n) >= 0; });
  }

  /* 当前排盘的三派结论转成的方向卡；由服务端随项目/排盘一起下发 */
  function currentDirections() {
    return state.directions || { consensus:true, list:[], voteSummary:"", summary:"", defaultId:null };
  }

  /* 当前选中的方向卡；未显式选择时回退到票数最多的默认方向 */
  function currentDirection() {
    const dirs = currentDirections();
    if (!dirs.list.length) return null;
    return dirs.list.find(function (d) { return d.id === state.directionId; }) || dirs.list[0];
  }

  /* 当前主口径：由所选方向对应的第一派决定，保证字池与展示一致 */
  function currentSchool() {
    if (!state.snapshot) return null;
    const dir = currentDirection();
    if (dir) {
      const sc = state.snapshot.schools.find(function (s) { return s.id === dir.schoolIds[0]; });
      if (sc) return sc;
    }
    return state.snapshot.schools.find(function (s) { return s.id === state.schoolId; }) || state.snapshot.schools[0];
  }

  /* 当前可用的起名方向：AI 推荐优先，未开启或失败时回退本地六种原型 */
  function toneList() {
    const ai = state.aiTones;
    if (ai && ai.list && ai.list.length) return ai.list;
    return DB.tones;
  }

  /* 按 id 找方向：先在当前列表里找，再回退本地原型，兼容旧草稿里的内置 id */
  function toneOf(id) {
    if (!id) return null;
    const hit = toneList().find(function (t) { return t.id === id; });
    return hit || DB.toneMap[id] || null;
  }

  /* 本次会话是否已向服务端取过方向：避免每次重绘都发请求 */
  let tonesSynced = false;
  let tonesRequest = null;
  /* 进入定调页前的等待是否进行中：重复点击「去定调」不再重复弹加载页 */
  let toneGatePending = false;

  /* 服务端取起名方向：命中缓存直接返回；失败时保留本地原型，不阻塞第二步 */
  async function ensureTones(refresh) {
    if (!refresh && tonesSynced) return state.aiTones;
    if (tonesRequest) return tonesRequest;

    state.tonesLoading = true;
    tonesRequest = Api.tones(state.expectation || "", !!refresh)
      .then(function (res) {
        state.aiTones = {
          key: res.key || "",
          status: res.status || "fallback",
          model: res.model || "",
          generatedAt: res.generatedAt || "",
          list: res.list || []
        };
        /* 上次选中的方向已不在新列表里：清掉选择，避免进筛字时报方向不存在 */
        if (state.toneId && !toneOf(state.toneId)) {
          state.toneId = null;
          state.pools = null;
          state.selected = [];
          state.autoPicked = false;
        }
        return state.aiTones;
      })
      .catch(function (error) {
        toast(error && error.message ? error.message : "起名方向加载失败");
        return null;
      })
      .then(function (result) {
        /* 无论成功失败都标记已同步：失败时保留本地原型，用户可手动重试 */
        tonesSynced = true;
        state.tonesLoading = false;
        tonesRequest = null;
        return result;
      });
    return tonesRequest;
  }

  /* 期待描述参与字池缓存 key：与服务端同样压缩空白并截断，保证两边算出的 key 一致 */
  function normalizeExpectation(value) {
    return String(value || "").replace(/\s+/g, " ").trim().slice(0, 60);
  }

  /* 手动换一批方向：清掉旧方向与旧候选，再向服务端强制重新推荐 */
  async function refreshTones() {
    state.toneId = null;
    state.pools = null;
    state.selected = [];
    state.autoPicked = false;
    state.generation = null;
    state.shortlist = [];
    save();
    const result = await ensureTones(true);
    render(true);
    if (!result) toast("方向生成失败，暂用本地六种原型");
    return result;
  }

  /* 字池缓存键：姓氏 + 定调 + 取用五行 + 父母期待任一变化都要重新向服务端取 */
  function poolsKey() {
    const school = currentSchool();
    if (!school || !state.toneId) return null;
    const parts = [state.intake.surname, state.toneId, school.elements.join("")];
    /* 期待为空时不进入 key，未填写期待的用户可以复用已有字池缓存 */
    const expectation = normalizeExpectation(state.expectation);
    if (expectation) parts.push(expectation);
    return parts.join("|");
  }

  /* 当前可用的字池缓存；key 或批次版本不匹配视为过期，避免切换方向/升级后仍用旧字池 */
  function poolsForCurrent() {
    const key = poolsKey();
    if (!key || !state.pools || state.pools.key !== key || state.pools.version !== POOL_VERSION) return null;
    return state.pools;
  }

  /* 当前方向的推荐用字：优先用 AI 荐字（补齐 16 个名额），AI 未启用或失败时回退本地建议组 */
  function recommendedChars(pools) {
    if (pools && pools.ai && pools.ai.length) return pools.ai.slice(0, RECOMMEND_PICK_COUNT);
    return ((pools && pools.recommend) || []).slice(0, FALLBACK_PICK_COUNT);
  }

  /* 服务端取字池：前端不再本地调用规则引擎，重复请求会被合并；
     force 为 true 时跳过本地缓存与失败的本地判断，要求服务端重新调用 AI 荐字 */
  let poolsRequest = null;
  async function ensurePools(force) {
    const key = poolsKey();
    if (!key) return null;
    const cached = poolsForCurrent();
    if (cached && !force) return cached;
    if (poolsRequest) return poolsRequest;

    state.poolsLoading = true;
    poolsRequest = Api.pools(state.toneId, state.directionId, state.expectation, !!force)
      .then(function (res) {
        if (res.directions) state.directions = res.directions;
        if (res.directionId) state.directionId = res.directionId;
        if (res.schoolId) state.schoolId = res.schoolId;
        state.pools = {
          key: res.key || poolsKey(),
          version: res.version,
          pools: res.pools,
          /* AI 荐字状态（ok / fallback / off）：回退时据此提示并给出重试入口 */
          aiStatus: res.ai || null,
          directionId: res.directionId
        };
        /* AI 荐字元数据按项目累积，字库外字也能在字卡、字详情与报告里解析 */
        if (res.aiChars) state.aiChars = Object.assign({}, state.aiChars, res.aiChars);
        /* 首次拿到当前方向的字池时，预选推荐组的全部名额（AI 荐字最多 16 个）；用户可自由增删 */
        if (!state.autoPicked && !state.selected.length) {
          state.selected = recommendedChars(res.pools).map(function (c) { return c.c; });
          state.autoPickChars = state.selected.slice();
          state.autoPicked = true;
          save();
        }
        return state.pools;
      })
      .catch(function (error) {
        toast(error && error.message ? error.message : "字池加载失败");
        return null;
      })
      .then(function (result) {
        state.poolsLoading = false;
        poolsRequest = null;
        return result;
      });
    return poolsRequest;
  }

  /* 当前方向的可用字集合：AI 荐字 + 建议 + 中性 + 谨慎，均允许勾选；字池未加载时返回 null */
  function currentPoolSet() {
    const cached = poolsForCurrent();
    if (!cached) return null;
    const pools = cached.pools;
    return new Set(pools.recommend.concat(pools.neutral, pools.caution, pools.ai || []).map(function (c) { return c.c; }));
  }

  /* 仍参与本轮组名的已选字：换方向后不在新字池的字只标灰保留，不参与生成 */
  function activeSelected() {
    const pool = currentPoolSet();
    if (!pool) return state.selected.slice();
    return state.selected.filter(function (c) { return pool.has(c); });
  }

  /* 勾选 / 取消一个字；返回是否真的发生了变更（用于决定抽屉是否关闭）
     名额上限只按「当前方向仍可用」的字计算：换方向后标灰保留的旧字不占名额，
     名额不足时由最早的旧方向用字让位，保证同步给服务端的 selected 不超过 MAX_SELECTED_CHARS 个 */
  function toggleSelectedChar(charName) {
    /* 免费档已有候选后不再接受改字：改字等于换一批，会绕过单批上限 */
    if (freeBatchLocked()) {
      toast("免费档仅 1 批候选；解锁后可调整用字重新生成");
      return false;
    }
    const index = state.selected.indexOf(charName);
    if (index >= 0) {
      state.selected.splice(index, 1);
    } else {
      if (activeSelected().length >= MAX_SELECTED_CHARS) {
        toast("最多选择 " + MAX_SELECTED_CHARS + " 个字");
        return false;
      }
      const pool = currentPoolSet();
      let evicted = "";
      while (pool && state.selected.length >= MAX_SELECTED_CHARS) {
        const staleIndex = state.selected.findIndex(function (c) { return !pool.has(c); });
        if (staleIndex < 0) break;
        evicted = state.selected[staleIndex];
        state.selected.splice(staleIndex, 1);
      }
      if (state.selected.length >= MAX_SELECTED_CHARS) {
        toast("最多选择 " + MAX_SELECTED_CHARS + " 个字");
        return false;
      }
      state.selected.push(charName);
      if (evicted) toast("旧方向用字「" + evicted + "」已让出名额");
    }
    state.generation = null;
    save();
    render(true);
    return true;
  }

  /* 六项版本信息齐备时才允许进入分享视图（PRD 7.2） */
  function canShare() {
    const v = DB.versions || {};
    return !!(v.snapshotRule && v.tone && v.blacklist && (v.charLib || v.charlib) && v.quota && v.pingze);
  }

  /* 评审里非淘汰的名字，供免费报告选默认结论 */
  function passedNames() {
    return (state.reviews || []).filter(function (r) { return r.verdict !== "kill"; }).map(function (r) { return r.name; });
  }

  /* 报告名单按钮：选中态用实心样式 + 勾选图标，并带上 aria-pressed，
     让「是否已加入」不只靠文案区分 */
  function finalistButtonHtml(name, picked) {
    const on = !!picked;
    return '<button class="btn sm finalist-btn' + (on ? " on" : "") + '"' +
      ' data-action="toggle-finalist" data-name="' + esc(name) + '"' +
      ' aria-pressed="' + (on ? "true" : "false") + '">' +
      icon(on ? "check" : "plus", 13) +
      "<span>" + (on ? "已加入报告名单" : "加入报告名单") + "</span></button>";
  }

  /* 底部报告名单状态：与每张评审卡的按钮读取同一份 state.finalists，避免上下不一致 */
  function finalistStatusHtml() {
    const picked = state.finalists || [];
    return "报告名单<br><b>" + (picked.length ? esc(picked.join("、")) : "尚未选择") + "</b><br>" +
      (picked.length ? "每个名字都能单独生成报告" : "勾选至少 1 个名字才能生成报告");
  }

  /* 切换报告名单后只局部刷新相关节点，不做整页重绘：
     整页重绘会把用户展开的评审卡片收起，看起来像「点了没反应」 */
  function syncFinalistUi() {
    const picked = state.finalists || [];
    Array.prototype.forEach.call(view.querySelectorAll("[data-action='toggle-finalist']"), function (btn) {
      const on = picked.indexOf(btn.dataset.name) >= 0;
      btn.classList.toggle("on", on);
      btn.setAttribute("aria-pressed", on ? "true" : "false");
      btn.innerHTML = icon(on ? "check" : "plus", 13) +
        "<span>" + (on ? "已加入报告名单" : "加入报告名单") + "</span>";
    });
    const status = view.querySelector(".foot-status");
    if (status) status.innerHTML = finalistStatusHtml();
    const next = view.querySelector("[data-role='review-next']");
    if (next) next.disabled = picked.length === 0;
  }

  /* 从上次离开的视图开始，按依赖条件逐级回退到可安全进入的最近一步 */
  function resumeView() {
    const from = RESUME_ORDER.indexOf(state.lastView);
    const list = from >= 0 ? RESUME_ORDER.slice(from) : RESUME_ORDER;
    for (let i = 0; i < list.length; i++) {
      const v = list[i];
      const need = VIEW_REQUIREMENTS[v] || [];
      const ready = need.every(function (k) {
        const val = state[k];
        return Array.isArray(val) ? val.length > 0 : !!val;
      });
      if (ready) return v;
    }
    return "intake";
  }

  /* ---------- DOM 引用 ---------- */
  const appbar = document.getElementById("appbar");
  const view = document.getElementById("view");
  const toastEl = document.getElementById("toast");
  const overlay = document.getElementById("overlay");
  const sheetEl = document.getElementById("sheet");
  const modalWrap = document.getElementById("modalWrap");
  const modalEl = document.getElementById("modal");
  let toastTimer = null;

  /* 轻提示 */
  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add("on");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove("on"); }, 2200);
  }

  /* 打开底部抽屉 */
  function openSheet(html) {
    sheetEl.innerHTML = '<div class="sh-bar"></div>' + html;
    sheetEl.hidden = false;
    overlay.hidden = false;
  }

  /* 关闭底部抽屉 */
  function closeSheet() {
    sheetEl.hidden = true;
    if (modalWrap.hidden) overlay.hidden = true;
  }

  /* 打开居中弹窗 */
  function openModal(html) {
    modalEl.innerHTML = html;
    modalWrap.hidden = false;
  }

  /* 关闭居中弹窗 */
  function closeModal() {
    modalWrap.hidden = true;
    if (sheetEl.hidden) overlay.hidden = true;
  }

  /* ---------- 朗读 ----------
     只作为连读听感的辅助证据：字库标注的带声调拼音才是读音基准，
     系统语音对多音字的判断可能与标注不同，所以要在界面上明说。 */
  let speechWarned = false;

  /* 统一朗读入口：环境没有中文语音时提示一次，不让按钮静默失效 */
  function readAloud(text, slow) {
    if (!speechSupported()) {
      if (!speechWarned) {
        speechWarned = true;
        toast("当前浏览器不支持语音朗读，读音请以界面拼音标注为准");
      }
      return;
    }
    speakChinese(text, { slow: !!slow }).then(function (ok) {
      if (!ok && !speechWarned) {
        speechWarned = true;
        toast("当前设备没有可用的中文语音，读音请以界面拼音标注为准");
      }
    });
  }

  /* 找出文本里的多音字，用于朗读后的差异提示；没有多音字返回空串 */
  function polyHint(text) {
    const hits = String(text || "").split("").filter(function (c) {
      const ch = charOf(c);
      return ch && ch.poly;
    });
    return hits.length ? "含多音字「" + hits.join("」「") + "」，系统读音可能与标注不同" : "";
  }

  /* 名字卡与报告头的「听一遍」按钮；不带 poly 时要靠 polyHint 补提示 */
  function listenBtn(text, extraClass) {
    return '<button class="btn sm ghost listen' + (extraClass ? " " + extraClass : "") + '" data-action="listen" data-say="' + esc(text) + '" aria-label="朗读「' + esc(text) + '」">' +
      icon("volume", 13) + "<span>听一遍</span></button>";
  }

  /* ---------- 等待期的规则文案 ----------
     请求耗时不可控，这里只轮播「正在套用哪些规则」，让等待有信息可读；
     文案不模拟进度、不承诺剩余时间，真实请求返回后立即关闭。 */
  const STAGE_TIPS = {
    snapshot: [
      "按出生经度校正真太阳时，再定四柱",
      "统计天干地支的五行分布，判断日主旺衰",
      "扶抑、调候、格局三派各自取用",
      "三派票数一致时直接定方向，不一致再让你选"
    ],
    tone: [
      "按姓氏质感、排盘取用与父母期待生成方向",
      "每个方向对应一套用字、结构与平仄偏好",
      "方向只决定用字范围，不做吉凶判断"
    ],
    pools: [
      "先按姓氏的声母韵母预筛，撞音的字降为谨慎",
      "按取用五行与所选气质，把字分成建议与中性",
      "字库里带壁垒标记的字直接排除",
      "核对笔画与多音字，避免读写负担"
    ],
    generate: [
      "五种结构分别组名：入景、动宾、并列、虚词、单字",
      "检查平仄交替与连读响亮度，避开拗口组合",
      "重名等级来自壁垒清单与字频，只给等级不给百分比",
      "把上一轮标记「淘汰」的用字记入避雷"
    ],
    review: [
      "盲评只看名字本身，按五个维度逐项挑硬伤",
      "负面谐音命中记 P0，歧义外号记 P1",
      "重名等级与笔画偏繁也会写进问题清单",
      "通过、需修改、淘汰三种结论都要给依据"
    ],
    insight: [
      "把四柱、日主与取用方向翻译成通俗解释",
      "只讲结构与文化说明，不做吉凶判断",
      "结论以本地排盘为准，AI 只补充解释"
    ]
  };
  /* 轮播间隔：够读完一条短句，又不至于在长等待里显得静止 */
  const STAGE_TIP_INTERVAL_MS = 3200;
  /* 进入定调页前等待 AI 方向的超时：超时先用本地六种原型兜底，请求继续在后台跑 */
  const TONE_GATE_TIMEOUT_MS = 15000;

  /* 生成等待提示的文案节点；首条直接渲染，后续由 startTipRotation 轮播 */
  function stageTipHtml(stage, extraClass) {
    const tips = STAGE_TIPS[stage] || STAGE_TIPS.snapshot;
    return '<div class="sl-hint ai-wait stage-tip' + (extraClass ? " " + extraClass : "") + '" aria-hidden="true">' +
      '<span class="ai-dots"><i></i><i></i><i></i></span>' +
      '<span class="stage-tip-t">' + esc(tips[0]) + "</span>" +
    "</div>";
  }

  /* 在给定容器内轮播规则文案，返回停止函数；只有一条文案时不需要定时器 */
  function startTipRotation(scope, stage) {
    const tips = STAGE_TIPS[stage] || STAGE_TIPS.snapshot;
    const tipEl = scope && scope.querySelector(".stage-tip-t");
    if (!tipEl || tips.length < 2) return function () {};
    let index = 0;
    const timer = setInterval(function () {
      index = (index + 1) % tips.length;
      tipEl.textContent = tips[index];
      /* 重播淡入：先置空动画并强制回流，否则文本换了动画不会重新触发 */
      tipEl.style.animation = "none";
      void tipEl.offsetWidth;
      tipEl.style.animation = "";
    }, STAGE_TIP_INTERVAL_MS);
    return function () { clearInterval(timer); };
  }

  /* ---------- 阶段计算加载页 ----------
     只展示 AI 等待提示 + 规则文案；真实请求返回后立即关闭，不按阶段模拟进度
     或停留固定时长，避免用户对着假进度空等。
     task: () => Promise，返回本阶段的真实结果
     stage: STAGE_TIPS 的键，决定等待期间播放哪组规则文案
     title: 可选的等待标题，默认使用通用的「AI 正在思考中」 */
  function runStage(task, stage, title) {
    return new Promise(function (resolve, reject) {
      stageGateActive = true;
      modalEl.classList.add("stage-modal");
      openModal(
        '<div class="stage-load">' +
          '<div class="center">' +
            /* 印章 + 虚线转圈：等待期间保留本产品的视觉记号 */
            '<div class="stage-seal" aria-hidden="true"><span>名</span></div>' +
            '<div class="h3 mt16" aria-live="polite">' + esc(title || "AI 正在思考中，请稍等片刻…") + "</div>" +
            stageTipHtml(stage, "mt12") +
          "</div>" +
        "</div>"
      );
      const stopTips = startTipRotation(modalEl, stage);

      /* 关闭加载页，停掉文案轮播，把真实结果或异常交给调用方 */
      function stop(failure, value) {
        stopTips();
        stageGateActive = false;
        modalEl.classList.remove("stage-modal");
        closeModal();
        if (failure) reject(failure);
        else resolve(value);
      }

      Promise.resolve().then(task).then(function (value) {
        stop(null, value);
      }, function (error) {
        stop(error || new Error("计算失败"));
      });
    });
  }

  /* 报告结论由服务端随项目保存；打开报告时本地草稿没有就补拉一次，
     避免旧会话看不到「00 总结结论」整节 */
  async function ensureReportNarratives() {
    if (!state.reviews || !state.reviews.length) return;
    if (state.reportNarratives && Object.keys(state.reportNarratives).length) return;
    try {
      const remote = await Api.projectState();
      const narratives = remote && remote.state ? remote.state.reportNarratives : null;
      if (!narratives || !Object.keys(narratives).length) return;
      state.reportNarratives = narratives;
      save();
      if (state.view === "report") render(true);
    } catch (error) {
      console.warn("[取名有据] 报告结论补齐失败", error);
    }
  }

  /* 页面重绘；keepScroll 用于局部交互后保持滚动位置 */
  function render(keepScroll) {
    const y = window.scrollY;
    renderBar();
    renderRail();
    renderView();
    if (datePopoverOpen) positionCalendar();
    if (keepScroll) window.scrollTo(0, y);
    else window.scrollTo(0, 0);
  }

  /* 视图切换入口：进入排盘快照页前先确认 AI 解读已生成，未生成时弹窗等待，不先跳页；
     进入定调页前同样先等 AI 方向生成，超时才用本地原型兜底 */
  function go(next) {
    if (next === "snapshot" && needsSnapshotInsight()) {
      enterSnapshot();
      return;
    }
    if (next === "tone") {
      enterTone();
      return;
    }
    /* 进入报告时补齐 AI 总结结论：接口返回后会自行重绘，不阻塞页面打开 */
    if (next === "report") ensureReportNarratives();
    switchView(next);
  }

  /* 真正执行视图切换；不在入口处校验 AI 解读，供已确认可进入的调用方直接使用 */
  function switchView(next) {
    // 切屏时停掉上一屏的朗读，避免声音跟到下一屏
    stopSpeaking();
    // 切换视图时收起日期弹层，避免弹层跟到下一屏
    datePopoverOpen = false;
    state.view = next;
    // 记录最近一个业务视图，供首页「继续上次的起名」回到原进度；示例档案是只读页，不算进度
    if (next !== "home" && next !== "sample") state.lastView = next;
    // 离开报告时退出分享视图，避免下次误以脱敏态打开
    if (next !== "report") state.shareView = false;
    save();
    render(false);
  }

  /* 进入排盘页：AI 解读未生成时先用弹窗等待，成功或失败后再切换视图，
     失败时仍进入页面并保留页内重试入口，避免用户被永久挡在门外 */
  async function enterSnapshot() {
    if (!state.snapshot) { switchView("intake"); return; }
    if (needsSnapshotInsight()) await loadSnapshotInsight({ blocking: true });
    switchView("snapshot");
  }

  /* 是否需要先等 AI 解读：已有快照、尚无解读，且服务端未关闭该功能、当前也没有在等 */
  function needsSnapshotInsight() {
    return !!(state.snapshot && !hasSnapshotInsight() && !snapshotInsightDisabled && !state.snapshotInsightLoading);
  }

  /* AI 排盘解读是否已有可展示正文 */
  function hasSnapshotInsight() {
    return !!(state.snapshotInsight && state.snapshotInsight.text);
  }

  /* 进入定调页：方向未同步时先弹窗等 AI 生成，生成完再进页面；
     超时或失败才先用本地六种气质原型兜底进入，超时后请求继续在后台跑，
     完成时若用户还没选定方向，再把页面换成这次生成的方向 */
  async function enterTone() {
    if (!state.snapshot) { toast("请先排盘"); return; }
    if (toneGatePending) return;
    if (tonesSynced || state.tonesLoading) { switchView("tone"); return; }

    toneGatePending = true;
    let timedOut = false;
    try {
      await runStage(function () {
        return new Promise(function (resolve) {
          const timer = setTimeout(function () {
            timedOut = true;
            resolve(null);
          }, TONE_GATE_TIMEOUT_MS);
          /* ensureTones 内部已吞掉请求异常并返回 null，这里只负责收尾与清定时器 */
          ensureTones().then(function (result) {
            clearTimeout(timer);
            resolve(result);
          }, function () {
            clearTimeout(timer);
            resolve(null);
          });
        });
      }, "tone", "AI 正在生成起名方向，请稍等片刻…");
    } catch (e) {
      /* 生成失败也进入页面，由本地原型兜底 */
    } finally {
      toneGatePending = false;
    }

    switchView("tone");
    if (timedOut) {
      toast("AI 方向生成超时，先展示本地六种气质原型");
      ensureTones().then(function (late) {
        if (late && late.status === "ok" && !state.toneId && state.view === "tone") render(true);
      });
    }
  }

  /* 旧版横向步骤条：新布局由左栏与顶栏承担，保留空实现避免调用处报错 */
  function stepper() {
    return "";
  }

  /* 顶栏：返回 + 当前步骤 + 依据入口 + 档位标识 */
  function renderBar() {
    const isHome = state.view === "home";
    const isSample = state.view === "sample";
    const idx = STEPS.findIndex(function (s) { return s.id === state.view; });
    const stepNo = idx >= 0 ? idx + 1 : (state.view === "intake" ? 0 : 6);
    // 示例档案不属于六步流程，副标题直接标注只读，避免被误读成第 6 步
    const stepText = isSample ? "只读样例" : (stepNo > 0 ? "第 " + stepNo + " / 6 步" : "开始之前");
    const title = VIEW_TITLES[state.view] || "取名有据";
    const left = isHome
      ? '<div class="brand"><span class="seal">名</span>取名有据</div>'
      : '<button class="bar-back" data-action="back" aria-label="返回">' + icon("back", 14) + "</button>" +
        '<div><div class="bar-title">' + esc(title) + "</div>" +
        '<div class="bar-step">' + stepText + "</div></div>";
    appbar.innerHTML = left +
      '<div class="bar-meta">' +
        '<button class="btn ghost sm" data-action="open-basis">依据</button>' +
        '<span class="plan-flag ' + ((!state.billingEnabled || isFullPlan()) ? "on" : "") + '">' +
          (!state.billingEnabled ? "免费开放" : (isFullPlan() ? "已解锁" : "免费速览")) +
        "</span>" +
      "</div>";
  }

  /* 左栏：品牌、六步进度、当前上下文、边界入口（桌面显示） */
  function renderRail() {
    // 动态取节点：脚本可能在 React 完成挂载前被预加载，缓存引用会拿到 null
    const rail = document.getElementById("rail");
    if (!rail) return;
    // 首页与示例档案都属于「未进入流程」的预览态：六步只作方法预览，也不显示空的录入上下文
    const isPreview = state.view === "home" || state.view === "sample";
    const idx = STEPS.findIndex(function (s) { return s.id === state.view; });
    const stepHtml = STEPS.map(function (s, i) {
      // 预览态还没开始：六步只作方法预览，不标注「未开始」
      const cls = isPreview ? "pre" : (i < idx ? "done" : (i === idx ? "now" : ""));
      /* 已完成用红色对勾替代「已完成」三字，一眼能扫出进度；当前步保留文字 */
      const st = isPreview ? "" : (i < idx ? icon("check", 13) : (i === idx ? "当前" : ""));
      return '<li class="rail-step ' + cls + '">' +
        '<span class="n">' + String(i + 1).padStart(2, "0") + "</span>" +
        '<span class="t">' + s.name + "</span>" +
        '<span class="s">' + st + "</span></li>";
    }).join("");

    const it = state.intake || {};
    const s = state.snapshot;
    const dir = currentDirection();
    const tone = toneOf(state.toneId);
    const ctx = [];
    // 首页正文已经写明免费范围与用时，左栏不再重复
    if (!isPreview) {
      ctx.push("<b>姓</b> " + esc(it.surname || "—"));
      if (s) ctx.push("<b>四柱</b> " + s.pillars.map(function (p) { return p.v; }).join(" "));
      if (s) ctx.push("<b>精度</b> " + s.precision + " · " + esc(s.elapsedLabel || "—"));
      if (dir) ctx.push("<b>方向</b> " + esc(dir.label));
      if (tone) ctx.push("<b>定调</b> " + esc(tone.name.split(" · ")[0]));
      // 只统计当前方向仍可用的字，标灰保留的旧方向用字不计入名额
      if (activeSelected().length) ctx.push("<b>用字</b> " + activeSelected().length + " / " + MAX_SELECTED_CHARS);
      if (state.reportName) ctx.push("<b>报告</b> " + esc(state.reportName));
    }

    let ctxHtml = ctx.join("<br>");
    // 报告页把左栏换成章节索引，便于长文档跳转
    if (state.view === "report" && isFullPlan()) {
      const toc = [
        ["sec-01", "01", "命名结论"], ["sec-02", "02", "输入与排盘"], ["sec-03", "03", "三派取用"],
        ["sec-04", "04", "定调与用字"], ["sec-05", "05", "用字清单"], ["sec-06", "06", "姓名依据"],
        ["sec-07", "07", "独立评审"], ["sec-08", "08", "冰箱贴自测"], ["sec-09", "09", "版本与依据"],
        ["sec-10", "10", "边界声明"]
      ];
      /* 当前报告姓名有 AI 总结结论时，索引补一条 00；没有结论就不留死链接 */
      const tocName = state.reportName || reportableNames()[0];
      if (state.reportNarratives && state.reportNarratives[tocName]) {
        toc.unshift(["sec-00", "00", "总结结论"]);
      }
      ctxHtml = toc.map(function (r) {
        return '<a href="#' + r[0] + '" style="color:inherit;text-decoration:none">' + r[1] + "　" + r[2] + "</a>";
      }).join("<br>");
    }

    rail.innerHTML =
      '<div class="rail-brand"><span class="mark">名</span><div>' +
        '<div class="name">取名有据</div><div class="tagline">NAMING WITH EVIDENCE</div>' +
      "</div></div>" +
      '<ol class="rail-steps">' + stepHtml + "</ol>" +
      (ctxHtml ? '<div class="rail-ctx">' + ctxHtml + "</div>" : "") +
      '<div class="rail-foot">' +
        '<button class="rail-link" data-action="open-basis">依据与边界</button>' +
        '<div class="rail-ver">' + esc(DB.versions.snapshotRule) + " · " + esc(DB.versions.charlib || "") + "</div>" +
      "</div>";
  }

  /* ---------- 首页 ---------- */
  /* 封面式布局：左侧主张与行动，右侧示例字格档案，底部六步索引与免责 */
  /* 字库取样：按五行分层，每个五行取 3 字（两个一级 + 一个二级），
     只从「有典籍出处、且未标记为高频用字」的池子里取，
     保证墙上每个字都能追溯到依据，也不会把已被产品刻意回避的烂大街字当作门面。
     seed 只改变取样位置，让首页「换一批」能稳定地翻到不同字，同一 seed 下结果可复现 */
  function sampleLibraryWall(seed) {
    const offset = seed || 0;
    const elements = ["木", "水", "火", "土", "金"];
    const tiles = [];
    elements.forEach(function (el, elIndex) {
      const pool = DB.chars.filter(function (c) {
        return c.el === el && c.sourceKind === "classic" && !c.flag;
      });
      const first = pool.filter(function (c) { return c.level === 1; });
      const second = pool.filter(function (c) { return c.level === 2; });
      /* 每个五行错开步长，避免五组字同时向后平移同一距离 */
      const shift = offset * (elIndex + 1);
      const picks = [];
      if (first.length) picks.push(first[(Math.floor(first.length * 0.28) + shift) % first.length]);
      if (second.length) picks.push(second[(Math.floor(second.length * 0.5) + shift) % second.length]);
      if (first.length > 1) picks.push(first[(Math.floor(first.length * 0.72) + shift * 3) % first.length]);
      /* 某一五行不足 3 字时，用同五行剩余字补齐 */
      pool.forEach(function (c) {
        if (picks.length < Math.min(3, pool.length) && picks.indexOf(c) === -1) picks.push(c);
      });
      /* 取样位置重叠时可能拿到同一个字，去重后再补位 */
      const unique = picks.filter(function (c, i) { return picks.indexOf(c) === i; });
      pool.forEach(function (c) {
        if (unique.length < Math.min(3, pool.length) && unique.indexOf(c) === -1) unique.push(c);
      });
      unique.slice(0, 3).forEach(function (c) { tiles.push(c); });
    });
    return tiles;
  }

  function viewHome() {
    const hasDraft = hasProgress();
    const resume = resumeView();
    const charCount = Object.keys(DB.charMap || {}).length;
    const draftRow = hasDraft
      ? '<button class="draft-row" data-action="start">' +
          '<span class="dk">上次进度</span>' +
          '<span class="dv">' + esc(state.intake.surname || "未填姓氏") + "姓 · " + esc(VIEW_TITLES[resume] || "录入") + "</span>" +
          '<span class="da">继续 →</span></button>'
      : "";
    const stepList = STEPS.map(function (s, i) {
      return '<li><span class="sn">' + String(i + 1).padStart(2, "0") + "</span>" +
        '<span class="st">' + s.name + "</span></li>";
    }).join("");
    // 桌面端字库取样墙：把「有多少字」变成看得见的字格，按五行分层取样
    const wallTiles = sampleLibraryWall(wallSeed);
    /* 字格改成按钮：悬停露出拼音与五行色点，点开复用字义抽屉（只读，不改本轮用字） */
    const wallList = wallTiles.map(function (tile, i) {
      const title = tile.c + " " + tile.py + " · 五行" + tile.el + " · " + (tile.level === 1 ? "一级字" : "二级字") + "，点开看字义与出处";
      return '<button class="hw-tile" data-action="char-info" data-char="' + esc(tile.c) + '" data-readonly="1"' +
        ' style="--elc:' + EL_COLOR[tile.el] + ';animation-delay:' + (i * 24) + 'ms"' +
        ' title="' + esc(title) + '">' +
        '<span class="hw-el" aria-hidden="true"></span>' +
        '<span class="hw-c">' + esc(tile.c) + "</span>" +
        '<span class="hw-py">' + esc(tile.py) + "</span>" +
      "</button>";
    }).join("");

    return '<div class="home">' +
      '<div class="home-bg" aria-hidden="true"></div>' +
      '<div class="home-hero">' +
        '<div class="home-copy">' +
          '<div class="home-kicker"><span class="dot"></span>AI 参与 · 姓名档案 · 有据可查</div>' +
          '<h1 class="home-title">起名别再<span class="mark">靠感觉<svg viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true">' +
            '<path d="M1 7C22 2 46 9 99 4" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg></span>，<br>更别靠排行榜。</h1>' +
          '<p class="home-lede">翻榜单只会撞名。填一次出生信息，AI 定用字方向、逐字推荐并组名，每个名字都写清取用依据、字义出处和盲评结论。</p>' +
          /* 红笔批注：给封面加一点人手痕迹，而不是再加一块说明 */
          '<div class="home-margin"><span class="hm-label">批注</span>' +
            '<span class="hm-text">名字是给孩子用一辈子的，不是给排行榜用的。</span></div>' +
        "</div>" +
        '<div class="home-act">' +
          /* 主按钮与「重新开始」并排同一行：重启入口紧贴主行动，一眼可见 */
          '<div class="home-act-row">' +
            '<button class="btn primary" data-action="start">' +
              (hasDraft ? "继续上次的起名" : "开始 · 填出生信息") + " " + icon("arrow", 15) +
            "</button>" +
            '<button class="btn home-reset" data-action="reset">重新开始</button>' +
          "</div>" +
          '<div class="home-cta-note">免费看 3 个候选名 · 无需注册 · 约 3 分钟</div>' +
          draftRow +
        "</div>" +
        '<div class="home-card">' +
          '<div class="hc-head"><span class="hc-title">示例档案' + icon("arrow", 11) + "</span>" +
            '<span class="mono">' + charCount + " 字库 · 3 派</span></div>" +
          /* 名字用一条连续的「字牌」呈现，取代三个独立小方块 */
          '<div class="hc-band">' +
            '<div class="hc-cell"><span class="hc-ch">叶</span><span class="hc-py">yè</span></div>' +
            '<div class="hc-cell"><span class="hc-ch">知</span><span class="hc-py">zhī</span></div>' +
            '<div class="hc-cell"><span class="hc-ch">白</span><span class="hc-py">bái</span></div>' +
          "</div>" +
          '<div class="hc-rows">' +
            '<div class="sample-row"><span>取用</span><b>三派一致：取木泄秀、取水助身</b></div>' +
            '<div class="sample-row"><span>字义</span><b>知 · 智识；白 · 澄明</b></div>' +
            '<div class="sample-row"><span>盲评</span><b>五项通过 · 无叠韵、无谐音风险</b></div>' +
            '<div class="sample-row"><span>AI</span><b>定方向、荐字并组出候选，再补成立理由与盲评意见</b></div>' +
          "</div>" +
          '<div class="char-strip" aria-hidden="true">桐 柏 栖 栩 苏 澜 溪 沁 澄 秋 临 和</div>' +
          /* 样例印章：用 SVG 画，旋转后仍是矢量清晰边缘，不会像旋转文字那样发虚 */
          '<svg class="hc-stamp" viewBox="0 0 60 60" aria-hidden="true">' +
            '<rect x="1.5" y="1.5" width="57" height="57" rx="3"/>' +
            '<rect x="6" y="6" width="48" height="48" rx="2"/>' +
            '<text x="30" y="26" text-anchor="middle">样</text>' +
            '<text x="30" y="46" text-anchor="middle">例</text>' +
          "</svg>" +
          /* 整张卡片是一个链接，透明按钮覆盖全卡，保证键盘可达 */
          '<button class="hc-link" data-action="open-sample" aria-label="查看示例档案全文"></button>' +
        "</div>" +
        '<div class="home-wall">' +
          '<div class="hw-head">' +
            '<span>字库取样 ' + wallTiles.length + ' / ' + charCount + '</span>' +
            '<span class="hw-acts"><span>五行分层 · 一二级混排</span>' +
              '<button class="hw-shuffle" data-action="shuffle-wall" aria-label="换一批取样字">' + icon("refresh", 12) + "换一批</button>" +
            "</span>" +
          "</div>" +
          '<div class="hw-row">' + wallList + "</div>" +
        "</div>" +
      "</div>" +
      /* AI 参与说明带：把大模型在流程中真正做的三件事写清楚，
         同时说明它仍是补充角色——组名失败的兜底与硬校验由本地引擎完成 */
      '<div class="home-ai" aria-label="AI 在起名流程中的角色">' +
        '<div class="ha-head">' +
          '<span class="ha-k"><span class="ha-live" aria-hidden="true"></span>' +
            '<span class="ai-chip">AI</span>参与起名</span>' +
          '<span class="ha-note">AI 主组名，规则兜底</span>' +
        "</div>" +
        '<div class="ha-row">' +
          '<div class="ha-cell"><span class="ha-no">01</span>' +
            '<span class="ha-t">荐字</span>' +
            '<span class="ha-d">按姓氏、定调与取用五行补字，字库外的字标注「AI 释义」</span></div>' +
          '<div class="ha-cell"><span class="ha-no">02</span>' +
            '<span class="ha-t">组名</span>' +
            '<span class="ha-d">在你勾选的字与方向合格字里直接组候选，平仄与谐音由本地规则复核</span></div>' +
          '<div class="ha-cell"><span class="ha-no">03</span>' +
            '<span class="ha-t">理由与盲评</span>' +
            '<span class="ha-d">为每个候选名补充成立理由，并给出风险提示与总结结论</span></div>' +
        "</div>" +
        '<div class="ha-foot">AI 未启用或调用失败时自动回退本地字库组名，硬校验结果不受影响。</div>' +
      "</div>" +
      '<ol class="home-steps" aria-label="六步流程">' + stepList + "</ol>" +
      '<div class="home-foot">' +
        "<span>本产品输出姓名文化参考与候选集合，不提供命理预测。</span>" +
        '<span class="hf-links"><button data-action="open-basis">依据与边界</button></span>' +
      "</div>" +
    "</div>";
  }

  /* ---------- 示例档案：首页卡片的只读详情 ---------- */
  /* 复用报告版式展示一份完整样例；不读写用户状态，也不计入六步进度 */
  function viewSample() {
    const hasDraft = hasProgress();
    const charLibVersion = DB.versions.charLib || DB.versions.charlib || "";
    return '<div class="doc-head">' +
        '<div class="doc-title"><span>姓名报告 · 示例</span><span>只读样例</span></div>' +
        '<div class="doc-name">叶知白' + docSealHtml() + "</div>" +
        '<div class="doc-py">yè zhī bái</div>' +
        '<div class="doc-meta">结构 木 · 水 · 金 · 平仄 仄平平 · 重名 低 · 寓意 中上</div>' +
      "</div>" +
      '<div class="curve-note">示例数据：出生信息与结论仅用于展示报告版式，不写入你的进度；你的报告会按真实输入重新计算。</div>' +
      section("00", "总结结论",
        '<div class="narrative-card lead"><div class="nc-b"><span class="ai-chip">AI</span>' +
        '示例：叶知白音形义均衡，三派取用同向，盲评五维均通过；读音顺口、笔画清楚，适合作为独立报告的首选候选，仍建议家人实际使用三天再定。</div></div>'
      ) +
      section("01", "命名结论",
        dataRow("推荐名", '<b style="font-family:var(--serif);font-size:21px;letter-spacing:.08em">叶知白</b> <span class="mono muted">yè zhī bái</span>') +
        dataRow("取用", "三派一致：取木泄秀、取水助身") +
        dataRow("结构", "木 · 水 · 金；声调 仄 · 平 · 平") +
        dataRow("字义", "知 · 智识；白 · 澄明") +
        dataRow("重名", "低（同城同龄段抽样）")
      ) +
      section("02", "三派取用",
        dataRow("形法", "木：桐、柏、栖、栩") +
        dataRow("意象", "水：澜、溪、沁、澄") +
        dataRow("字义", "知、白：智识与澄明") +
        dataRow("结论", "三派同向，进入同一字池")
      ) +
      section("03", "五维盲评",
        dataRow("字义", verdictTag("通过", "pass") + " 知为智识，白为澄明，无生僻义") +
        dataRow("谐音", verdictTag("通过", "pass") + " 与姓氏连读无负面谐音") +
        dataRow("歧义外号", verdictTag("通过", "pass") + " 未发现可预判的外号") +
        dataRow("读音", verdictTag("通过", "pass") + " 仄平平，无叠韵") +
        dataRow("书写", verdictTag("通过", "pass") + " 三字笔画均衡，无生僻字")
      ) +
      section("04", "冰箱贴三日",
        dataRow("第 1 天", "把名字抄在卡片上，贴到冰箱门") +
        dataRow("第 2 天", "每天出声读一遍，听自己是否别扭") +
        dataRow("第 3 天", "仍然顺口就保留，否则换候选") +
        dataRow("结论", "保留，生成「叶知白」的独立报告")
      ) +
      section("05", "依据与边界",
        dataRow("输出范围", "姓名文化参考、音形义分析、候选集合") +
        dataRow("不提供", "命理预测、吉凶判断、改名建议") +
        dataRow("版本", esc(DB.versions.snapshotRule) + " · " + esc(charLibVersion))
      ) +
      '<div class="disclaimer">' + esc(DB.disclaimer) + "</div>" +
      footbar("示例档案 · 只读<br>不计入你的进度",
        '<button class="btn primary" data-action="start">' +
          (hasDraft ? "继续上次的起名" : "开始自己的起名") + "</button>");
  }

  /* ---------- 出生日期与时辰控件 ---------- */
  /* 补零：保证 YYYY-MM-DD 与 HH 的固定宽度 */
  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  /* 本地日期格式化为 YYYY-MM-DD */
  function ymd(date) {
    return date.getFullYear() + "-" + pad2(date.getMonth() + 1) + "-" + pad2(date.getDate());
  }

  /* 时辰的两个整点区间文案，如 13:00–15:00 */
  function hourRange(hour) {
    return pad2(hour.start) + ":00–" + pad2(hour.end) + ":00";
  }

  /* 由具体出生时间反查所属时辰；子时跨午夜需单独判断 */
  function hourBranchOf(timeStr) {
    const matched = /^(\d{1,2}):(\d{2})$/.exec(timeStr || "");
    if (!matched) return null;
    const hour = Number(matched[1]);
    return DB.hours.find(function (h) {
      return h.start < h.end
        ? hour >= h.start && hour < h.end
        : hour >= h.start || hour < h.end;
    }) || null;
  }

  /* 生成公历 + 农历双行日历弹层；每格下方显示农历日名，初一显示月份 */
  function renderCalendar(selectedDate) {
    const cursor = calendarCursor || (selectedDate ? selectedDate.slice(0, 7) : ymd(new Date()).slice(0, 7));
    const parts = cursor.split("-");
    const year = Number(parts[0]);
    const month = Number(parts[1]);

    const firstDay = new Date(year, month - 1, 1);
    const gridStart = new Date(year, month - 1, 1 - firstDay.getDay());
    const todayStr = ymd(new Date());
    let cells = "";
    for (let i = 0; i < 42; i++) {
      const d = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
      const dateStr = ymd(d);
      const lunar = solarToLunar(dateStr);
      const cls = [
        "cal-day",
        d.getMonth() !== month - 1 ? "is-out" : "",
        dateStr === selectedDate ? "is-on" : "",
        dateStr === todayStr ? "is-today" : ""
      ].filter(Boolean).join(" ");
      cells += '<button type="button" class="' + cls + '" data-action="cal-pick" data-date="' + dateStr + '">' +
        '<span class="cd-solar">' + d.getDate() + "</span>" +
        '<span class="cd-lunar">' + esc(lunar ? lunarCellLabel(lunar) : "") + "</span>" +
      "</button>";
    }

    const selectedLunar = solarToLunar(selectedDate);
    const footText = selectedLunar ? "农历 " + esc(selectedLunar.text) : "请选择公历日期";
    return '<div class="cal" role="dialog" aria-label="选择出生日期">' +
      '<div class="cal-head">' +
        '<span class="cal-month">' + year + " 年 " + pad2(month) + " 月</span>" +
        '<span class="cal-nav">' +
          '<button type="button" data-action="cal-shift" data-step="-12" aria-label="上一年">«</button>' +
          '<button type="button" data-action="cal-shift" data-step="-1" aria-label="上个月">‹</button>' +
          '<button type="button" data-action="cal-shift" data-step="1" aria-label="下个月">›</button>' +
          '<button type="button" data-action="cal-shift" data-step="12" aria-label="下一年">»</button>' +
        "</span>" +
      "</div>" +
      '<div class="cal-week"><span>日</span><span>一</span><span>二</span><span>三</span><span>四</span><span>五</span><span>六</span></div>' +
      '<div class="cal-grid">' + cells + "</div>" +
      '<div class="cal-foot"><span class="cf-lunar">' + footText + "</span>" +
        '<button type="button" data-action="cal-today">今天</button></div>' +
    "</div>";
  }

  /* 日历默认向下展开；下方空间不足且上方更宽裕时翻到日期字段上方 */
  function positionCalendar() {
    const calEl = document.querySelector(".cal");
    const triggerEl = document.querySelector(".date-trigger");
    if (!calEl || !triggerEl) return;
    calEl.classList.remove("cal-up");
    const rect = triggerEl.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom - 12;
    const spaceAbove = rect.top - 12;
    /* 只有上方能完整放下时才翻转，否则保持向下展开由页面滚动兜底 */
    if (calEl.offsetHeight > spaceBelow && spaceAbove >= calEl.offsetHeight) {
      calEl.classList.add("cal-up");
    }
  }

  /* 十二时辰环形选择器：子时在正上方，每个扇区覆盖 30°，点击即选中 */
  function shichenDial(selectedName) {
    const cx = 120;
    const cy = 120;
    const rOut = 112;
    const rIn = 68;
    const point = function (r, angle) {
      return (cx + r * Math.cos(angle)).toFixed(2) + " " + (cy + r * Math.sin(angle)).toFixed(2);
    };
    const sectors = DB.hours.map(function (h, i) {
      const mid = (-90 + i * 30) * Math.PI / 180;
      const start = mid - Math.PI / 12;
      const end = mid + Math.PI / 12;
      /* 外弧顺时针、内弧逆时针，围成一个环形扇区 */
      const d = "M" + point(rOut, start) +
        " A" + rOut + " " + rOut + " 0 0 1 " + point(rOut, end) +
        " L" + point(rIn, end) +
        " A" + rIn + " " + rIn + " 0 0 0 " + point(rIn, start) + " Z";
      const tx = (cx + (rOut + rIn) / 2 * Math.cos(mid)).toFixed(2);
      const ty = (cy + (rOut + rIn) / 2 * Math.sin(mid)).toFixed(2);
      const on = h.name === selectedName;
      return '<g class="sh-sector' + (on ? " on" : "") + '" role="button" tabindex="0"' +
        ' data-action="pick-branch" data-branch="' + h.name + '"' +
        ' aria-label="' + h.name + " " + hourRange(h) + '">' +
        '<path class="sh-path" d="' + d + '"></path>' +
        '<text class="sh-branch" x="' + tx + '" y="' + ty + '" text-anchor="middle" dominant-baseline="central">' + h.branch + "</text>" +
      "</g>";
    }).join("");
    const active = DB.hours.find(function (h) { return h.name === selectedName; }) || DB.hours[0];

    return '<div class="shichen">' +
      '<svg class="sh-dial" viewBox="0 0 240 240" role="group" aria-label="十二时辰选择">' +
        sectors +
        '<text class="sh-center-branch" x="120" y="112" text-anchor="middle" dominant-baseline="central">' + active.branch + "</text>" +
        '<text class="sh-center-range" x="120" y="140" text-anchor="middle" dominant-baseline="central">' + hourRange(active) + "</text>" +
      "</svg>" +
      '<div class="sh-note">' +
        "<b>" + active.name + " · " + hourRange(active) + "</b>" +
        "<span>每格两小时，子时跨午夜（23:00–01:00）。点圆盘或按 Tab 后回车选择。</span>" +
        "<span>记不清具体时刻就用「只知道日期」，排盘会并列十二时辰。</span>" +
      "</div>" +
    "</div>";
  }

  /* ---------- 第 0 步：出生信息 ---------- */
  function viewIntake() {
    const it = state.intake;
    /* 均时差依赖出生日期，提示文案必须与排盘用同一份出生信息 */
    const corr = solarCorrection(it.city, it.lon, it.noCorrect, it);
    /* 本地未收录时的文案与异步查询后的提示保持一致 */
    const corrText = corrHintText(corr, it);
    const cities = DB.cities.map(function (c) { return '<option value="' + c[0] + '">'; }).join("");
    const timeBranch = hourBranchOf(it.time);
    const timeField = it.precision === "A"
      ? '<div class="field"><label>出生时间 <span class="req">*</span></label><input type="time" data-field="time" value="' + esc(it.time) + '">' +
          (timeBranch ? '<span class="hint">落入 ' + esc(timeBranch.name) + " · " + hourRange(timeBranch) + "</span>" : "") +
        "</div>"
      : it.precision === "B"
        ? '<div class="field"><label>出生时间</label><span class="hint">精度 B：只记录时辰，不记录具体分钟</span></div>'
        : '<div class="field"><label>出生时间</label><span class="hint">精度 C：并列十二时辰，结论只作倾向</span></div>';
    const branchField = it.precision === "B"
      ? '<div class="field full"><label>出生时辰 <span class="req">*</span></label>' + shichenDial(it.hourBranch) + "</div>"
      : "";
    const lunar = solarToLunar(it.date);
    const dateField =
      '<div class="field" id="f-date"><label>出生日期 <span class="req">*</span></label>' +
        '<div class="date-picker">' +
          '<button type="button" class="date-trigger' + (datePopoverOpen ? " on" : "") + '" data-action="toggle-date" aria-expanded="' + (datePopoverOpen ? "true" : "false") + '">' +
            '<span class="dt-main">' +
              '<span class="dt-solar mono' + (it.date ? "" : " ph") + '">' + esc(it.date || "选择日期") + "</span>" +
              '<span class="dt-lunar">' +
                (lunar ? "农历 " + esc(lunar.text) : (it.date ? "该日期超出农历换算范围" : "点选公历，自动换算农历")) +
              "</span>" +
            "</span>" + icon("calendar", 16) +
          "</button>" +
          (datePopoverOpen ? renderCalendar(it.date) : "") +
        "</div>" +
        '<span class="err">请选择完整的出生日期</span>' +
      "</div>";

    return eyebrow("开始之前 · 出生信息") +
      verdict("先排一张盘", "出生时间决定四柱。快照会标明精度、校正方式与规则版本，方便逐项核对。") +
      '<div class="form-grid mt12">' +
        '<div class="field" id="f-surname"><label>宝宝姓氏 <span class="req">*</span></label>' +
          '<input data-field="surname" value="' + esc(it.surname) + '" maxlength="2" placeholder="如：叶" autocomplete="off">' +
          '<span class="err">请输入字库已收录的姓氏</span></div>' +
        '<div class="field"><label>性别</label><div class="seg">' +
          ["女", "男", "暂不设置"].map(function (g) {
            return '<button data-action="gender" data-value="' + g + '" class="' + (it.gender === g ? "on" : "") + '">' + g + "</button>";
          }).join("") + "</div></div>" +
        dateField +
        timeField +
        branchField +
        '<div class="field full" id="f-precision"><label>时间精度 <span class="req">*</span></label><div class="seg">' +
          [["A", "精确到分钟"], ["B", "只知道时辰"], ["C", "只知道日期"]].map(function (p) {
            return '<button data-action="precision" data-value="' + p[0] + '" class="' + (it.precision === p[0] ? "on" : "") + '">' + p[0] + " · " + p[1] + "</button>";
          }).join("") + "</div>" +
          (it.precision === "C" ? '<span class="hint" style="color:var(--warn)">仅凭日期会并列排出十二时辰，建议补录时间。</span>' : "") +
        "</div>" +
        '<div class="field full" id="f-city"><label>出生地 <span class="req">*</span></label>' +
          '<input data-field="city" value="' + esc(it.city) + '" list="city-list" placeholder="如：杭州；境外可先填城市，再展开更多信息手填经度" autocomplete="off">' +
          '<datalist id="city-list">' + cities + "</datalist>" +
          '<span class="hint" id="corrHint">' + corrText + "</span></div>" +
      "</div>" +
      '<details class="fold"><summary>更多信息（经度 / 不校正 / 期待 / 剖宫产）</summary><div class="fold-b">' +
        '<div class="form-grid">' +
          '<div class="field"><label>出生地经度</label><input type="number" step="0.1" min="-180" max="180" data-field="lon" value="' + esc(it.lon) + '" placeholder="如：139.7"><span class="hint">手填后优先于城市库</span></div>' +
          '<div class="field"><label>校正方式</label><label class="checkline" style="margin-top:8px"><input type="checkbox" data-field="noCorrect"' + (it.noCorrect ? " checked" : "") + '><span>不校正真太阳时，按填写时间原样计算</span></label></div>' +
          '<div class="field full"><label>父母期待与避讳（选填）</label><textarea data-field="notes" placeholder="如：希望名字安静、耐读，不要网红感；避开长辈用字。">' + esc(it.notes) + "</textarea></div>" +
        "</div>" +
        '<label class="checkline mt8"><input type="checkbox" data-field="cesarean"' + (it.cesarean ? " checked" : "") + '><span>这是计划剖宫产时间，实际出生时间可能不同</span></label>' +
      "</div></details>" +
      footbar("必填 4 项<br>姓氏 / 日期 / 精度 / 出生地",
        '<button class="btn primary" data-action="run-snapshot">生成排盘快照 ' + icon("arrow", 13) + "</button>");
  }

  /* ---------- 第 1 步：排盘快照 ---------- */
  function viewSnapshot() {
    const s = state.snapshot;
    if (!s) return emptyBlock("还没有排盘快照", "请先录入出生信息。", "去录入", "go-intake");

    const wxEntries = ELEMENTS.map(function (el) {
      return { el: el, n: s.wuxing[el] || 0 };
    });
    const wxCounts = wxEntries.map(function (e) { return e.n; });
    const wxMax = Math.max.apply(null, wxCounts);
    const wxMin = Math.min.apply(null, wxCounts);
    // 分布摘要只陈述计数高低，不写“缺某行/补运”这类命理措辞
    let wxSummary = "";
    if (wxMax === wxMin) {
      wxSummary = "五类计数持平，各 " + wxMax + " 处。";
    } else {
      const maxEls = wxEntries.filter(function (e) { return e.n === wxMax; }).map(function (e) { return e.el; });
      const minEls = wxEntries.filter(function (e) { return e.n === wxMin; }).map(function (e) { return e.el; });
      wxSummary = "最多：" + maxEls.join("、") + " " + wxMax + " 处；最少：" + minEls.join("、") + " " + wxMin + " 处。";
    }

    const wxRows = ELEMENTS.map(function (el) {
      const n = s.wuxing[el] || 0;
      // 0 值不留色块，避免看起来像“有一点点”；非 0 保证最细 8% 可见
      const w = n === 0 ? 0 : (s.wuxingMax ? Math.max(8, Math.round(n / s.wuxingMax * 100)) : 0);
      /* 五行色点与条形用同一低饱和色，让分布图有颜色可辨而不是五条一样的灰 */
      return '<div class="wx-row' + (n === 0 ? " is-zero" : "") + '" style="--elc:' + EL_COLOR[el] + '">' +
        '<span class="wx-el">' + el + '</span>' +
        '<span class="wx-track"><span class="wx-fill" style="width:' + w + '%;background:var(--elc)"></span></span>' +
        '<span class="wx-n mono">' + (n === 0 ? "—" : n) + "</span></div>";
    }).join("");

    const schoolsHtml = s.schools.map(function (sc) {
      // 只知日期时三派都按十二时辰取并集，标签不能写成「与另两派分歧」
      const verdictLabel = sc.verdict === "一致" ? "与三派一致" : (s.precision === "C" ? "十二时辰并集" : "与另两派分歧");
      return '<div class="school-line">' +
        '<span class="sl-t">' + sc.name + " · " + verdictLabel + "</span>" +
        '<span class="sl-v">' + sc.elements.join("·") + "</span>" +
        '<span class="sl-d">' + esc(sc.reason) + "</span>" +
      "</div>";
    }).join("");

    const notes = s.notes.map(function (n) { return "<li>" + esc(n) + "</li>"; }).join("");
    const dirs = currentDirections();
    const activeDir = currentDirection();
    const dirCards = dirs.list.map(function (d) {
      return '<button class="dir-card' + (activeDir && activeDir.id === d.id ? " on" : "") + '" data-action="pick-direction" data-dir="' + d.id + '">' +
        '<div class="dc-head"><span class="dc-letter">方向 ' + d.letter + "</span>" +
          '<span class="dc-label">' + d.label + "</span>" +
          '<span class="dc-vote">' + d.voteText + "</span></div>" +
        '<div class="dc-ex">' + d.sample.join(" ") + "</div>" +
        '<div class="dc-why">' + esc(d.why) + "</div>" +
        '<div class="dc-el">取 ' + d.elements.join("、") + "</div>" +
      "</button>";
    }).join("");

    const pillarsHtml = s.pillars.map(function (p) {
      return '<div class="pillar"><div class="p-k">' + p.k + '</div><div class="p-v">' + p.v + '</div><div class="p-el">' + p.el + "</div></div>";
    }).join("");
    const lunarInput = solarToLunar(s.primary.dateLabel);

    /* AI 解读随排盘自动生成：生成中显示等待提示，失败或未开启时保留手动重试入口 */
    const insight = state.snapshotInsight;
    const hasInsight = !!(insight && insight.text);
    let insightBody;
    if (state.snapshotInsightLoading) {
      insightBody = '<div class="curve-note">AI 正在解读排盘，请稍等片刻…</div>' +
        stageTipHtml("insight", "mt8");
    } else if (hasInsight && state.snapshotInsightOpen) {
      insightBody = '<div class="narrative-card lead"><div class="nc-k"><span class="ai-chip">AI</span>排盘解读</div>' +
          '<div class="nc-b">' + esc(insight.text) + "</div></div>" +
        '<button class="link-btn mt8" data-action="hide-snapshot-insight">收起</button>';
    } else {
      insightBody = '<div class="curve-note">让 AI 用通俗语言解释四柱、日主与取用方向；只做结构与文化说明，不做吉凶判断。</div>' +
        '<button class="btn sm mt8" data-action="load-snapshot-insight">' +
          (hasInsight ? "查看 AI 解读" : "生成 AI 解读") + "</button>";
    }

    return eyebrow("第 1 步 · 排盘快照") +
      verdict("日主 <span class=\"hl\">" + esc(s.strength.dayEl) + "</span> · " + esc(s.strength.label) + " · 取 " + esc(s.schools[0].elements.join(" / ")),
        esc(wxSummary) + " 票型 " + esc(dirs.voteSummary) + "。") +
      '<div class="pillars mt12">' + pillarsHtml + "</div>" +
      '<div class="wx-bars">' + wxRows + "</div>" +
      (s.reportNote ? '<div class="curve-note warn mt12">' + esc(s.reportNote) + "</div>" : "") +
      section("01", "AI 解读", insightBody, '<span class="ai-chip">AI</span>自动生成') +
      fold("输入与校正 · " + esc(s.primary.dateLabel) + " · " + esc(s.precisionLabel) + " " + esc(s.precision),
        dataRow("出生时间", esc(s.primary.dateLabel) + " " + esc(s.input.time || s.input.hourBranch || "仅日期") +
          (lunarInput ? " · 农历" + esc(lunarInput.text) : "")) +
        dataRow("出生地", esc(s.input.city || "未填写")) +
        dataRow("校正结果", esc(s.elapsedLabel)) +
        dataRow("规则版本", '<span class="mono">' + esc(s.version) + "</span>")) +
      section("02", "这一轮的方向",
        (dirs.consensus
          ? '<div class="row"><span class="row-k">结论</span><span class="row-v">' + esc(dirs.summary) + ' · 三派一致，无需选择</span></div>'
          : '<div class="dir-grid">' + dirCards + "</div>"),
        dirs.consensus
          ? "一致"
          : '<button class="link-btn" data-action="auto-direction">我都不确定，帮我选</button>') +
      fold("三派原始依据与规则说明",
        '<div class="tiny muted">' + (dirs.note ? esc(dirs.note) + "　" : "") + "方向默认取票数更多的一边，只影响本轮用字，切换不消耗生成轮次。</div>" +
        '<div class="tiny muted">日主 <b>' + esc(s.strength.dayEl) + "</b> · 判定 <b>" + esc(s.strength.label) + "</b></div>" +
        '<div class="tiny muted" style="line-height:1.7;margin-top:4px">' + esc(s.strength.basis.join("；")) + "</div>" +
        '<div class="school-list mt8">' + schoolsHtml + "</div>" +
        '<ul class="tiny muted" style="padding-left:16px;margin-top:8px;line-height:1.75">' + notes + "</ul>") +
      footbar("快照 v1 · 精度 " + esc(s.precision) + "<br>可修改输入后重排",
        '<button class="btn" data-action="edit-intake">改信息</button>' +
        '<button class="btn primary" data-action="go-tone">去定调 ' + icon("arrow", 13) + "</button>");
  }

  /* ---------- 第 2 步：定调 ---------- */
  function viewTone() {
    if (!state.snapshot) return emptyBlock("缺少排盘快照", "定调需要先完成排盘。", "去排盘", "go-intake");
    const surname = state.intake.surname;
    const q = DB.surnameQuality[surname] || DB.defaultQuality;
    const suggestions = suggestTones(state.expectation);
    const tone = toneOf(state.toneId);
    const list = toneList();
    const isAi = !!(state.aiTones && state.aiTones.status === "ok");
    const recommended = q.recommended.map(function (id) { return DB.toneMap[id] ? DB.toneMap[id].name.split(" · ")[0] : id; }).join("、");
    const conflict = q.conflict.map(function (id) { return DB.toneMap[id] ? DB.toneMap[id].name.split(" · ")[0] : id; }).join("、");

    /* 方向已在进入页面前取好：AI 有结果展示 AI 方向，否则展示本地六种原型 */
    const toneRows = list.map(function (t) {
        return '<button class="tone-opt' + (state.toneId === t.id ? " on" : "") + '" data-action="pick-tone" data-tone="' + esc(t.id) + '">' +
          '<span class="to-main">' +
            '<span class="tn">' + esc(t.name) + "</span>" +
            '<span class="td">' + esc(t.desc) + "</span>" +
            (t.why ? '<span class="to-why">' + esc(t.why) + "</span>" : "") +
            (t.examples && t.examples.length ? '<span class="to-ex">' + t.examples.join(" ") + "</span>" : "") +
            ((t.tags || []).length ? '<span class="to-tags">' + t.tags.map(esc).join(" · ") + "</span>" : "") +
          "</span>" +
          '<span class="pick">' + icon("check", 10) + "</span>" +
        "</button>";
      }).join("");

    const listNote = isAi
      ? '<span class="ai-chip">AI</span>按姓氏质感、排盘取用与你的期待生成了 ' + list.length + " 个方向；先选气质，再进筛字。" +
        '　<button class="link-btn" data-action="refresh-tones">换一批方向</button>'
      : "AI 未启用或暂不可用，先展示本地六种气质原型。" +
        '　<button class="link-btn" data-action="refresh-tones">重新生成方向</button>';

    /* 建议方向只对本地原型有意义：AI 方向由模型按同一姓氏重新组合 */
    const suggestionButtons = !isAi && suggestions.length
      ? '<div class="form-note mt4">可优先考虑：' + suggestions.map(function (id) {
          const t = DB.toneMap[id];
          return '<button class="btn sm ghost" style="padding:0 4px" data-action="pick-tone" data-tone="' + id + '">' + t.name.split(" · ")[0] + "</button>";
        }).join("") + "</div>"
      : "";

    const constraintHtml = tone
      ? section("约束", "本轮用字",
          '<div class="constraint">' +
            '<div class="c-item"><div class="c-k">字类偏好</div><div class="c-v">' + esc(tone.charPref) + "</div></div>" +
            '<div class="c-item"><div class="c-k">结构偏好</div><div class="c-v">' + esc(tone.structurePref) + "</div></div>" +
            '<div class="c-item"><div class="c-k">平仄偏好</div><div class="c-v">' + esc(tone.pingzePref) + "</div></div>" +
            '<div class="c-item"><div class="c-k">寓意写法</div><div class="c-v">' + promBand(tone.promLimit) + "</div></div>" +
          "</div>" +
          (q.conflict.indexOf(tone.id) >= 0
            ? '<div class="curve-note warn">姓氏质感偏' + esc(q.label) + "，与该方向的匹配度较低；仍可继续，组名时可能更容易别扭。</div>"
            : (tone.ai
                ? '<div class="curve-note ok">按「' + esc(surname) + "」的姓氏质感与排盘取用生成；选中后字池会按这个方向重算。</div>"
                : '<div class="curve-note ok">与「' + esc(surname) + "」的姓氏质感匹配良好。</div>")),
          esc(tone.name.split(" · ")[0]))
      : "";

    return eyebrow("第 2 步 · 定调") +
      verdict("先定名字的气质", "选一个方向，决定这一轮允许出现什么字、什么结构、什么寓意写法。") +
      fold("姓氏「" + surname + "」的质感与建议方向",
        dataRow("姓氏质感", "<b>" + esc(surname) + "</b> · " + esc(q.label) + " · " + esc(q.desc)) +
        dataRow("建议方向", esc(recommended) + (conflict ? "；谨慎 " + esc(conflict) : "")),
        false) +
      '<div class="form-note mt12">' + listNote + "</div>" +
      '<div class="tone-list">' + toneRows + "</div>" +
      constraintHtml +
      fold("补充父母期待（选填）",
        '<div class="field full"><label>期望描述</label><textarea data-field="expectation" maxlength="60" placeholder="一句话描述你希望名字给人的感觉">' + esc(state.expectation) + "</textarea></div>" +
        suggestionButtons +
        '<div class="form-note mt4">这句期待会参与 AI 筛字与荐字理由；改完后可点「换一批方向」重排方向，进入筛字时会按新描述重新选字。</div>',
        !!state.expectation) +
      footbar("已选 <b>" + (tone ? esc(tone.name.split(" · ")[0]) : "尚未选择") + "</b><br>定调不改变排盘结论",
        '<button class="btn primary" data-action="go-chars"' + (state.toneId ? "" : " disabled") + ">进入筛字 " + icon("arrow", 13) + "</button>");
  }

  /* ---------- 第 3 步：筛字 ---------- */
  function viewChars() {
    if (!state.snapshot || !state.toneId) return emptyBlock("还差一步", "请先完成排盘并选定气质。", "去定调", "go-tone");
    const school = currentSchool();
    const dir = currentDirection();
    const dirs = currentDirections();
    const tone = toneOf(state.toneId);

    /* 字池由服务端下发：未取到之前只展示骨架，不本地调用规则引擎 */
    const cached = poolsForCurrent();
    if (!cached) {
      if (!poolsRequest) {
        ensurePools().then(function (result) { if (result) render(true); });
      }
      return eyebrow("第 3 步 · 筛字") +
        verdict("AI 正在思考中，请稍等片刻…") +
        '<div class="mt16"><div class="skeleton sk-line" style="width:36%"></div>' +
          '<div class="chars mt12">' + Array.from({ length: 18 }).map(function () { return '<span class="skeleton" style="aspect-ratio:1/1;border-radius:4px"></span>'; }).join("") + "</div></div>";
    }

    const pools = cached.pools;
    const selectedSet = new Set(state.selected);
    const poolSet = new Set(pools.recommend.concat(pools.neutral, pools.caution, pools.ai || []).map(function (c) { return c.c; }));
    /* 换方向后，旧勾选里不在新字池的字只标灰保留，不删除、也不参与本轮生成 */
    const selectedOut = state.selected.filter(function (c) { return !poolSet.has(c); });
    const activeCount = state.selected.length - selectedOut.length;

    /* 字卡分两区：上半汉字负责选中，下半拼音负责看释义；两区用细线隔开，避免误触。
       格子窄到移动端只有约 51px，放不下第三个喇叭热区，字级朗读走长按（见事件区） */
    function chip(ch) {
      const on = selectedSet.has(ch.c);
      const strokeText = ch.strokes ? ch.strokes + "画" : "笔画待核";
      return '<div class="ch' + (on ? " on" : "") + '">' +
        '<button class="ch-main" data-action="toggle-char" data-char="' + ch.c + '" aria-pressed="' + (on ? "true" : "false") + '" title="' + esc(ch.py) + " · " + strokeText + ' · 长按听读音">' +
          '<span class="ch-c">' + ch.c + "</span>" +
        "</button>" +
        '<button class="ch-info" data-action="char-info" data-char="' + ch.c + '" aria-label="查看「' + ch.c + '」的字义与出处">' +
          '<span class="ch-p">' + esc(ch.py) + '</span><span class="ch-arrow">›</span>' +
        "</button>" +
      "</div>";
    }

    function group(title, sub, list) {
      if (!list.length) return "";
      return '<div class="char-group"><div class="g-title">' + title + '<span class="sub">' + sub + "</span></div>" +
        '<div class="chars">' + list.map(chip).join("") + "</div></div>";
    }

    /* 次要字组：默认折叠，把首屏留给可用的两组 */
    function groupFold(title, sub, chipsHtml) {
      if (!chipsHtml) return "";
      return '<details class="fold char-fold"><summary>' + title + '<span class="sub">' + sub + '</span></summary><div class="chars">' + chipsHtml + "</div></details>";
    }

    const blockedChips = pools.blocked.map(function (ch) {
      return '<button class="ch single blocked" data-action="blocked-char" data-char="' + ch.c + '" title="' + esc(ch.flag) + '">' +
        '<span class="ch-c">' + ch.c + '</span><span class="ch-p">' + esc(ch.py) + "</span></button>";
    }).join("");

    const outChips = selectedOut.map(function (c) {
      const ch = charOf(c);
      if (!ch) return "";
      return '<button class="ch single on off" data-action="toggle-char" data-char="' + ch.c + '" title="不在当前方向字池，暂不参与本轮">' +
        '<span class="ch-c">' + ch.c + '</span><span class="ch-p">' + esc(ch.py) + "</span></button>";
    }).join("");

    const preview = activeSelected().slice(0, 8).join(" ");
    /* AI 荐字优先：成功时直接补齐 16 个名额，不再展示重复度高的字库补用；
       AI 产出不足时才用字库字补位，AI 未启用或失败则回退本地建议组 */
    const recommended = recommendedChars(pools);
    const aiMode = !!(pools.ai && pools.ai.length);
    const aiStatus = (cached.aiStatus && cached.aiStatus.status) || "";
    const autoPickCount = Math.min(recommended.length, MAX_SELECTED_CHARS);
    const recommendRest = aiMode
      ? (recommended.length < MAX_SELECTED_CHARS
          ? pools.recommend.slice(0, MAX_SELECTED_CHARS - recommended.length)
          : [])
      : pools.recommend.slice(recommended.length);
    const aiOutCount = recommended.filter(function (c) { return c.inLib === false; }).length;
    /* 回退提示：AI 没出结果时明确告诉用户当前用的是什么、可以重试，
       否则页面只剩「推荐用字」而没有 AI 角标，看起来像功能没做 */
    const aiFallbackNote = aiMode ? "" :
      '<div class="curve-note mt8">' +
        (aiStatus === "fallback" ? "AI 荐字本次没有返回可用结果，已回退到字库推荐。" : "AI 荐字未启用，当前为字库推荐。") +
        '<button class="link-btn" data-action="retry-ai-chars" style="margin-left:6px">重新请求 AI</button>' +
      "</div>";
    /* 期待描述会进入 AI 荐字提示词：有值时在结论行展示，避免用户以为填写后没生效 */
    const expectationText = normalizeExpectation(state.expectation);
    const toneBasis = "「" + esc(tone.name) + "」" + (expectationText ? "、「" + esc(expectationText) + "」" : "");

    return eyebrow("第 3 步 · 筛字") +
      verdict("已选 <span class=\"hl\">" + activeCount + "</span> / " + MAX_SELECTED_CHARS + " 个字",
        (aiMode ? "AI 已按" + toneBasis + "与「" + esc(dir ? dir.label : school.name) + " · 取 " + esc(school.elements.join("·")) + "」荐字，" : "字池按" + toneBasis + "与「" + esc(dir ? dir.label : school.name) + " · 取 " + esc(school.elements.join("·")) + "」预筛，") +
        "并避开姓氏「" + esc(state.intake.surname) + "」的声韵冲突。") +
      '<div class="tool-line">' +
        '<span class="tl-note">' + (selectedOut.length ? "另有 " + selectedOut.length + " 个旧方向用字暂不可用" : (state.autoPicked && activeCount === autoPickCount ? "已按当前方向预选 " + autoPickCount + " 字 · " : "") + "轻点增删 · 长按听读音 · 点拼音看字义") + "</span>" +
        (dirs.list.length > 1 ? '<button class="btn sm ghost" data-action="switch-direction">换方向</button>' : "") +
      "</div>" +
      aiFallbackNote +
      (aiMode
        ? group('<span class="ai-chip">AI</span>推荐用字', recommended.length + " 字" + (aiOutCount ? " · 其中 " + aiOutCount + " 字超出字库，按 AI 释义参与校验" : " · 已预选，可增删"), recommended)
        : group("推荐用字", recommended.length + " 字 · 已预选，可增删", recommended)) +
      (outChips ? '<div class="char-group"><div class="g-title">旧方向已选<span class="sub">标灰保留，不参与本轮；名额不足时让位</span></div><div class="chars">' + outChips + "</div></div>" : "") +
      group(aiMode ? "字库建议补用" : "建议补用", recommendRest.length + " 字", recommendRest) +
      group("中性可用", pools.neutral.length + " 字", pools.neutral) +
      groupFold("谨慎使用", pools.caution.length + " 字", pools.caution.map(chip).join("")) +
      groupFold("已拦截", pools.blocked.length + " 字 · 高频 / 高势能 / 壁垒", blockedChips) +
      footbar("已选 <b>" + activeCount + " / " + MAX_SELECTED_CHARS + "</b><br>" + (preview ? '<span class="sel-preview">' + esc(preview) + "</span>" : "尚未选择"),
        '<button class="btn primary" data-action="go-names"' + (activeCount >= 3 ? "" : " disabled") + ">开始组名 " + icon("arrow", 13) + "</button>");
  }

  /* 免费档候选取样：按模板各取 1 个，模板种类不足时按原顺序补齐；
     只改变前端展示顺序，不影响服务端配额与生成结果 */
  function pickFreeSample(list, limit) {
    const picked = [];
    const used = {};
    list.forEach(function (item) {
      if (picked.length >= limit || used[item.template]) return;
      used[item.template] = true;
      picked.push(item);
    });
    list.forEach(function (item) {
      if (picked.length >= limit) return;
      if (picked.indexOf(item) < 0) picked.push(item);
    });
    return picked;
  }

  /* ---------- 第 4 步：组名 ---------- */
  function viewNames() {
    if (!state.generation) {
      return eyebrow("第 4 步 · 组名") +
        verdict("AI 正在思考中，请稍等片刻…") +
        '<div class="mt16"><div class="skeleton sk-card"></div><div class="skeleton sk-card"></div><div class="skeleton sk-card"></div><div class="skeleton sk-card"></div></div>';
    }

    const g = state.generation;
    const list = g.candidates;
    /* 免费档首屏取样：不同结构各取 1 个，避免 3 个候选全是同一模板 */
    const visible = isFullPlan() ? list : pickFreeSample(list, 3);
    const hidden = isFullPlan() ? [] : list.filter(function (c) { return visible.indexOf(c) < 0; });
    const tone = toneOf(state.toneId);
    const school = currentSchool();
    const dir = currentDirection();
    const dirs = currentDirections();
    const maxRounds = generationLimit();

    const countBy = {};
    list.forEach(function (c) { countBy[c.template] = (countBy[c.template] || 0) + 1; });
    const quotaChips = ["scene", "verb", "pair", "func", "single"].filter(function (t) {
      return g.quotas[t] > 0;
    }).map(function (t) {
      const n = countBy[t] || 0, q = g.quotas[t];
      return '<span class="quota' + (n < q ? " short" : "") + '">' + templateName(t) + " <b>" + n + "/" + q + "</b></span>";
    }).join("");

    /* 与历史轮次重名的候选仍要展示，但必须让用户一眼看出它不是新组合 */
    const repeatCount = visible.filter(function (c) { return c.repeatRound; }).length;

    /* 候选名整行仍是选择按钮，听一遍按钮做成同级节点：
       HTML 不允许 button 嵌套 button，嵌套后点击朗读会连带选中或误触。
       外层类名用 cand-item：报告里的 .cand-row 已被占用，重名会串样式 */
    const cards = visible.map(function (c) {
      const on = state.shortlist.indexOf(c.name) >= 0;
      return '<div class="cand-item' + (on ? " on" : "") + (c.repeatRound ? " repeat" : "") + '">' +
        '<button class="cand' + (on ? " on" : "") + '" data-action="toggle-name" data-name="' + c.name + '">' +
          '<span class="cand-box">' + icon("check", 9) + "</span>" +
          '<span class="cand-main">' +
            '<span class="cand-name">' + c.name + "</span>" +
            '<span class="cand-meta">' +
              "<span>" + templateName(c.template) + "</span>" +
              (c.origin === "ai" ? "<span>AI 组名</span>" : "") +
              "<span>" + c.pattern + "</span>" +
              "<span>重名 " + (c.dupLevel || "低") + "</span>" +
              "<span>寓意 " + (c.promLabel || promBand(c.prom)) + "</span>" +
              (c.borrowed && c.borrowed.length ? "<span title=\"该字不在你勾选的用字里，由方向合格字自动补入\">增补 " + c.borrowed.join("") + "</span>" : "") +
              (c.soft.length ? "<span>软提示 " + c.soft.length + "</span>" : "") +
              (polyHint(c.name) ? "<span>多音字</span>" : "") +
              (c.repeatRound ? '<span class="repeat-flag">第 ' + c.repeatRound + " 轮已出现</span>" : "") +
            "</span>" +
            (c.insight
              ? '<span class="cand-insight"><span class="ai-chip">AI</span>' + esc(c.insight) + "</span>"
              : '<span class="cand-meaning">' + esc(c.meaning) + "</span>") +
          "</span>" +
        "</button>" +
        '<button class="listen-btn" data-action="listen" data-say="' + esc(c.name) + '" aria-label="朗读「' + esc(c.name) + '」">' +
          icon("volume", 14) +
        "</button>" +
      "</div>";
    }).join("");

    /* 免费档锁定行：原地列出未展示的结构与数量，不把用户赶回筛字或定调 */
    const hiddenByTemplate = {};
    hidden.forEach(function (c) { hiddenByTemplate[c.template] = (hiddenByTemplate[c.template] || 0) + 1; });
    const hiddenText = ["scene", "verb", "pair", "func", "single"]
      .filter(function (t) { return hiddenByTemplate[t]; })
      .map(function (t) { return templateName(t) + " " + hiddenByTemplate[t]; })
      .join(" · ");
    const locked = hidden.length
      ? '<div class="row"><span class="row-k">另有 ' + hidden.length + " 个候选</span>" +
          '<span class="row-v">' + esc(hiddenText) + '；免费速览每类只展示 1 个 · ' +
          '<button class="btn sm" data-action="unlock-full">解锁查看全部</button></span></div>'
      : "";

    const shortfall = g.shortfall.length
      ? '<div class="curve-note warn">' + g.shortfall.map(function (s) { return esc(s.text); }).join("；") + "。这是硬校验后的真实缺口，不补凑名字。</div>"
      : "";

    const aiCount = list.filter(function (c) { return c.origin === "ai"; }).length;
    const nameBasis = aiCount
      ? "AI 按当前方向与你勾选的 " + activeSelected().length + " 个字组名（" + aiCount + " 个），本地规则完成平仄、谐音、黑名单与重名复核"
      : "用字来自当前方向的 " + activeSelected().length + " 个字；未勾选的字会从方向合格字里补入并标注「增补」";

    /* 前几轮已选：本轮卡片里没有的名字单独列出，仍可点掉；
       名单跨轮累计，全部选完后一起送审出报告 */
    const currentNames = list.map(function (c) { return c.name; });
    const priorPicks = state.shortlist.filter(function (n) { return currentNames.indexOf(n) < 0; });
    const priorPicksHtml = priorPicks.length
      ? '<div class="report-switch prior-picks"><span class="rs-k">前几轮已选</span>' +
          priorPicks.map(function (n) {
            return '<button class="rs-chip on" data-action="toggle-name" data-name="' + esc(n) + '" title="点击移出盲评名单">' +
              esc(n) + '<span class="rs-x">第 ' + candidateRoundOf(n) + " 轮 ×</span></button>";
          }).join("") +
        "</div>"
      : "";
    /* 已选名单跨了几轮：用于底部状态提示，避免用户以为换轮后选择被清空 */
    const pickedRounds = {};
    state.shortlist.forEach(function (n) { pickedRounds[candidateRoundOf(n)] = true; });
    const pickedRoundCount = Object.keys(pickedRounds).length;

    /* 前几轮候选（折叠）：当前轮没选中的旧轮结果仍可随时补选，
       保证「多轮结果随便挑，最后一起送审」是真的可以回头挑 */
    const earlierUnpicked = (state.candidatePool || []).filter(function (c) {
      return currentNames.indexOf(c.name) < 0 && state.shortlist.indexOf(c.name) < 0;
    });
    const earlierHtml = earlierUnpicked.length
      ? '<details class="char-fold earlier-rounds"><summary>前几轮未选候选<span class="sub">' +
          earlierUnpicked.length + " 个 · 点选加入同一份盲评名单</span></summary>" +
          '<div class="report-switch">' +
            earlierUnpicked.map(function (c) {
              return '<button class="rs-chip" data-action="toggle-name" data-name="' + esc(c.name) + '" title="点击加入盲评名单">' +
                esc(c.name) + '<span class="rs-x">第 ' + (c.round || state.round) + " 轮</span></button>";
            }).join("") +
          "</div></details>"
      : "";

    return eyebrow("第 4 步 · 组名") +
      verdict("候选名 · 第 " + g.round + " 轮", nameBasis + "，每条都标注结构、平仄、重名与寓意写法。") +
      '<div class="tool-line"><span class="tl-note">' + esc(tone.name.split(" · ")[0]) + " · " + esc(dir ? dir.label : school.name) + " · 取 " + esc(school.elements.join("、")) + "</span>" +
        (dirs.list.length > 1 ? '<button class="btn sm ghost" data-action="switch-direction">换方向</button>' : "") +
      "</div>" +
      '<div class="quota-row">' + quotaChips + "</div>" +
      (repeatCount
        ? '<div class="curve-note warn">有 ' + repeatCount + " 个候选与之前轮次重复，已在信息行标注「第 N 轮已出现」；这是当前用字能拼出的组合上限，不是新名字不足的提示。" + "</div>"
        : "") +
      shortfall +
      '<div class="name-grid">' + cards + "</div>" +
      earlierHtml +
      priorPicksHtml +
      locked +
      '<div class="form-note mt8">点击整行加入盲评名单（' + (isFullPlan() ? "不限数量" : "最多 " + shortlistLimit() + " 个") + "）；「再生成」不会清空已选，多轮选完后一起送审。</div>" +
      footbar("已选 <b>" + state.shortlist.length + (isFullPlan() ? " 个" : " / " + shortlistLimit()) + "</b>" +
        (pickedRoundCount > 1 ? "（跨 " + pickedRoundCount + " 轮）" : "") + "<br>" +
        (isFullPlan() ? "第 " + g.round + " / " + maxRounds + " 轮 · 最后一并出报告" : "免费档仅 1 批候选"),
        '<button class="btn" data-action="regenerate"' + (g.round >= maxRounds ? " disabled" : "") + ">再生成</button>" +
        '<button class="btn primary" data-action="go-review"' + (state.shortlist.length ? "" : " disabled") + ">送去盲评 " + icon("arrow", 13) + "</button>");
  }

  /* ---------- 第 5 步：盲评 ---------- */
  function viewReview() {
    if (!state.reviews) {
      return eyebrow("第 5 步 · 盲评") + verdict("AI 正在思考中，请稍等片刻…") +
        '<div class="mt16"><div class="skeleton sk-card"></div><div class="skeleton sk-card"></div><div class="skeleton sk-card"></div></div>';
    }
    if (!state.reviews.length) {
      return emptyBlock("没有送审的候选", "请先回组名阶段选择 " + (isFullPlan() ? "至少 1 个" : "1–" + shortlistLimit() + " 个") + "名字。", "回组名", "go-names");
    }

    const verdictText = { pass: "通过", fix: "需修改", kill: "淘汰" };
    const cards = state.reviews.map(function (r) {
      const picked = state.finalists.indexOf(r.name) >= 0;
      /* 折叠态优先露出 AI 意见，没有 AI 内容时退回本地字义 */
      const hint = (r.llm && r.llm.note) ? "AI · " + r.llm.note : r.lines.meaning;
      return '<details class="rev-fold"><summary>' +
        '<span class="rn">' + r.name + "</span>" +
        verdictTag(verdictText[r.verdict], r.verdict) +
        '<span class="hint">' + esc(hint) + "</span>" +
      "</summary>" + '<div class="fold-b">' +
        '<div class="tiny muted" style="margin-bottom:4px">' + templateName(r.template) + " · " + r.pattern + " · 重名 " + ((r.dup && r.dup.level) || "低") + " · 寓意 " + (r.promLabel || "藏") + "</div>" +
        (r.llm && (r.llm.note || r.llm.suggestion)
          ? '<div class="review-line ai-line"><span class="k">AI 意见</span><span>' + esc(r.llm.note || "") +
            (r.llm.suggestion ? "　建议：" + esc(r.llm.suggestion) : "") + "</span></div>"
          : "") +
        '<div class="review-line"><span class="k">字义</span><span>' + esc(r.lines.meaning) + "</span></div>" +
        '<div class="review-line"><span class="k">谐音</span><span>' + esc(r.lines.homophone) + "</span></div>" +
        '<div class="review-line"><span class="k">歧义外号</span><span>' + esc(r.lines.nickname || "未发现可预判的歧义外号。") + "</span></div>" +
        '<div class="review-line"><span class="k">读音</span><span>' + esc(r.lines.reading) +
          '<button class="inline-listen" data-action="listen" data-say="' + esc(r.name) + '" aria-label="朗读「' + esc(r.name) + '」" title="听一遍连读">' + icon("volume", 12) + "</button></span></div>" +
        '<div class="review-line"><span class="k">书写录入</span><span>' + esc(r.lines.writing) + "</span></div>" +
        (r.verdict !== "kill"
          ? '<div class="mt8">' + finalistButtonHtml(r.name, picked) + "</div>"
          : '<div class="form-note mt8" style="color:var(--signal)">已淘汰，不进入报告名单。</div>') +
      "</div></details>";
    }).join("");

    /* 通过数只统计 verdict=pass；需修改单独计数，避免把未修改的名字算进「通过」 */
    const passCount = state.reviews.filter(function (r) { return r.verdict === "pass"; }).length;
    const fixCount = state.reviews.filter(function (r) { return r.verdict === "fix"; }).length;

    return eyebrow("第 5 步 · 盲评") +
      verdict(passCount + " 个通过" + (fixCount ? " · " + fixCount + " 个需修改" : "") + " / 共 " + state.reviews.length + " 个", "评审是另一条独立通道：不接收生成理由、提示与主推倾向，顺序已打乱。") +
      '<div class="blind-note mt12">' + esc(DB.reviewCopy.blindNote) + "</div>" +
      cards +
      fold("评审规则与边界", '<div class="form-note">' + esc(DB.reviewCopy.limits) + " " + esc(DB.reviewCopy.noPass) + "</div>") +
      footbar(finalistStatusHtml(),
        '<button class="btn" data-action="go-names">回组名</button>' +
        '<button class="btn primary" data-role="review-next" data-action="go-pay"' + (state.finalists.length ? "" : " disabled") + ">" + (isFullPlan() ? "查看报告" : "选择报告") + " " + icon("arrow", 13) + "</button>");
  }

  /* 档位次序：用于判断某个方案是否已经买过，免费档不参与已购判断 */
  function planRankOf(id) {
    if (id === "family") return 2;
    if (id === "full") return 1;
    return 0;
  }

  /* 实际展示价：首单资格生效时，配置了 firstPayPrice 的付费档位按优惠价展示 */
  function effectivePrice(plan) {
    if (state.firstPay && plan.firstPayPrice != null && plan.price > 0) {
      return plan.firstPayPrice;
    }
    return plan.price;
  }

  /* 价格文本：有优惠时把原价划掉，避免用户误以为原价就是应付金额 */
  function planPriceHtml(plan) {
    if (plan.price === 0) return "免费";
    const price = effectivePrice(plan);
    if (price === plan.price) return "¥" + price;
    return '<s style="color:var(--muted);font-size:12px;margin-right:4px">¥' + plan.price + "</s>¥" + price;
  }

  /* ---------- 第 5 步：支付 ---------- */
  function viewPay() {
    /* 管理员关闭收费：不再展示方案与收银台，直接引导去看报告 */
    if (!state.billingEnabled) {
      return eyebrow("第 5 步 · 报告") +
        emptyBlock("当前免费开放", "管理员已关闭收费，完整报告与家族协作版功能无需支付即可使用。", "去看报告", "go-report");
    }
    if (!state.reviews) {
      return isFullPlan()
        ? emptyBlock("已解锁，先完成盲评", "支付已完成，盲评后即可查看独立报告。", "去盲评", "go-review")
        : emptyBlock("还没有评审结果", "支付发生在评审之后。", "去盲评", "go-review");
    }
    const ownedRank = planRankOf(state.plan);
    const rows = DB.plans.map(function (p) {
      const on = state.payPlanId === p.id;
      const owned = planRankOf(p.id) > 0 && planRankOf(p.id) <= ownedRank;
      return '<button class="plan' + (on ? " on" : "") + '" data-action="pick-plan" data-plan="' + p.id + '">' +
        '<span class="p-name">' + p.name + (p.tag ? ' <span class="tag ghost">' + p.tag + "</span>" : "") + "</span>" +
        '<span class="p-price">' + (owned ? "已解锁" : planPriceHtml(p)) + "</span>" +
        '<span class="p-desc">' + p.desc + "</span>" +
      "</button>";
    }).join("");

    const current = DB.plans.find(function (p) { return p.id === state.payPlanId; }) || DB.plans[1];
    /* 选中方案已经买过时不再要求付款，直接给报告入口 */
    const currentOwned = planRankOf(current.id) > 0 && planRankOf(current.id) <= ownedRank;
    const currentPrice = effectivePrice(current);

    /* 选中家族协作版时列出可验证的增量：每一项都能在后续页面里点到，
       避免出现「价格更高但看不出差别」的档位 */
    const fullPlan = DB.plans.find(function (p) { return p.id === "full"; }) || DB.plans[1];
    const familyPlan = DB.plans.find(function (p) { return p.id === "family"; }) || DB.plans[2];
    /* 付费前 state.plan 还是旧档位，这里按「正在预览的方案」估算上限 */
    const previewCandidates = current.id === "family" ? 6 : 3;
    const previewRounds = current.id === "family" ? 5 : 3;
    /* 首单优惠下两个付费档位同价时，差价显示「首单同价」而不是 0 */
    const priceGap = Math.round((effectivePrice(familyPlan) - effectivePrice(fullPlan)) * 100) / 100;
    const familyDiff = current.id === "family"
      ? '<div class="sec mt16"><div class="sec-h"><span>差异</span><b>比完整报告多出来的部分</b><span>+' +
          (priceGap > 0 ? priceGap : "首单同价") + "</span></div>" +
        dataRow("报告候选", "3 个 → " + previewCandidates + " 个") +
        dataRow("生成 / 评审", "各 3 轮 → 各 " + previewRounds + " 轮") +
        dataRow("家庭投票", "生成投票链接，家人各自排序，按首选 3 / 次选 2 / 第三 1 汇总") +
        dataRow("家族档案", "全部通过候选与投票结果合并成一份 PDF") +
        "</div>"
      : "";

    return eyebrow("第 5 步 · 报告") +
      verdict("选择报告范围", "当前为模拟支付，不产生真实扣款。") +
      '<div class="sec mt16"><div class="sec-h"><span>方案</span><b>包含内容</b><span>价格</span></div>' + rows + "</div>" +
      familyDiff +
      footbar(currentOwned
        ? "已解锁 <b>" + current.name + "</b><br>无需再次支付"
        : "应付 <b>¥" + currentPrice + "</b>" +
          (currentPrice !== current.price ? "（首单优惠，原价 ¥" + current.price + "）" : "") + "<br>" +
          (current.id === "free" ? "免费速览不生成独立报告" : "含全部通过候选的独立报告"),
        currentOwned
          ? '<button class="btn primary" data-action="go-report">查看已解锁报告</button>'
          : '<button class="btn primary" data-action="open-cashier">' + (current.price === 0 ? "查看速览报告" : "去支付 ¥" + currentPrice) + "</button>");
  }

  /* ---------- 第 6 步：冰箱贴三日 ----------
     不再按自然日打卡打分：提示用户把名字写下来贴冰箱，每天读一遍；
     每个通过盲评的名字都可以单独生成一份报告 */
  const FRIDGE_DAYS = [
    "读三遍，记下第一反应",
    "叫一声、写一遍，看是否别扭",
    "仍然顺口，再决定用它"
  ];

  /* 家庭投票面板：未生成链接时给入口，已生成时显示链接与汇总。
     结果缓存在 state.voteInfo，点击按钮时重新向服务端拉取，渲染阶段不发请求 */
  function renderVotePanel() {
    const info = state.voteInfo;
    if (!info) {
      return '<div class="vote-panel">' +
        '<div class="vp-head"><b>家庭投票</b><span>每人最多 3 票</span></div>' +
        '<div class="vp-body">生成一个投票链接发给家人。每位家人在自己手机上给候选名排序，首选 3 分、次选 2 分、第三 1 分，结果自动汇总到这里。</div>' +
        '<button class="btn sm mt8" data-action="open-vote">生成投票链接</button></div>';
    }
    const rows = (info.votes || []).map(function (item, i) {
      return '<div class="vote-board-row"><span class="vb-no">' + String(i + 1).padStart(2, "0") + "</span>" +
        '<span class="vb-name">' + esc(item.name) + "</span>" +
        '<span class="vb-score">' + item.score + " 分 · 首选 " + item.firstCount + " 票</span></div>";
    }).join("");
    return '<div class="vote-panel">' +
      '<div class="vp-head"><b>家庭投票</b><span>已收到 ' + info.voterCount + " 票</span></div>" +
      '<input class="share-url" readonly value="' + esc(info.url) + '">' +
      (rows ? '<div class="vp-list">' + rows + "</div>" : '<div class="vp-body">还没有家人投票，把链接发到家庭群即可。</div>') +
      '<button class="btn sm mt8" data-action="copy-vote">复制链接</button>' +
      '<button class="btn sm ghost mt8" data-action="open-vote">刷新结果</button>' +
      "</div>";
  }

  function viewFridge() {
    if (!isFullPlan()) {
      return emptyBlock("冰箱贴三日属于完整报告", "免费速览只出候选汇总；解锁后可把每个通过盲评的名字写成卡片，各自生成独立报告。", "选择报告", "go-pay");
    }
    const names = reportableNames();
    if (!names.length) {
      return emptyBlock("没有可贴的名字", "请先在盲评阶段保留至少一个通过项。", "回盲评", "go-review");
    }
    const surname = DB.surnameMap[state.intake.surname] || { c: state.intake.surname, py: "" };
    const cards = names.map(function (name, index) {
      const review = (state.reviews || []).find(function (r) { return r.name === name; });
      const given = name.slice(surname.c.length).split("").map(function (c) { return charOf(c); }).filter(Boolean);
      const pinyin = [surname.py].concat(given.map(function (c) { return c.py; })).filter(Boolean).join(" ");
      const meta = review ? templateName(review.template) + " · " + (review.pattern || "—") : "未进入盲评";
      const days = FRIDGE_DAYS.map(function (text, i) {
        return '<li><b>DAY ' + (i + 1) + "</b><span>" + text + "</span></li>";
      }).join("");
      return '<div class="fridge-card">' +
        '<div class="fridge-no">卡片 ' + (index + 1) + "</div>" +
        '<div class="fridge-name">' + esc(name) + "</div>" +
        '<div class="fridge-meta">' + esc(pinyin) + " · " + esc(meta) + "</div>" +
        '<ol class="fridge-days">' + days + "</ol>" +
        '<button class="btn primary block" data-action="open-report" data-name="' + esc(name) + '">生成「' + esc(name) + "」的报告</button>" +
      "</div>";
    }).join("");
    const active = state.reportName && names.indexOf(state.reportName) >= 0 ? state.reportName : names[0];

    return eyebrow("第 6 步 · 冰箱贴三日") +
      verdict("写下来，贴冰箱，三天后再看", "不用每天回来打卡。把名字抄在卡片上贴着，每天读一遍，第 3 天凭真实反应决定。") +
      '<div class="fridge-guide">' +
        '<div class="fg-item"><span>01</span><b>抄写</b><p>把名字写在纸条或卡片上，字写大一点。</p></div>' +
        '<div class="fg-item"><span>02</span><b>贴冰箱</b><p>贴在每天都会看到的地方，三天不取下。</p></div>' +
        '<div class="fg-item"><span>03</span><b>每天读一遍</b><p>出声念一次，注意有没有停顿、别扭或想改口。</p></div>' +
      "</div>" +
      (isFamilyPlan()
        ? '<div class="sec mt16"><div class="sec-h"><span>协作</span><b>家人一起选</b><span>家族版</span></div>' +
            renderVotePanel() +
            dataRow("家族档案", '<button class="btn sm" data-action="download-bundle">下载合并 PDF</button>') +
          "</div>"
        : "") +
      '<div class="fridge-grid">' + cards + "</div>" +
      footbar("报告名单 <b>" + esc(names.join("、")) + "</b><br>每个名字都能单独生成报告",
        '<button class="btn" data-action="go-names">再看看组名</button>' +
        '<button class="btn primary" data-action="open-report" data-name="' + esc(active) + '">先看「' + esc(active) + "」的报告</button>");
  }

  /* ---------- 报告 ----------
     免费档：3 个候选 + 一句话字义 + 一句总体结论，不可下载/分享
     付费档：每个通过盲评的名字各有一份独立报告，可下载、可脱敏分享
  */
  /* 报告抬头印章：SVG 矢量旋转，避免旋转 HTML 文字在低分屏上发虚 */
  function docSealHtml() {
    return '<svg class="doc-seal" viewBox="0 0 64 64" aria-hidden="true">' +
      '<rect x="1.5" y="1.5" width="61" height="61" rx="3"/>' +
      '<rect x="6" y="6" width="52" height="52" rx="2"/>' +
      '<text x="22" y="27" text-anchor="middle">姓</text><text x="42" y="27" text-anchor="middle">名</text>' +
      '<text x="22" y="50" text-anchor="middle">档</text><text x="42" y="50" text-anchor="middle">案</text>' +
    "</svg>";
  }

  function viewReport() {
    const s = state.snapshot;
    const full = isFullPlan();
    const names = full ? reportableNames() : [];
    const name = (full && names.indexOf(state.reportName) >= 0)
      ? state.reportName
      : (state.reportName || names[0] || "—");
    const surname = DB.surnameMap[state.intake.surname] || { c: state.intake.surname, py: "" };
    const given = name.slice(surname.c.length).split("").map(function (c) { return charOf(c); }).filter(Boolean);
    const pinyin = [surname.py].concat(given.map(function (c) { return c.py; })).filter(Boolean).join(" ");
    const school = currentSchool();
    const tone = toneOf(state.toneId);
    const meaningText = redlineFilter(given.map(function (c) { return c.c + "：" + c.meaning; }).join("；") || "—").text;
    const review = state.reviews ? state.reviews.find(function (r) { return r.name === name; }) : null;
    /* 候选依据优先从跨轮候选池取，旧轮选择同样能展示寓意分值与结构信息 */
    const finalCand = candidateByName(name);
    /* 大模型报告结论：未开启或调用失败时为空，报告保持原有依据 */
    const narrative = state.reportNarratives ? state.reportNarratives[name] : null;
    const promLabel = finalCand ? (finalCand.promLabel || promBand(finalCand.prom)) : (review ? review.promLabel : "—");
    const dup = review && review.dup ? review.dup : (finalCand && finalCand.dupLevel ? { level: finalCand.dupLevel, basis: finalCand.dupBasis } : null);
    /* 出处分三段：典籍原句、词典释义依据、AI 荐字；字库外字不冒充古文出处 */
    const classicSources = given.filter(function (c) { return c.inLib !== false && !isLexiconSource(c.source); })
      .map(function (c) { return c.source; }).filter(Boolean);
    const lexiconChars = given.filter(function (c) { return c.inLib !== false && isLexiconSource(c.source); })
      .map(function (c) { return c.c; });
    const aiOnlyChars = given.filter(function (c) { return c.inLib === false; }).map(function (c) { return c.c; });
    const sourceParts = [];
    if (classicSources.length) sourceParts.push(classicSources.join("；"));
    if (lexiconChars.length) sourceParts.push("「" + lexiconChars.join("」「") + "」释义据《现代汉语词典》第7版");
    if (aiOnlyChars.length) sourceParts.push("「" + aiOnlyChars.join("」「") + "」为 AI 荐字，释义由大模型补充");
    const sources = sourceParts.join("；") || "字库未标注出处";
    const today = new Date().toLocaleDateString("zh-CN");
    /* 报告章节：左栏目录与正文 id 共用同一份定义 */
    const toc = [
      ["sec-01", "01", "命名结论"], ["sec-02", "02", "输入与排盘"], ["sec-03", "03", "三派取用"],
      ["sec-04", "04", "定调与用字"], ["sec-05", "05", "用字清单"], ["sec-06", "06", "姓名依据"],
      ["sec-07", "07", "独立评审"], ["sec-08", "08", "冰箱贴自测"], ["sec-09", "09", "版本与依据"],
      ["sec-10", "10", "边界声明"]
    ];

    /* 分享视图：六项版本齐备 + 完整报告才可进入；只保留姓名、字义、出处、寓意写法 */
    if (full && state.shareView && canShare()) {
      return '<div class="share-page"><div class="share-card">' +
        '<div class="share-brand">取名有据</div>' +
        '<div class="share-name">' + esc(name) + "</div>" +
        '<div class="share-py">' + esc(pinyin) + "</div>" +
        '<div class="share-sec"><div class="sk">字义</div><div class="sv">' + esc(meaningText) + "</div></div>" +
        '<div class="share-sec"><div class="sk">出处</div><div class="sv">' + esc(sources) + "</div></div>" +
        '<div class="share-sec"><div class="sk">寓意写法</div><div class="sv">' + esc(promLabel) + "</div></div>" +
        '<div class="share-note">此视图已脱敏：不含出生时间、出生地、排盘、订单与评审理由。</div>' +
        '<div class="disclaimer">' + esc(DB.disclaimer) + "</div>" +
        '<div class="actions"><button class="btn sm" data-action="toggle-share">退出</button>' +
          '<button class="btn sm primary" data-action="share-link">复制分享链接</button></div>' +
      "</div></div>";
    }

    /* 独立报告切换：每个通过盲评的名字各一份，切换不消耗轮次 */
    const switcher = full && names.length > 1
      ? '<div class="report-switch"><span class="rs-k">独立报告</span>' +
          names.map(function (n) {
            return '<button class="rs-chip' + (n === name ? " on" : "") + '" data-action="open-report" data-name="' + esc(n) + '">' + esc(n) + "</button>";
          }).join("") +
        "</div>"
      : "";

    const reportHead =
      '<div class="doc-head">' +
        '<div class="doc-title"><span>姓名报告 · ' + (full ? "独立版" : "免费速览版") + "</span><span>" + esc(today) + "</span></div>" +
        '<div class="doc-name">' + esc(name) + listenBtn(name, "doc-listen") + docSealHtml() + "</div>" +
        '<div class="doc-py">' + esc(pinyin) + "</div>" +
        (polyHint(name) ? '<div class="doc-poly-hint">' + esc(polyHint(name)) + "</div>" : "") +
        (full
          ? '<div class="doc-meta">结构 ' + (review ? templateName(review.template) : "—") + " · 平仄 " + (review ? review.pattern : "—") +
            " · 重名 " + (dup ? dup.level : "低") + " · 寓意 " + esc(promLabel) + "</div>"
          : '<div class="doc-meta">' + esc(meaningText) + "</div>") +
      "</div>" +
      switcher +
      (s && s.reportNote ? '<div class="curve-note warn">' + esc(s.reportNote) + "</div>" : "");

    /* 免费速览：只给 3 个候选、一句话字义与一句总体结论 */
    if (!full) {
      const freeCands = pickFreeSample(state.generation ? state.generation.candidates : [], 3);
      const overall = review && review.verdict !== "kill" ? "未发现明显硬伤。" : "本轮候选仍有待确认项，建议解锁完整报告逐条核对。";
      const freeRows = freeCands.map(function (c) {
        return '<div class="cand-row"><div class="cr-head"><b>' + c.name + "</b><span class='tag ghost'>" + templateName(c.template) + "</span></div>" +
          '<div class="cr-sub">' + esc(c.meaning) + "</div></div>";
      }).join("");
      return reportHead +
        section("01", "总体结论", '<div class="lead-line">' + esc(overall) + "</div>") +
        section("02", "三个候选", freeRows || "本轮暂无合格候选。") +
        section("03", "完整报告包含",
          dataRow("候选", "全部合格候选与逐项依据") +
          dataRow("评审", "五维记录：字义 / 谐音 / 歧义外号 / 读音 / 书写") +
          dataRow("独立报告", "每个通过盲评的名字都能单独生成完整报告") +
          dataRow("导出", "下载与脱敏分享视图")) +
        '<div class="disclaimer">' + esc(DB.disclaimer) + "</div>" +
        footbar("免费速览<br>不可下载 / 不可分享",
          '<button class="btn primary" data-action="unlock">解锁完整报告</button>');
    }

    /* 报告正文：每个章节独立成段，长内容收进折叠区 */
    function rs(id, no, title, body) {
      return '<section class="sec" id="' + id + '"><div class="sec-h"><span>' + no + "</span><b>" + title + '</b><span></span></div><div class="sec-body">' + body + "</div></section>";
    }

    const selectedChars = activeSelected().map(function (c) {
      const ch = charOf(c);
      return ch ? ch.c + " · " + ch.py + " · 寓意 " + promBand(ch.prom) : "";
    }).join("；") || "—";

    /* 独立报告只呈现当前姓名的依据与评审，避免混入其他候选 */
    const currentReviews = state.reviews ? state.reviews.filter(function (r) { return r.name === name; }) : [];
    const basisRows = currentReviews.map(function (r) {
      const t = { pass: "通过", fix: "需修改", kill: "淘汰" }[r.verdict];
      return '<div class="cand-row"><div class="cr-head"><b>' + r.name + "</b>" +
        verdictTag(t, r.verdict) +
        '<span class="tag ghost">' + templateName(r.template) + " · " + r.pattern + " · 重名 " + r.dup.level + "</span></div>" +
        '<div class="cr-sub">' + (isLexiconSource(r.source) ? "释义依据：" : "出处：") + esc(r.source || "字库未标注") + (r.meaning ? "　取意「" + esc(r.meaning) + "」" : "") + "</div>" +
      "</div>";
    }).join("");

    const reviewBlocks = currentReviews.map(function (r) {
      return "<div class='cand-row'><div class='cr-head'><b>" + r.name + "</b><span class='verdict " + r.verdict + "'>" +
        ({ pass: "通过", fix: "需修改", kill: "淘汰" }[r.verdict]) + "</span></div>" +
        (r.llm && r.llm.note
          ? '<div class="cr-sub ai-sub"><span class="ai-chip">AI</span>意见：' + esc(r.llm.note) +
            (r.llm.suggestion ? "　建议：" + esc(r.llm.suggestion) : "") + "</div>"
          : "") +
        '<div class="cr-sub">字义：' + esc(r.lines.meaning) + "<br>" +
        "谐音：" + esc(r.lines.homophone) + "<br>" +
        "歧义外号：" + esc(r.lines.nickname || "未发现可预判的歧义外号。") + "<br>" +
        "读音：" + esc(r.lines.reading) + "<br>" +
        "书写录入：" + esc(r.lines.writing) + "</div>" +
        "</div>";
    }).join("");

    /* 冰箱贴三日：只给纸面自测提示，不收集任何每日评分 */
    const fridgeRows = FRIDGE_DAYS.map(function (text, i) {
      return '<li><b>DAY ' + (i + 1) + "</b><span>" + text + "</span></li>";
    }).join("");

    const versions = [
      ["排盘", DB.versions.snapshotRule], ["定调", DB.versions.tone],
      ["壁垒", DB.versions.blacklist], ["字库", DB.versions.charLib || DB.versions.charlib],
      ["配额", DB.versions.quota], ["平仄", DB.versions.pingze]
    ].map(function (v) { return '<span class="tag ghost" style="margin:0 8px 4px 0">' + v[0] + " · " + v[1] + "</span>"; }).join("");

    /* AI 总结结论：每个姓名一份，单独成节放在 01 命名结论之前；
       功能关闭或调用失败时 narrative 为空，此时不渲染该节，避免空标题占位 */
    const summarySection = narrative && narrative.text
      ? '<section class="sec" id="sec-00"><div class="sec-h"><span>00</span><b>总结结论</b><span></span></div>' +
          '<div class="sec-body"><div class="narrative-card lead"><div class="nc-b"><span class="ai-chip">AI</span>' +
          esc(narrative.text) + "</div></div></div></section>"
      : "";

    return reportHead +
      summarySection +
      rs("sec-01", "01", "命名结论",
        dataRow("报告姓名", '<b style="font-family:var(--serif);font-size:21px;letter-spacing:.08em">' + esc(name) + '</b> <span class="mono muted">' + esc(pinyin) + "</span>") +
        dataRow("结构", (review ? templateName(review.template) : "—") + " · " + (review ? review.pattern : "—")) +
        dataRow("重名", esc(dup ? dup.level : "低")) +
        dataRow("寓意", esc(promLabel)) +
        dataRow("字义", esc(meaningText))) +

      rs("sec-02", "02", "输入与排盘",
        dataRow("出生", esc(state.intake.date) + " " + esc(state.intake.time || state.intake.hourBranch || "仅日期") + " · " + esc(state.intake.city || "未填写")) +
        (s ? dataRow("四柱", esc(s.pillars.map(function (p) { return p.v; }).join(" · "))) +
          dataRow("校正", esc(s.elapsedLabel)) +
          dataRow("精度", esc(s.precisionLabel) + " · " + esc(s.precision)) +
          dataRow("强弱", "日主" + esc(s.strength.dayEl) + " · " + esc(s.strength.label)) : "")) +

      rs("sec-03", "03", "三派取用",
        (s ? s.schools.map(function (x) {
          return '<div class="row"><span class="row-k">' + x.name + '</span><span class="row-v"><b>' + esc(x.elements.join("、")) + "</b> · " + esc(x.verdict) + "<br>" + esc(x.reason) + "</span></div>";
        }).join("") : "—") +
        dataRow("主口径", "<b>" + (school ? esc(school.name + " · " + school.elements.join("、")) : "未选择") + "</b>")) +

      rs("sec-04", "04", "定调与用字",
        dataRow("气质", tone ? esc(tone.name) : "未选择") +
        dataRow("寓意上限", tone ? esc(promBand(tone.promLimit)) : "—") +
        dataRow("平仄偏好", tone ? esc(tone.pingzePref) : "—")) +

      rs("sec-05", "05", "用字清单",
        dataRow("已选 " + activeSelected().length + " 字", esc(selectedChars))) +

      '<details class="fold" id="sec-06"><summary>06　姓名与逐项依据</summary><div class="fold-b">' + (basisRows || "—") + "</div></details>" +
      '<details class="fold" id="sec-07"><summary>07　独立评审记录</summary><div class="fold-b">' + (reviewBlocks || "—") + "</div></details>" +
      '<details class="fold" id="sec-08"><summary>08　冰箱贴三日自测</summary><div class="fold-b">' +
        '<div class="form-note">把「' + esc(name) + '」写在纸条或卡片上，贴在每天都会看到的冰箱门；连续三天每天出声读一遍，第 3 天仍然顺口、不别扭，再决定使用。</div>' +
        '<ol class="fridge-days mt8">' + fridgeRows + "</ol>" +
        '<div class="form-note mt8">程序不记录每日评分，也不要求回访打卡；这一节只作为自测提示随报告留存。</div></div></details>' +
      '<details class="fold" id="sec-09"><summary>09　版本与依据</summary><div class="fold-b">' + versions +
        dataRow("评分依据", "寓意分值 " + (finalCand ? finalCand.prom : "—") + " / 100（≤40 藏 · 41–70 半藏 · >70 直白）") +
        dataRow("重名依据", esc(dup ? dup.basis : DB.dupBasis)) + "</div></details>" +
      '<details class="fold" id="sec-10"><summary>10　边界声明</summary><div class="fold-b form-note">本报告提供姓名文化参考、音形义分析与候选集合，不构成命理预测或吉凶判断。排盘规则为固定简化规则；字库、出处与评审结论均可在同一版本下复现。</div></details>' +
      '<div class="disclaimer">' + esc(DB.disclaimer) + "</div>" +
      (isFamilyPlan()
        ? '<div class="sec mt16"><div class="sec-h"><span>协作</span><b>家族档案与投票</b><span>家族版</span></div>' +
            renderVotePanel() +
            dataRow("家族档案", '<button class="btn sm" data-action="download-bundle">下载合并 PDF</button>') +
          "</div>"
        : "") +
      footbar((state.order ? "订单 " + esc(state.order.tradeNo) : (state.billingEnabled ? "免费速览" : "免费开放")) + " · 报告 " + esc(name) + "<br>" + esc(today),
        '<button class="btn" data-action="download-report">下载 PDF</button>' +
        '<button class="btn primary" data-action="toggle-share">分享视图</button>');
  }

  /* 空状态块：手绘一张空白档案卡 + 铅笔，替代通用的信息图标 */
  function emptyBlock(title, desc, btnText, action) {
    const doodle =
      '<svg class="em-doodle" viewBox="0 0 96 64" aria-hidden="true">' +
        '<rect x="7" y="7" width="48" height="44" rx="2" fill="none" stroke="currentColor" stroke-width="1.4"/>' +
        '<path d="M15 19h31M15 27h24M15 35h18" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" opacity=".65"/>' +
        '<path d="M64 52 78 21l9 4-14 31-10 4 1-8Z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/>' +
        '<path d="M74 47l9 4" fill="none" stroke="currentColor" stroke-width="1.2"/>' +
        '<path class="em-red" d="M8 57c11 4 23 3 33-3" fill="none" stroke-width="2.2" stroke-linecap="round"/>' +
      "</svg>";
    return '<div class="empty"><div class="em-ico">' + doodle + '</div><div class="h3">' + title + '</div>' +
      '<div class="small mt4">' + desc + '</div>' +
      '<button class="btn primary mt12" data-action="' + action + '">' + btnText + '</button></div>';
  }

  /* 折叠区右侧指示器：原来的 ＋/－ 只有 11px，太小且不像可点区域。
     这里统一插入一个圆形描边的箭头图标，展开时由 CSS 旋转 90°，指向下方 */
  function decorateFolds() {
    Array.prototype.forEach.call(
      view.querySelectorAll("details.fold>summary, details.rev-fold>summary"),
      function (summary) {
        if (summary.querySelector(".fold-ico")) return;
        const ico = document.createElement("span");
        ico.className = "fold-ico";
        ico.setAttribute("aria-hidden", "true");
        ico.innerHTML = icon("chevron", 14);
        summary.appendChild(ico);
      }
    );
  }

  /* ---------- 渲染分发 ---------- */
  function renderView() {
    const map = {
      home: viewHome, intake: viewIntake, snapshot: viewSnapshot, tone: viewTone,
      chars: viewChars, names: viewNames, review: viewReview, pay: viewPay,
      fridge: viewFridge, report: viewReport, sample: viewSample
    };
    /* 重绘会替换整个视图，先停掉上一次的等待文案轮播，避免旧定时器操作已移除的节点 */
    if (insightTipStop) { insightTipStop(); insightTipStop = null; }
    view.innerHTML = (map[state.view] || viewHome)();
    /* 排盘解读是独立的长请求：同样轮播规则文案，让等待有信息可读 */
    if (state.view === "snapshot" && state.snapshotInsightLoading) {
      insightTipStop = startTipRotation(view, "insight");
    }
    decorateFolds();
    /* 出生信息页：本地未收录的城市异步查询经度并刷新校正提示 */
    if (state.view === "intake") scheduleCityHint(0);
  }

  /* ---------- 计算签名，判断当前候选是否过期 ----------
     签名包含取用方向，切换方向后必须按新字池重新生成，但不递增轮次 */
  function expectedSignature() {
    return state.intake.surname + "|" + state.toneId + "|" + (state.directionId || "") + "|" + activeSelected().join("") + "|" + state.round;
  }

  /* 生成候选：统一从当前状态取参数，只使用当前字池内的已选字 */
  async function runGenerate() {
    const school = currentSchool();
    if (!school) return;
    const memory = state.reviews
      ? state.reviews.filter(function (r) { return r.verdict === "kill"; }).map(function (r) { return r.name; })
      : [];
    const selected = activeSelected();
    try {
      const result = await runStage(function () {
        return Api.generate({
          surname: state.intake.surname,
          selected: selected,
          toneId: state.toneId,
          directionId: state.directionId,
          elements: school.elements,
          round: state.round,
          memory: memory,
          shortlist: state.shortlist.slice()
        });
      }, "generate");
      state.generation = (result && result.generation) || null;
      /* 服务端把本轮候选并入跨轮候选池；同步到本地后，旧轮候选也能在报告里查到依据 */
      if (result && Array.isArray(result.candidatePool) && result.candidatePool.length) {
        state.candidatePool = result.candidatePool;
      }
      // 以服务端归一化后的方向与用字为准，避免客户端与字池口径不一致导致签名反复失效
      if (state.generation) {
        if (state.generation.directionId) state.directionId = state.generation.directionId;
        if (state.generation.schoolId) state.schoolId = state.generation.schoolId;
        if (Array.isArray(state.generation.selectedChars)) state.selected = state.generation.selectedChars;
      }
      /* 多轮选择共享同一份盲评名单：再生成不清空已选，用户全部选完后再一并送审 */
    } catch (e) {
      toast(e && e.message ? e.message : "生成失败，请重试");
    }
    save();
    render();
  }

  /* 校验出生信息并排盘 */
  async function runSnapshot() {
    const it = state.intake;
    const surnameOk = it.surname && it.surname.length <= 2 && DB.surnameMap[it.surname];
    document.getElementById("f-surname").classList.toggle("invalid", !surnameOk);
    const dateOk = /^\d{4}-\d{2}-\d{2}$/.test(it.date);
    if (!surnameOk) { toast("请填写字库已收录的姓氏"); return; }
    if (!dateOk) { toast("请填写完整的出生日期"); return; }
    /* 出生地必填：有城市、手填经度或明确选择不校正，三者满足其一 */
    const hasLon = String(it.lon).trim() !== "" && !isNaN(Number(it.lon));
    if (!it.city && !hasLon && !it.noCorrect) {
      toast("请填写出生地；境外可手填经度，或勾选「不校正」");
      return;
    }
    /* 本地城市表未收录不在这里拦截：服务端会先查本地缓存，再调用模型查询经度 */
    /* 用户备注里的红线词先改写为中性表述，再进入后续生成 */
    const filteredNotes = redlineFilter(it.notes || "");
    if (filteredNotes.hits.length) {
      state.intake.notes = filteredNotes.text;
      toast("备注中的表述已按规范调整为中性描述");
    }
    try {
      const res = await runStage(function () { return Api.snapshot(it); }, "snapshot");
      const snap = res.snapshot;
      state.snapshot = snap;
      state.directions = res.directions || null;
      state.pools = null;
      /* 新排盘对应新项目：旧的 AI 解读与展开状态一并清空，避免张冠李戴 */
      state.snapshotInsight = null;
      state.snapshotInsightOpen = false;
      state.snapshotInsightLoading = false;
      state.schoolId = snap.schools[0].id;
      // 默认方向取票数最多者；匹配度按姓氏推荐气质计算，三派一致时无方向可选
      const dirs = currentDirections();
      state.directionId = dirs.defaultId || null;
      if (dirs.defaultId) {
        const first = dirs.list.find(function (d) { return d.id === dirs.defaultId; });
        if (first) state.schoolId = first.schoolIds[0];
      }
      state.toneId = null;
      /* 新排盘要按新四柱重新推荐方向：清掉旧 AI 方向与本次会话的同步标记 */
      state.aiTones = null;
      state.tonesLoading = false;
      tonesSynced = false;
      state.selected = [];
      state.autoPicked = false;
      /* 新项目会换一个 projectId，旧项目的投票链接必须清掉，避免指向别人的候选 */
      state.voteInfo = null;
      state.round = 1;
      state.generation = null;
      state.candidatePool = [];
      state.shortlist = [];
      state.reviews = null;
      state.reviewRounds = 0;
      state.reviewSignature = "";
      state.finalists = [];
      state.plan = null;
      state.order = null;
      state.reportName = null;
      state.shareView = false;
      /* 排盘完成后先弹窗等待 AI 解读生成，未生成不进入快照页；失败时仍进入页面并保留重试入口 */
      await enterSnapshot();
    } catch (e) {
      toast(e && e.message ? e.message : "排盘失败，请检查输入");
    }
  }

  /* 排盘 AI 解读：生成快照后自动调用，也可由用户手动重试；失败只提示，不改动排盘与后续候选
     options.blocking 为 true 时用居中弹窗等待（进入快照页之前），否则在页内显示等待态 */
  async function loadSnapshotInsight(options) {
    const blocking = !!(options && options.blocking);
    if (state.snapshotInsightLoading) return false;
    state.snapshotInsightLoading = true;
    if (!blocking) render(true);
    let ok = false;
    try {
      const res = blocking
        ? await runStage(function () { return Api.snapshotInsight(); }, "insight", "AI 正在解读排盘，请稍等片刻…")
        : await Api.snapshotInsight();
      if (res && res.status === "ok" && res.insight && res.insight.text) {
        state.snapshotInsight = res.insight;
        state.snapshotInsightOpen = true;
        ok = true;
      } else if (res && res.status === "off") {
        /* 服务端明确关闭 AI 解读：本次会话不再拦截进入快照页，也不需要每次重试 */
        snapshotInsightDisabled = true;
        toast("AI 解读尚未开启，可先看本地排盘结论");
      } else {
        toast("AI 解读暂时不可用，请稍后重试");
      }
    } catch (e) {
      toast(e && e.message ? e.message : "AI 解读生成失败，请稍后重试");
    }
    state.snapshotInsightLoading = false;
    if (!blocking) render(true);
    return ok;
  }

  /* 进入组名：如候选过期则重新生成 */
  async function goNames() {
    // 组名依赖服务端字池，先确保字池已下发，避免用空池计算签名
    const loaded = await ensurePools();
    if (!loaded) return;
    const selected = activeSelected();
    if (selected.length < 3) { toast("当前方向至少需要 3 个可用字"); return; }
    if (selected.length > MAX_SELECTED_CHARS) { toast("最多选择 " + MAX_SELECTED_CHARS + " 个字"); return; }
    /* 免费档已有候选后，参数变化视为换一批：保留现有结果，不再请求生成 */
    if (!isFullPlan() && state.generation && state.generation.signature !== expectedSignature()) {
      toast("免费档仅 1 批候选；解锁后可改字或换方向重新生成");
      go("names");
      return;
    }
    /* 多轮选择共享同一份盲评名单：回组名或继续生成都不清空已选，
       已选的旧轮候选保留在跨轮候选池里，最后一起送审出报告 */
    // 保留 state.reviews：其中的「淘汰」结果构成避雷记忆，重新组名时不应再出现
    if (!state.generation || state.generation.signature !== expectedSignature()) {
      state.generation = null;
    }
    go("names");
    if (!state.generation) await runGenerate();
  }

  /* 进入筛字：取字池期间展示统一等待提示，拿到后一次性呈现 */
  async function goChars() {
    if (!state.toneId) { toast("请先选择气质"); return; }
    // 已缓存同一份字池时不再等待，直接进入
    if (poolsForCurrent()) { go("chars"); return; }
    try {
      await runStage(ensurePools, "pools");
    } catch (e) {
      toast(e && e.message ? e.message : "字池加载失败");
      return;
    }
    if (!poolsForCurrent()) return;
    go("chars");
  }

  /* 进入盲评：调用独立评审通道 */
  async function goReview() {
    if (!state.shortlist.length) { toast("先选择至少 1 个候选送入盲评"); return; }
    /* 签名只认同名集合：多轮累积的名单不因轮次推进而重复消耗评审额度 */
    const sig = state.shortlist.slice().sort().join("|");
    // 同一批候选重复进入评审直接复用结果，不重复消耗额度
    if (state.reviews && state.reviewSignature === sig) { go("review"); return; }
    if (!isFullPlan() && state.reviewRounds >= 1) {
      toast("免费档仅 1 轮评审，解锁完整报告后可重新评审");
      return;
    }
    /* 送审只传姓名；服务端会在跨轮候选池里取回候选详情，旧轮选择同样可评审 */
    const items = state.shortlist.map(function (name) { return { name: name }; });
    try {
      const result = (await runStage(function () {
        return Api.review(items, { surname: state.intake.surname, blacklist: true, round: state.round });
      }, "review")) || { reviews: [] };
      state.reviews = result.reviews || [];
      /* 报告结论随盲评一起下发；不写入本地会导致报告页 00 总结结论整节缺失 */
      state.reportNarratives = result.reportNarratives || {};
      state.reviewRounds += 1;
      state.reviewSignature = sig;
      /* 报告名单默认只收「通过」项：需修改的名字须由用户手动勾选后才进入报告 */
      state.finalists = state.reviews.filter(function (r) { return r.verdict === "pass"; }).map(function (r) { return r.name; }).slice(0, reportLimit());
      go("review");
    } catch (e) {
      toast(e && e.message ? e.message : "评审失败，请重试");
    }
  }

  /* 选一个默认报告姓名：沿用当前选择，失效时回退到报告名单第一个 */
  function pickDefaultReportName() {
    const names = reportableNames();
    return names.indexOf(state.reportName) >= 0 ? state.reportName : (names[0] || null);
  }

  /* 组名页「解锁查看全部」：直接拉起完整报告收银台，不进入报告方案页 */
  async function openUnlockCashier() {
    state.payPlanId = "full";
    await openCashier();
  }

  /* 打开支付收银台 */
  async function openCashier() {
    /* 免费开放期：不建单不支付，保持当前页面并把全部候选解锁 */
    if (!state.billingEnabled) {
      toast("当前免费开放，全部功能已解锁");
      if (state.reviews && state.reviews.length) {
        state.reportName = pickDefaultReportName();
        save();
        go("fridge");
      } else {
        render(true);
      }
      return;
    }
    const plan = DB.plans.find(function (p) { return p.id === state.payPlanId; }) || DB.plans[1];
    /* 免费档直接出速览报告：不进入冰箱贴步骤，也不生成独立报告 */
    if (plan.price === 0) {
      try {
        state.order = await Api.activateFree();
      } catch (e) {
        toast(e && e.message ? e.message : "免费报告生成失败");
        return;
      }
      state.plan = "free";
      const passed = passedNames();
      /* 优先用报告名单里的名字（默认通过项，也可含用户手动加入的需修改项） */
      state.reportName = reportableNames()[0] || passed[0] || (state.reviews && state.reviews[0] ? state.reviews[0].name : null);
      save();
      go("report");
      toast("免费速览报告已生成");
      return;
    }
    /* 首单资格存在时展示优惠价，并在收银台里标明原价 */
    const price = effectivePrice(plan);
    const discountNote = price !== plan.price
      ? '<div class="kv"><span class="k">优惠</span><span class="v">首单优惠价，原价 ¥' + plan.price + "</span></div>"
      : "";
    openModal(
      '<div class="cashier-head"><div class="pay-logo">支</div><div><div class="ch-t">支付宝收银台</div><div class="ch-s">支付结果以支付宝返回为准</div></div>' +
        '<button class="btn ghost sm" style="margin-left:auto" data-action="close-modal">' + icon("x", 14) + "</button></div>" +
      '<div class="cashier-amount"><div class="ca-k">应付金额</div><div class="ca-v">¥ ' + price + "</div><div class='tiny muted'>" + plan.name + "</div></div>" +
      '<div class="kv" style="margin-bottom:4px"><span class="k">商品</span><span class="v">' + plan.name + " · 取名有据" + '</span></div>' +
      discountNote +
      '<div class="kv"><span class="k">说明</span><span class="v">' + plan.desc + "</span></div>" +
      '<button class="cashier-btn" data-action="pay-now" data-plan="' + plan.id + '">确认支付 ¥' + price + "</button>" +
      '<div class="cashier-tip">点击确认后将按当前支付通道完成付款。</div>'
    );
  }

  /* 渲染服务端返回的支付表单并自动提交：innerHTML 不会执行脚本，必须手动 submit form */
  function submitPaymentForm(paymentHtml) {
    const container = document.createElement("div");
    container.innerHTML = paymentHtml;
    container.style.position = "fixed";
    container.style.top = "0";
    container.style.left = "0";
    container.style.width = "100%";
    container.style.height = "100%";
    container.style.zIndex = "9999";
    container.style.background = "white";
    document.body.appendChild(container);
    const form = container.querySelector("form");
    if (form) form.submit();
  }

  /* 完成支付：写入订单，选一个默认报告姓名后进入冰箱贴三日 */
  async function payNow(planId) {
    const btn = modalEl.querySelector("[data-action='pay-now']");
    if (btn) { btn.disabled = true; btn.textContent = "支付处理中…"; }
    try {
      const order = await Api.pay(planId);
      /* 真实支付宝通道：提交表单跳转收银台，支付结果由回跳页与服务端查单确认 */
      if (order && order.paymentHtml) {
        submitPaymentForm(order.paymentHtml);
        return;
      }
      state.plan = order.plan || planId;
      state.order = order;
      /* 首单优惠已用掉：本单结算后立即失效，避免同页再次展示优惠价 */
      state.firstPay = false;
      closeModal();
      /* 从组名页直接解锁时还没有盲评结果：支付后回组名看全部候选，不跳到冰箱贴 */
      const backToNames = !state.reviews || !state.reviews.length;
      toast(state.plan === "family"
        ? "已解锁家族协作版：投票与家族档案已可用"
        : backToNames ? "支付成功，已解锁全部候选" : "支付成功，已解锁全部通过候选的独立报告");
      state.voteInfo = null;
      state.reportName = pickDefaultReportName();
      save();
      go(backToNames ? "names" : "fridge");
    } catch (e) {
      closeModal();
      toast(e && e.message ? e.message : "支付失败，请重试");
    }
  }

  /* 生成并展示脱敏分享链接：链接只对应当前姓名的报告 */
  async function openShareLink() {
    try {
      const share = await Api.createShare(state.reportName);
      openModal(
        '<div class="h3">分享链接已生成</div>' +
        '<div class="small mt8" style="color:var(--ink-2);line-height:1.7">链接只包含「' + esc(state.reportName || "当前报告") + '」的姓名、拼音、字义、出处与寓意写法，不含出生时间、出生地、排盘与订单信息。每个名字的链接相互独立，切换报告不会覆盖已生成的链接。</div>' +
        '<input class="share-url" readonly value="' + esc(share.url) + '" style="width:100%;margin-top:12px;padding:10px 12px;border:1px solid var(--line);border-radius:8px;background:var(--surface);font-size:15px;color:var(--ink-2)">' +
        '<div class="actions"><button class="btn" data-action="close-modal">关闭</button>' +
        '<button class="btn primary" data-action="copy-share" data-url="' + esc(share.url) + '">复制链接</button></div>'
      );
    } catch (e) {
      toast(e && e.message ? e.message : "分享链接生成失败");
    }
  }

  /* 从 Content-Disposition 解析服务端给出的文件名；解析失败由调用方回退 */
  function filenameFromResponse(response) {
    const header = response.headers.get("Content-Disposition") || "";
    const match = /filename\*=UTF-8''([^;]+)/i.exec(header);
    if (!match) return null;
    try { return decodeURIComponent(match[1]); } catch (e) { return null; }
  }

  /* PDF 下载：先 fetch 校验状态码，成功后再触发保存。
     直接跳转 <a> 遇到 4xx/5xx 只会停在错误 JSON 页且无法提示原因，因此改为这里统一处理 */
  async function savePdf(url, fallbackName, loadingText) {
    toast(loadingText);
    try {
      const response = await fetch(url, { credentials: "same-origin" });
      if (!response.ok) {
        let data = {};
        try { data = await response.json(); } catch (e) { /* 非 JSON 响应按状态码提示 */ }
        const error = new Error(data.error || "下载失败（" + response.status + "）");
        error.code = data.code || "DOWNLOAD_FAILED";
        throw error;
      }
      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = filenameFromResponse(response) || fallbackName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      // 留出时间让浏览器接管下载，过早释放 Blob URL 会导致部分浏览器保存失败
      setTimeout(function () { URL.revokeObjectURL(objectUrl); }, 4000);
      toast("PDF 已开始下载");
    } catch (e) {
      toast(e && e.message ? e.message : "下载失败，请稍后重试");
    }
  }

  /* 下载当前姓名对应的独立报告 PDF：由服务端生成，同一访客 Cookie 校验归属与档位 */
  function downloadReport() {
    if (!isFullPlan()) { toast("免费速览不支持下载"); return; }
    if (!state.reportName) { toast("请先选择一个姓名"); return; }
    if (!canShare()) { toast("版本信息不完整，暂不能下载"); return; }
    if (/MicroMessenger/i.test(navigator.userAgent)) {
      openModal(
        '<div class="h3">请在浏览器中打开</div>' +
        '<div class="small mt8" style="color:var(--ink-2);line-height:1.7">微信内不支持直接下载 PDF。点击右上角「…」，选择「在浏览器中打开」，再回来下载。</div>' +
        '<div class="actions"><button class="btn primary block" data-action="close-modal">知道了</button></div>'
      );
      return;
    }
    savePdf(Api.reportUrl(state.reportName), "取名有据-" + state.reportName + ".pdf", "正在生成 PDF…");
  }

  /* 家族档案：仅家族协作版，合并全部通过候选与投票结果 */
  function downloadBundle() {
    if (!isFamilyPlan()) { toast("家族档案属于家族协作版"); return; }
    if (!canShare()) { toast("版本信息不完整，暂不能下载"); return; }
    if (/MicroMessenger/i.test(navigator.userAgent)) {
      openModal(
        '<div class="h3">请在浏览器中打开</div>' +
        '<div class="small mt8" style="color:var(--ink-2);line-height:1.7">微信内不支持直接下载 PDF。点击右上角「…」，选择「在浏览器中打开」，再回来下载。</div>' +
        '<div class="actions"><button class="btn primary block" data-action="close-modal">知道了</button></div>'
      );
      return;
    }
    savePdf(Api.bundleUrl(), "取名有据-" + state.intake.surname + "氏家族档案.pdf", "正在生成家族档案…");
  }

  /* 家庭投票面板：向服务端取得链接与汇总后缓存并打开，渲染阶段不发请求 */
  async function openVotePanel() {
    if (!isFamilyPlan()) { toast("家庭投票属于家族协作版"); return; }
    try {
      const info = await Api.voteInfo();
      state.voteInfo = info;
      save();
      render(true);
      openModal(
        '<div class="h3">家庭投票</div>' +
        '<div class="small mt8" style="color:var(--ink-2);line-height:1.7">把链接发到家庭群，家人各自给候选名排序。目前已有 ' +
          info.voterCount + " 位家人投票。</div>" +
        '<input class="share-url" readonly value="' + esc(info.url) + '">' +
        '<div class="actions"><button class="btn" data-action="close-modal">关闭</button>' +
        '<button class="btn primary" data-action="copy-share" data-url="' + esc(info.url) + '">复制链接</button></div>'
      );
    } catch (e) {
      toast(e && e.message ? e.message : "投票链接生成失败");
    }
  }

  /* 打开字详情抽屉
     readonly=true 时只展示字义与出处（首页字格墙使用），不提供「加入本轮用字」，
     避免在没有排盘与字池的首页里改动 state.selected */
  function openCharSheet(charName, readonly) {
    const ch = charOf(charName);
    if (!ch) return;
    const surname = DB.surnameMap[state.intake.surname] || { initial:"", final:"", tone:0 };
    const clash = [];
    if (surname.initial && ch.initial === surname.initial) clash.push("声母与姓氏相同（" + ch.initial + "）");
    if (surname.final && ch.final === surname.final) clash.push("韵母与姓氏相同（" + ch.final + "）");
    const on = state.selected.indexOf(charName) >= 0;
    /* 原句只在有可核验条目时展示，没有就只留出处，不用释义冒充古文 */
    const quote = DB.charQuotes[ch.c];

    openSheet(
      /* 抽屉里两条朗读入口：大字本身可点（热区最大），右侧另给一个带文字的按钮（可发现）。
         单字按慢速读，多音字的读音差异在下文单独提示 */
      '<div class="card-head">' +
        '<div>' +
          '<button class="sh-char-btn" data-action="listen" data-say="' + esc(ch.c) + '" aria-label="朗读「' + ch.c + '」" title="点一下听读音">' +
            '<span class="sh-char">' + ch.c + "</span>" +
            '<span class="sh-say">' + icon("volume", 15) + "</span>" +
          "</button>" +
          '<div class="mono muted small">' + esc(ch.py) + " · " + (ch.tone ? ch.tone + " 声" : "声调待核") + "</div>" +
        "</div>" +
        '<div class="sh-acts">' +
          '<button class="sh-listen" data-action="listen" data-say="' + esc(ch.c) + '" aria-label="朗读「' + ch.c + '」">' + icon("volume", 13) + "<span>朗读</span></button>" +
          '<button class="btn ghost" data-action="close-sheet">' + icon("x", 16) + "</button>" +
        "</div>" +
      "</div>" +
      '<div class="constraint mt12">' +
        '<div class="c-item"><div class="c-k">笔画</div><div class="c-v">' + (ch.strokes ? ch.strokes + " 画" : "待核") + "</div></div>" +
        '<div class="c-item"><div class="c-k">规范字</div><div class="c-v">' + (ch.level === 1 ? "一级字" : ch.level === 2 ? "二级字" : "字库未收录") + "</div></div>" +
        '<div class="c-item"><div class="c-k">所属</div><div class="c-v">' + (ch.el ? "五行 " + ch.el : "待核") + "</div></div>" +
        '<div class="c-item"><div class="c-k">寓意写法</div><div class="c-v">' + promBand(ch.prom) + "</div></div>" +
      "</div>" +
      (ch.ai ? '<div class="curve-note mt12">' + (ch.inLib === false ? "AI 荐字：字库未收录，拼音、笔画与释义由大模型补充，建议核对后使用。" : "AI 荐字：字库内字，字段以字库为准。") + (ch.reason ? "<br>推荐理由：" + esc(ch.reason) : "") + "</div>" : "") +
      '<div class="card-note mt12" style="color:var(--ink-2);font-size:15px">' + esc(ch.meaning) +
        (ch.source ? "<br>" + (isLexiconSource(ch.source) ? "释义依据：" : "出处：") + esc(ch.source) : "") +
        (quote
          ? '<div class="mt8" style="font-family:var(--serif);font-size:16px;line-height:1.7;color:var(--ink-1)">「' + esc(quote) + "」</div>"
          : "") +
      "</div>" +
      (clash.length ? '<div class="curve-note warn">' + clash.join("；") + "，与姓氏连读时需注意。</div>" : "") +
      (ch.poly ? '<div class="curve-note warn">多音字：需确认名字中的自然读法唯一。朗读由系统语音引擎发声，读的可能不是标注的这个音，读音以「' + esc(ch.py) + "」为准。</div>" : "") +
      (readonly
        ? '<div class="form-note mt16">这里只是字库 / AI 荐字预览；进入「筛字」后才会按本轮方向取用。</div>'
        : '<button class="btn ' + (on ? "" : "primary") + ' block mt16" data-action="sheet-toggle" data-char="' + ch.c + '">' + (on ? "移出本轮用字" : "加入本轮用字") + "</button>")
    );
  }

  /* ---------- 事件：字卡长按朗读 ----------
     移动端字卡每格约 51px，塞不下独立的喇叭热区，所以字级朗读用长按触发。
     手指只要滑动超过 8px 就判定为滚动并立即取消，避免翻长列表时误触发。 */
  const HOLD_MS = 420;
  const HOLD_MOVE_TOLERANCE = 8;
  let holdTimer = null;
  let holdOrigin = null;
  let holdFiredAt = 0;

  /* 取消尚未到时的长按 */
  function cancelHold() {
    if (holdTimer) {
      clearTimeout(holdTimer);
      holdTimer = null;
    }
    holdOrigin = null;
  }

  document.addEventListener("pointerdown", function (e) {
    const btn = e.target.closest ? e.target.closest(".ch-main[data-char]") : null;
    if (!btn) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    holdOrigin = { x: e.clientX, y: e.clientY };
    holdTimer = setTimeout(function () {
      holdTimer = null;
      holdFiredAt = Date.now();
      const ch = charOf(btn.dataset.char);
      if (!ch) return;
      readAloud(ch.c, true);
      const hint = polyHint(ch.c);
      if (hint) toast(hint);
    }, HOLD_MS);
  });

  document.addEventListener("pointermove", function (e) {
    if (!holdTimer || !holdOrigin) return;
    if (
      Math.abs(e.clientX - holdOrigin.x) > HOLD_MOVE_TOLERANCE ||
      Math.abs(e.clientY - holdOrigin.y) > HOLD_MOVE_TOLERANCE
    ) {
      cancelHold();
    }
  });

  document.addEventListener("pointerup", cancelHold);
  document.addEventListener("pointercancel", cancelHold);

  /* ---------- 事件：点击 ---------- */
  document.addEventListener("click", async function (e) {
    const el = e.target.closest("[data-action]");
    /* 日期弹层打开时，点击日历之外的区域直接收起，避免重绘导致输入框失焦 */
    if (datePopoverOpen && !(e.target.closest && e.target.closest(".date-picker"))) {
      datePopoverOpen = false;
      const calEl = document.querySelector(".date-picker .cal");
      if (calEl) calEl.remove();
      const triggerEl = document.querySelector(".date-trigger");
      if (triggerEl) {
        triggerEl.classList.remove("on");
        triggerEl.setAttribute("aria-expanded", "false");
      }
    }
    if (!el) return;
    const action = el.dataset.action;

    // 抽屉内的“查看详情”不应触发外层字块的切换
    if (action === "toggle-char" && e.target.closest("[data-action='char-info']")) return;
    // 长按已触发朗读时，抬手产生的这次 click 不应再切换选中状态
    if (action === "toggle-char" && Date.now() - holdFiredAt < 600) { holdFiredAt = 0; return; }

    switch (action) {
      case "start": go(hasProgress() ? resumeView() : "intake"); break;
      case "open-sample": go("sample"); break;
      /* 首页字格墙换一批：只推进取样种子后重绘，不改动字库与用户进度 */
      case "shuffle-wall":
        wallSeed += 1;
        render(true);
        break;
      case "back":
        // 免费报告没有冰箱贴步骤，返回支付页
        if (state.view === "report" && !isFullPlan()) { go("pay"); break; }
        go(BACK_MAP[state.view] || "home"); break;
      case "go-intake": go("intake"); break;
      case "go-tone": if (state.snapshot) go("tone"); else toast("请先排盘"); break;
      case "go-chars": await goChars(); break;
      case "go-names": await goNames(); break;
      case "go-review": await goReview(); break;
      case "go-pay":
        /* 付费档必须至少选 1 个报告候选人，否则报告页没有可用姓名 */
        if (isFullPlan() && !state.finalists.length) { toast("请先在盲评里勾选 1 个名字加入报告名单"); break; }
        if (state.finalists.length || passedNames().length) {
          /* 已付费不再进选择方案页，直接看已解锁报告 */
          go(isFullPlan() ? "report" : "pay");
        } else toast("本轮没有可进入报告的候选");
        break;
      case "go-report": go("report"); break;
      case "edit-intake": go("intake"); break;

      case "gender":
        state.intake.gender = el.dataset.value; save(); render(true); break;
      case "precision":
        state.intake.precision = el.dataset.value; save(); render(true); break;

      case "toggle-date":
        datePopoverOpen = !datePopoverOpen;
        if (datePopoverOpen) {
          calendarCursor = (state.intake.date || ymd(new Date())).slice(0, 7);
        }
        render(true);
        break;

      case "cal-shift": {
        const base = calendarCursor || (state.intake.date || ymd(new Date())).slice(0, 7);
        const parts = base.split("-");
        const shifted = new Date(Number(parts[0]), Number(parts[1]) - 1 + Number(el.dataset.step), 1);
        calendarCursor = shifted.getFullYear() + "-" + pad2(shifted.getMonth() + 1);
        render(true);
        break;
      }

      case "cal-pick":
        state.intake.date = el.dataset.date;
        calendarCursor = el.dataset.date.slice(0, 7);
        datePopoverOpen = false;
        save(); render(true);
        break;

      case "cal-today": {
        const todayStr = ymd(new Date());
        state.intake.date = todayStr;
        calendarCursor = todayStr.slice(0, 7);
        datePopoverOpen = false;
        save(); render(true);
        break;
      }

      case "pick-branch":
        state.intake.hourBranch = el.dataset.branch;
        save(); render(true);
        break;

      case "run-snapshot": await runSnapshot(); break;

      /* AI 解读：已有缓存只做展开/收起，没有缓存才向服务端请求生成 */
      case "load-snapshot-insight":
        if (state.snapshotInsight && state.snapshotInsight.text) {
          state.snapshotInsightOpen = true;
          render(true);
        } else {
          await loadSnapshotInsight();
        }
        break;

      case "hide-snapshot-insight":
        state.snapshotInsightOpen = false;
        render(true);
        break;

      case "pick-direction": {
        const dir = currentDirections().list.find(function (d) { return d.id === el.dataset.dir; });
        if (!dir) { toast("这个方向已不可用，请重新选择"); break; }
        state.directionId = dir.id;
        state.schoolId = dir.schoolIds[0];
        state.pools = null;
        state.generation = null;
        /* 换方向不消耗轮次：已选名单同样保留，旧轮候选仍可一并送审 */
        save(); render(true);
        break;
      }

      case "auto-direction": {
        const dirs = currentDirections();
        const pick = dirs.list.find(function (d) { return d.id === dirs.defaultId; }) || dirs.list[0];
        if (!pick) { toast("本轮没有需要选择的方向"); break; }
        state.directionId = pick.id;
        state.schoolId = pick.schoolIds[0];
        state.pools = null;
        save(); render(true);
        toast("已按票数与定调匹配度选中方向 " + pick.letter);
        break;
      }

      case "switch-direction": {
        if (freeBatchLocked()) { toast("免费档仅 1 批候选；解锁后可换方向重新生成"); break; }
        const dirs = currentDirections();
        if (dirs.list.length < 2) { toast("本轮只有一个可用方向"); break; }
        const idx = dirs.list.findIndex(function (d) { return d.id === state.directionId; });
        const next = dirs.list[(idx + 1) % dirs.list.length];
        state.directionId = next.id;
        state.schoolId = next.schoolIds[0];
        state.pools = null;
        // 换方向不消耗轮次：清掉旧候选后按新字池重生成，已选名单保留
        state.generation = null;
        save();
        toast("已换成「" + next.label + "」，原勾选保留，标灰字暂不参与本轮");
        await goChars();
        break;
      }

      /* AI 荐字回退后的手动重试：强制服务端跳过失败缓存，避免点重试仍拿到同一份 fallback */
      case "retry-ai-chars": {
        if (state.poolsLoading) break;
        const keptSelection = state.selected.slice();
        const previousPools = state.pools;
        toast("正在重新请求 AI 荐字…");
        state.pools = null;
        const nextPools = await ensurePools(true);
        if (!nextPools) {
          /* 请求失败时恢复旧字池，避免页面退回骨架屏 */
          state.pools = previousPools;
          toast("字池加载失败，请稍后再试");
          break;
        }
        const aiList = (nextPools.pools && nextPools.pools.ai) || [];
        /* 只有用户没动过自动预选时才替换，避免覆盖手工增删 */
        if (aiList.length && keptSelection.join("|") === (state.autoPickChars || []).join("|")) {
          state.selected = aiList.map(function (item) { return item.c; });
          state.autoPickChars = state.selected.slice();
          save();
        }
        toast(aiList.length ? "AI 荐字已生效" : "AI 荐字仍不可用，继续使用字库推荐");
        render(true);
        break;
      }

      case "refresh-tones":
        if (freeBatchLocked()) { toast("免费档仅 1 批候选；解锁后可重新推荐方向"); break; }
        if (state.generation) {
          openModal(
            '<div class="sheet-h"><b>重新推荐会清空本轮候选</b><button class="x" data-action="close-modal">' + icon("x", 14) + "</button></div>" +
            '<div class="form-note">当前候选属于旧方向；换一批后需要按新方向重新生成。</div>' +
            '<div class="actions"><button class="btn" data-action="close-modal">取消</button>' +
            '<button class="btn primary" data-action="refresh-tones-confirm">仍要重新推荐</button></div>'
          );
          break;
        }
        await refreshTones();
        break;

      case "refresh-tones-confirm":
        closeModal();
        await refreshTones();
        break;

      case "pick-tone":
        if (freeBatchLocked()) { toast("免费档仅 1 批候选；解锁后可换气质重新生成"); break; }
        state.toneId = el.dataset.tone;
        state.pools = null;
        state.selected = [];
        state.autoPicked = false;
        state.generation = null;
        save(); render(true); break;

      case "toggle-char": {
        toggleSelectedChar(el.dataset.char);
        break;
      }

      case "char-info":
        openCharSheet(el.dataset.char, el.dataset.readonly === "1");
        break;
      case "listen": {
        /* 单字按慢速读，名字按正常语速读；多音字差异用轻提示说明一次 */
        const say = el.dataset.say || "";
        readAloud(say, say.length <= 1);
        const hint = polyHint(say);
        if (hint) toast(hint);
        break;
      }
      case "sheet-toggle": {
        // 变更成功才收起抽屉；名额已满时保留抽屉，方便直接改选别的字
        if (toggleSelectedChar(el.dataset.char)) closeSheet();
        break;
      }
      case "blocked-char": {
        const ch = DB.charMap[el.dataset.char];
        toast((ch && ch.flag ? ch.flag + "：已拦截。" : "已拦截。") + "该字不进入本轮用字。");
        break;
      }
      case "close-sheet": closeSheet(); break;
      case "close-modal": closeModal(); break;
      case "open-basis": openBasis(); break;

      case "toggle-name": {
        const n = el.dataset.name;
        const i = state.shortlist.indexOf(n);
        if (i >= 0) state.shortlist.splice(i, 1);
        else {
          if (state.shortlist.length >= shortlistLimit()) { toast("免费档最多选择 " + shortlistLimit() + " 个进入盲评，解锁后不限数量"); return; }
          state.shortlist.push(n);
        }
        /* 名单变了，旧评审结论不再对应当前名单：清掉签名与报告名单，强制重新评审 */
        state.reviewSignature = "";
        state.finalists = [];
        state.reportName = null;
        save(); render(true);
        break;
      }

      case "regenerate":
        if (state.round >= generationLimit()) {
          toast(isFullPlan() ? "当前档位最多 " + generationLimit() + " 轮，请从现有候选中选择" : "免费档仅 1 批候选，解锁后可再生成");
          return;
        }
        state.round += 1;
        state.generation = null;
        /* 已选名单跨轮保留：下一轮可以继续挑，最后一起送审出报告 */
        save(); render();
        await runGenerate();
        break;

      case "toggle-finalist": {
        const n = el.dataset.name;
        const i = state.finalists.indexOf(n);
        if (i >= 0) state.finalists.splice(i, 1);
        else {
          if (state.finalists.length >= reportLimit()) { toast("当前档位最多同时保留 " + reportLimit() + " 个报告候选"); return; }
          state.finalists.push(n);
        }
        save();
        // 只刷新按钮与底部报告名单，避免整页重绘把已展开的评审卡片收起
        syncFinalistUi();
        break;
      }

      case "pick-plan":
        state.payPlanId = el.dataset.plan; save(); render(true); break;
      case "open-cashier": await openCashier(); break;
      case "unlock": go("pay"); break;
      case "unlock-full": await openUnlockCashier(); break;
      case "pay-now": await payNow(el.dataset.plan); break;
      case "skip-pay": {
        // 跳过支付即免费档：不生成独立报告，直接出速览报告
        try {
          state.order = await Api.activateFree();
        } catch (e) {
          toast(e && e.message ? e.message : "免费报告生成失败");
          break;
        }
        state.plan = "free";
        /* 优先用报告名单里的名字（默认通过项，也可含用户手动加入的需修改项） */
        state.reportName = reportableNames()[0] || passedNames()[0] || (state.reviews && state.reviews[0] ? state.reviews[0].name : null);
        save(); go("report");
        break;
      }

      /* 打开指定姓名的独立报告：只认通过盲评的名字 */
      case "open-report": {
        const name = el.dataset.name;
        if (!isFullPlan()) { toast("独立报告属于完整报告"); go("pay"); break; }
        if (passedNames().indexOf(name) < 0) { toast("只有通过盲评的名字可以生成独立报告"); break; }
        state.reportName = name;
        state.shareView = false;
        save(); go("report");
        break;
      }

      case "download-report":
        downloadReport();
        break;
      case "toggle-share":
        if (!isFullPlan()) { toast("完整报告才支持分享视图"); break; }
        if (!state.shareView && !canShare()) {
          toast("六项版本信息不完整，暂不能开启分享视图");
          break;
        }
        state.shareView = !state.shareView;
        save(); render();
        break;
      case "share-link":
        await openShareLink();
        break;
      case "copy-share":
        try {
          await navigator.clipboard.writeText(el.dataset.url);
          toast("链接已复制");
        } catch (e) {
          toast("复制失败，请手动选择链接复制");
        }
        break;
      case "download-bundle":
        downloadBundle();
        break;
      case "open-vote":
        await openVotePanel();
        break;
      case "copy-vote":
        try {
          await navigator.clipboard.writeText(state.voteInfo ? state.voteInfo.url : "");
          toast("投票链接已复制");
        } catch (e) {
          toast("复制失败，请手动选择链接复制");
        }
        break;

      case "reset":
        openModal(
          '<div class="h3">重新开始</div><div class="small mt8" style="color:var(--ink-2)">当前排盘、候选与报告记录都会清空，且不可恢复。</div>' +
          '<div class="actions"><button class="btn" data-action="close-modal">取消</button>' +
          '<button class="btn primary" data-action="confirm-reset">清空并重来</button></div>'
        );
        break;
      case "confirm-reset": {
        localStorage.removeItem(STORAGE_KEY);
        await Api.reset();
        /* 首单资格来自服务端访客身份，不随本地项目重置而丢失 */
        const resetFirstPay = state.firstPay;
        Object.assign(state, defaultState());
        state.firstPay = resetFirstPay;
        closeModal(); save(); go("home");
        break;
      }
    }
  });

  /* 同步单个出生信息字段；复选框取 checked，其余取 value */
  function applyIntakeField(el) {
    const key = el.dataset.field;
    if (el.type === "checkbox") state.intake[key] = el.checked;
    else state.intake[key] = el.value;
    save();
    if (key === "city" || key === "lon" || key === "noCorrect" ||
        key === "date" || key === "time" || key === "precision" || key === "hourBranch") {
      scheduleCityHint(600);
    }
  }

  /* 校正提示文案：本地命中直接给分钟数，未命中则说明会在提交时自动查询 */
  function corrHintText(corr, it) {
    if (corr.skipped) {
      return it.noCorrect
        ? "已选择不校正；报告首屏会标注「未做真太阳时校正」"
        : "本地库未收录该城市；提交排盘时会自动查询经度，也可手填经度或勾选「不校正」";
    }
    return "真太阳时校正 " + (corr.minutes >= 0 ? "+" : "") + corr.minutes + " 分钟（" + corr.source + "）";
  }

  /* 只更新提示文本，不触发整页重绘 */
  function paintCityHint(text) {
    const hint = document.getElementById("corrHint");
    if (hint) hint.textContent = text;
  }

  /* 本次会话内已查询到的经度提示：避免每次重绘都重复请求 */
  const cityHintCache = {};
  let cityHintTimer = null;
  let cityHintSeq = 0;
  let cityHintPending = "";

  /* 出生地经度提示：本地优先；未收录时请求服务端（命中历史缓存则秒回），
     结果只用于展示，排盘时服务端会重新解析，不信任客户端回传 */
  function scheduleCityHint(delay) {
    if (cityHintTimer) clearTimeout(cityHintTimer);
    const it = state.intake;
    const corr = solarCorrection(it.city, it.lon, it.noCorrect, it);
    const manualLon = String(it.lon).trim() !== "";
    if (it.noCorrect || !corr.skipped || manualLon || !it.city) {
      paintCityHint(corrHintText(corr, it));
      return;
    }
    const probe = it.city;
    /* 均时差随日期变化，缓存键必须带上出生日期 */
    const probeKey = probe + "|" + (it.date || "");
    if (cityHintCache[probeKey]) {
      paintCityHint(cityHintCache[probeKey]);
      return;
    }
    /* 同一个城市已有在途请求时不重复发起 */
    if (cityHintPending === probeKey) return;
    cityHintPending = probeKey;
    paintCityHint("正在查询「" + probe + "」的经度…");
    const birth = { date: it.date, time: it.time, precision: it.precision };
    cityHintTimer = setTimeout(function () {
      const seq = ++cityHintSeq;
      Api.cityLon(probe, birth).then(function (data) {
        if (seq !== cityHintSeq || cityHintPending !== probeKey) return;
        cityHintPending = "";
        const text = data.found
          ? "真太阳时校正 " + (data.minutes >= 0 ? "+" : "") + data.minutes + " 分钟（" + data.source + "）"
          : "该出生地暂未收录经度；可手填经度，或勾选「不校正」";
        cityHintCache[probeKey] = text;
        paintCityHint(text);
      }).catch(function () {
        if (seq !== cityHintSeq || cityHintPending !== probeKey) return;
        cityHintPending = "";
        paintCityHint("经度查询失败；可手填经度，或勾选「不校正」");
      });
    }, delay == null ? 600 : delay);
  }

  /* ---------- 事件：输入 ---------- */
  document.addEventListener("input", function (e) {
    const el = e.target;
    if (el.dataset && el.dataset.field === "expectation") {
      const nextExpectation = normalizeExpectation(el.value);
      if (nextExpectation === state.expectation) return;
      state.expectation = nextExpectation;
      /* 期待会影响 AI 筛字与荐字：旧字池立即失效；
         自动预选的字交还给新字池，用户手动挑的字保留并照常标灰处理 */
      state.pools = null;
      if (state.autoPicked) {
        state.selected = [];
        state.autoPicked = false;
      }
      save();
      return;
    }
    if (!el.dataset || !el.dataset.field) return;
    applyIntakeField(el);
  });

  /* 下拉与复选变化同样同步状态 */
  document.addEventListener("change", function (e) {
    const el = e.target;
    if (!el.dataset || !el.dataset.field) return;
    applyIntakeField(el);
  });

  /* 环形时辰扇区不是原生按钮，补充 Enter / 空格键选择 */
  document.addEventListener("keydown", function (e) {
    if (e.key !== "Enter" && e.key !== " " && e.key !== "Spacebar") return;
    const sector = e.target.closest ? e.target.closest("[data-action='pick-branch']") : null;
    if (!sector) return;
    e.preventDefault();
    sector.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });

  /* 点击遮罩关闭浮层 */
  overlay.addEventListener("click", function () {
    // 阶段加载页计算中不允许点击遮罩打断
    if (stageGateActive) return;
    closeSheet(); closeModal();
  });

  /* ---------- 启动 ----------
     优先从服务端恢复项目；连接失败时退回本地草稿，至少可以浏览 */
  async function bootstrap() {
    try {
      const remote = await Api.restore();
      /* 首单资格以服务端为准：即使没有历史项目也要写入，价格页才能展示优惠价 */
      if (remote) state.firstPay = !!remote.firstPay;
      /* 收费开关以服务端为准：没有历史项目也要同步，首页据此隐藏收银台 */
      if (remote && typeof remote.billingEnabled === "boolean") {
        state.billingEnabled = remote.billingEnabled;
      }
      if (remote && remote.state) {
        Object.assign(state, remote.state);
        state.plan = remote.plan;
        state.reviewRounds = remote.reviewRounds;
        state.order = remote.order || null;
        state.directions = remote.directions || null;
        /* 排盘解读以服务端项目为准：旧项目没有该字段时显式清掉本地草稿里的缓存 */
        state.snapshotInsight = remote.state.snapshotInsight || null;
        state.snapshotInsightOpen = false;
        state.snapshotInsightLoading = false;
        // 字池不落本地，恢复后按当前定调重新向服务端取
        state.pools = null;
        state.poolsLoading = false;
        /* AI 方向列表随项目恢复；旧项目没有该字段时按无缓存处理 */
        if (state.aiTones === undefined) state.aiTones = null;
        state.tonesLoading = false;
        tonesSynced = false;
      }
    } catch (error) {
      console.warn("[取名有据] 服务端不可用，使用本地草稿", error);
    }
    state.view = "home";
    state.shareView = false;
    // 统一走 render，确保左栏与顶栏同步绘制
    render();
    save();
  }
  bootstrap();

  // 暴露给控制台调试，便于排查问题
  window.__naming = { state: state, DB: DB, go: go, render: render };
})();

