/* 以 standalone 产物启动生产服务：静态资源与原生模块在启动前同步到产物目录 */
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

const root = process.cwd();
const standalone = path.join(root, ".next", "standalone");

/* standalone 产物自身不会加载 .env（Docker 里由环境变量注入，本地 npm start 则没有），
   这里按 Next 的优先级手动注入，否则 ADMIN_PASSWORD、LLM_* 在后台和运行期都读不到。
   优先级：.env.production.local > .env.local > .env.production > .env；
   同一键以先出现的文件为准，已存在于 process.env 的值再优先（便于命令行临时覆盖）。 */
const ENV_FILE_ORDER = [".env.production.local", ".env.local", ".env.production", ".env"];

/* 解析单行 KEY=VALUE：支持 export 前缀、引号包裹与双引号内转义，忽略空行与整行注释 */
function parseEnvLine(line) {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith("#")) return null;
  const body = trimmed.startsWith("export ") ? trimmed.slice("export ".length).trim() : trimmed;
  const eq = body.indexOf("=");
  if (eq <= 0) return null;
  const key = body.slice(0, eq).trim();
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) return null;

  let value = body.slice(eq + 1).trim();
  const quoted = /^(['"`])([\s\S]*)\1$/.exec(value);
  if (quoted) {
    value = quoted[2];
    if (quoted[1] === '"') value = value.replace(/\\n/g, "\n").replace(/\\r/g, "\r");
  } else {
    /* 未加引号时只把「空白 + #」之后视作注释，避免密码里的 # 被误截断 */
    value = value.replace(/\s+#.*$/, "").trim();
  }
  return { key, value };
}

/* 依次读取候选 .env 文件，返回实际注入的键数量（不覆盖已有环境变量，也不打印值） */
function loadEnvFiles(rootDir) {
  let injected = 0;
  for (const file of ENV_FILE_ORDER) {
    const fullPath = path.join(rootDir, file);
    if (!fs.existsSync(fullPath)) continue;
    for (const line of fs.readFileSync(fullPath, "utf8").split(/\r?\n/)) {
      const entry = parseEnvLine(line);
      if (!entry || process.env[entry.key] !== undefined) continue;
      process.env[entry.key] = entry.value;
      injected += 1;
    }
  }
  return injected;
}

const envInjected = loadEnvFiles(root);
if (envInjected > 0) {
  console.log(`已从 .env 读取 ${envInjected} 项配置`);
}

if (!fs.existsSync(path.join(standalone, "server.js"))) {
  console.error("未找到 standalone 产物，请先执行 npm run build");
  process.exit(1);
}

/* 数据库固定放在项目根的 data/ 下，与 docker-compose 的挂载位置保持一致；
   相对路径按项目根解析，避免子进程切到 standalone 目录后写到构建产物里 */
const databaseFile = process.env.DATABASE_PATH
  ? path.resolve(root, process.env.DATABASE_PATH)
  : path.join(root, "data", "app.db");
fs.mkdirSync(path.dirname(databaseFile), { recursive: true });

/* 逐文件同步目录：部分 Windows 路径下 fs.cpSync 会返回 EIO，改用 readdir + copyFileSync */
function copyTree(from, to) {
  if (!fs.existsSync(from)) return;
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const source = path.join(from, entry.name);
    const target = path.join(to, entry.name);
    if (entry.isDirectory()) {
      copyTree(source, target);
      continue;
    }
    if (fs.existsSync(target) && fs.statSync(target).size === fs.statSync(source).size) {
      continue;
    }
    fs.copyFileSync(source, target);
  }
}

/* Next 的 standalone 不自动包含 static 与 public，需要手动同步 */
copyTree(path.join(root, ".next", "static"), path.join(standalone, ".next", "static"));
copyTree(path.join(root, "public"), path.join(standalone, "public"));

/* 原生模块被标记为 external，standalone 未必带上，缺失时补齐 */
for (const dependency of ["better-sqlite3", "bindings", "file-uri-to-path"]) {
  const from = path.join(root, "node_modules", dependency);
  const to = path.join(standalone, "node_modules", dependency);
  if (fs.existsSync(from) && !fs.existsSync(to)) {
    copyTree(from, to);
  }
}

const child = spawn(process.execPath, [path.join(standalone, "server.js")], {
  stdio: "inherit",
  // 子进程工作目录是 .next/standalone，若沿用相对路径，数据库会落进构建产物里被下次 build 清掉，
  // 这里显式把默认值指向项目根目录的 data/
  env: {
    ...process.env,
    DATABASE_PATH: databaseFile
  }
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => child.kill(signal));
}
child.on("exit", (code) => process.exit(code ?? 0));
