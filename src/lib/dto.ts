import type { OrderRecord, ProjectRecord } from "./repositories";
import { isBillingEnabled } from "./billing";
import { engine, engineData } from "./engine";
import { resolveTone } from "./tones";

/* 统一的订单返回结构：字段名沿用前端既有约定 */
export function orderDto(order: OrderRecord) {
  return {
    id: order.id,
    tradeNo: order.orderNo,
    planId: order.planId,
    amount: order.amountFen / 100,
    status: order.status,
    provider: order.provider,
    paidAt: order.paidAt,
    createdAt: order.createdAt
  };
}

/* 项目返回结构：带上服务端算好的方向卡，避免前端本地复算 */
export function projectDto(project: ProjectRecord) {
  const snapshot = project.state.snapshot;
  const fallbackTone = snapshot
    ? (engineData.surnameQuality[project.state.intake.surname] || engineData.defaultQuality)
        .recommended[0]
    : null;
  const directions = snapshot
    ? engine.buildDirections(
        snapshot.schools,
        resolveTone(project.state, project.state.toneId || fallbackTone)
      )
    : null;
  return {
    projectId: project.id,
    state: {
      ...project.state,
      plan: project.plan,
      reviewRounds: project.reviewRounds
    },
    plan: project.plan,
    round: project.round,
    reviewRounds: project.reviewRounds,
    directions,
    /* 收费开关随项目一起下发：前台据此隐藏收银台并解锁全部档位 */
    billingEnabled: isBillingEnabled()
  };
}
