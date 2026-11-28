import { getDb } from "./db";
import { repository } from "./repositories";
import type { OrderRecord } from "./repositories/types";

interface OrderKeyRow {
  id: string;
  owner_id: string;
}

/* 按商户订单号读取订单：异步通知没有用户会话，只能按订单号定位 */
export async function findOrderByOrderNo(orderNo: string): Promise<OrderRecord | null> {
  const row = getDb()
    .prepare("SELECT id, owner_id FROM orders WHERE order_no = ?")
    .get(orderNo) as OrderKeyRow | undefined;
  if (!row) return null;
  return repository.getOrderForOwner(row.owner_id, row.id);
}

export interface NotifyEventInput {
  orderNo: string;
  notifyId: string | null;
  tradeNo: string | null;
  tradeStatus: string;
  rawParams: Record<string, string>;
}

/* 通知事件幂等：同一 notify_id（缺失时退化为 trade_no + 交易状态）只落库一次，重复通知直接返回 success */
export function insertNotifyEventOnce(input: NotifyEventInput): boolean {
  const eventId = input.notifyId || `${input.tradeNo || "no-trade"}:${input.tradeStatus}`;
  const result = getDb()
    .prepare(
      `INSERT OR IGNORE INTO alipay_notify_events
         (id, notify_id, trade_no, out_trade_no, trade_status, raw_params, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      eventId,
      input.notifyId,
      input.tradeNo,
      input.orderNo,
      input.tradeStatus,
      JSON.stringify(input.rawParams),
      new Date().toISOString()
    );
  return result.changes > 0;
}

/* 幂等结算：订单已是已支付/已退款时直接返回，避免重复升级档位或重复记账 */
export async function settlePaidOrder(order: OrderRecord, tradeNo: string | null): Promise<void> {
  if (order.status === "paid" || order.status === "refunded") return;
  await repository.settleOrder({
    ownerId: order.ownerId,
    orderId: order.id,
    provider: "alipay",
    providerTradeNo: tradeNo
  });
}

/* 本地关单：只允许把待支付订单置为已关闭，已支付订单必须走退款流程 */
export function closePendingOrder(ownerId: string, orderId: string): void {
  getDb()
    .prepare(
      "UPDATE orders SET status = 'closed', updated_at = ? WHERE id = ? AND owner_id = ? AND status = 'pending'"
    )
    .run(new Date().toISOString(), orderId, ownerId);
}
