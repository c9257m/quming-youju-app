/* 端到端冒烟测试：按真实接口顺序跑完 排盘 → 字池 → 组名 → 评审 → 下单 → 支付 → 独立报告 → PDF → 分享 */
import { DB } from "../src/lib/engine/db.js";

const BASE = process.env.BASE_URL || "http://localhost:3000";
let cookie = "";
let projectId = null;

function log(step, detail) {
  console.log(`PASS  ${step}${detail ? " · " + detail : ""}`);
}

function assert(condition, message) {
  if (!condition) throw new Error("FAIL  " + message);
}

async function request(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (cookie) headers.cookie = cookie;
  if (options.body) headers["content-type"] = "application/json";
  const response = await fetch(BASE + path, {
    method: options.method || "GET",
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
    redirect: "manual"
  });
  const setCookie = response.headers.getSetCookie?.() || [];
  if (setCookie.length) cookie = setCookie.map((item) => item.split(";")[0]).join("; ");
  const text = await response.text();
  let data = {};
  try { data = JSON.parse(text); } catch { data = { raw: text }; }
  if (!response.ok) {
    throw new Error(`${path} -> ${response.status} ${data.error || text.slice(0, 120)}`);
  }
  return data;
}

/* 预期失败的请求：返回状态码与错误体，用于验证服务端边界 */
async function requestExpectFail(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (cookie) headers.cookie = cookie;
  if (options.body) headers["content-type"] = "application/json";
  const response = await fetch(BASE + path, {
    method: options.method || "GET",
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined
  });
  const text = await response.text();
  let data = {};
  try { data = JSON.parse(text); } catch { data = { raw: text }; }
  return { status: response.status, data };
}

const intake = {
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

const health = await request("/api/health");
assert(health.status === "ok", "健康检查应为 ok");
log("健康检查", health.version);

const snapshot = await request("/api/snapshot", { method: "POST", body: { intake } });
projectId = snapshot.projectId;
assert(projectId, "排盘应返回 projectId");
assert(snapshot.snapshot?.pillars?.length === 4, "四柱应有 4 项");
log("排盘", snapshot.snapshot.pillars.map((p) => p.v).join(" "));

const toneId = (DB.surnameQuality[intake.surname] || DB.defaultQuality).recommended[0];
const poolData = await request(`/api/projects/${projectId}/pools?toneId=${toneId}`);
const directions = poolData.directions;
const direction = directions.list.find((item) => item.id === directions.defaultId) || directions.list[0];
const pools = poolData.pools;
const selected = pools.recommend.slice(0, 5).map((item) => item.c);
assert(selected.length >= 3, "字池应至少给出 3 个字");
assert(poolData.tone.id === toneId, "字池应返回对应定调");
log("字池下发", `${pools.recommend.length} 建议 / ${pools.neutral.length} 中性 / ${pools.caution.length} 谨慎`);

const generated = await request(`/api/projects/${projectId}/generate`, {
  method: "POST",
  body: { round: 1, toneId, directionId: direction?.id || null, selected }
});
const candidates = generated.generation?.candidates || [];
assert(candidates.length > 0, "应生成候选名");
log("组名", `${candidates.length} 个候选，首个 ${candidates[0].name}`);

const picked = candidates.slice(0, 3).map((item) => item.name);
const review = await request(`/api/projects/${projectId}/review`, {
  method: "POST",
  body: { names: picked, round: 1 }
});
assert(review.reviews?.length === picked.length, "评审应覆盖所选候选");
log("评审", review.reviews.map((item) => `${item.name}:${item.verdict}`).join(" / "));

const created = await request(`/api/projects/${projectId}/orders`, {
  method: "POST",
  body: { planId: "full" }
});
assert(created.firstPayment === true, "首次下单应返回首单资格");
assert(created.order.amount === 9.9, "访客首单应按 9.9 元优惠价结算");
const paid = await request(`/api/orders/${created.order.id}/pay`, { method: "POST" });
assert(paid.order.status === "paid", "mock 支付后订单应为 paid");
assert(paid.plan === "full", "支付后项目应升级为完整报告");
log("支付", `订单 ${paid.order.tradeNo}，¥${paid.order.amount}`);

/* 每个通过盲评的名字都能单独生成报告：用两个名字验证 PDF 与分享互不覆盖 */
const approved = review.reviews
  .filter((item) => item.verdict !== "kill")
  .map((item) => item.name);
assert(approved.length > 0, "应至少有一个通过盲评的名字");
const reportName = approved[0];
const secondName = approved.find((name) => name !== reportName) || null;

await request(`/api/projects/${projectId}`, {
  method: "PATCH",
  body: { reportName }
});

/* 观察期接口已移除，旧调用应返回 404 */
const removed = await requestExpectFail(`/api/projects/${projectId}/observation`, {
  method: "POST",
  body: { action: "start", names: [reportName] }
});
assert(removed.status === 404, `观察期接口应已移除，实际 ${removed.status}`);

/* 非法姓名不能生成报告 */
const invalid = await requestExpectFail(`/api/projects/${projectId}/report.pdf?name=${encodeURIComponent("未评审")}`, {
  headers: { cookie }
});
assert(invalid.status === 409 && invalid.data.code === "REPORT_NAME_INVALID", "未通过盲评的姓名应被拒绝生成报告");

/* PDF：真实文件下载，校验响应类型与文件头 */
async function fetchPdf(name) {
  const response = await fetch(`${BASE}/api/projects/${projectId}/report.pdf?name=${encodeURIComponent(name)}`, {
    headers: { cookie }
  });
  const buffer = Buffer.from(await response.arrayBuffer());
  assert(response.status === 200, `${name} 的 PDF 应返回 200，实际 ${response.status}`);
  assert(response.headers.get("content-type") === "application/pdf", "PDF Content-Type 不正确");
  assert(buffer.subarray(0, 4).toString() === "%PDF", "PDF 文件头不正确");
  return buffer;
}

const pdfBuffer = await fetchPdf(reportName);
log("PDF 下载", `${reportName} · ${Math.round(pdfBuffer.length / 1024)} KB`);
if (secondName) {
  await fetchPdf(secondName);
  log("PDF 独立报告", `${reportName} / ${secondName} 均可下载`);
}

/* 分享：每个姓名单独一条 token，后分享的不能覆盖前一个 */
const share = await request(`/api/projects/${projectId}/share`, { method: "POST", body: { name: reportName } });
assert(share.token && share.url, "分享接口应返回 token 与 url");
const shared = await request(`/api/share/${share.token}`);
assert(shared.payload.name === reportName, "分享内容应与指定姓名一致");
assert(!("intake" in shared.payload), "分享内容必须脱敏");

let secondShare = null;
if (secondName) {
  secondShare = await request(`/api/projects/${projectId}/share`, { method: "POST", body: { name: secondName } });
  assert(secondShare.token !== share.token, "不同姓名应使用不同的分享 token");
  const sharedAgain = await request(`/api/share/${share.token}`);
  assert(sharedAgain.payload.name === reportName, "分享第二个姓名不能覆盖第一个链接的内容");
  const sharedSecond = await request(`/api/share/${secondShare.token}`);
  assert(sharedSecond.payload.name === secondName, "第二个姓名的分享内容应正确");
  log("分享", `${reportName} 与 ${secondName} 各自独立`);
} else {
  log("分享", share.url);
}

const current = await request("/api/projects/current");
assert(current.projectId === projectId, "应能恢复最近一次项目");
assert(current.plan === "full", "恢复的档位应为完整报告");
assert(current.state.reportName === reportName, "恢复时应带出当前报告姓名");
log("恢复", `plan=${current.plan}，当前报告 ${current.state.reportName}`);

/* ---------- 家族协作版：升级后的专属能力 ---------- */

/* 完整报告不能使用投票与家族档案，必须在服务端被拦下 */
const bundleBefore = await requestExpectFail(`/api/projects/${projectId}/report-bundle.pdf`);
assert(
  bundleBefore.status === 402 && bundleBefore.data.code === "FAMILY_PLAN_REQUIRED",
  `完整报告下载家族档案应 402，实际 ${bundleBefore.status}`
);
const voteBefore = await requestExpectFail(`/api/projects/${projectId}/vote`);
assert(
  voteBefore.status === 402 && voteBefore.data.code === "FAMILY_PLAN_REQUIRED",
  `完整报告发起投票应 402，实际 ${voteBefore.status}`
);
log("档位拦截", "完整报告无法使用投票与家族档案");

/* 升级家族协作版：金额同样只由服务端档位表决定 */
const familyOrder = await request(`/api/projects/${projectId}/orders`, {
  method: "POST",
  body: { planId: "family" }
});
assert(familyOrder.firstPayment === false, "首单资格已使用，升级订单不应再有首单优惠");
assert(familyOrder.order.amount === 59, `家族协作版金额应为 59，实际 ${familyOrder.order.amount}`);
const familyPaid = await request(`/api/orders/${familyOrder.order.id}/pay`, { method: "POST" });
assert(familyPaid.plan === "family", "升级后项目应为家族协作版");
log("升级家族协作版", `¥${familyOrder.order.amount}`);

/* 盲评名单：支付解锁后不限量，家族版 7 个也应通过 */
await request(`/api/projects/${projectId}`, {
  method: "PATCH",
  body: { shortlist: Array.from({ length: 7 }, (_, i) => "候选" + i) }
});
/* 报告候选仍按档位封顶：家族版 6 个，7 个应被拒 */
const tooManyFinalists = await requestExpectFail(`/api/projects/${projectId}`, {
  method: "PATCH",
  body: { finalists: Array.from({ length: 7 }, (_, i) => "候选" + i) }
});
assert(
  tooManyFinalists.status === 409 && tooManyFinalists.data.code === "FINALIST_LIMIT",
  `家族版超过 6 个报告候选应 409，实际 ${tooManyFinalists.status}`
);
await request(`/api/projects/${projectId}`, {
  method: "PATCH",
  body: { shortlist: approved.slice(0, 6) }
});
log("候选上限", "盲评名单不限量，报告候选 6 个封顶");

/* 家庭投票：链接、投票、覆盖与非法候选 */
if (approved.length >= 2) {
  const voteInfo = await request(`/api/projects/${projectId}/vote`);
  assert(voteInfo.token && voteInfo.url.includes("/v/"), "投票接口应返回 token 与公开链接");
  assert(voteInfo.voterCount === 0, "首次读取投票面板应为 0 票");

  const firstVote = await request(`/api/vote/${voteInfo.token}`, {
    method: "POST",
    body: { voter: "外婆", ranking: approved.slice(0, 2) }
  });
  assert(firstVote.voterCount === 1, "首次投票后应计 1 人");

  const overwrite = await request(`/api/vote/${voteInfo.token}`, {
    method: "POST",
    body: { voter: "外婆", ranking: [approved[1]] }
  });
  assert(overwrite.voterCount === 1, "同一昵称重复提交不应增加人数");

  const badVote = await requestExpectFail(`/api/vote/${voteInfo.token}`, {
    method: "POST",
    body: { voter: "外公", ranking: ["未评审"] }
  });
  assert(
    badVote.status === 400 && badVote.data.code === "VOTE_RANKING_INVALID",
    `非候选名应被拒绝，实际 ${badVote.status}`
  );

  const tally = await request(`/api/projects/${projectId}/vote`);
  assert(tally.voterCount === 1, "汇总人数应与实际投票一致");
  assert(tally.votes[0].score > 0, "汇总应包含投票得分");
  log("家庭投票", `${tally.voterCount} 人，第一名 ${tally.votes[0].name}`);
} else {
  log("家庭投票", "通过候选不足 2 个，跳过投票校验");
}

/* 家族档案 PDF：合并全部通过候选与投票结果 */
const bundleResponse = await fetch(`${BASE}/api/projects/${projectId}/report-bundle.pdf`, {
  headers: { cookie }
});
const bundleBuffer = Buffer.from(await bundleResponse.arrayBuffer());
assert(bundleResponse.status === 200, `家族档案应返回 200，实际 ${bundleResponse.status}`);
assert(bundleResponse.headers.get("content-type") === "application/pdf", "家族档案 Content-Type 不正确");
assert(bundleBuffer.subarray(0, 4).toString() === "%PDF", "家族档案文件头不正确");
log("家族档案 PDF", `${Math.round(bundleBuffer.length / 1024)} KB`);

/* 限流：换一个出口 IP，连续第 6 次下单应被 429 拦截 */
const limitIp = { "x-forwarded-for": "203.0.113.77" };
const limitProject = await request("/api/snapshot", { method: "POST", body: { intake }, headers: limitIp });
let limited = null;
for (let i = 0; i < 6; i += 1) {
  limited = await requestExpectFail(`/api/projects/${limitProject.projectId}/orders`, {
    method: "POST",
    body: { planId: "full" },
    headers: limitIp
  });
}
assert(limited.status === 429, `第 6 次下单应返回 429，实际 ${limited.status}`);
assert(limited.data.code === "RATE_LIMITED", "限流错误码不正确");
log("接口限流", `第 6 次下单返回 ${limited.status}`);

console.log("\n全部冒烟检查通过");
