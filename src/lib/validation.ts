import { z } from "zod";

/* 出生信息：与前端表单字段保持一致，服务端再做一次边界校验 */
export const intakeSchema = z.object({
  surname: z.string().min(1).max(2),
  gender: z.string().max(10),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "出生日期格式应为 YYYY-MM-DD"),
  time: z.string().max(5),
  precision: z.enum(["A", "B", "C"]),
  hourBranch: z.string().max(4),
  city: z.string().max(20),
  lon: z.string().max(10),
  noCorrect: z.boolean(),
  cesarean: z.boolean(),
  notes: z.string().max(200)
});

/* 排盘请求 */
export const snapshotSchema = z.object({
  intake: intakeSchema
});

/* 前端同步状态：只允许业务字段，plan / 生成结果 / 评审结果均由服务端维护 */
export const projectPatchSchema = z.object({
  intake: intakeSchema.optional(),
  schoolId: z.string().max(40).nullable().optional(),
  directionId: z.string().max(40).nullable().optional(),
  toneId: z.string().max(40).nullable().optional(),
  /* 父母期待参与 AI 筛字，长度与前端输入上限保持一致 */
  expectation: z.string().trim().max(60).optional(),
  selected: z.array(z.string().min(1).max(4)).max(16).optional(),
  /* 轮次与候选上限按档位二次校验：这里只做类型与极端越界兜底，
     档位上限由路由层返回可读的 409，而不是 400 结构错误。
     shortlist 跨轮累积，结构上限按最多 5 轮候选总量兜底 */
  round: z.number().int().min(1).max(5).optional(),
  shortlist: z.array(z.string().max(8)).max(100).optional(),
  finalists: z.array(z.string().max(8)).max(12).optional(),
  reportName: z.string().max(8).nullable().optional()
});

/* 组名请求：轮次上限由服务端按档位二次校验；
   shortlist 随请求带上，避免同步延迟导致已选名单被生成请求覆盖 */
export const generateSchema = z.object({
  round: z.number().int().min(1).max(5),
  toneId: z.string().min(1).max(40),
  directionId: z.string().max(40).nullable().optional(),
  selected: z.array(z.string().min(1).max(4)).min(3).max(16),
  shortlist: z.array(z.string().max(8)).max(100).optional()
});

/* 评审请求：候选数量上限由路由层按档位返回 409；结构上限按跨轮累积后的名单规模兜底 */
export const reviewSchema = z.object({
  names: z.array(z.string().min(1).max(8)).min(1).max(100),
  round: z.number().int().min(1).max(5)
});

export const orderSchema = z.object({
  planId: z.enum(["full", "family"])
});

/* 分享请求：name 指定要分享的独立报告，缺省时使用当前报告姓名 */
export const shareSchema = z.object({
  name: z.string().min(1).max(8).optional()
});

/* 家庭投票：voter 为家人昵称，ranking 按偏好从高到低排列，最多 3 个 */
export const voteSchema = z.object({
  voter: z.string().min(1).max(12),
  ranking: z.array(z.string().min(1).max(8)).min(1).max(3)
});
