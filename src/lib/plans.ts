import { engineData } from "./engine";

export interface PlanInfo {
  id: string;
  name: string;
  price: number;
  amountFen: number;
  /* 首单优惠金额（分）；未配置优惠的档位为 null */
  firstPayAmountFen: number | null;
  desc: string;
  tag: string;
}

/* 档位价格只在服务端读取，前端拿不到可篡改的价格来源 */
export function listPlans(): PlanInfo[] {
  return (engineData.plans as any[]).map((plan) => ({
    id: plan.id,
    name: plan.name,
    price: plan.price,
    amountFen: plan.price * 100,
    firstPayAmountFen:
      typeof plan.firstPayPrice === "number" ? Math.round(plan.firstPayPrice * 100) : null,
    desc: plan.desc,
    tag: plan.tag || ""
  }));
}

export function getPlan(planId: string): PlanInfo | null {
  return listPlans().find((plan) => plan.id === planId) || null;
}

/* 计算实际应付金额：访客首单且档位配置了优惠价时，按优惠价结算 */
export function resolvePlanAmountFen(plan: PlanInfo, isFirstPayment: boolean): number {
  if (isFirstPayment && plan.amountFen > 0 && plan.firstPayAmountFen !== null) {
    return plan.firstPayAmountFen;
  }
  return plan.amountFen;
}

export const PAID_PLAN_IDS = ["full", "family"] as const;
