/* ==========================================================
   农历换算：公历 → 农历（1900-01-31 ~ 2100-12-31）
   数据来源：通行的 1900–2100 年农历压缩表，每位记录大小月与闰月
   仅用于界面展示农历日期，不参与排盘计算
   ========================================================== */

/* 每年一个 17 位压缩整数：
   低 4 位为闰月月份（0 表示无闰月），0x10000 位表示闰月是否 30 天，
   其余 12 位从高到低表示正月至十二月是否为大月（30 天） */
const LUNAR_INFO: number[] = [
  0x04bd8, 0x04ae0, 0x0a570, 0x054d5, 0x0d260, 0x0d950, 0x16554, 0x056a0, 0x09ad0, 0x055d2,
  0x04ae0, 0x0a5b6, 0x0a4d0, 0x0d250, 0x1d255, 0x0b540, 0x0d6a0, 0x0ada2, 0x095b0, 0x14977,
  0x04970, 0x0a4b0, 0x0b4b5, 0x06a50, 0x06d40, 0x1ab54, 0x02b60, 0x09570, 0x052f2, 0x04970,
  0x06566, 0x0d4a0, 0x0ea50, 0x06e95, 0x05ad0, 0x02b60, 0x186e3, 0x092e0, 0x1c8d7, 0x0c950,
  0x0d4a0, 0x1d8a6, 0x0b550, 0x056a0, 0x1a5b4, 0x025d0, 0x092d0, 0x0d2b2, 0x0a950, 0x0b557,
  0x06ca0, 0x0b550, 0x15355, 0x04da0, 0x0a5b0, 0x14573, 0x052b0, 0x0a9a8, 0x0e950, 0x06aa0,
  0x0aea6, 0x0ab50, 0x04b60, 0x0aae4, 0x0a570, 0x05260, 0x0f263, 0x0d950, 0x05b57, 0x056a0,
  0x096d0, 0x04dd5, 0x04ad0, 0x0a4d0, 0x0d4d4, 0x0d250, 0x0d558, 0x0b540, 0x0b6a0, 0x195a6,
  0x095b0, 0x049b0, 0x0a974, 0x0a4b0, 0x0b27a, 0x06a50, 0x06d40, 0x0af46, 0x0ab60, 0x09570,
  0x04af5, 0x04970, 0x064b0, 0x074a3, 0x0ea50, 0x06b58, 0x05ac0, 0x0ab60, 0x096d5, 0x092e0,
  0x0c960, 0x0d954, 0x0d4a0, 0x0da50, 0x07552, 0x056a0, 0x0abb7, 0x025d0, 0x092d0, 0x0cab5,
  0x0a950, 0x0b4a0, 0x0baa4, 0x0ad50, 0x055d9, 0x04ba0, 0x0a5b0, 0x15176, 0x052b0, 0x0a930,
  0x07954, 0x06aa0, 0x0ad50, 0x05b52, 0x04b60, 0x0a6e6, 0x0a4e0, 0x0d260, 0x0ea65, 0x0d530,
  0x05aa0, 0x076a3, 0x096d0, 0x04afb, 0x04ad0, 0x0a4d0, 0x1d0b6, 0x0d250, 0x0d520, 0x0dd45,
  0x0b5a0, 0x056d0, 0x055b2, 0x049b0, 0x0a577, 0x0a4b0, 0x0aa50, 0x1b255, 0x06d20, 0x0ada0,
  0x14b63, 0x09370, 0x049f8, 0x04970, 0x064b0, 0x168a6, 0x0ea50, 0x06b20, 0x1a6c4, 0x0aae0,
  0x0a2e0, 0x0d2e3, 0x0c960, 0x0d557, 0x0d4a0, 0x0da50, 0x05d55, 0x056a0, 0x0a6d0, 0x055d4,
  0x052d0, 0x0a9b8, 0x0a950, 0x0b4a0, 0x0b6a6, 0x0ad50, 0x055a0, 0x0aba4, 0x0a5b0, 0x052b0,
  0x0b273, 0x06930, 0x07337, 0x06aa0, 0x0ad50, 0x14b55, 0x04b60, 0x0a570, 0x054e4, 0x0d160,
  0x0e968, 0x0d520, 0x0daa0, 0x16aa6, 0x056d0, 0x04ae0, 0x0a9d4, 0x0a2d0, 0x0d150, 0x0f252,
  0x0d520
];

const MONTH_NAMES = ["正", "二", "三", "四", "五", "六", "七", "八", "九", "十", "冬", "腊"];
const GAN = ["甲", "乙", "丙", "丁", "戊", "己", "庚", "辛", "壬", "癸"];
const ZHI = ["子", "丑", "寅", "卯", "辰", "巳", "午", "未", "申", "酉", "戌", "亥"];

export interface LunarDate {
  /* 农历年（干支纪年所用的年份，与公历年可能相差 1） */
  year: number;
  month: number;
  day: number;
  isLeap: boolean;
  /* 丙午、丁未这类干支年名 */
  yearGanZhi: string;
  /* 六月、闰六月 */
  monthLabel: string;
  /* 初五、廿三 */
  dayLabel: string;
  /* 丁未年六月初五 */
  text: string;
}

/* 农历某年的闰月月份，0 表示无闰月 */
function leapMonth(year: number): number {
  return LUNAR_INFO[year - 1900] & 0xf;
}

/* 农历某年闰月的天数 */
function leapDays(year: number): number {
  if (!leapMonth(year)) return 0;
  return LUNAR_INFO[year - 1900] & 0x10000 ? 30 : 29;
}

/* 农历某年某月（非闰月）的天数 */
function monthDays(year: number, month: number): number {
  return LUNAR_INFO[year - 1900] & (0x10000 >> month) ? 30 : 29;
}

/* 农历某年全年天数 */
function yearDays(year: number): number {
  let sum = 348; // 12 个月按 29 天计
  for (let bit = 0x8000; bit > 0x8; bit >>= 1) {
    if (LUNAR_INFO[year - 1900] & bit) sum += 1;
  }
  return sum + leapDays(year);
}

/* 农历日名称：1 → 初一，11 → 十一，21 → 廿一，30 → 三十 */
function dayName(day: number): string {
  const digits = ["一", "二", "三", "四", "五", "六", "七", "八", "九", "十"];
  if (day <= 10) return "初" + digits[day - 1];
  if (day < 20) return "十" + digits[day - 11];
  if (day === 20) return "二十";
  if (day < 30) return "廿" + digits[day - 21];
  return "三十";
}

/* 公历日期字符串转 UTC 毫秒，避免本地时区与夏令时干扰天数差 */
function utcMillis(year: number, month: number, day: number): number {
  return Date.UTC(year, month - 1, day);
}

/* 公历 YYYY-MM-DD 转农历；格式不合法或超出表范围时返回 null */
export function solarToLunar(dateStr: string): LunarDate | null {
  const matched = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr || "");
  if (!matched) return null;
  const year = Number(matched[1]);
  const month = Number(matched[2]);
  const day = Number(matched[3]);
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;

  const probe = new Date(utcMillis(year, month, day));
  if (probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) return null;

  /* 1900-01-31 为农历 1900 年正月初一，以此为基准算天数偏移 */
  const offset = Math.floor((probe.getTime() - utcMillis(1900, 1, 31)) / 86400000);
  if (offset < 0) return null;

  let lunarYear = 1900;
  let rest = offset;
  while (lunarYear <= 2100 && rest >= yearDays(lunarYear)) {
    rest -= yearDays(lunarYear);
    lunarYear += 1;
  }
  if (lunarYear > 2100) return null;

  let lunarMonth = 1;
  let isLeap = false;
  let lunarDay = rest + 1;
  while (true) {
    const days = isLeap ? leapDays(lunarYear) : monthDays(lunarYear, lunarMonth);
    if (lunarDay <= days) break;
    lunarDay -= days;
    /* 闰月紧跟在同号月之后，不占用新的月份序号 */
    if (!isLeap && leapMonth(lunarYear) === lunarMonth) {
      isLeap = true;
    } else {
      isLeap = false;
      lunarMonth += 1;
    }
  }

  const ganZhi = GAN[(lunarYear - 4) % 10] + ZHI[(lunarYear - 4) % 12];
  const monthLabel = (isLeap ? "闰" : "") + MONTH_NAMES[lunarMonth - 1] + "月";
  const dayLabel = dayName(lunarDay);

  return {
    year: lunarYear,
    month: lunarMonth,
    day: lunarDay,
    isLeap,
    yearGanZhi: ganZhi,
    monthLabel,
    dayLabel,
    text: ganZhi + "年" + monthLabel + dayLabel
  };
}

/* 日历格子里的农历小字：初一显示月份名，其余显示日名 */
export function lunarCellLabel(lunar: LunarDate | null): string {
  if (!lunar) return "";
  return lunar.day === 1 ? lunar.monthLabel : lunar.dayLabel;
}
