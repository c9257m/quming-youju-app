"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";

/* ==========================================================
   运营后台
   - 登录后集中管理：大模型配置、订单查询、本地退款
   - 所有数据都走 /api/admin/*，未登录接口返回 401
   ========================================================== */

type TabKey = "overview" | "billing" | "llm" | "orders" | "refunds";

interface AdminSession {
  authenticated: boolean;
  configured: boolean;
}

/* 收费开关：关闭后所有用户按最高档位放行，无需支付 */
interface BillingSettingsView {
  enabled: boolean;
  updatedAt: string | null;
}

interface LlmFeaturesView {
  snapshotInsight: boolean;
  candidateInsight: boolean;
  reviewNote: boolean;
  reportNarrative: boolean;
  charRecommend: boolean;
  toneRecommend: boolean;
  nameCompose: boolean;
  cityLookup: boolean;
}

interface LlmLastTestView {
  ok: boolean;
  at: string;
  latencyMs: number;
  message: string;
  model: string;
}

interface LlmSettingsView {
  enabled: boolean;
  baseUrl: string;
  model: string;
  apiKeyMasked: string;
  hasApiKey: boolean;
  ready: boolean;
  temperature: number;
  timeoutMs: number;
  maxTokens: number;
  features: LlmFeaturesView;
  lastTest: LlmLastTestView | null;
}

interface LlmFormState {
  enabled: boolean;
  baseUrl: string;
  model: string;
  temperature: number;
  timeoutMs: number;
  maxTokens: number;
  features: LlmFeaturesView;
}

interface RefundView {
  id: string;
  orderId: string;
  orderNo: string;
  amount: number;
  reason: string;
  operator: string;
  provider: string;
  status: string;
  createdAt: string;
}

interface OrderRowView {
  id: string;
  tradeNo: string;
  planId: string;
  planName: string;
  amount: number;
  status: string;
  provider: string;
  paidAt: string | null;
  createdAt: string;
  projectId: string;
  ownerId: string;
  surname: string | null;
  refund: RefundView | null;
}

interface OrderSummaryView {
  total: number;
  pending: number;
  paid: number;
  refunded: number;
  revenue: number;
  refundedAmount: number;
}

interface OrdersResponse {
  items: OrderRowView[];
  total: number;
  page: number;
  pageSize: number;
  summary: OrderSummaryView;
}

interface LlmTestResult {
  ok: boolean;
  latencyMs: number;
  message: string;
  model: string;
  reply: string;
}

interface NoticeState {
  tone: "ok" | "warn";
  text: string;
}

/* 带状态码的请求错误：401 时统一退回登录页 */
class RequestError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function apiRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    cache: "no-store",
    headers: { "Content-Type": "application/json", ...(init?.headers || {}) }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new RequestError(
      response.status,
      (data as { error?: string })?.error || `请求失败（${response.status}）`
    );
  }
  return data as T;
}

function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  return value.replace("T", " ").slice(0, 19);
}

function formatMoney(value: number | null | undefined): string {
  return `¥${Number(value || 0).toFixed(2)}`;
}

function shortId(value: string): string {
  return value ? value.slice(0, 8) : "—";
}

const ORDER_STATUS_LABEL: Record<string, string> = {
  pending: "待支付",
  paid: "已支付",
  refunded: "已退款",
  closed: "已关闭"
};

export default function AdminPage() {
  const [session, setSession] = useState<AdminSession | null>(null);
  const [tab, setTab] = useState<TabKey>("overview");
  const [notice, setNotice] = useState<NoticeState | null>(null);

  /* 收费开关 */
  const [billing, setBilling] = useState<BillingSettingsView | null>(null);
  const [billingBusy, setBillingBusy] = useState(false);

  /* 登录 */
  const [password, setPassword] = useState("");
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginError, setLoginError] = useState("");

  /* 大模型配置 */
  const [llm, setLlm] = useState<LlmSettingsView | null>(null);
  const [form, setForm] = useState<LlmFormState>({
    enabled: false,
    baseUrl: "",
    model: "",
    temperature: 0.6,
    timeoutMs: 12000,
    maxTokens: 2048,
    features: { snapshotInsight: true, candidateInsight: true, reviewNote: true, reportNarrative: true, charRecommend: true, toneRecommend: true, nameCompose: true, cityLookup: true }
  });
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);

  /* 订单 */
  const [orders, setOrders] = useState<OrdersResponse | null>(null);
  const [orderStatus, setOrderStatus] = useState("all");
  const [keywordInput, setKeywordInput] = useState("");
  const [keyword, setKeyword] = useState("");
  const [page, setPage] = useState(1);
  const [refunds, setRefunds] = useState<RefundView[]>([]);

  /* 退款弹窗 */
  const [refundTarget, setRefundTarget] = useState<OrderRowView | null>(null);
  const [refundReason, setRefundReason] = useState("");
  const [refundBusy, setRefundBusy] = useState(false);

  const authenticated = session?.authenticated ?? false;

  const handleAuthError = useCallback((error: unknown) => {
    if (error instanceof RequestError && error.status === 401) {
      setSession((previous) => ({
        authenticated: false,
        configured: previous?.configured ?? true
      }));
      return;
    }
    setNotice({
      tone: "warn",
      text: error instanceof Error ? error.message : "操作失败，请稍后再试"
    });
  }, []);

  /* 首次进入先确认会话，避免闪出后台内容 */
  useEffect(() => {
    let cancelled = false;
    apiRequest<AdminSession>("/api/admin/session")
      .then((data) => {
        if (!cancelled) setSession(data);
      })
      .catch(() => {
        if (!cancelled) setSession({ authenticated: false, configured: true });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const loadLlm = useCallback(async () => {
    const data = await apiRequest<{ settings: LlmSettingsView }>("/api/admin/llm");
    setLlm(data.settings);
    setForm({
      enabled: data.settings.enabled,
      baseUrl: data.settings.baseUrl,
      model: data.settings.model,
      temperature: data.settings.temperature,
      timeoutMs: data.settings.timeoutMs,
      maxTokens: data.settings.maxTokens,
      features: { ...data.settings.features }
    });
  }, []);

  const loadRefunds = useCallback(async () => {
    const data = await apiRequest<{ items: RefundView[] }>("/api/admin/refunds?limit=100");
    setRefunds(data.items);
  }, []);

  const loadBilling = useCallback(async () => {
    const data = await apiRequest<{ settings: BillingSettingsView }>("/api/admin/billing");
    setBilling(data.settings);
  }, []);

  const loadOrders = useCallback(async () => {
    const params = new URLSearchParams({
      status: orderStatus,
      q: keyword,
      page: String(page),
      pageSize: "20"
    });
    const data = await apiRequest<OrdersResponse>(`/api/admin/orders?${params.toString()}`);
    setOrders(data);
  }, [orderStatus, keyword, page]);

  useEffect(() => {
    if (!authenticated) return;
    void loadLlm().catch(handleAuthError);
    void loadRefunds().catch(handleAuthError);
    void loadBilling().catch(handleAuthError);
  }, [authenticated, loadLlm, loadRefunds, loadBilling, handleAuthError]);

  useEffect(() => {
    if (!authenticated) return;
    void loadOrders().catch(handleAuthError);
  }, [authenticated, loadOrders, handleAuthError]);

  /* 退出登录 */
  const logout = async () => {
    try {
      await apiRequest("/api/admin/session", { method: "DELETE" });
    } catch {
      // 退出失败也要清空本地状态，避免继续展示旧数据
    }
    setSession({ authenticated: false, configured: session?.configured ?? true });
    setLlm(null);
    setOrders(null);
    setRefunds([]);
    setBilling(null);
    setNotice(null);
  };

  const submitLogin = async (event: FormEvent) => {
    event.preventDefault();
    setLoginBusy(true);
    setLoginError("");
    try {
      await apiRequest("/api/admin/login", {
        method: "POST",
        body: JSON.stringify({ password })
      });
      setPassword("");
      setSession({ authenticated: true, configured: true });
    } catch (error) {
      setLoginError(error instanceof Error ? error.message : "登录失败");
    } finally {
      setLoginBusy(false);
    }
  };

  /* 保存配置：密钥留空表示不改，避免把掩码写回数据库 */
  const persistLlm = useCallback(async (): Promise<boolean> => {
    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        enabled: form.enabled,
        baseUrl: form.baseUrl.trim(),
        model: form.model.trim(),
        temperature: form.temperature,
        timeoutMs: form.timeoutMs,
        maxTokens: form.maxTokens,
        features: form.features
      };
      const apiKey = apiKeyInput.trim();
      if (apiKey) payload.apiKey = apiKey;

      const data = await apiRequest<{ settings: LlmSettingsView }>("/api/admin/llm", {
        method: "PUT",
        body: JSON.stringify(payload)
      });
      setLlm(data.settings);
      setApiKeyInput("");
      setNotice({ tone: "ok", text: "配置已保存，下一次生成与评审立即生效" });
      return true;
    } catch (error) {
      handleAuthError(error);
      return false;
    } finally {
      setSaving(false);
    }
  }, [apiKeyInput, form, handleAuthError]);

  const clearApiKey = async () => {
    if (!window.confirm("确定清除已保存的 API Key？清除后大模型增强会自动回退本地数据。")) return;
    try {
      const data = await apiRequest<{ settings: LlmSettingsView }>("/api/admin/llm", {
        method: "PUT",
        body: JSON.stringify({ clearApiKey: true })
      });
      setLlm(data.settings);
      setNotice({ tone: "ok", text: "API Key 已清除" });
    } catch (error) {
      handleAuthError(error);
    }
  };

  const testLlm = async () => {
    const saved = await persistLlm();
    if (!saved) return;
    setTesting(true);
    try {
      const result = await apiRequest<LlmTestResult>("/api/admin/llm/test", { method: "POST" });
      setNotice({
        tone: result.ok ? "ok" : "warn",
        text: result.ok
          ? `连接成功：${result.model}，耗时 ${result.latencyMs}ms`
          : `连接失败：${result.message}`
      });
      await loadLlm();
    } catch (error) {
      handleAuthError(error);
    } finally {
      setTesting(false);
    }
  };

  /* 切换收费：关闭前二次确认，避免误操作把付费产品切成免费 */
  const toggleBilling = async (enabled: boolean) => {
    if (!billing || billingBusy) return;
    if (
      !enabled &&
      !window.confirm("关闭收费后，所有用户无需支付即可使用完整报告与家族协作版全部功能。确定关闭？")
    ) {
      return;
    }
    setBillingBusy(true);
    try {
      const data = await apiRequest<{ settings: BillingSettingsView }>("/api/admin/billing", {
        method: "PUT",
        body: JSON.stringify({ enabled })
      });
      setBilling(data.settings);
      setNotice({
        tone: "ok",
        text: enabled ? "收费已开启，下单与支付已恢复" : "收费已关闭，用户已自动解锁全部档位"
      });
    } catch (error) {
      handleAuthError(error);
    } finally {
      setBillingBusy(false);
    }
  };

  const searchOrders = () => {
    setPage(1);
    setKeyword(keywordInput.trim());
  };

  const resetFilters = () => {
    setKeywordInput("");
    setKeyword("");
    setOrderStatus("all");
    setPage(1);
  };

  const submitRefund = async () => {
    if (!refundTarget) return;
    const reason = refundReason.trim();
    if (reason.length < 2) {
      setNotice({ tone: "warn", text: "请填写退款原因（至少 2 个字）" });
      return;
    }
    setRefundBusy(true);
    try {
      const data = await apiRequest<{ notice?: string }>(
        `/api/admin/orders/${refundTarget.id}/refund`,
        { method: "POST", body: JSON.stringify({ reason }) }
      );
      setRefundTarget(null);
      setRefundReason("");
      setNotice({ tone: "ok", text: data.notice || "退款已完成" });
      await Promise.all([loadOrders(), loadRefunds()]);
    } catch (error) {
      handleAuthError(error);
    } finally {
      setRefundBusy(false);
    }
  };

  const summary = orders?.summary;
  const netRevenue = useMemo(
    () => (summary ? Math.max(0, summary.revenue - summary.refundedAmount) : 0),
    [summary]
  );

  if (!session) {
    return (
      <div className="adm-root">
        <div className="adm-empty">正在确认登录状态…</div>
      </div>
    );
  }

  if (!session.authenticated) {
    return (
      <div className="adm-root">
        <div className="adm-login">
          <div className="adm-login-card">
            <div className="adm-eyebrow">OPERATIONS</div>
            <h1 className="adm-login-title">取名有据 · 运营后台</h1>
            <p className="adm-login-desc">
              管理大模型增强、查询支付订单与执行退款。登录密码由部署环境变量
              <span className="adm-mono"> ADMIN_PASSWORD </span> 提供。
            </p>
            {!session.configured && (
              <div className="adm-notice warn" style={{ marginTop: 14 }}>
                <span>后台未启用：请先设置 ADMIN_PASSWORD 环境变量并重启服务。</span>
              </div>
            )}
            <form onSubmit={submitLogin} style={{ marginTop: 16 }}>
              <input
                className="adm-input"
                type="password"
                autoFocus
                placeholder="请输入后台密码"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete="current-password"
              />
              {loginError && <div className="adm-error">{loginError}</div>}
              <button
                className="adm-btn primary"
                type="submit"
                disabled={loginBusy || !password}
                style={{ width: "100%", height: 38, marginTop: 12 }}
              >
                {loginBusy ? "登录中…" : "登录"}
              </button>
            </form>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="adm-root">
      <div className="adm-shell">
        <div className="adm-top">
          <div>
            <div className="adm-eyebrow">OPERATIONS CONSOLE</div>
            <h1 className="adm-title">取名有据 · 运营后台</h1>
            <p className="adm-desc">
              大模型负责增强解读，本地字库与规则负责兜底；退款只登记本地订单，不回收用户档位。
            </p>
          </div>
          <div className="adm-top-actions">
            <span className="adm-chip">
              <span className={`adm-dot ${billing?.enabled ? "on" : "off"}`} />
              {billing ? (billing.enabled ? "收费已开启" : "收费已关闭") : "收费状态读取中"}
            </span>
            <span className="adm-chip">
              <span className={`adm-dot ${llm?.ready ? "on" : "off"}`} />
              {llm?.ready ? "大模型已启用" : "大模型未启用"}
            </span>
            <button className="adm-btn ghost" onClick={() => void logout()}>
              退出登录
            </button>
          </div>
        </div>

        <div className="adm-tabs">
          {[
            { key: "overview", label: "概览" },
            { key: "billing", label: "收费开关" },
            { key: "llm", label: "大模型配置" },
            { key: "orders", label: "支付订单" },
            { key: "refunds", label: "退款记录" }
          ].map((item) => (
            <button
              key={item.key}
              className={`adm-tab ${tab === item.key ? "active" : ""}`}
              onClick={() => setTab(item.key as TabKey)}
            >
              {item.label}
            </button>
          ))}
        </div>

        {notice && (
          <div className={`adm-notice ${notice.tone === "warn" ? "warn" : ""}`}>
            <span>{notice.text}</span>
            <button className="adm-notice-close" onClick={() => setNotice(null)} aria-label="关闭">
              ×
            </button>
          </div>
        )}

        {tab === "overview" && (
          <>
            <div className="adm-grid" style={{ marginTop: 16 }}>
              <div className="adm-card">
                <div className="adm-card-k">订单总数</div>
                <div className="adm-card-v">{summary ? summary.total : "—"}</div>
                <div className="adm-card-h">待支付 {summary ? summary.pending : 0} 笔</div>
              </div>
              <div className="adm-card">
                <div className="adm-card-k">已支付</div>
                <div className="adm-card-v">{summary ? summary.paid : "—"}</div>
                <div className="adm-card-h">已退款 {summary ? summary.refunded : 0} 笔</div>
              </div>
              <div className="adm-card">
                <div className="adm-card-k">成交额（含退款）</div>
                <div className="adm-card-v">{summary ? formatMoney(summary.revenue) : "—"}</div>
                <div className="adm-card-h">净收入 {formatMoney(netRevenue)}</div>
              </div>
              <div className="adm-card">
                <div className="adm-card-k">累计退款</div>
                <div className="adm-card-v">
                  {summary ? formatMoney(summary.refundedAmount) : "—"}
                </div>
                <div className="adm-card-h">退款记录 {refunds.length} 条</div>
              </div>
            </div>

            <div className="adm-section">
              <div className="adm-section-head">
                <span className="adm-section-title">大模型状态</span>
                <button className="adm-btn" onClick={() => setTab("llm")}>
                  去配置
                </button>
              </div>
              <div className="adm-section-body">
                {llm ? (
                  <div className="adm-kv" style={{ gridTemplateColumns: "120px 1fr" }}>
                    <span>运行状态</span>
                    <span>
                      {llm.ready
                        ? "已启用：生成与评审会调用大模型"
                        : llm.enabled
                          ? "已开启但缺少密钥或地址，当前走本地兜底"
                          : "未启用：全部结果由本地字库与规则生成"}
                    </span>
                    <span>接口地址</span>
                    <span className="adm-mono">{llm.baseUrl}</span>
                    <span>模型</span>
                    <span className="adm-mono">{llm.model}</span>
                    <span>增强范围</span>
                    <span>
                      {[
                        llm.features.snapshotInsight ? "排盘解读" : "",
                        llm.features.candidateInsight ? "候选解读" : "",
                        llm.features.reviewNote ? "盲评补充" : "",
                        llm.features.reportNarrative ? "报告结论" : "",
                        llm.features.charRecommend ? "AI 荐字" : "",
                        llm.features.toneRecommend ? "AI 起名方向" : "",
                        llm.features.nameCompose ? "AI 组名" : "",
                        llm.features.cityLookup ? "城市经度查询" : ""
                      ]
                        .filter(Boolean)
                        .join(" / ") || "未勾选"}
                    </span>
                    <span>最近测试</span>
                    <span>
                      {llm.lastTest
                        ? `${llm.lastTest.ok ? "成功" : "失败"} · ${formatDate(llm.lastTest.at)} · ${
                            llm.lastTest.message
                          }`
                        : "尚未测试"}
                    </span>
                  </div>
                ) : (
                  <div className="adm-empty">读取中…</div>
                )}
              </div>
            </div>

            <div className="adm-section">
              <div className="adm-section-head">
                <span className="adm-section-title">最近退款</span>
                <button className="adm-btn" onClick={() => setTab("refunds")}>
                  查看全部
                </button>
              </div>
              <div className="adm-table-wrap">
                <table className="adm-table">
                  <thead>
                    <tr>
                      <th>订单号</th>
                      <th>金额</th>
                      <th>原因</th>
                      <th>操作人</th>
                      <th>时间</th>
                    </tr>
                  </thead>
                  <tbody>
                    {refunds.slice(0, 5).map((refund) => (
                      <tr key={refund.id}>
                        <td className="adm-mono">{refund.orderNo}</td>
                        <td>{formatMoney(refund.amount)}</td>
                        <td title={refund.reason}>{refund.reason || "—"}</td>
                        <td>{refund.operator}</td>
                        <td>{formatDate(refund.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!refunds.length && <div className="adm-empty">暂无退款记录</div>}
              </div>
            </div>
          </>
        )}

        {tab === "billing" && (
          <div className="adm-section" style={{ marginTop: 0 }}>
            <div className="adm-section-head">
              <span className="adm-section-title">收费开关</span>
              <span className={`adm-status ${billing?.enabled ? "paid" : "closed"}`}>
                {billing ? (billing.enabled ? "收费中" : "免费开放中") : "读取中…"}
              </span>
            </div>
            <div className="adm-section-body">
              <div className="adm-field">
                <div className="adm-label">
                  启用收费
                  <div className="adm-hint">
                    关闭后全部用户无需支付即可使用完整报告、分享视图、家庭投票与家族档案；再次开启立即恢复收费与档位限制。
                  </div>
                </div>
                <label className="adm-switch">
                  <input
                    type="checkbox"
                    checked={billing?.enabled ?? false}
                    disabled={!billing || billingBusy}
                    onChange={(event) => void toggleBilling(event.target.checked)}
                  />
                  <span className="adm-switch-track">
                    <span className="adm-switch-thumb" />
                  </span>
                  <span>{billing?.enabled ? "已开启" : "已关闭"}</span>
                </label>
              </div>

              <div className="adm-kv" style={{ marginTop: 14, gridTemplateColumns: "120px 1fr" }}>
                <span>当前状态</span>
                <span>
                  {billing
                    ? billing.enabled
                      ? "收费开启：免费档 1 轮，完整报告与家族协作版需下单支付"
                      : "收费关闭：所有项目按家族协作版放行，下单与支付接口暂停"
                    : "读取中…"}
                </span>
                <span>最近修改</span>
                <span className="adm-mono">{formatDate(billing?.updatedAt)}</span>
              </div>

              <div className="adm-notice warn" style={{ marginTop: 14 }}>
                <span>
                  切换即时生效：已打开页面的访客在下次状态同步时自动解锁或恢复收费；已支付订单与已解锁档位不受影响。
                </span>
              </div>
            </div>
          </div>
        )}

        {tab === "llm" && (
          <>
            <div className="adm-section">
              <div className="adm-section-head">
                <span className="adm-section-title">接入配置</span>
                <button className="adm-btn primary" onClick={() => void persistLlm()} disabled={saving}>
                  {saving ? "保存中…" : "保存配置"}
                </button>
              </div>
              <div className="adm-section-body">
                <div className="adm-field">
                  <div className="adm-label">
                    启用大模型
                    <div className="adm-hint">关闭后立即回退本地字库，不产生调用费用</div>
                  </div>
                  <label className="adm-check">
                    <input
                      type="checkbox"
                      checked={form.enabled}
                      onChange={(event) =>
                        setForm((previous) => ({ ...previous, enabled: event.target.checked }))
                      }
                    />
                    <span>启用后，生成与评审会追加模型解读</span>
                  </label>
                </div>

                <div className="adm-field">
                  <div className="adm-label">
                    Base URL
                    <div className="adm-hint">OpenAI 兼容地址，例如 https://api.deepseek.com/v1</div>
                  </div>
                  <input
                    className="adm-input"
                    value={form.baseUrl}
                    onChange={(event) =>
                      setForm((previous) => ({ ...previous, baseUrl: event.target.value }))
                    }
                    placeholder="https://api.deepseek.com/v1"
                  />
                </div>

                <div className="adm-field">
                  <div className="adm-label">
                    API Key
                    <div className="adm-hint">
                      {llm?.hasApiKey
                        ? `已保存 ${llm.apiKeyMasked}；留空表示不修改`
                        : "尚未保存密钥；也可用 LLM_API_KEY 环境变量兜底"}
                    </div>
                  </div>
                  <div className="adm-row">
                    <input
                      className="adm-input"
                      type="password"
                      style={{ flex: 1, minWidth: 220 }}
                      value={apiKeyInput}
                      onChange={(event) => setApiKeyInput(event.target.value)}
                      placeholder="sk-..."
                      autoComplete="new-password"
                    />
                    <button className="adm-btn danger" onClick={() => void clearApiKey()}>
                      清除密钥
                    </button>
                  </div>
                </div>

                <div className="adm-field">
                  <div className="adm-label">
                    模型名称
                    <div className="adm-hint">填服务商文档里的模型 ID，例如 deepseek-chat</div>
                  </div>
                  <input
                    className="adm-input"
                    value={form.model}
                    onChange={(event) =>
                      setForm((previous) => ({ ...previous, model: event.target.value }))
                    }
                    placeholder="deepseek-chat"
                  />
                </div>

                <div className="adm-field">
                  <div className="adm-label">
                    温度
                    <div className="adm-hint">0-2，越低越稳定；姓名解读建议 0.4-0.8</div>
                  </div>
                  <input
                    className="adm-input"
                    type="number"
                    min={0}
                    max={2}
                    step={0.1}
                    value={form.temperature}
                    onChange={(event) =>
                      setForm((previous) => ({
                        ...previous,
                        temperature: Number(event.target.value)
                      }))
                    }
                  />
                </div>

                <div className="adm-field">
                  <div className="adm-label">
                    超时（毫秒）
                    <div className="adm-hint">超时即回退本地数据，建议 8000-15000</div>
                  </div>
                  <input
                    className="adm-input"
                    type="number"
                    min={3000}
                    max={30000}
                    step={1000}
                    value={form.timeoutMs}
                    onChange={(event) =>
                      setForm((previous) => ({
                        ...previous,
                        timeoutMs: Number(event.target.value)
                      }))
                    }
                  />
                </div>

                <div className="adm-field">
                  <div className="adm-label">
                    最大输出 Token
                    <div className="adm-hint">候选解读与报告结论共用，建议 2048</div>
                  </div>
                  <input
                    className="adm-input"
                    type="number"
                    min={256}
                    max={4096}
                    step={128}
                    value={form.maxTokens}
                    onChange={(event) =>
                      setForm((previous) => ({
                        ...previous,
                        maxTokens: Number(event.target.value)
                      }))
                    }
                  />
                </div>
              </div>
            </div>

            <div className="adm-section">
              <div className="adm-section-head">
                <span className="adm-section-title">增强范围</span>
                <div className="adm-row">
                  <button className="adm-btn" onClick={() => void testLlm()} disabled={testing || saving}>
                    {testing ? "测试中…" : "保存并测试连接"}
                  </button>
                </div>
              </div>
              <div className="adm-section-body">
                <label className="adm-check">
                  <input
                    type="checkbox"
                    checked={form.features.snapshotInsight}
                    onChange={(event) =>
                      setForm((previous) => ({
                        ...previous,
                        features: {
                          ...previous.features,
                          snapshotInsight: event.target.checked
                        }
                      }))
                    }
                  />
                  <span>
                    排盘快照解读
                    <div className="adm-hint">
                      排盘页按需生成结构与取用说明；用户点开才调用，结果按排盘签名缓存
                    </div>
                  </span>
                </label>
                <label className="adm-check">
                  <input
                    type="checkbox"
                    checked={form.features.cityLookup}
                    onChange={(event) =>
                      setForm((previous) => ({
                        ...previous,
                        features: { ...previous.features, cityLookup: event.target.checked }
                      }))
                    }
                  />
                  <span>
                    城市经度查询
                    <div className="adm-hint">
                      出生地本地表未收录时向模型查询经度；查询成功即写入本地缓存，同一城市后续只读本地
                    </div>
                  </span>
                </label>
                <label className="adm-check">
                  <input
                    type="checkbox"
                    checked={form.features.nameCompose}
                    onChange={(event) =>
                      setForm((previous) => ({
                        ...previous,
                        features: {
                          ...previous.features,
                          nameCompose: event.target.checked
                        }
                      }))
                    }
                  />
                  <span>
                    AI 组名
                    <div className="adm-hint">
                      组名环节由模型在已选字与方向合格字内直接组候选；本地引擎复核平仄、谐音与配额，失败或产出不足时整批回退本地模板
                    </div>
                  </span>
                </label>
                <label className="adm-check">
                  <input
                    type="checkbox"
                    checked={form.features.candidateInsight}
                    onChange={(event) =>
                      setForm((previous) => ({
                        ...previous,
                        features: {
                          ...previous.features,
                          candidateInsight: event.target.checked
                        }
                      }))
                    }
                  />
                  <span>
                    候选名解读
                    <div className="adm-hint">
                      为每个候选名补 2 句字义与使用场景；失败时保留字库原生字义
                    </div>
                  </span>
                </label>
                <label className="adm-check">
                  <input
                    type="checkbox"
                    checked={form.features.reviewNote}
                    onChange={(event) =>
                      setForm((previous) => ({
                        ...previous,
                        features: { ...previous.features, reviewNote: event.target.checked }
                      }))
                    }
                  />
                  <span>
                    盲评补充意见
                    <div className="adm-hint">
                      在规则五维评审后追加点评与修改建议，不改变淘汰结论
                    </div>
                  </span>
                </label>
                <label className="adm-check">
                  <input
                    type="checkbox"
                    checked={form.features.charRecommend}
                    onChange={(event) =>
                      setForm((previous) => ({
                        ...previous,
                        features: {
                          ...previous.features,
                          charRecommend: event.target.checked
                        }
                      }))
                    }
                  />
                  <span>
                    AI 荐字
                    <div className="adm-hint">
                      筛字环节由模型按姓氏、气质与取用五行荐字，可包含字库外字；失败时自动回退本地推荐
                    </div>
                  </span>
                </label>
                <label className="adm-check">
                  <input
                    type="checkbox"
                    checked={form.features.toneRecommend}
                    onChange={(event) =>
                      setForm((previous) => ({
                        ...previous,
                        features: {
                          ...previous.features,
                          toneRecommend: event.target.checked
                        }
                      }))
                    }
                  />
                  <span>
                    AI 起名方向
                    <div className="adm-hint">
                      第二步由模型按姓氏质感、排盘取用与父母期待推荐起名方向；标签限定在本地词表内，失败时回退本地六种原型
                    </div>
                  </span>
                </label>
                <label className="adm-check">
                  <input
                    type="checkbox"
                    checked={form.features.reportNarrative}
                    onChange={(event) =>
                      setForm((previous) => ({
                        ...previous,
                        features: {
                          ...previous.features,
                          reportNarrative: event.target.checked
                        }
                      }))
                    }
                  />
                  <span>
                    报告结论叙述
                    <div className="adm-hint">
                      为非淘汰候选生成完整结论，页面与 PDF 共用同一份文本
                    </div>
                  </span>
                </label>

                {llm?.lastTest && (
                  <div className="adm-notice" style={{ marginTop: 14 }}>
                    <span>
                      最近测试 {llm.lastTest.ok ? "成功" : "失败"} ·{" "}
                      {formatDate(llm.lastTest.at)} · 模型 {llm.lastTest.model || "—"} ·{" "}
                      {llm.lastTest.message} · {llm.lastTest.latencyMs}ms
                    </span>
                  </div>
                )}
                <p className="adm-hint" style={{ marginTop: 12 }}>
                  说明：模型只接收姓名、字义、出处、评审问题与排盘客观字段（五行属性、计数、取用方向），不发送原始出生时间与地点；返回内容命中违规词时会整段丢弃。
                </p>
              </div>
            </div>
          </>
        )}

        {tab === "orders" && (
          <div className="adm-section" style={{ marginTop: 0 }}>
            <div className="adm-section-head">
              <span className="adm-section-title">支付订单</span>
              <div className="adm-row">
                <select
                  className="adm-select"
                  style={{ width: 130 }}
                  value={orderStatus}
                  onChange={(event) => {
                    setPage(1);
                    setOrderStatus(event.target.value);
                  }}
                >
                  <option value="all">全部状态</option>
                  <option value="paid">已支付</option>
                  <option value="pending">待支付</option>
                  <option value="refunded">已退款</option>
                  <option value="closed">已关闭</option>
                </select>
                <input
                  className="adm-input"
                  style={{ width: 230 }}
                  placeholder="订单号 / 姓氏 / 项目 ID"
                  value={keywordInput}
                  onChange={(event) => setKeywordInput(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") searchOrders();
                  }}
                />
                <button className="adm-btn primary" onClick={searchOrders}>
                  查询
                </button>
                <button className="adm-btn" onClick={resetFilters}>
                  重置
                </button>
              </div>
            </div>

            <div className="adm-table-wrap">
              <table className="adm-table">
                <thead>
                  <tr>
                    <th>订单号</th>
                    <th>姓氏</th>
                    <th>档位</th>
                    <th>金额</th>
                    <th>状态</th>
                    <th>支付时间</th>
                    <th>项目 / 用户</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {orders?.items.map((order) => (
                    <tr key={order.id}>
                      <td className="adm-mono">{order.tradeNo}</td>
                      <td>{order.surname || "—"}</td>
                      <td>{order.planName}</td>
                      <td>{formatMoney(order.amount)}</td>
                      <td>
                        <span className={`adm-status ${order.status}`}>
                          {ORDER_STATUS_LABEL[order.status] || order.status}
                        </span>
                        {order.refund && (
                          <div className="adm-hint" title={order.refund.reason}>
                            原因：{order.refund.reason}
                          </div>
                        )}
                      </td>
                      <td>{formatDate(order.paidAt)}</td>
                      <td>
                        <div className="adm-mono" title={order.projectId}>
                          项目 {shortId(order.projectId)}
                        </div>
                        <div className="adm-mono" title={order.ownerId}>
                          用户 {shortId(order.ownerId)}
                        </div>
                      </td>
                      <td>
                        {order.status === "paid" ? (
                          <button
                            className="adm-btn danger"
                            onClick={() => {
                              setRefundTarget(order);
                              setRefundReason("");
                            }}
                          >
                            退款
                          </button>
                        ) : (
                          <span className="adm-inline-note">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {orders && !orders.items.length && <div className="adm-empty">没有符合条件的订单</div>}
              {!orders && <div className="adm-empty">读取中…</div>}
            </div>

            <div className="adm-pager">
              <span>
                共 {orders?.total ?? 0} 笔 · 第 {orders?.page ?? 1} 页
              </span>
              <div className="adm-row">
                <button
                  className="adm-btn"
                  disabled={!orders || orders.page <= 1}
                  onClick={() => setPage((previous) => Math.max(1, previous - 1))}
                >
                  上一页
                </button>
                <button
                  className="adm-btn"
                  disabled={!orders || orders.page * orders.pageSize >= orders.total}
                  onClick={() => setPage((previous) => previous + 1)}
                >
                  下一页
                </button>
              </div>
            </div>
          </div>
        )}

        {tab === "refunds" && (
          <div className="adm-section" style={{ marginTop: 0 }}>
            <div className="adm-section-head">
              <span className="adm-section-title">退款记录</span>
              <span className="adm-inline-note">退款保留用户档位，仅登记订单状态与原因</span>
            </div>
            <div className="adm-table-wrap">
              <table className="adm-table">
                <thead>
                  <tr>
                    <th>退款单号</th>
                    <th>订单号</th>
                    <th>金额</th>
                    <th>原因</th>
                    <th>操作人</th>
                    <th>通道</th>
                    <th>状态</th>
                    <th>时间</th>
                  </tr>
                </thead>
                <tbody>
                  {refunds.map((refund) => (
                    <tr key={refund.id}>
                      <td className="adm-mono">{refund.id}</td>
                      <td className="adm-mono">{refund.orderNo}</td>
                      <td>{formatMoney(refund.amount)}</td>
                      <td title={refund.reason}>{refund.reason || "—"}</td>
                      <td>{refund.operator}</td>
                      <td>{refund.provider === "local" ? "本地登记" : refund.provider}</td>
                      <td>
                        <span className="adm-status refunded">
                          {refund.status === "success" ? "退款成功" : "退款失败"}
                        </span>
                      </td>
                      <td>{formatDate(refund.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!refunds.length && <div className="adm-empty">暂无退款记录</div>}
            </div>
          </div>
        )}
      </div>

      {refundTarget && (
        <div className="adm-mask" onClick={() => !refundBusy && setRefundTarget(null)}>
          <div className="adm-modal" onClick={(event) => event.stopPropagation()}>
            <div className="adm-modal-title">确认退款</div>
            <div className="adm-modal-body">
              <div className="adm-kv" style={{ gridTemplateColumns: "72px 1fr" }}>
                <span>订单号</span>
                <span className="adm-mono">{refundTarget.tradeNo}</span>
                <span>金额</span>
                <span>{formatMoney(refundTarget.amount)}</span>
                <span>档位</span>
                <span>{refundTarget.planName}</span>
              </div>
              <p className="adm-hint" style={{ marginTop: 10 }}>
                当前为本地退款登记，不会调用支付宝退款接口；退款后用户仍保留已解锁档位。
              </p>
              <textarea
                className="adm-textarea"
                style={{ marginTop: 10 }}
                placeholder="请填写退款原因，至少 2 个字"
                value={refundReason}
                onChange={(event) => setRefundReason(event.target.value)}
              />
            </div>
            <div className="adm-modal-foot">
              <button
                className="adm-btn"
                disabled={refundBusy}
                onClick={() => setRefundTarget(null)}
              >
                取消
              </button>
              <button
                className="adm-btn danger"
                disabled={refundBusy || refundReason.trim().length < 2}
                onClick={() => void submitRefund()}
              >
                {refundBusy ? "提交中…" : "确认退款"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
