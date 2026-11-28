import type { ProjectState } from "../types";

/* 仓储层对外契约：只描述业务能力，不暴露 SQL、连接或表结构。
   多实例部署时新增 MySQL / PostgreSQL 实现即可，路由层不需要改动。 */

export interface ProjectRecord {
  id: string;
  ownerId: string;
  state: ProjectState;
  plan: string | null;
  round: number;
  reviewRounds: number;
  createdAt: string;
  updatedAt: string;
}

export interface OrderRecord {
  id: string;
  orderNo: string;
  projectId: string;
  ownerId: string;
  planId: string;
  amountFen: number;
  /* refunded：已退款，但按运营策略保留用户已解锁的档位 */
  status: "pending" | "paid" | "closed" | "refunded";
  provider: string;
  providerTradeNo: string | null;
  paidAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/* 退款记录：一行对应一笔订单，保留原因与操作人，便于后台追溯 */
export interface RefundRecord {
  id: string;
  orderId: string;
  orderNo: string;
  projectId: string;
  ownerId: string;
  amountFen: number;
  reason: string;
  operator: string;
  provider: string;
  providerRefundNo: string | null;
  status: "success" | "failed";
  createdAt: string;
}

/* 后台订单视图：在订单基础上补项目姓氏、档位名称与退款记录 */
export interface AdminOrderRecord extends OrderRecord {
  surname: string | null;
  planName: string | null;
  refund: RefundRecord | null;
}

export interface OrderQuery {
  status?: "pending" | "paid" | "refunded" | "closed" | "all";
  keyword?: string;
  page: number;
  pageSize: number;
}

export interface OrderSummary {
  total: number;
  pending: number;
  paid: number;
  refunded: number;
  revenueFen: number;
  refundedFen: number;
}

export interface OrderQueryResult {
  items: AdminOrderRecord[];
  total: number;
  page: number;
  pageSize: number;
  summary: OrderSummary;
}

export interface RefundOrderInput {
  orderId: string;
  reason: string;
  operator: string;
  providerRefundNo?: string | null;
}

export interface ShareRecord {
  token: string;
  projectId: string;
  payload: unknown;
  revoked: boolean;
  createdAt: string;
}

/* 家庭投票链接：一个项目一条，payload 里带候选名单供公开投票页渲染 */
export interface VoteLinkRecord {
  token: string;
  projectId: string;
  candidates: string[];
  createdAt: string;
}

/* 单条家人投票：ranking 按偏好从高到低 */
export interface VoteRecord {
  voter: string;
  ranking: string[];
}

/* 投票汇总：score 为 3/2/1 加权分，firstCount 用来展示首选票数 */
export interface VoteTally {
  name: string;
  score: number;
  firstCount: number;
  votes: number;
}

export interface CreateOrderInput {
  ownerId: string;
  projectId: string;
  planId: string;
  amountFen: number;
  provider: string;
}

export interface SettleOrderInput {
  ownerId: string;
  orderId: string;
  provider: string;
  providerTradeNo: string | null;
}

export interface RepositoryStatus {
  driver: string;
  ok: boolean;
}

export interface Repository {
  /* 项目 */
  createProject(ownerId: string, state: ProjectState): Promise<ProjectRecord>;
  getProjectForOwner(ownerId: string, id: string): Promise<ProjectRecord | null>;
  getLatestProject(ownerId: string): Promise<ProjectRecord | null>;
  archiveProject(ownerId: string, id: string): Promise<void>;
  saveClientState(ownerId: string, id: string, patch: Record<string, unknown>): Promise<ProjectRecord>;
  persistServerState(id: string, state: ProjectState): Promise<void>;
  bumpReviewRounds(id: string, nextRounds: number): Promise<void>;

  /* 订单 */
  createOrder(input: CreateOrderInput): Promise<OrderRecord>;
  getOrderForOwner(ownerId: string, id: string): Promise<OrderRecord | null>;
  /* 后台按订单主键读取：退款前需要订单号、金额与支付通道 */
  getOrderById(id: string): Promise<OrderRecord | null>;
  getLatestPaidOrder(projectId: string): Promise<OrderRecord | null>;
  /* 判定访客是否用过首单优惠：任一非 0 元已支付/已退款订单都算付过费 */
  hasPaidOrderByOwner(ownerId: string): Promise<boolean>;
  settleOrder(input: SettleOrderInput): Promise<{ order: OrderRecord; project: ProjectRecord }>;

  /* 后台运营：配置、订单检索与本地退款 */
  getSetting(key: string): Promise<string | null>;
  putSetting(key: string, value: string): Promise<void>;
  queryOrders(query: OrderQuery): Promise<OrderQueryResult>;
  refundOrder(input: RefundOrderInput): Promise<{ order: OrderRecord; refund: RefundRecord }>;
  listRefunds(limit: number): Promise<RefundRecord[]>;

  /* 分享：每个姓名一条记录，payload 中的 name 用于区分独立报告 */
  upsertShare(projectId: string, payload: { name: string }): Promise<ShareRecord>;
  getShare(token: string): Promise<ShareRecord | null>;

  /* 家庭投票：一个项目一条链接，候选人变了就原地更新名单 */
  ensureVoteLink(projectId: string, candidates: string[]): Promise<VoteLinkRecord>;
  getVoteLink(token: string): Promise<VoteLinkRecord | null>;
  upsertVote(token: string, voter: string, ranking: string[]): Promise<void>;
  listVotes(token: string): Promise<VoteRecord[]>;

  /* 运维：健康检查只需要确认存储可用 */
  status(): Promise<RepositoryStatus>;
}
