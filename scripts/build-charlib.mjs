/* 正式字库构建脚本
   职责：
   1. 读取 scripts/charlib/extra-chars.json（人工字段：五行/显性度/简释/出处/标签/词性/多音标记）
   2. 用权威数据生成基础字段：拼音、声调、声母、韵母、笔画、《通用规范汉字表》分级
   3. 校验：字在规范表内、只收一级/二级字、无重复、标签在引擎词表内
   4. 输出可直接粘贴进 db.js 的 rawChars 行文本

   数据源：pinyin-pro（读音）、cnchar（笔画）、togscc（通用规范汉字表 8105 字分级）
   韵母口径与现有字库保持一致：去掉声母与 y/w，j/q/x 后的 u 还原为 ü，y 系 ü 韵还原。
*/
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const require = createRequire(import.meta.url);
const { pinyin } = require("pinyin-pro");
const cnchar = require("cnchar");
const TABLE = require("togscc/data/characters.min.json");

const HERE = dirname(fileURLToPath(import.meta.url));

/* 多音字在取名语境下的读音，必须人工指定，避免默认读音取错
   选取原则：以字库里该字条目的释义为准，义项对应哪个读音就取哪个 */
const READ_OVERRIDE = {
  朴: "pǔ", 楷: "kǎi", 杉: "shān", 蔚: "wèi", 荷: "hé", 菲: "fēi",
  蔓: "màn", 莘: "shēn", 钥: "yào", 晟: "shèng", 宁: "níng",
  盛: "shèng", 芸: "yún", 都: "dū", 荫: "yīn",
  苹: "píng", 桧: "guì", 柞: "zuò", 椽: "chuán", 纶: "lún", 缪: "móu",
  溱: "zhēn", 澹: "dàn", 泷: "lóng", 泌: "mì", 渑: "miǎn", 滃: "wěng",
  濞: "bì", 汩: "gǔ", 瀑: "pù", 泺: "luò", 炀: "yáng", 殷: "yīn",
  峒: "dòng", 圩: "wéi", 坻: "chí", 厦: "shà", 珲: "hún", 堡: "bǎo",
  阙: "què", 陂: "bēi", 崴: "wēi", 斗: "dǒu", 秤: "chèng", 乐: "lè",
  曲: "qǔ", 度: "dù", 量: "liàng", 磨: "mó", 苕: "tiáo", 莳: "shì",
  菀: "wǎn", 峤: "qiáo", 场: "chǎng", 埔: "pǔ", 台: "tái", 垌: "dòng",
  漯: "luò", 燎: "liáo", 调: "tiáo", 冠: "guān", 槟: "bīng", 樘: "táng",
  桔: "jié", 枸: "gǒu", 载: "zài", 箐: "qìng", 烊: "yáng"
};

/* 引擎认可的意象标签词表，新增字不得自造标签 */
const ALLOWED_TAGS = new Set([
  "草木", "自然", "时间", "日常", "意象", "天体", "水", "气象", "山石",
  "器物", "方位", "玉石", "开阔", "颜色", "动作", "空间", "数量", "虚词", "轻盈"
]);

/**
 * 查询某字在《通用规范汉字表》中的分级：1 一级 / 2 二级 / 3 三级 / 0 表外
 * @param {string} char 单个汉字
 * @returns {number} 分级编号
 */
function standardLevel(char) {
  const index = TABLE.indexOf(char);
  if (index < 0) return 0;
  if (index < 3500) return 1;
  if (index < 6500) return 2;
  return 3;
}

/**
 * 把带声调的拼音音节拆成无调写法与声调
 * 不能依赖 pinyin-pro 二次解析，因为它只认汉字，会把带调拼音串判成零声母
 * @param {string} syllable 形如 pǔ / shèng / yuán 的带调音节
 * @returns {{plain:string,tone:number}} 无调写法与声调（1-4）
 */
function splitTone(syllable) {
  const marks = {
    "ā": ["a", 1], "á": ["a", 2], "ǎ": ["a", 3], "à": ["a", 4],
    "ē": ["e", 1], "é": ["e", 2], "ě": ["e", 3], "è": ["e", 4],
    "ī": ["i", 1], "í": ["i", 2], "ǐ": ["i", 3], "ì": ["i", 4],
    "ō": ["o", 1], "ó": ["o", 2], "ǒ": ["o", 3], "ò": ["o", 4],
    "ū": ["u", 1], "ú": ["u", 2], "ǔ": ["u", 3], "ù": ["u", 4],
    "ǖ": ["ü", 1], "ǘ": ["ü", 2], "ǚ": ["ü", 3], "ǜ": ["ü", 4]
  };
  let plain = "";
  let tone = 0;
  for (const char of syllable) {
    if (marks[char]) {
      plain += marks[char][0];
      tone = marks[char][1];
    } else {
      plain += char;
    }
  }
  return { plain, tone };
}

/**
 * 把带声调读音拆成引擎需要的五个字段
 * @param {string} char 单个汉字
 * @param {string} [readAs] 人工指定的读音（带声调）
 * @returns {{py:string,tone:number,initial:string,final:string,poly:boolean}}
 */
function readFields(char, readAs) {
  const info = pinyin(char, { type: "all" })[0];
  const py = readAs || info.pinyin;
  const { plain, tone } = splitTone(py);
  const INITIALS = ["zh", "ch", "sh", "b", "p", "m", "f", "d", "t", "n", "l", "g", "k", "h", "j", "q", "x", "r", "z", "c", "s", "y", "w"];
  const initial = INITIALS.find((prefix) => plain.startsWith(prefix)) || "";
  let rest = plain.slice(initial.length);
  /* 零声母字（如 安、恩）与现有字库口径一致，initial 取韵母首字母 */
  const initialOut = initial || plain[0];
  /* j/q/x 后的 u 是 ü 的省写，还原为 ü，与现有字库口径一致 */
  if (["j", "q", "x"].includes(initial)) rest = rest.replace(/^u/, "ü");
  /* y 系 ü 韵还原 */
  if (initial === "y") {
    const map = { yu: "ü", yue: "üe", yuan: "üan", yun: "ün" };
    if (map[plain]) rest = map[plain];
  }
  return {
    py,
    tone,
    initial: initialOut,
    final: rest,
    poly: pinyin(char, { multiple: true })[0].length > 1
  };
}

/**
 * 生成一条 rawChars 的 JS 字面量文本
 * @param {object} item 人工字段
 * @returns {string} 形如 ["桐","tóng",2,...] 的一行
 */
function toRawLine(item) {
  const read = readFields(item.c, READ_OVERRIDE[item.c]);
  /* cnchar 缺数据的字由条目里的 stroke 兜底（数值取自 Unihan kTotalStrokes） */
  const strokes = cnchar.stroke(item.c) || item.stroke;
  const level = standardLevel(item.c);
  const poly = item.poly ? 1 : 0;
  const fields = [
    JSON.stringify(item.c), JSON.stringify(read.py), read.tone,
    JSON.stringify(read.initial), JSON.stringify(read.final),
    strokes, level, JSON.stringify(item.el), item.prom,
    JSON.stringify(item.meaning), JSON.stringify(item.source || ""),
    JSON.stringify((item.tags || []).join(",")), JSON.stringify(item.role),
    JSON.stringify(item.flag || ""), poly
  ];
  return `  [${fields.join(",")}],`;
}

const items = JSON.parse(readFileSync(resolve(HERE, "charlib/extra-chars.json"), "utf8"));
const errors = [];
const warnings = [];
const seen = new Set();

items.forEach((item, index) => {
  const label = `${index + 1}.${item.c || "?"}`;
  ["c", "el", "prom", "meaning", "tags", "role"].forEach((key) => {
    if (!item[key] || (Array.isArray(item[key]) && !item[key].length)) errors.push(`${label} 缺少字段 ${key}`);
  });
  if (seen.has(item.c)) errors.push(`${label} 字重复`);
  seen.add(item.c);
  if (!["木", "火", "土", "金", "水"].includes(item.el)) errors.push(`${label} 五行非法：${item.el}`);
  if (typeof item.prom !== "number" || item.prom < 0 || item.prom > 100) errors.push(`${label} 显性度非法`);
  if (!["noun", "verb", "adj", "func"].includes(item.role)) errors.push(`${label} 词性非法：${item.role}`);
  (item.tags || []).forEach((tag) => {
    if (!ALLOWED_TAGS.has(tag)) errors.push(`${label} 标签不在词表内：${tag}`);
  });
  const level = standardLevel(item.c);
  if (level === 0) errors.push(`${label} 不在《通用规范汉字表》内`);
  if (level === 3) errors.push(`${label} 属于三级字，按硬约束不得进入字库`);
  if (level === 2) warnings.push(`${label} 为二级字，界面上需提示书写与录入成本`);
  const fields = readFields(item.c, READ_OVERRIDE[item.c]);
  if (![1, 2, 3, 4].includes(fields.tone)) errors.push(`${label} 声调解析失败：${fields.py}`);
  if (!fields.final) errors.push(`${label} 韵母解析为空：${fields.py}`);
  if (!(cnchar.stroke(item.c) || item.stroke)) errors.push(`${label} 笔画解析失败`);
});

if (!items.length) errors.push("新增字表为空");

if (errors.length) {
  console.error("字库构建失败：");
  errors.forEach((e) => console.error("  " + e));
  process.exit(1);
}

const lines = items.map(toRawLine);
writeFileSync(resolve(HERE, "charlib/extra-chars.generated.txt"), lines.join("\n") + "\n", "utf8");

const byLevel = { 1: 0, 2: 0 };
const byElement = {};
const polyCount = items.filter((i) => i.poly).length;
items.forEach((item) => {
  byLevel[standardLevel(item.c)] += 1;
  byElement[item.el] = (byElement[item.el] || 0) + 1;
});

console.log("新增字生成完成");
console.log(`  字数：${items.length}（一级 ${byLevel[1]} / 二级 ${byLevel[2]}）`);
console.log(`  五行：${JSON.stringify(byElement)}`);
console.log(`  多音标记：${polyCount}`);
console.log(`  带出处：${items.filter((i) => i.source).length}`);
console.log(`  输出：scripts/charlib/extra-chars.generated.txt`);
warnings.forEach((w) => console.warn("[提示] " + w));
