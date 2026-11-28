/* 字库自检：上线前替换正式字库时，先跑 npm run check:charlib。
   校验目标：
   1. 每个字条目字段完整，拼音、声调、笔画、五行、显性度可用
   2. 组名词条（DB.combos）与姓氏入景词条（DB.surnameIdioms）引用的字都在字库内
   3. 方向卡示例字都在字库内
   4. 字库无重复条目、姓氏库覆盖所有入景词条引用的姓氏
   任一项不通过则以非零码退出，避免带病上线。 */
import { DB } from "../src/lib/engine/db.js";

const errors = [];
const warnings = [];
const REQUIRE_FIELDS = ["c", "py", "tone", "initial", "final", "strokes", "level", "el", "prom", "meaning"];

/* 1. 字条目完整性 */
const seen = new Set();
DB.chars.forEach((char, index) => {
  if (seen.has(char.c)) errors.push(`字库重复条目：${char.c}（第 ${index + 1} 条）`);
  seen.add(char.c);
  REQUIRE_FIELDS.forEach((field) => {
    const value = char[field];
    if (value === undefined || value === null || value === "") {
      errors.push(`字「${char.c}」缺少字段 ${field}`);
    }
  });
  if (typeof char.tone !== "number" || char.tone < 1 || char.tone > 4) {
    errors.push(`字「${char.c}」声调非法：${char.tone}`);
  }
  if (typeof char.strokes !== "number" || char.strokes <= 0) {
    errors.push(`字「${char.c}」笔画非法：${char.strokes}`);
  }
  if (![1, 2, 3].includes(char.level)) {
    errors.push(`字「${char.c}」规范等级非法：${char.level}`);
  }
  if (!Array.isArray(char.tags) || !char.tags.length) {
    errors.push(`字「${char.c}」缺少意象标签`);
  }
});

/* 2. 组名词条引用完整性 */
DB.combos.forEach((combo) => {
  const [name] = combo;
  if (!name || name.length < 2) {
    errors.push(`组名词条非法：${JSON.stringify(combo)}`);
    return;
  }
  name.split("").forEach((char) => {
    if (!DB.charMap[char]) errors.push(`组名词条「${name}」引用了字库缺失的字「${char}」`);
  });
});

/* 3. 姓氏入景词条：姓氏与给定名都要能查到 */
DB.surnameIdioms.forEach(([surname, given]) => {
  if (!DB.surnameMap[surname]) errors.push(`姓氏入景词条引用了姓氏库缺失的姓「${surname}」`);
  (given || "").split("").forEach((char) => {
    if (!DB.charMap[char]) errors.push(`姓氏入景词条「${surname}${given}」引用了字库缺失的字「${char}」`);
  });
});

/* 4. 方向卡示例字 */
Object.keys(DB.directionFamilies).forEach((key) => {
  const family = DB.directionFamilies[key];
  (family.sample || []).forEach((char) => {
    if (!DB.charMap[char]) errors.push(`方向卡「${family.label || key}」示例字「${char}」不在字库内`);
  });
});

/* 统计信息：替换正式字库后可直接对比规模变化 */
const byLevel = { 1: 0, 2: 0, 3: 0 };
DB.chars.forEach((char) => {
  if (byLevel[char.level] !== undefined) byLevel[char.level] += 1;
  if (char.level === 3) errors.push(`字「${char.c}」属于三级字，按硬约束不得进入字库`);
});
if (DB.chars.length < 380) {
  warnings.push(`当前字库仅 ${DB.chars.length} 字，未达正式字库门槛（380 字）`);
}

console.log("字库自检");
console.log(`  字库版本：${DB.versions.charlib || DB.versions.charLib || "—"}`);
console.log(`  字数：${DB.chars.length}（一级 ${byLevel[1]} / 二级 ${byLevel[2]} / 三级 ${byLevel[3]}）`);
console.log(`  姓氏：${DB.surnames.length}`);
console.log(`  组名词条：${DB.combos.length}，姓氏入景词条：${DB.surnameIdioms.length}`);

warnings.forEach((warning) => console.warn(`[警告] ${warning}`));
errors.forEach((error) => console.error(`[错误] ${error}`));

if (errors.length) {
  console.error(`\n字库自检失败：${errors.length} 个问题`);
  process.exit(1);
}
console.log("\n字库自检通过");
