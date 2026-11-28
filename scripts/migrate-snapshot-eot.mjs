/* ==========================================================
   一次性迁移：按「经度时差 + 均时差」重算全部存量项目的排盘快照
   - 只改 state_json 里的 snapshot 及失效的 directionId / schoolId
   - 不触碰订单、已生成候选、评审结果、报告文案，避免破坏付费内容
   - 默认 dry-run，仅打印差异；加 --apply 才写库，并在写入前用 VACUUM INTO 备份
   用法：
     node scripts/migrate-snapshot-eot.mjs            # 预演
     node scripts/migrate-snapshot-eot.mjs --apply    # 实际写入
   ========================================================== */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { DB } from "../src/lib/engine/db.js";
import { Engine } from "../src/lib/engine/engine.js";

const require = createRequire(import.meta.url);
const Database = require("better-sqlite3");

const apply = process.argv.includes("--apply");
const file = path.resolve(process.env.DATABASE_PATH || path.join(process.cwd(), "data", "app.db"));

if (!fs.existsSync(file)) {
  console.error("数据库文件不存在：" + file);
  process.exit(1);
}

const db = new Database(file);
db.pragma("busy_timeout = 8000");

/* 写入前做一致性快照：WAL 模式下直接复制文件可能拿到半写状态 */
if (apply) {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const backup = `${file}.bak-${stamp}`.replace(/\\/g, "/");
  db.exec(`VACUUM INTO '${backup.replace(/'/g, "''")}'`);
  console.log("已备份数据库：" + backup);
}

/* 复用服务端的 AI 经度缓存：历史项目里 AI 查过的城市不应在迁移时丢失经度 */
try {
  const row = db.prepare("SELECT value FROM app_settings WHERE key = 'city_lon_cache'").get();
  if (row && row.value) {
    const cache = JSON.parse(row.value);
    Object.keys(cache).forEach((key) => {
      const entry = cache[key];
      if (!entry || typeof entry.lon !== "number" || DB.cityMap[key] !== undefined) return;
      DB.cityMap[key] = entry.lon;
      DB.cityLonMeta[key] = { source: "AI 查询", at: entry.at };
    });
  }
} catch (error) {
  console.warn("读取 AI 经度缓存失败，按内置城市表继续：", error.message);
}

const rows = db.prepare("SELECT id, owner_id, state_json FROM projects").all();
const update = db.prepare("UPDATE projects SET state_json = ? WHERE id = ?");

let scanned = 0;
let alreadyCurrent = 0;
let noIntake = 0;
let failed = 0;
let pillarChanged = 0;
let schoolFallback = 0;
const pending = [];
const samples = [];

for (const row of rows) {
  scanned += 1;
  let state;
  try {
    state = JSON.parse(row.state_json);
  } catch (error) {
    failed += 1;
    console.warn("跳过无法解析的项目 " + row.id + "：" + error.message);
    continue;
  }
  const intake = state && state.intake;
  if (!intake || !intake.date) {
    noIntake += 1;
    continue;
  }

  let next;
  try {
    next = Engine.buildSnapshot(intake);
  } catch (error) {
    failed += 1;
    console.warn("重算失败 " + row.id + "：" + error.message);
    continue;
  }

  const old = state.snapshot;
  /* 新快照一定带 eotMinutes 标记：没有就说明是旧公式算的，需要迁移 */
  if (old && old.correction && old.correction.eotMinutes !== undefined) {
    alreadyCurrent += 1;
    continue;
  }

  /* 方向/学校只在旧 id 已不存在时回退，避免覆盖用户的选择 */
  const quality = DB.surnameQuality[intake.surname] || DB.defaultQuality;
  const fallbackTone = quality.recommended[0];
  const directions = Engine.buildDirections(next.schools, fallbackTone);
  const directionIds = new Set((directions.list || []).map((item) => item.id));
  const schoolIds = new Set((next.schools || []).map((item) => item.id));
  if (directions.list.length && !directionIds.has(state.directionId)) {
    state.directionId = directions.defaultId;
  }
  if (state.schoolId && !schoolIds.has(state.schoolId)) {
    const direction = (directions.list || []).find((item) => item.id === state.directionId);
    state.schoolId = direction
      ? direction.schoolIds[0]
      : (next.schools[0] && next.schools[0].id) || null;
    schoolFallback += 1;
  }

  /* 四柱是否真的发生变化：只统计，不做特殊处理 */
  if (old && JSON.stringify(old.pillars) !== JSON.stringify(next.pillars)) {
    pillarChanged += 1;
  }

  state.snapshot = next;
  pending.push({ id: row.id, json: JSON.stringify(state) });
  if (samples.length < 5) {
    samples.push({
      id: row.id.slice(0, 8),
      before: old && old.correction
        ? `${old.correction.minutes} 分钟 / ${(old.pillars || []).map((p) => p.v).join(" ")}`
        : "无快照",
      after: `${next.correction.minutes} 分钟 / ${(next.pillars || []).map((p) => p.v).join(" ")}`
    });
  }
}

console.log("扫描项目：" + scanned);
console.log("已是最新：" + alreadyCurrent);
console.log("无出生信息：" + noIntake);
console.log("需要迁移：" + pending.length + "（其中四柱变化 " + pillarChanged + "，方向学校回退 " + schoolFallback + "）");
console.log("失败：" + failed);
samples.forEach((item) => {
  console.log(`  样例 ${item.id}：${item.before}  ->  ${item.after}`);
});

if (!apply) {
  console.log("预演结束；确认无误后加 --apply 执行写入。");
  process.exit(0);
}

/* 单事务写入：中途失败整体回滚，不留半迁移状态 */
const writeAll = db.transaction((items) => {
  items.forEach((item) => update.run(item.json, item.id));
});
writeAll(pending);
console.log("迁移完成，写入 " + pending.length + " 个项目。");
db.close();
