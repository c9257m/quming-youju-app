import { engine, engineData } from "./engine";
import { ApiError } from "./http";
import type { ProjectRecord } from "./repositories";

export interface SharePayload {
  name: string;
  pinyin: string;
  meaning: string;
  sources: string;
  promLabel: string;
  disclaimer: string;
  charLibVersion: string;
}

/* 六项版本齐备才允许开启分享，缺失时由调用方给出明确提示 */
export function versionsComplete(): boolean {
  const versions = engineData.versions || {};
  return !!(
    versions.snapshotRule &&
    versions.tone &&
    versions.blacklist &&
    (versions.charLib || versions.charlib) &&
    versions.quota &&
    versions.pingze
  );
}

/* 通过盲评的姓名列表：独立报告、家庭投票与家族档案共用同一口径 */
export function approvedNames(project: ProjectRecord): string[] {
  return ((project.state.reviews || []) as any[])
    .filter((item) => item && item.verdict !== "kill")
    .map((item) => item.name);
}

/* 生成脱敏分享数据：只保留姓名、拼音、字义、出处、寓意写法。
   requestedName 用于为指定候选生成独立报告；必须是已通过盲评的名字 */
export function buildSharePayload(project: ProjectRecord, requestedName?: string): SharePayload {
  const state = project.state;
  const approved = approvedNames(project);
  const reportName = requestedName || state.reportName;
  if (!reportName) {
    throw new ApiError(409, "REPORT_NAME_REQUIRED", "请先选择一个候选名字再生成报告");
  }
  if (!approved.includes(reportName)) {
    throw new ApiError(409, "REPORT_NAME_INVALID", "该姓名未通过盲评，不能单独生成报告");
  }

  const surname = engineData.surnameMap[state.intake.surname] || {
    c: state.intake.surname,
    py: ""
  };
  /* AI 荐字会超出本地字库，报告链路同样先查项目级 AI 荐字元数据 */
  const aiChars = state.aiChars || {};
  const given = reportName
    .slice(surname.c.length)
    .split("")
    .map((char) => aiChars[char] || engineData.charMap[char])
    .filter(Boolean);
  if (!given.length) {
    throw new ApiError(409, "NAME_INVALID", "该候选缺少字库信息，请重新选择");
  }

  const pinyin = [surname.py].concat(given.map((item: any) => item.py)).filter(Boolean).join(" ");
  const review = (state.reviews || []).find((item: any) => item.name === reportName);
  /* 多轮组名的候选可能存在跨轮候选池里，优先查池，旧项目再回退当前批次 */
  const candidate =
    (state.candidatePool || []).find((item: any) => item.name === reportName) ||
    (state.generation?.candidates || []).find((item: any) => item.name === reportName);
  const promLabel = candidate
    ? candidate.promLabel || engine.promBand(candidate.prom)
    : review
      ? review.promLabel
      : "—";
  const meaning = engine.redlineFilter(
    given.map((item: any) => `${item.c}：${item.meaning}`).join("；") || "—"
  ).text;
  const sources =
    given
      .map((item: any) => (item.inLib === false ? `${item.source}（AI 荐字释义）` : item.source))
      .filter(Boolean)
      .join("；") || "字库未标注出处";

  return {
    name: reportName,
    pinyin,
    meaning,
    sources,
    promLabel,
    disclaimer: engineData.disclaimer,
    charLibVersion: engineData.versions.charlib || engineData.versions.charLib || "—"
  };
}
