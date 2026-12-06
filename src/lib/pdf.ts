import fs from "node:fs";
import PDFDocument from "pdfkit";
import { engineData } from "./engine";
import { templateName } from "./engine/display.js";
import { ApiError } from "./http";
import type { OrderRecord, ProjectRecord, VoteTally } from "./repositories";
import { approvedNames, buildSharePayload } from "./share";

/* 中文字体候选：服务器必须安装至少一种中文字体，否则 PDF 中文会变成空白。
   部署时可通过 PDF_FONT_PATH / PDF_FONT_FAMILY 指定，Dockerfile 已安装 Noto Sans CJK。
   注意：TTC 字体集合的 family 必须是 PostScript 名（如 NotoSansCJKsc-Regular），
   传显示名（如 Noto Sans CJK SC）会让 fontkit 取不到字体并抛错。 */
interface FontCandidate {
  file: string;
  family?: string;
}

function fontCandidates(): FontCandidate[] {
  const list: FontCandidate[] = [];
  if (process.env.PDF_FONT_PATH) {
    list.push({ file: process.env.PDF_FONT_PATH, family: process.env.PDF_FONT_FAMILY });
  }
  list.push(
    { file: "C:/Windows/Fonts/simhei.ttf" },
    { file: "C:/Windows/Fonts/simsun.ttc", family: "SimSun" },
    { file: "/usr/share/fonts/opentype/noto/NotoSansCJKsc-Regular.otf" },
    { file: "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc", family: "NotoSansCJKsc-Regular" },
    { file: "/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc", family: "WenQuanYiZenHei" },
    // 微软雅黑部分版本在 fontkit 下无法解析，放在最后兜底
    { file: "C:/Windows/Fonts/msyh.ttc", family: "MicrosoftYaHei" }
  );
  return list;
}

/* 报告页脚：缓冲所有页面后统一写页码与免责声明，避免流式输出时无法回填。
   页脚写在页面底部边距区域内，必须临时把下边距置零，否则 PDFKit 判定超出可用区域会自动补空页 */
function stampFooter(doc: PDFKit.PDFDocument, disclaimer: string): void {
  const range = doc.bufferedPageRange();
  for (let index = 0; index < range.count; index += 1) {
    doc.switchToPage(range.start + index);
    const bottomMargin = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;

    const bottom = doc.page.height - 42;
    doc
      .fontSize(7)
      .fillColor("#8b8b8b")
      .text(disclaimer, 48, bottom - 10, { width: doc.page.width - 96, align: "left" });
    doc.text(`第 ${index + 1} / ${range.count} 页`, 48, bottom + 4, {
      width: doc.page.width - 96,
      align: "right"
    });

    doc.page.margins.bottom = bottomMargin;
  }
}

/* 章节标题：强制从左边距起排，避免上一行内容列把光标留在右侧造成标题缩进 */
function section(doc: PDFKit.PDFDocument, title: string): void {
  doc.moveDown(0.8);
  doc.fontSize(12).fillColor("#1f1f1f").text(title, 48, doc.y, { characterSpacing: 1 });
  doc.moveDown(0.3);
  doc
    .moveTo(48, doc.y)
    .lineTo(doc.page.width - 48, doc.y)
    .strokeColor("#e3ded4")
    .lineWidth(0.6)
    .stroke();
  doc.moveDown(0.5);
}

/* 正文段落 */
function paragraph(doc: PDFKit.PDFDocument, text: string, color = "#3c3c3c"): void {
  doc.fontSize(9.5).fillColor(color).text(text, { lineGap: 3 });
  doc.moveDown(0.4);
}

/* 键值对行：左侧标签固定占 92pt 列宽，右侧内容从同一基线起排并占满剩余宽度。
   不能用 continued: true，那会让内容紧贴标签、换行被压进标签列，整份报告的文字全挤在左侧 */
function kv(doc: PDFKit.PDFDocument, label: string, value: string): void {
  const left = 48;
  const labelWidth = 92;
  const contentWidth = doc.page.width - 96 - labelWidth;
  const startPage = doc.page;
  const top = doc.y;

  doc.fontSize(9.5).fillColor("#8a8578").text(label, left, top, { width: labelWidth });
  const labelBottom = doc.y;

  doc.fillColor("#262626").text(value, left + labelWidth, top, { width: contentWidth });
  // 内容换页时以新页面的 y 为准，避免沿用上一页坐标导致刚起笔又翻页
  if (doc.page === startPage) doc.y = Math.max(labelBottom, doc.y);
  doc.moveDown(0.35);
  // 绝对定位写入内容列后光标停在内容列，需复位到左边距，否则后续标题与段落会整体右移
  doc.x = left;
}

/* 创建带中文字体的文档并开始收集输出缓冲：
   单份报告与家族档案共用同一套字体解析与输出逻辑。
   逐个候选尝试加载，单个字体损坏或族名不匹配时继续下一个，全部失败才报 503 */
function createDocument(title: string, subject: string) {
  const candidates = fontCandidates().filter(
    (candidate) => candidate.file && fs.existsSync(candidate.file)
  );

  const doc = new PDFDocument({
    size: "A4",
    margins: { top: 56, bottom: 72, left: 48, right: 48 },
    bufferPages: true,
    info: { Title: title, Author: "取名有据", Subject: subject }
  });

  let loaded = false;
  for (const candidate of candidates) {
    try {
      // 中文字体：ttc 需要额外传入 PostScript 名称
      if (candidate.family) doc.font(candidate.file, candidate.family);
      else doc.font(candidate.file);
      loaded = true;
      break;
    } catch {
      // 该候选无法被 fontkit 解析，交给下一个候选
    }
  }

  if (!loaded) {
    throw new ApiError(
      503,
      "PDF_FONT_MISSING",
      "服务器未找到可用的中文字体，无法生成 PDF。请安装 Noto Sans CJK 或配置 PDF_FONT_PATH（TTC 字体还需配置 PostScript 名称 PDF_FONT_FAMILY）"
    );
  }

  const chunks: Buffer[] = [];
  doc.on("data", (chunk: Buffer) => chunks.push(chunk));
  const finished = new Promise<Buffer>((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });

  return { doc, finished };
}

/* 生成真实 PDF 报告：内容来自服务端持久化状态，不依赖前端传值。
   reportName 用于为指定候选生成独立报告，缺省时使用当前报告姓名 */
export async function buildReportPdf(
  project: ProjectRecord,
  order: OrderRecord | null,
  reportName?: string
): Promise<Buffer> {
  const state = project.state;
  const share = buildSharePayload(project, reportName);
  const snapshot = state.snapshot;
  if (!snapshot) throw new ApiError(409, "SNAPSHOT_REQUIRED", "缺少排盘结果，无法生成报告");

  const { doc, finished } = createDocument(`取名有据-${share.name}`, "姓名文化参考报告");

  /* 封面与基础信息 */
  doc.fontSize(9).fillColor("#8a8578").text("取名有据 · 姓名分析报告", { characterSpacing: 2 });
  doc.moveDown(0.4);
  doc.fontSize(26).fillColor("#1f1f1f").text(share.name);
  doc.fontSize(11).fillColor("#6f6a5f").text(share.pinyin || "—");
  doc.moveDown(0.6);
  doc.fontSize(9).fillColor("#8a8578").text(`报告编号 ${project.id.slice(0, 8).toUpperCase()}`);
  doc.text(`生成时间 ${new Date().toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })}`);
  if (order) doc.text(`订单编号 ${order.orderNo}`);
  doc.moveDown(0.5);
  doc
    .moveTo(48, doc.y)
    .lineTo(doc.page.width - 48, doc.y)
    .strokeColor("#c9b37e")
    .lineWidth(1)
    .stroke();

  /* AI 总结结论：每个姓名独立报告的首屏结论，放在正文第一章之前；
     未生成时不留空节 */
  const narrative = state.reportNarratives?.[share.name];
  if (narrative?.text) {
    section(doc, "AI 总结结论");
    paragraph(doc, narrative.text);
    doc.moveDown(0.4);
  }

  section(doc, "一、报告姓名");
  kv(doc, "姓名", share.name);
  kv(doc, "拼音", share.pinyin || "—");
  kv(doc, "显性度", share.promLabel);
  kv(doc, "寓意写法", share.meaning);
  kv(doc, "出处", share.sources);

  section(doc, "二、排盘摘要");
  kv(doc, "出生时间", snapshot.elapsedLabel);
  kv(doc, "时间精度", snapshot.precisionLabel);
  kv(doc, "四柱", snapshot.pillars.map((item: any) => `${item.k} ${item.v}`).join("　"));
  kv(doc, "五行分布", Object.keys(snapshot.wuxing).map((key) => `${key} ${snapshot.wuxing[key]}`).join("　"));
  kv(doc, "日主强弱", snapshot.strength.label);
  if (snapshot.reportNote) paragraph(doc, snapshot.reportNote, "#8a6f3a");

  section(doc, "三、取用方向");
  const schools = snapshot.schools || [];
  schools.forEach((school: any) => {
    kv(doc, school.name, `${school.elements.join("、")}　${school.verdict}`);
  });
  if (snapshot.consensus) {
    paragraph(doc, "三派取用方向一致，按多数派结论直接给出。");
  } else {
    paragraph(
      doc,
      "三派取用方向存在分歧：本报告默认采用多数派结论，方向卡可切换查看另一派的完整依据。"
    );
  }

  section(doc, "四、盲评结论");
  const review = (state.reviews || []).find((item: any) => item.name === share.name);
  if (review) {
    kv(doc, "结构", templateName(review.template));
    const verdictLabels: Record<string, string> = { kill: "淘汰", fix: "待修正", pass: "通过" };
    kv(doc, "结论", verdictLabels[review.verdict] || review.verdict);
    const lines = review.lines || {};
    [
      ["字义", lines.meaning],
      ["谐音", lines.homophone],
      ["歧义外号", lines.nickname],
      ["读音", lines.reading],
      ["书写录入", lines.writing]
    ].forEach(([label, value]) => {
      if (value) kv(doc, String(label), String(value));
    });
  } else {
    paragraph(doc, "该候选未进入盲评记录。");
  }

  section(doc, "五、三日冰箱贴自测");
  kv(doc, "自测方式", "写下来、贴冰箱、每天读一遍");
  paragraph(
    doc,
    "把「" +
      share.name +
      "」写在纸条或卡片上，贴在每天都会看到的冰箱门；连续三天每天出声读一遍，第 3 天仍然顺口、不别扭，再决定使用。"
  );
  paragraph(doc, "程序不记录每日评分，也不要求回访打卡；本页只作为自测提示随报告留存。");

  section(doc, "六、版本与免责声明");
  const versions = engineData.versions || {};
  kv(doc, "字库版本", versions.charlib || versions.charLib || "—");
  kv(doc, "排盘规则", versions.snapshotRule || "—");
  kv(doc, "气质用字", versions.tone || "—");
  kv(doc, "重名清单", versions.blacklist || "—");
  paragraph(doc, engineData.disclaimer, "#8a8578");

  stampFooter(doc, engineData.disclaimer);
  doc.end();

  return finished;
}

/* 家族档案：把全部通过候选与家庭投票结果合并成一份可打印的 PDF。
   单份报告用于给某个人看，档案用于一家人坐下来一起比较。 */
export async function buildBundlePdf(
  project: ProjectRecord,
  order: OrderRecord | null,
  votes: VoteTally[],
  voterCount: number
): Promise<Buffer> {
  const state = project.state;
  const names = approvedNames(project);
  if (!names.length) {
    throw new ApiError(409, "NO_APPROVED_NAMES", "没有通过盲评的名字，无法生成家族档案");
  }

  const surname = state.intake.surname;
  const { doc, finished } = createDocument(`取名有据-${surname}氏家族档案`, "家族起名档案");
  const verdictLabels: Record<string, string> = { kill: "淘汰", fix: "待修正", pass: "通过" };

  /* 封面 */
  doc.fontSize(9).fillColor("#8a8578").text("取名有据 · 家族起名档案", { characterSpacing: 2 });
  doc.moveDown(0.4);
  doc.fontSize(26).fillColor("#1f1f1f").text(`${surname} 氏 · 候选与家庭投票`);
  doc.moveDown(0.5);
  doc.fontSize(9).fillColor("#8a8578").text(`档案编号 ${project.id.slice(0, 8).toUpperCase()}`);
  doc.text(`生成时间 ${new Date().toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })}`);
  if (order) doc.text(`订单编号 ${order.orderNo}`);
  doc.text(`通过候选 ${names.length} 个　参与投票 ${voterCount} 人`);
  doc.moveDown(0.5);
  doc
    .moveTo(48, doc.y)
    .lineTo(doc.page.width - 48, doc.y)
    .strokeColor("#c9b37e")
    .lineWidth(1)
    .stroke();

  /* 一、候选总览 */
  section(doc, "一、候选总览");
  names.forEach((name, index) => {
    const review = (state.reviews || []).find((item: any) => item.name === name);
    /* 多轮组名的候选可能存在跨轮候选池里，优先查池，旧项目再回退当前批次 */
    const candidate =
      (state.candidatePool || []).find((item: any) => item.name === name) ||
      (state.generation?.candidates || []).find((item: any) => item.name === name);
    const promLabel = candidate
      ? candidate.promLabel
      : review
        ? review.promLabel
        : "—";
    doc
      .fontSize(11)
      .fillColor("#1f1f1f")
      .text(`${String(index + 1).padStart(2, "0")}　${name}`, { characterSpacing: 1 });
    kv(doc, "结构", review ? `${templateName(review.template)}　${review.pattern || ""}` : "未进入盲评");
    kv(doc, "盲评结论", review ? verdictLabels[review.verdict] || review.verdict : "—");
    kv(doc, "寓意写法", promLabel || "—");
    doc.moveDown(0.4);
  });

  /* 二、家庭投票 */
  section(doc, "二、家庭投票结果");
  if (!voterCount) {
    paragraph(doc, "尚未收到家人投票。把投票链接发给家人后，各自按喜欢程度排序，结果会汇总到这里。");
  } else {
    kv(doc, "计分口径", "首选 3 分、次选 2 分、第三 1 分；同一称呼重复提交覆盖旧票");
    votes.forEach((item, index) => {
      kv(
        doc,
        `第 ${index + 1} 名`,
        `${item.name}　${item.score} 分（首选 ${item.firstCount} 票 / 被 ${item.votes} 人选入）`
      );
    });
    paragraph(doc, "投票只反映家人偏好，不参与盲评结论，也不改变任何硬校验结果。", "#8a6f3a");
  }

  /* 三、逐名摘要 */
  section(doc, "三、逐名摘要");
  names.forEach((name, index) => {
    const share = buildSharePayload(project, name);
    doc
      .fontSize(11)
      .fillColor("#1f1f1f")
      .text(`${String(index + 1).padStart(2, "0")}　${name}　${share.pinyin || ""}`, {
        characterSpacing: 1
      });
    const narrative = state.reportNarratives?.[name];
    if (narrative?.text) kv(doc, "AI 结论", narrative.text);
    kv(doc, "字义", share.meaning);
    kv(doc, "出处", share.sources);
    kv(doc, "寓意写法", share.promLabel);
    kv(doc, "三日自测", "写下来、贴冰箱，每天出声读一遍，第 3 天再决定");
    doc.moveDown(0.4);
  });

  /* 四、版本与免责 */
  section(doc, "四、版本与免责声明");
  const versions = engineData.versions || {};
  kv(doc, "字库版本", versions.charlib || versions.charLib || "—");
  kv(doc, "排盘规则", versions.snapshotRule || "—");
  kv(doc, "气质用字", versions.tone || "—");
  kv(doc, "重名清单", versions.blacklist || "—");
  paragraph(doc, engineData.disclaimer, "#8a8578");

  stampFooter(doc, engineData.disclaimer);
  doc.end();

  return finished;
}
