import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";

declare global {
  // 开发环境热更新会重复执行模块，这里用全局变量复用同一个连接
  // eslint-disable-next-line no-var
  var __qmyjDb: Database.Database | undefined;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS projects (
  id            TEXT PRIMARY KEY,
  owner_id      TEXT NOT NULL,
  state_json    TEXT NOT NULL,
  plan          TEXT,
  round         INTEGER NOT NULL DEFAULT 1,
  review_rounds INTEGER NOT NULL DEFAULT 0,
  archived      INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_projects_owner ON projects(owner_id, archived, updated_at DESC);

CREATE TABLE IF NOT EXISTS orders (
  id                TEXT PRIMARY KEY,
  order_no          TEXT NOT NULL UNIQUE,
  project_id        TEXT NOT NULL,
  owner_id          TEXT NOT NULL,
  plan_id           TEXT NOT NULL,
  amount_fen        INTEGER NOT NULL,
  status            TEXT NOT NULL,
  provider          TEXT NOT NULL,
  provider_trade_no TEXT,
  paid_at           TEXT,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_orders_project ON orders(project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_owner ON orders(owner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status, created_at DESC);

CREATE TABLE IF NOT EXISTS refunds (
  id                 TEXT PRIMARY KEY,
  order_id           TEXT NOT NULL,
  order_no           TEXT NOT NULL,
  project_id         TEXT NOT NULL,
  owner_id           TEXT NOT NULL,
  amount_fen         INTEGER NOT NULL,
  reason             TEXT NOT NULL DEFAULT '',
  operator           TEXT NOT NULL DEFAULT 'admin',
  provider           TEXT NOT NULL,
  provider_refund_no TEXT,
  status             TEXT NOT NULL DEFAULT 'success',
  created_at         TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_refunds_order ON refunds(order_id);
CREATE INDEX IF NOT EXISTS idx_refunds_created ON refunds(created_at DESC);

CREATE TABLE IF NOT EXISTS alipay_notify_events (
  id           TEXT PRIMARY KEY,
  notify_id    TEXT,
  trade_no     TEXT,
  out_trade_no TEXT NOT NULL,
  trade_status TEXT NOT NULL,
  raw_params   TEXT NOT NULL,
  created_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_alipay_notify_order ON alipay_notify_events(out_trade_no, created_at DESC);

CREATE TABLE IF NOT EXISTS app_settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS shares (
  token      TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  name       TEXT NOT NULL DEFAULT '',
  payload    TEXT NOT NULL,
  revoked    INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_shares_project ON shares(project_id);

CREATE TABLE IF NOT EXISTS vote_links (
  token      TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  payload    TEXT NOT NULL,
  revoked    INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_vote_links_project ON vote_links(project_id);

CREATE TABLE IF NOT EXISTS votes (
  token      TEXT NOT NULL,
  voter      TEXT NOT NULL,
  ranking    TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (token, voter)
);
`;

/* 数据文件路径：默认落在项目目录的 data 下，容器里通过 DATABASE_PATH 指向挂载卷 */
export function databasePath(): string {
  return process.env.DATABASE_PATH || path.join(process.cwd(), "data", "app.db");
}

/* 每个姓名都要有独立分享链接：旧表按项目唯一，需要重建为 (project_id, name) 唯一 */
function migrateSharesPerName(connection: Database.Database): void {
  const columns = connection.prepare("PRAGMA table_info(shares)").all() as Array<{ name: string }>;
  const needsRebuild = columns.length > 0 && !columns.some((column) => column.name === "name");

  if (needsRebuild) {
    const rebuild = connection.transaction(() => {
      connection.exec(`
        ALTER TABLE shares RENAME TO shares_legacy;
        CREATE TABLE shares (
          token      TEXT PRIMARY KEY,
          project_id TEXT NOT NULL,
          name       TEXT NOT NULL DEFAULT '',
          payload    TEXT NOT NULL,
          revoked    INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL
        );
        INSERT INTO shares (token, project_id, name, payload, revoked, created_at)
          SELECT token, project_id, COALESCE(json_extract(payload, '$.name'), ''), payload, revoked, created_at
          FROM shares_legacy;
        DROP TABLE shares_legacy;
      `);
    });
    rebuild();
  }
  connection.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_shares_project_name ON shares(project_id, name)");
}

/* 建立连接并确保表结构存在（幂等，可在每次启动时执行） */
function createConnection(): Database.Database {
  const file = databasePath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const connection = new Database(file);
  connection.pragma("journal_mode = WAL");
  connection.pragma("foreign_keys = ON");
  connection.pragma("busy_timeout = 5000");
  connection.exec(SCHEMA);
  migrateSharesPerName(connection);
  return connection;
}

export function getDb(): Database.Database {
  if (!global.__qmyjDb) {
    global.__qmyjDb = createConnection();
  }
  return global.__qmyjDb;
}
