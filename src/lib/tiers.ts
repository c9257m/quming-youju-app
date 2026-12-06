import { effectivePlan } from "./billing";
import { ApiError } from "./http";

/* 档位判定统一走这里，避免前后端各写一套规则导致越权。
   三档能力口径：
   - free   免费速览：1 轮生成 / 1 轮评审 / 盲评名单 3 个 / 无独立报告
   - full   完整报告：3 轮生成 / 3 轮评审 / 盲评名单不限量 / 3 个报告候选
   - family 家族协作版：5 轮生成 / 5 轮评审 / 盲评名单不限量 / 6 个报告候选
                         + 家庭投票 + 家族档案 PDF
   运营后台关闭收费时，effectivePlan 会把所有项目视为 family，下面各函数自动放行 */

export function isPaidPlan(plan: string | null | undefined): boolean {
  const effective = effectivePlan(plan);
  return !!effective && effective !== "free";
}

/* 只有家族协作版才开放投票与合并档案；单独抽出避免各处直接比较字符串 */
export function isFamilyPlan(plan: string | null | undefined): boolean {
  return effectivePlan(plan) === "family";
}

/* 生成轮次上限：免费 1 轮，完整报告 3 轮，家族协作版 5 轮 */
export function maxGenerationRounds(plan: string | null | undefined): number {
  if (isFamilyPlan(plan)) return 5;
  return isPaidPlan(plan) ? 3 : 1;
}

/* 评审轮次上限：与生成轮次保持同一口径 */
export function maxReviewRounds(plan: string | null | undefined): number {
  if (isFamilyPlan(plan)) return 5;
  return isPaidPlan(plan) ? 3 : 1;
}

/* 盲评送审名单上限：免费档 3 个；支付解锁后不限制数量，由本批候选总数天然约束 */
export function maxShortlistSize(plan: string | null | undefined): number {
  return isPaidPlan(plan) ? Number.POSITIVE_INFINITY : 3;
}

/* 报告候选上限：完整报告 3 个，家族协作版 6 个。
   报告产出量与付费档位绑定，不随盲评名单放开，避免一次生成大量 PDF 报告 */
export function maxReportCandidates(plan: string | null | undefined): number {
  return isFamilyPlan(plan) ? 6 : 3;
}

/* 服务端断言：不满足条件直接抛 402 / 409，由统一错误处理返回 */
export function assertPaidPlan(plan: string | null | undefined, action: string): void {
  if (!isPaidPlan(plan)) {
    throw new ApiError(402, "PAYMENT_REQUIRED", `免费速览不支持${action}，请先解锁完整报告`);
  }
}

/* 家族协作版专属能力：投票、家族档案合并 PDF */
export function assertFamilyPlan(plan: string | null | undefined, action: string): void {
  if (!isFamilyPlan(plan)) {
    throw new ApiError(402, "FAMILY_PLAN_REQUIRED", `${action}属于家族协作版，请先升级`);
  }
}
