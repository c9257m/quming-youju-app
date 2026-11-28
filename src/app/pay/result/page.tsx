import { fenToYuan, getAlipayClient, mapTradeStatus, normalizeAmountText } from "@/lib/alipay";
import { findOrderByOrderNo, settlePaidOrder } from "@/lib/alipay-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

type ResultState = "NO_ORDER" | "NOT_FOUND" | "PAID" | "PENDING" | "CLOSED" | "UNKNOWN" | "UNAVAILABLE";

interface ResultView {
  state: ResultState;
  title: string;
  description: string;
}

const VIEWS: Record<ResultState, Omit<ResultView, "state">> = {
  NO_ORDER: {
    title: "缺少订单信息",
    description: "没有收到支付订单号，请返回应用查看订单状态。"
  },
  NOT_FOUND: {
    title: "订单不存在",
    description: "未找到对应订单，请返回应用重新下单。"
  },
  PAID: {
    title: "支付成功",
    description: "服务端已确认到账，报告权限已解锁。"
  },
  PENDING: {
    title: "正在确认支付结果",
    description: "支付宝尚未返回最终结果，请稍后在应用内刷新订单状态。"
  },
  CLOSED: {
    title: "交易已关闭",
    description: "该笔交易已关闭，如需购买请重新下单。"
  },
  UNKNOWN: {
    title: "支付结果待确认",
    description: "暂未取得可信的支付结果，请稍后在应用内刷新订单状态。"
  },
  UNAVAILABLE: {
    title: "支付结果暂无法确认",
    description: "支付结果确认服务暂时不可用，请稍后在应用内查看订单状态。"
  }
};

/* 回跳结果只作提示：先按服务端保存的订单定位，再用交易查询确认真实状态 */
async function resolveView(outTradeNo: string | undefined): Promise<ResultView> {
  if (!outTradeNo) return { state: "NO_ORDER", ...VIEWS.NO_ORDER };

  const order = await findOrderByOrderNo(outTradeNo);
  if (!order) return { state: "NOT_FOUND", ...VIEWS.NOT_FOUND };
  if (order.status === "paid" || order.status === "refunded") {
    return { state: "PAID", ...VIEWS.PAID };
  }

  try {
    const { sdk } = getAlipayClient();
    const result = await sdk.exec("alipay.trade.query", {
      bizContent: { out_trade_no: order.orderNo }
    });

    if (result.code !== "10000") return { state: "UNKNOWN", ...VIEWS.UNKNOWN };

    const businessState = mapTradeStatus(result.trade_status);
    if (businessState === "PAID") {
      const expected = normalizeAmountText(fenToYuan(order.amountFen));
      const actual = normalizeAmountText(result.total_amount);
      /* 金额不一致时不做结算，避免串单 */
      if (actual !== expected) return { state: "UNKNOWN", ...VIEWS.UNKNOWN };
      await settlePaidOrder(order, typeof result.trade_no === "string" ? result.trade_no : null);
      return { state: "PAID", ...VIEWS.PAID };
    }
    if (businessState === "PENDING_PAYMENT") return { state: "PENDING", ...VIEWS.PENDING };
    if (businessState === "CLOSED") return { state: "CLOSED", ...VIEWS.CLOSED };
    return { state: "UNKNOWN", ...VIEWS.UNKNOWN };
  } catch {
    return { state: "UNAVAILABLE", ...VIEWS.UNAVAILABLE };
  }
}

/* 支付宝同步回跳结果页：只展示服务端查询确认后的状态，不直接信任回跳参数 */
export default async function PayResultPage({ searchParams }: PageProps) {
  const params = await searchParams;
  const raw = params.out_trade_no;
  const outTradeNo = Array.isArray(raw) ? raw[0] : raw;
  const view = await resolveView(outTradeNo);
  const success = view.state === "PAID";

  return (
    <main
      style={{
        minHeight: "100vh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: "#f5f3ef",
        padding: "24px"
      }}
    >
      <section
        style={{
          width: "100%",
          maxWidth: "460px",
          background: "#fff",
          borderRadius: "16px",
          padding: "36px 28px",
          boxShadow: "0 12px 40px rgba(31, 26, 20, 0.08)",
          textAlign: "center"
        }}
      >
        <div
          style={{
            width: "56px",
            height: "56px",
            margin: "0 auto 20px",
            borderRadius: "50%",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            background: success ? "#e8f7ee" : "#f2efe9",
            fontSize: "26px"
          }}
          aria-hidden="true"
        >
          {success ? "✓" : "…"}
        </div>
        <h1 style={{ fontSize: "20px", margin: "0 0 12px", color: "#1f1a14" }}>{view.title}</h1>
        <p style={{ fontSize: "14px", lineHeight: 1.7, color: "#6b6459", margin: "0 0 8px" }}>
          {view.description}
        </p>
        {outTradeNo ? (
          <p style={{ fontSize: "12px", color: "#9a9287", margin: "0 0 24px", wordBreak: "break-all" }}>
            订单号：{outTradeNo}
          </p>
        ) : (
          <div style={{ height: "16px" }} />
        )}
        <a
          href="/"
          style={{
            display: "inline-block",
            padding: "10px 22px",
            borderRadius: "999px",
            background: "#1f1a14",
            color: "#fff",
            fontSize: "14px",
            textDecoration: "none"
          }}
        >
          返回应用
        </a>
      </section>
    </main>
  );
}
