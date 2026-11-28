import fs from "node:fs";
import path from "node:path";
import { AlipaySdk } from "alipay-sdk";
import { ApiError } from "./http";

/* 沙箱网关固定值：未显式配置 ALIPAY_GATEWAY 时只能使用沙箱网关，禁止回退到生产网关 */
const SANDBOX_GATEWAY = "https://openapi-sandbox.dl.alipaydev.com/gateway.do";

export interface AlipayRuntimeConfig {
  appId: string;
  /* Node.js 必须使用 PKCS#1 的 appPrivatePkcsKey，且保持沙箱返回的原始字符串 */
  privateKey: string;
  alipayPublicKey: string;
  /* 沙箱商家 PID，用于校验异步通知的 seller_id */
  sellerId: string | null;
  gateway: string;
}

interface SandboxFileShape {
  appIds?: Array<Record<string, unknown>>;
}

let cachedClient: { sdk: AlipaySdk; config: AlipayRuntimeConfig } | null = null;

/* 项目根由构建配置写入 QMYJ_PROJECT_ROOT，避免运行期依赖 cwd 或 Agent 启动目录 */
function resolveProjectRoot(): string {
  const root = process.env.QMYJ_PROJECT_ROOT?.trim();
  if (!root) {
    throw new ApiError(
      500,
      "ALIPAY_ROOT_UNRESOLVED",
      "无法确定项目根目录：缺少 QMYJ_PROJECT_ROOT 构建配置"
    );
  }
  return root;
}

/* 沙箱配置绝对路径：允许显式覆盖，否则固定取项目根下的 .alipay-sandbox.json */
export function sandboxConfigPath(): string {
  const explicit = process.env.ALIPAY_SANDBOX_CONFIG_PATH?.trim();
  if (explicit) return path.resolve(explicit);
  return path.join(resolveProjectRoot(), ".alipay-sandbox.json");
}

/* 读取非空字符串字段，返回去除首尾空白后的值；仅用于 appId / pid 这类标识 */
function readIdentifier(source: Record<string, unknown>, key: string): string | null {
  const value = source[key];
  if (typeof value !== "string" || !value.trim()) return null;
  return value.trim();
}

/* 读取密钥字段：只判断是否为空，原值返回，禁止裁剪、加 PEM 头尾或做任何格式转换 */
function readSecret(source: Record<string, unknown>, key: string): string | null {
  const value = source[key];
  if (typeof value !== "string" || !value.trim()) return null;
  return value;
}

/* 加载并校验沙箱运行时配置；缺文件、坏 JSON 或字段不完整时明确失败，绝不使用占位值 */
export function loadAlipayRuntimeConfig(): AlipayRuntimeConfig {
  const file = sandboxConfigPath();
  let raw: string;
  try {
    raw = fs.readFileSync(file, "utf8");
  } catch {
    throw new ApiError(
      503,
      "ALIPAY_CONFIG_MISSING",
      `未找到可用的支付宝沙箱配置：${file}，请先完成沙箱配置`
    );
  }

  let parsed: SandboxFileShape;
  try {
    parsed = JSON.parse(raw) as SandboxFileShape;
  } catch {
    throw new ApiError(503, "ALIPAY_CONFIG_INVALID", "支付宝沙箱配置不是合法 JSON");
  }

  const app = Array.isArray(parsed.appIds) ? parsed.appIds[0] : undefined;
  if (!app || typeof app !== "object") {
    throw new ApiError(503, "ALIPAY_CONFIG_INVALID", "支付宝沙箱配置缺少 appIds[0]");
  }

  const appId = readIdentifier(app, "appId");
  const privateKey = readSecret(app, "appPrivatePkcsKey");
  const alipayPublicKey = readSecret(app, "alipayPublicKey");
  if (!appId || !privateKey || !alipayPublicKey) {
    throw new ApiError(
      503,
      "ALIPAY_CONFIG_INCOMPLETE",
      "支付宝沙箱配置缺少 appId、appPrivatePkcsKey 或 alipayPublicKey"
    );
  }

  const gateway = process.env.ALIPAY_GATEWAY?.trim() || SANDBOX_GATEWAY;
  return {
    appId,
    privateKey,
    alipayPublicKey,
    sellerId: readIdentifier(app, "pid"),
    gateway
  };
}

/* 获取单例 SDK；配置无效时抛出 ApiError，调用方据此明确失败而不是静默降级 */
export function getAlipayClient(): { sdk: AlipaySdk; config: AlipayRuntimeConfig } {
  if (!cachedClient) {
    const config = loadAlipayRuntimeConfig();
    const sdk = new AlipaySdk({
      appId: config.appId,
      privateKey: config.privateKey,
      alipayPublicKey: config.alipayPublicKey,
      gateway: config.gateway,
      signType: "RSA2"
    });
    cachedClient = { sdk, config };
  }
  return cachedClient;
}

/* 分转元：输出精确到两位小数的金额文本，避免浮点数直接参与计算 */
export function fenToYuan(fen: number): string {
  const sign = fen < 0 ? "-" : "";
  const abs = Math.abs(Math.trunc(fen));
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

/* 金额文本归一化为两位小数；无法解析时返回 null，禁止用浮点数比较金额 */
export function normalizeAmountText(value: unknown): string | null {
  if (value == null) return null;
  const match = String(value).trim().match(/^(\d+)(?:\.(\d{1,2}))?$/);
  if (!match) return null;
  return `${BigInt(match[1]).toString()}.${(match[2] || "").padEnd(2, "0")}`;
}

export type TradeBusinessState = "PAID" | "PENDING_PAYMENT" | "CLOSED" | "UNKNOWN";

/* 支付宝交易状态到业务状态的显式映射：未知状态不得当作已支付 */
export function mapTradeStatus(status: unknown): TradeBusinessState {
  switch (status) {
    case "TRADE_SUCCESS":
    case "TRADE_FINISHED":
      return "PAID";
    case "WAIT_BUYER_PAY":
      return "PENDING_PAYMENT";
    case "TRADE_CLOSED":
      return "CLOSED";
    default:
      return "UNKNOWN";
  }
}

export interface PagePayInput {
  orderNo: string;
  amountFen: number;
  subject: string;
  returnUrl: string;
  notifyUrl?: string;
}

/* 生成网站支付表单：页面跳转类 API 必须使用 pageExec('POST')，返回 HTML form 字符串 */
export function buildPagePayForm(input: PagePayInput): string {
  const { sdk } = getAlipayClient();
  const requestOptions: Record<string, unknown> = {
    returnUrl: input.returnUrl,
    bizContent: {
      out_trade_no: input.orderNo,
      total_amount: fenToYuan(input.amountFen),
      subject: input.subject,
      product_code: "FAST_INSTANT_TRADE_PAY"
    }
  };
  /* notify_url 可选：没有公网地址时省略该字段，绝不能传空串或占位地址 */
  if (input.notifyUrl) {
    requestOptions.notifyUrl = input.notifyUrl;
  }
  return sdk.pageExec("alipay.trade.page.pay", "POST", requestOptions);
}
