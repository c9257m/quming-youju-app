/* 词条扩充校验脚本
   职责：校验人工词条只使用字库内的字、模板合法、不与既有词条重复，
   并输出可直接追加进 DB.combos 的 JS 行文本。
*/
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { DB } from "../src/lib/engine/db.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const EXTRA = JSON.parse(readFileSync(resolve(HERE, "charlib/extra-combos.json"), "utf8"));
const TEMPLATES = new Set(["verb", "pair", "func"]);
/* 既有词条只算基础段：扩充段由本脚本整体重写，若把它也算进「已有」，扩充表会与自己冲突 */
const dbText = readFileSync(resolve(HERE, "../src/lib/engine/db.js"), "utf8");
const combosBlock = dbText.slice(dbText.indexOf("DB.combos = ["), dbText.indexOf("DB.surnameIdioms"));
const basePart = combosBlock.slice(0, combosBlock.indexOf("正式词条扩充"));
const existing = new Set([...basePart.matchAll(/^\s*\["([^"]+)"/gm)].map((m) => m[1]));
const errors = [];
const seen = new Set();

EXTRA.forEach((row, index) => {
  const label = `${index + 1}.${row[0] || "?"}`;
  const [name, template, meaning, source, prom] = row;
  if (!name || [...name].length !== 2) errors.push(`${label} 名字必须是两个字`);
  if (!TEMPLATES.has(template)) errors.push(`${label} 模板非法：${template}`);
  if (!meaning) errors.push(`${label} 缺少释义`);
  if (typeof prom !== "number" || prom < 0 || prom > 100) errors.push(`${label} 显性度非法`);
  [...name].forEach((char) => {
    if (!DB.charMap[char]) errors.push(`${label} 字库缺字：${char}`);
  });
  if (existing.has(name)) errors.push(`${label} 与既有词条重复`);
  if (seen.has(name)) errors.push(`${label} 在扩充表内重复`);
  seen.add(name);
});

if (errors.length) {
  console.error("词条校验失败：");
  errors.forEach((e) => console.error("  " + e));
  process.exit(1);
}

const lines = EXTRA.map(([name, template, meaning, source, prom]) =>
  `  [${JSON.stringify(name)},${JSON.stringify(template)},${JSON.stringify(meaning)},${JSON.stringify(source || "")},${prom}],`
);
writeFileSync(resolve(HERE, "charlib/extra-combos.generated.txt"), lines.join("\n") + "\n", "utf8");

const usedChars = new Set(EXTRA.flatMap((row) => [...row[0]]));
const byTemplate = {};
EXTRA.forEach((row) => { byTemplate[row[1]] = (byTemplate[row[1]] || 0) + 1; });
const withSource = EXTRA.filter((row) => row[3]).length;

console.log("词条扩充校验通过");
console.log(`  新增：${EXTRA.length} 条（合计 ${DB.combos.length + EXTRA.length} 条）`);
console.log(`  模板：${JSON.stringify(byTemplate)}`);
console.log(`  覆盖字数：${usedChars.size}`);
console.log(`  带出处：${withSource}`);
console.log("  输出：scripts/charlib/extra-combos.generated.txt");
