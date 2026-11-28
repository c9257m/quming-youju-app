import { randomUUID, randomBytes } from "node:crypto";
import { getDb } from "../db";
import { ApiError } from "../http";
import { CLIENT_STATE_FIELDS, defaultIntake, defaultProjectState, type ProjectState } from "../types";
import { maxGenerationRounds } from "../tiers";
import type {
  AdminOrderRecord,
  CreateOrderInput,
  OrderQuery,
  OrderQueryResult,
  OrderRecord,
  OrderSummary,
  ProjectRecord,
  RefundOrderInput,
  RefundRecord,
  Repository,
  SettleOrderInput,
  ShareRecord,
  VoteLinkRecord,
  VoteRecord
} from "./types";

interface ProjectRow {
  id: string;
  owner_id: string;
  state_json: string;
  plan: string | null;
  round: number;
  review_rounds: number;
  created_at: string;
  updated_at: string;
}

interface OrderRow {
  id: string;
  order_no: string;
  project_id: string;
  owner_id: string;
  plan_id: string;
  amount_fen: number;
  status: string;
  provider: string;
  provider_trade_no: string | null;
  paid_at: string | null;
  created_at: string;
  updated_at: string;
}

interface RefundRow {
  id: string;
  order_id: string;
  order_no: string;
  project_id: string;
  owner_id: string;
  amount_fen: number;
  reason: string;
  operator: string;
  provider: string;
  provider_refund_no: string | null;
  status: string;
  created_at: string;
}

/* 订单左连项目与退款：后台列表一次查询拿到展示所需字段 */
interface AdminOrderRow extends OrderRow {
  surname: string | null;
  refund_id: string | null;
  refund_reason: string | null;
  refund_operator: string | null;
  refund_provider: string | null;
  refund_provider_refund_no: string | null;
  refund_status: string | null;
  refund_created_at: string | null;
  refund_amount_fen: number | null;
}

interface SettingRow {
  key: string;
  value: string;
  updated_at: string;
}

interface ShareRow {
  token: string;
  project_id: string;
  name: string;
  payload: string;
  revoked: number;
  created_at: string;
}

interface VoteLinkRow {
  token: string;
  project_id: string;
  payload: string;
  revoked: number;
  created_at: string;
}

interface VoteRow {
  token: string;
  voter: string;
  ranking: string;
  updated_at: string;
}

/* 解析数据库行，缺失字段用默认值补齐，兼容早期数据 */
function rowToProject(row: ProjectRow): ProjectRecord {
  const parsed = JSON.parse(row.state_json) as Partial<ProjectState>;
  const state: ProjectState = {
    ...defaultProjectState(),
    ...parsed,
    intake: { ...defaultIntake(), ...(parsed.intake || {}) },
    plan: row.plan
  };
  return {
    id: row.id,
    ownerId: row.owner_id,
    state,
    plan: row.plan,
    round: row.round,
    reviewRounds: row.review_rounds,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function rowToOrder(row: OrderRow): OrderRecord {
  return {
    id: row.id,
    orderNo: row.order_no,
    projectId: row.project_id,
    ownerId: row.owner_id,
    planId: row.plan_id,
    amountFen: row.amount_fen,
    status: row.status as OrderRecord["status"],
    provider: row.provider,
    providerTradeNo: row.provider_trade_no,
    paidAt: row.paid_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function rowToRefund(row: RefundRow): RefundRecord {
  return {
    id: row.id,
    orderId: row.order_id,
    orderNo: row.order_no,
    projectId: row.project_id,
    ownerId: row.owner_id,
    amountFen: row.amount_fen,
    reason: row.reason,
    operator: row.operator,
    provider: row.provider,
    providerRefundNo: row.provider_refund_no,
    status: row.status as RefundRecord["status"],
    createdAt: row.created_at
  };
}

/* 后台订单行：退款字段只在存在退款时有值 */
function rowToAdminOrder(row: AdminOrderRow): AdminOrderRecord {
  const refund: RefundRecord | null = row.refund_id
    ? {
        id: row.refund_id,
        orderId: row.id,
        orderNo: row.order_no,
        projectId: row.project_id,
        ownerId: row.owner_id,
        amountFen: row.refund_amount_fen ?? row.amount_fen,
        reason: row.refund_reason || "",
        operator: row.refund_operator || "admin",
        provider: row.refund_provider || row.provider,
        providerRefundNo: row.refund_provider_refund_no,
        status: (row.refund_status || "success") as RefundRecord["status"],
        createdAt: row.refund_created_at || row.updated_at
      }
    : null;
  return {
    ...rowToOrder(row),
    surname: row.surname,
    /* 档位名称由路由层按 order.plan_id 映射，避免 SQL 里耦合展示文案 */
    planName: null,
    refund
  };
}

function rowToShare(row: ShareRow): ShareRecord {
  return {
    token: row.token,
    projectId: row.project_id,
    payload: JSON.parse(row.payload),
    revoked: !!row.revoked,
    createdAt: row.created_at
  };
}

/* 投票链接的 payload 只存候选名单，公开页不接触出生信息 */
function rowToVoteLink(row: VoteLinkRow): VoteLinkRecord {
  const payload = JSON.parse(row.payload) as { candidates?: string[] };
  return {
    token: row.token,
    projectId: row.project_id,
    candidates: Array.isArray(payload.candidates) ? payload.candidates : [],
    createdAt: row.created_at
  };
}

/* 按归属读取项目；抽成模块函数，避免对象方法里依赖 this 导致解构调用失效 */
function findProject(ownerId: string, id: string): ProjectRecord | null {
  const row = getDb().prepare("SELECT * FROM projects WHERE id = ?").get(id) as
    | ProjectRow
    | undefined;
  if (!row || row.owner_id !== ownerId) return null;
  return rowToProject(row);
}

/* 按归属读取订单 */
function findOrder(ownerId: string, id: string): OrderRecord | null {
  const row = getDb().prepare("SELECT * FROM orders WHERE id = ?").get(id) as
    | OrderRow
    | undefined;
  if (!row || row.owner_id !== ownerId) return null;
  return rowToOrder(row);
}

/* 档位只升不降，避免用户升级家族版后再买完整报告被降级 */
function planRank(plan: string | null | undefined): number {
  if (plan === "family") return 3;
  if (plan === "full") return 2;
  if (plan === "free") return 1;
  return 0;
}

/* SQLite 单机实现：同步驱动包在 async 方法里，路由层统一按异步仓储调用 */
export function createSqliteRepository(): Repository {
  return {
    /* 创建项目；快照与后续状态都落在服务端，前端只保留缓存 */
    async createProject(ownerId, state) {
      const db = getDb();
      const id = randomUUID();
      const now = new Date().toISOString();
      const normalized: ProjectState = {
        ...defaultProjectState(),
        ...state,
        plan: null,
        round: Math.min(Math.max(state.round || 1, 1), maxGenerationRounds(null))
      };
      db.prepare(
        `INSERT INTO projects (id, owner_id, state_json, plan, round, review_rounds, created_at, updated_at)
         VALUES (?, ?, ?, NULL, ?, 0, ?, ?)`
      ).run(id, ownerId, JSON.stringify(normalized), normalized.round, now, now);
      return (await findProject(ownerId, id))!;
    },

    /* 按 id 取项目，并校验归属；不存在或不属于当前访客时统一返回 null */
    async getProjectForOwner(ownerId, id) {
      return findProject(ownerId, id);
    },

    /* 取最近更新的项目，供「继续上次的起名」恢复 */
    async getLatestProject(ownerId) {
      const row = getDb()
        .prepare(
          "SELECT * FROM projects WHERE owner_id = ? AND archived = 0 ORDER BY updated_at DESC LIMIT 1"
        )
        .get(ownerId) as ProjectRow | undefined;
      return row ? rowToProject(row) : null;
    },

    /* 归档项目：保留订单与分享记录，仅让「继续上次」不再命中 */
    async archiveProject(ownerId, id) {
      const project = findProject(ownerId, id);
      if (!project) throw new ApiError(404, "PROJECT_NOT_FOUND", "项目不存在或已过期");
      getDb()
        .prepare("UPDATE projects SET archived = 1, updated_at = ? WHERE id = ?")
        .run(new Date().toISOString(), id);
    },

    /* 合并前端同步的状态：只接受白名单字段，plan 与评审次数始终以服务端为准 */
    async saveClientState(ownerId, id, patch) {
      const current = findProject(ownerId, id);
      if (!current) throw new ApiError(404, "PROJECT_NOT_FOUND", "项目不存在或已过期");

      const next: ProjectState = { ...current.state };
      const mutableNext = next as unknown as Record<string, unknown>;
      for (const key of CLIENT_STATE_FIELDS) {
        if (Object.prototype.hasOwnProperty.call(patch, key) && patch[key] !== undefined) {
          mutableNext[key] = patch[key];
        }
      }
      next.plan = current.plan;
      next.reviewRounds = current.reviewRounds;
      // 轮次只增不减，避免前端回退轮次绕过生成上限
      next.round = Math.max(
        current.round,
        Math.min(Math.max(next.round || 1, 1), maxGenerationRounds(current.plan))
      );

      const now = new Date().toISOString();
      getDb()
        .prepare("UPDATE projects SET state_json = ?, round = ?, updated_at = ? WHERE id = ?")
        .run(JSON.stringify(next), next.round, now, id);
      return (await findProject(ownerId, id))!;
    },

    /* 直接覆盖服务端状态（由排盘/生成/评审等可信计算写入，不做白名单过滤） */
    async persistServerState(id, state) {
      const now = new Date().toISOString();
      getDb()
        .prepare(
          "UPDATE projects SET state_json = ?, round = ?, review_rounds = ?, updated_at = ? WHERE id = ?"
        )
        .run(JSON.stringify(state), state.round, state.reviewRounds, now, id);
    },

    /* 记录评审轮次（服务端计数，避免前端改数字绕过额度） */
    async bumpReviewRounds(id, nextRounds) {
      getDb()
        .prepare("UPDATE projects SET review_rounds = ?, updated_at = ? WHERE id = ?")
        .run(nextRounds, new Date().toISOString(), id);
    },

    async createOrder(input: CreateOrderInput) {
      const db = getDb();
      const id = randomUUID();
      const now = new Date().toISOString();
      const orderNo = `QMYJ${Date.now()}${randomBytes(3).toString("hex").toUpperCase()}`;
      db.prepare(
        `INSERT INTO orders (id, order_no, project_id, owner_id, plan_id, amount_fen, status, provider, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`
      ).run(
        id,
        orderNo,
        input.projectId,
        input.ownerId,
        input.planId,
        input.amountFen,
        input.provider,
        now,
        now
      );
      return (await findOrder(input.ownerId, id))!;
    },

    async getOrderForOwner(ownerId, id) {
      return findOrder(ownerId, id);
    },

    /* 后台按主键读取订单：退款前确认支付通道、订单号与金额 */
    async getOrderById(id) {
      const row = getDb().prepare("SELECT * FROM orders WHERE id = ?").get(id) as OrderRow | undefined;
      return row ? rowToOrder(row) : null;
    },

    /* 取项目最近一笔已支付订单，供刷新后恢复报告页脚与订单号。
       退款按运营策略保留用户档位，因此已退款订单也视为有效购买记录 */
    async getLatestPaidOrder(projectId) {
      const row = getDb()
        .prepare(
          `SELECT * FROM orders WHERE project_id = ? AND status IN ('paid', 'refunded')
           ORDER BY created_at DESC LIMIT 1`
        )
        .get(projectId) as OrderRow | undefined;
      return row ? rowToOrder(row) : null;
    },

    /* 判定访客是否用过首单优惠：免费速览金额为 0 不算付费；
       已退款订单同样视为用过资格，避免退款后重复享受首单价 */
    async hasPaidOrderByOwner(ownerId) {
      const row = getDb()
        .prepare(
          `SELECT 1 AS hit FROM orders
           WHERE owner_id = ? AND amount_fen > 0 AND status IN ('paid', 'refunded')
           LIMIT 1`
        )
        .get(ownerId) as { hit: number } | undefined;
      return !!row;
    },

    /* 支付成功后的原子结算：订单置为已支付并升级项目档位 */
    async settleOrder(input: SettleOrderInput) {
      const db = getDb();
      const run = db.transaction(() => {
        const row = db.prepare("SELECT * FROM orders WHERE id = ?").get(input.orderId) as
          | OrderRow
          | undefined;
        if (!row || row.owner_id !== input.ownerId) {
          throw new ApiError(404, "ORDER_NOT_FOUND", "订单不存在");
        }
        if (row.status !== "paid") {
          const now = new Date().toISOString();
          db.prepare(
            `UPDATE orders SET status = 'paid', provider = ?, provider_trade_no = ?, paid_at = ?, updated_at = ?
             WHERE id = ?`
          ).run(input.provider, input.providerTradeNo, now, now, row.id);
        }

        const projectRow = db
          .prepare("SELECT * FROM projects WHERE id = ? AND owner_id = ?")
          .get(row.project_id, input.ownerId) as ProjectRow | undefined;
        if (!projectRow) throw new ApiError(404, "PROJECT_NOT_FOUND", "项目不存在");

        const nextPlan =
          planRank(row.plan_id) > planRank(projectRow.plan) ? row.plan_id : projectRow.plan;
        const state = JSON.parse(projectRow.state_json) as ProjectState;
        state.plan = nextPlan;
        const now = new Date().toISOString();
        db.prepare("UPDATE projects SET plan = ?, state_json = ?, updated_at = ? WHERE id = ?").run(
          nextPlan,
          JSON.stringify(state),
          now,
          projectRow.id
        );

        return {
          order: rowToOrder(db.prepare("SELECT * FROM orders WHERE id = ?").get(row.id) as OrderRow),
          project: rowToProject(
            db.prepare("SELECT * FROM projects WHERE id = ?").get(projectRow.id) as ProjectRow
          )
        };
      });
      return run();
    },

    /* 通用配置读写：后台大模型参数存在 app_settings，避免再建一张窄表 */
    async getSetting(key) {
      const row = getDb().prepare("SELECT value FROM app_settings WHERE key = ?").get(key) as
        | SettingRow
        | undefined;
      return row ? row.value : null;
    },

    async putSetting(key, value) {
      getDb()
        .prepare(
          `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
        )
        .run(key, value, new Date().toISOString());
    },

    /* 后台订单检索：状态与关键词过滤，附带全局汇总，供运营看总量 */
    async queryOrders(query: OrderQuery) {
      const db = getDb();
      const conditions: string[] = [];
      const params: unknown[] = [];

      if (query.status && query.status !== "all") {
        conditions.push("o.status = ?");
        params.push(query.status);
      }
      const keyword = (query.keyword || "").trim();
      if (keyword) {
        const like = `%${keyword}%`;
        conditions.push(
          `(o.order_no LIKE ? OR o.owner_id LIKE ? OR o.project_id LIKE ?
             OR json_extract(p.state_json, '$.intake.surname') LIKE ?)`
        );
        params.push(like, like, like, like);
      }

      const whereSql = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
      const page = Math.max(1, query.page);
      const pageSize = Math.min(Math.max(1, query.pageSize), 100);

      const totalRow = db
        .prepare(
          `SELECT COUNT(*) AS total FROM orders o
           LEFT JOIN projects p ON p.id = o.project_id ${whereSql}`
        )
        .get(...params) as { total: number };

      const rows = db
        .prepare(
          `SELECT o.*,
                  json_extract(p.state_json, '$.intake.surname') AS surname,
                  r.id AS refund_id, r.reason AS refund_reason, r.operator AS refund_operator,
                  r.provider AS refund_provider, r.provider_refund_no AS refund_provider_refund_no,
                  r.status AS refund_status, r.created_at AS refund_created_at,
                  r.amount_fen AS refund_amount_fen
           FROM orders o
           LEFT JOIN projects p ON p.id = o.project_id
           LEFT JOIN refunds r ON r.order_id = o.id
           ${whereSql}
           ORDER BY o.created_at DESC
           LIMIT ? OFFSET ?`
        )
        .all(...params, pageSize, (page - 1) * pageSize) as AdminOrderRow[];

      const summaryRow = db
        .prepare(
          `SELECT COUNT(*) AS total,
                  SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending,
                  SUM(CASE WHEN status = 'paid' THEN 1 ELSE 0 END) AS paid,
                  SUM(CASE WHEN status = 'refunded' THEN 1 ELSE 0 END) AS refunded,
                  SUM(CASE WHEN status IN ('paid', 'refunded') THEN amount_fen ELSE 0 END) AS revenue_fen,
                  SUM(CASE WHEN status = 'refunded' THEN amount_fen ELSE 0 END) AS refunded_fen
           FROM orders`
        )
        .get() as Record<string, number | null>;

      const summary: OrderSummary = {
        total: summaryRow.total || 0,
        pending: summaryRow.pending || 0,
        paid: summaryRow.paid || 0,
        refunded: summaryRow.refunded || 0,
        revenueFen: summaryRow.revenue_fen || 0,
        refundedFen: summaryRow.refunded_fen || 0
      };

      return {
        items: rows.map(rowToAdminOrder),
        total: totalRow.total,
        page,
        pageSize,
        summary
      } satisfies OrderQueryResult;
    },

    /* 本地退款：写入退款记录并把订单置为 refunded。
       按运营策略保留用户已解锁档位，因此不修改 projects.plan */
    async refundOrder(input: RefundOrderInput) {
      const db = getDb();
      const run = db.transaction(() => {
        const row = db.prepare("SELECT * FROM orders WHERE id = ?").get(input.orderId) as
          | OrderRow
          | undefined;
        if (!row) throw new ApiError(404, "ORDER_NOT_FOUND", "订单不存在");
        if (row.status === "refunded") {
          throw new ApiError(409, "ORDER_ALREADY_REFUNDED", "该订单已退款，不能重复操作");
        }
        if (row.status !== "paid") {
          throw new ApiError(409, "ORDER_NOT_PAID", "只有已支付订单可以退款");
        }

        const now = new Date().toISOString();
        const refundId = randomUUID();
        const provider = row.provider === "alipay" ? "alipay" : "local";
        const providerRefundNo =
          input.providerRefundNo ||
          `LOCALRF${Date.now()}${randomBytes(2).toString("hex").toUpperCase()}`;

        db.prepare(
          `INSERT INTO refunds (id, order_id, order_no, project_id, owner_id, amount_fen,
                                reason, operator, provider, provider_refund_no, status, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'success', ?)`
        ).run(
          refundId,
          row.id,
          row.order_no,
          row.project_id,
          row.owner_id,
          row.amount_fen,
          input.reason,
          input.operator,
          provider,
          providerRefundNo,
          now
        );
        db.prepare("UPDATE orders SET status = 'refunded', updated_at = ? WHERE id = ?").run(
          now,
          row.id
        );

        const refundRow = db.prepare("SELECT * FROM refunds WHERE id = ?").get(refundId) as RefundRow;
        const orderRow = db.prepare("SELECT * FROM orders WHERE id = ?").get(row.id) as OrderRow;
        return { order: rowToOrder(orderRow), refund: rowToRefund(refundRow) };
      });
      return run();
    },

    async listRefunds(limit) {
      const rows = getDb()
        .prepare("SELECT * FROM refunds ORDER BY created_at DESC LIMIT ?")
        .all(Math.min(Math.max(limit, 1), 500)) as RefundRow[];
      return rows.map(rowToRefund);
    },

    /* 分享链接：同一项目下按姓名分别复用 token，各份独立报告互不覆盖 */
    async upsertShare(projectId, payload) {
      const db = getDb();
      const name = payload.name || "";
      /* 同一项目下每个姓名各占一条分享记录，切换报告不会覆盖旧链接 */
      const existing = db
        .prepare("SELECT * FROM shares WHERE project_id = ? AND name = ?")
        .get(projectId, name) as ShareRow | undefined;
      if (existing) {
        db.prepare("UPDATE shares SET payload = ?, revoked = 0 WHERE token = ?").run(
          JSON.stringify(payload),
          existing.token
        );
        return {
          token: existing.token,
          projectId,
          payload,
          revoked: false,
          createdAt: existing.created_at
        };
      }
      const token = randomBytes(16).toString("base64url");
      const now = new Date().toISOString();
      db.prepare(
        "INSERT INTO shares (token, project_id, name, payload, revoked, created_at) VALUES (?, ?, ?, ?, 0, ?)"
      ).run(token, projectId, name, JSON.stringify(payload), now);
      return { token, projectId, payload, revoked: false, createdAt: now };
    },

    async getShare(token) {
      const row = getDb().prepare("SELECT * FROM shares WHERE token = ?").get(token) as
        | ShareRow
        | undefined;
      if (!row || row.revoked) return null;
      return rowToShare(row);
    },

    /* 投票链接按项目唯一：重复点击「邀请家人」复用同一 token，只刷新候选名单 */
    async ensureVoteLink(projectId, candidates) {
      const db = getDb();
      const payload = JSON.stringify({ candidates });
      const existing = db
        .prepare("SELECT * FROM vote_links WHERE project_id = ?")
        .get(projectId) as VoteLinkRow | undefined;
      if (existing) {
        db.prepare("UPDATE vote_links SET payload = ?, revoked = 0 WHERE token = ?").run(
          payload,
          existing.token
        );
        return rowToVoteLink({ ...existing, payload, revoked: 0 });
      }
      const token = randomBytes(16).toString("base64url");
      const now = new Date().toISOString();
      db.prepare(
        "INSERT INTO vote_links (token, project_id, payload, revoked, created_at) VALUES (?, ?, ?, 0, ?)"
      ).run(token, projectId, payload, now);
      return { token, projectId, candidates, createdAt: now };
    },

    async getVoteLink(token) {
      const row = getDb().prepare("SELECT * FROM vote_links WHERE token = ?").get(token) as
        | VoteLinkRow
        | undefined;
      if (!row || row.revoked) return null;
      return rowToVoteLink(row);
    },

    /* 同一昵称在同一链接下覆盖旧票，避免家人重复提交把票数刷高 */
    async upsertVote(token, voter, ranking) {
      getDb()
        .prepare(
          `INSERT INTO votes (token, voter, ranking, updated_at) VALUES (?, ?, ?, ?)
           ON CONFLICT(token, voter) DO UPDATE SET ranking = excluded.ranking, updated_at = excluded.updated_at`
        )
        .run(token, voter, JSON.stringify(ranking), new Date().toISOString());
    },

    async listVotes(token) {
      const rows = getDb()
        .prepare("SELECT * FROM votes WHERE token = ? ORDER BY updated_at ASC")
        .all(token) as VoteRow[];
      return rows.map((row) => ({ voter: row.voter, ranking: JSON.parse(row.ranking) as string[] }));
    },

    /* 健康检查：执行一次最轻量的查询确认数据库可读写 */
    async status() {
      try {
        getDb().prepare("SELECT 1 AS ok").get();
        return { driver: "sqlite", ok: true };
      } catch (error) {
        console.error("[repository] sqlite status failed", error);
        return { driver: "sqlite", ok: false };
      }
    }
  };
}
