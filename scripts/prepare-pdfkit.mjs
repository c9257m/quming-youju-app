/* 构建后同步 pdfkit 及其依赖到 standalone：
   pdfkit 被标记为 external 后由 Node 直接 require，必须连同 fontkit、linebreak 等
   传递依赖一起放进 .next/standalone/node_modules，否则运行时会报 MODULE_NOT_FOUND。
   闭包从各包的 package.json 递归解析，升级 pdfkit 后无需手工维护包名列表。 */
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const standaloneModules = path.join(root, ".next", "standalone", "node_modules");

if (!fs.existsSync(path.join(root, ".next", "standalone", "server.js"))) {
  console.log("跳过：未找到 standalone 产物");
  process.exit(0);
}

/* 逐文件复制目录，保留相对结构 */
function copyTree(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const source = path.join(from, entry.name);
    const target = path.join(to, entry.name);
    if (entry.isDirectory()) {
      copyTree(source, target);
      continue;
    }
    fs.copyFileSync(source, target);
  }
}

/* 递归收集依赖闭包 */
const collected = new Set();
function collect(name) {
  if (collected.has(name) || name.startsWith("node:")) return;
  const dir = path.join(root, "node_modules", name);
  const manifest = path.join(dir, "package.json");
  if (!fs.existsSync(manifest)) return;
  collected.add(name);
  const pkg = JSON.parse(fs.readFileSync(manifest, "utf8"));
  Object.keys(pkg.dependencies || {}).forEach(collect);
}

collect("pdfkit");

let copied = 0;
for (const name of collected) {
  const from = path.join(root, "node_modules", name);
  const to = path.join(standaloneModules, name);
  // 已存在的包（Next 已 trace 或原生模块）不重复复制
  if (fs.existsSync(path.join(to, "package.json"))) continue;
  copyTree(from, to);
  copied += 1;
}

console.log(`pdfkit 依赖同步完成：${collected.size} 个包，新复制 ${copied} 个`);
