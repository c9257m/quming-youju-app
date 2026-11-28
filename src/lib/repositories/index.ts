import { createSqliteRepository } from "./sqlite";
import type { Repository } from "./types";

export type {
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
  RepositoryStatus,
  SettleOrderInput,
  ShareRecord,
  VoteLinkRecord,
  VoteRecord,
  VoteTally
} from "./types";

/* 驱动选择：默认 sqlite。新增 MySQL / PostgreSQL 时在这里注册同接口实现，
   路由层只依赖 repository，不感知底层存储。 */
function createRepository(): Repository {
  const driver = (process.env.DB_DRIVER || "sqlite").toLowerCase();
  if (driver === "sqlite") return createSqliteRepository();
  throw new Error(
    `未支持的数据库驱动 DB_DRIVER=${driver}：请在 src/lib/repositories/ 下实现 Repository 接口后注册`
  );
}

export const repository: Repository = createRepository();
