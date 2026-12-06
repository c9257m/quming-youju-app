/* ==========================================================
   api.js · 正式接口层
   页面层不感知传输细节；所有业务计算与权限判定都在服务端完成。
   ========================================================== */
export const Api = (function () {
  const PROJECT_KEY = "qmyj.project.v1";
  let projectId = readProjectId();
  let syncTimer = null;

  function readProjectId() {
    try { return localStorage.getItem(PROJECT_KEY); } catch (e) { return null; }
  }

  function writeProjectId(id) {
    try {
      if (id) localStorage.setItem(PROJECT_KEY, id);
      else localStorage.removeItem(PROJECT_KEY);
    } catch (e) { /* 隐私模式下忽略 */ }
  }

  /* 统一请求封装：非 2xx 时抛出带 code 的错误，便于页面给出具体提示 */
  async function request(path, options) {
    const init = Object.assign(
      { method: "GET", credentials: "same-origin", headers: {} },
      options || {}
    );
    if (init.body && typeof init.body !== "string") {
      init.headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(init.body);
    }
    const response = await fetch(path, init);
    let data = {};
    try { data = await response.json(); } catch (e) { /* 空响应按空对象处理 */ }
    if (!response.ok) {
      const error = new Error(data.error || "请求失败（" + response.status + "）");
      error.code = data.code || "REQUEST_FAILED";
      error.status = response.status;
      throw error;
    }
    return data;
  }

  /* 启动恢复：读取最近一次项目，没有则返回 null */
  async function restore() {
    const data = await request("/api/projects/current");
    if (!data.projectId) {
      projectId = null;
      writeProjectId(null);
      return null;
    }
    projectId = data.projectId;
    writeProjectId(projectId);
    return data;
  }

  /* 排盘：服务端创建项目并返回快照与方向卡 */
  async function snapshot(intake) {
    const data = await request("/api/snapshot", { method: "POST", body: { intake: intake } });
    projectId = data.projectId;
    writeProjectId(projectId);
    return data;
  }

  /* 字池：由服务端按出生信息、定调、方向与父母期待重算，前端只负责展示；
     refresh 为 true 时要求服务端跳过 AI 荐字的失败缓存，强制重新调用 */
  async function pools(toneId, directionId, expectation, refresh) {
    const query = new URLSearchParams();
    if (toneId) query.set("toneId", toneId);
    if (directionId) query.set("directionId", directionId);
    /* 期待直接随请求带上，避免前端状态同步的 350ms 延迟让服务端用旧期待荐字 */
    if (expectation) query.set("expectation", expectation);
    if (refresh) query.set("refresh", "1");
    return request("/api/projects/" + projectId + "/pools?" + query.toString());
  }

  /* 起名方向：服务端按姓氏、排盘取用与父母期待生成并缓存；refresh 时强制重新推荐 */
  async function tones(expectation, refresh) {
    const query = new URLSearchParams();
    if (expectation) query.set("expectation", expectation);
    const queryText = query.toString();
    return request(
      "/api/projects/" + projectId + "/tones" + (queryText ? "?" + queryText : ""),
      refresh ? { method: "POST", body: { expectation: expectation || "" } } : undefined
    );
  }

  /* 排盘 AI 解读：生成快照后自动请求；服务端按排盘签名缓存，重复调用不再计费 */
  async function snapshotInsight() {
    return request("/api/projects/" + projectId + "/snapshot-insight", { method: "POST" });
  }

  /* 报告下载地址：同源 GET，携带访客 Cookie 由服务端校验归属与档位；
     name 指定要下载的独立报告 */
  function reportUrl(name) {
    const query = name ? "?name=" + encodeURIComponent(name) : "";
    return "/api/projects/" + projectId + "/report.pdf" + query;
  }

  /* 出生地经度：本地城市表未收录时由服务端查询模型，
     查询结果写入服务端持久缓存，同一城市后续直接命中本地。
     birth 用于计算均时差，保证返回的校正分钟数与本地排盘一致 */
  async function cityLon(city, birth) {
    const params = { city: city || "" };
    if (birth) {
      if (birth.date) params.date = birth.date;
      if (birth.time) params.time = birth.time;
      if (birth.precision) params.precision = birth.precision;
    }
    return request("/api/geo/city-lon?" + new URLSearchParams(params).toString());
  }

  /* 状态同步：本地保存后延迟提交；生成与评审结果由各自接口落库，不在此重复上传 */
  function sync(state) {
    if (!projectId) return;
    if (syncTimer) clearTimeout(syncTimer);
    syncTimer = setTimeout(function () {
      const payload = {
        intake: state.intake,
        schoolId: state.schoolId,
        directionId: state.directionId,
        toneId: state.toneId,
        expectation: state.expectation,
        selected: state.selected,
        round: state.round,
        shortlist: state.shortlist,
        finalists: state.finalists,
        reportName: state.reportName
      };
      request("/api/projects/" + projectId, { method: "PATCH", body: payload })
        .then(function (data) {
          if (data && data.plan !== undefined) state.plan = data.plan;
          if (data && typeof data.reviewRounds === "number") state.reviewRounds = data.reviewRounds;
          /* 管理员随时可切换收费：状态同步时跟着服务端更新，避免前台一直停在旧模式 */
          if (data && typeof data.billingEnabled === "boolean") state.billingEnabled = data.billingEnabled;
        })
        .catch(function (error) {
          console.warn("[取名有据] 状态同步失败", error);
        });
    }, 350);
  }

  /* 组名：服务端按档位校验轮次并重算字池；
     同时返回跨轮候选池，供多轮选择共用同一份盲评与报告来源 */
  async function generate(payload) {
    const data = await request("/api/projects/" + projectId + "/generate", {
      method: "POST",
      body: {
        round: payload.round,
        toneId: payload.toneId,
        directionId: payload.directionId || null,
        selected: payload.selected,
        /* 已选名单随生成请求一起提交：多轮累计的选择不会被状态同步延迟覆盖 */
        shortlist: payload.shortlist || []
      }
    });
    if (data.generation) {
      data.generation.directionId = data.directionId;
      data.generation.schoolId = data.schoolId;
      data.generation.selectedChars = data.selected;
    }
    return { generation: data.generation, candidatePool: data.candidatePool };
  }

  /* 盲评：服务端从已生成候选中取件，并做额度校验；
     返回完整结构（reviews + reportNarratives + llm），由页面写入本地状态 */
  async function review(items, context) {
    return request("/api/projects/" + projectId + "/review", {
      method: "POST",
      body: {
        names: items.map(function (item) { return item.name; }),
        round: context.round || 1
      }
    });
  }

  /* 重新拉取服务端项目：本地草稿缺失报告结论等字段时用于补齐 */
  async function projectState() {
    return request("/api/projects/" + projectId);
  }

  /* 支付：先建单再确认，金额与档位由服务端决定
     真实支付宝通道返回 HTML 支付表单，由页面渲染并自动提交，不能当作跳转 URL */
  async function pay(planId) {
    const created = await request("/api/projects/" + projectId + "/orders", {
      method: "POST",
      body: { planId: planId }
    });
    const paid = await request("/api/orders/" + created.order.id + "/pay", { method: "POST" });
    if (paid.paymentHtml) return { mode: "alipay", paymentHtml: paid.paymentHtml };
    return Object.assign({}, paid.order, { plan: paid.plan });
  }

  /* 免费速览：记录 0 元订单并落档 */
  async function activateFree() {
    const data = await request("/api/projects/" + projectId + "/free", { method: "POST" });
    return data.order;
  }

  /* 生成脱敏分享链接：name 指定要分享的独立报告 */
  async function createShare(name) {
    return request("/api/projects/" + projectId + "/share", {
      method: "POST",
      body: { name: name || undefined }
    });
  }

  /* 家庭投票：读取投票链接与当前汇总，仅家族协作版可用 */
  async function voteInfo() {
    return request("/api/projects/" + projectId + "/vote");
  }

  /* 家族档案下载地址：同源 GET，由服务端校验档位与归属 */
  function bundleUrl() {
    return "/api/projects/" + projectId + "/report-bundle.pdf";
  }

  /* 重新开始：归档当前项目，清空本地项目绑定 */
  async function reset() {
    if (projectId) {
      try { await request("/api/projects/" + projectId, { method: "DELETE" }); } catch (e) {
        console.warn("[取名有据] 归档项目失败", e);
      }
    }
    projectId = null;
    writeProjectId(null);
  }

  return {
    restore: restore,
    snapshot: snapshot,
    pools: pools,
    tones: tones,
    snapshotInsight: snapshotInsight,
    cityLon: cityLon,
    reportUrl: reportUrl,
    sync: sync,
    generate: generate,
    review: review,
    projectState: projectState,
    pay: pay,
    activateFree: activateFree,
    createShare: createShare,
    voteInfo: voteInfo,
    bundleUrl: bundleUrl,
    reset: reset
  };
})();
