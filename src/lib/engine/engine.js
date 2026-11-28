/* ==========================================================
   engine.js · 确定性规则引擎
   排盘 / 五行 / 三派取用 / 字池 / 平仄 / 硬校验 / 组名 / 盲评 / 报告依据
   所有结果都可由同样输入复现；不含任何模型调用。
   ========================================================== */
import { DB } from "./db.js";
import {
  ELEMENTS,
  EL_COLOR,
  promBand,
  redlineFilter,
  solarCorrection,
  suggestTones,
  templateName
} from "./display.js";

export const Engine = (function () {

  const STEMS = ["甲","乙","丙","丁","戊","己","庚","辛","壬","癸"];
  const BRANCHES = ["子","丑","寅","卯","辰","巳","午","未","申","酉","戌","亥"];
  const STEM_EL = { 甲:"木",乙:"木",丙:"火",丁:"火",戊:"土",己:"土",庚:"金",辛:"金",壬:"水",癸:"水" };
  const BRANCH_EL = { 子:"水",丑:"土",寅:"木",卯:"木",辰:"土",巳:"火",午:"火",未:"土",申:"金",酉:"金",戌:"土",亥:"水" };
  const GENERATES = { 木:"火", 火:"土", 土:"金", 金:"水", 水:"木" };
  const CONTROLS = { 木:"土", 土:"水", 水:"火", 火:"金", 金:"木" };
  const LOUD_FINALS = ["a","o","e","ai","ao","an","ang","ia","ua","uan","uang","ian","iang","iao","ong","iong","ei","ui"];

  /* 补齐两位数 */
  function pad(n) { return String(n).padStart(2, "0"); }

  /* 计算儒略日数（JDN），用于日柱推算 */
  function jdn(y, m, d) {
    const a = Math.floor((14 - m) / 12);
    const y2 = y + 4800 - a;
    const m2 = m + 12 * a - 2;
    return d + Math.floor((153 * m2 + 2) / 5) + 365 * y2 +
      Math.floor(y2 / 4) - Math.floor(y2 / 100) + Math.floor(y2 / 400) - 32045;
  }

  /* 由公历年份与日期判断节气月序：0=寅月 … 11=丑月（近似节气日期） */
  function solarMonthOrder(month, day) {
    if (month === 1) return day >= 6 ? 11 : 10;
    if (month === 2) return day >= 4 ? 0 : 11;
    const starts = { 3:6, 4:5, 5:6, 6:6, 7:7, 8:8, 9:8, 10:8, 11:7, 12:7 };
    const orders = { 3:1, 4:2, 5:3, 6:4, 7:5, 8:6, 9:7, 10:8, 11:9, 12:10 };
    if (day >= starts[month]) return orders[month];
    return orders[month] === 1 ? 0 : orders[month] - 1;
  }

  /* 由小时求时支序：23 点与 0 点都归子时 */
  function hourBranchIndex(hour) {
    if (hour === 23 || hour === 0) return 0;
    return Math.floor((hour + 1) / 2) % 12;
  }

  /* 计算四柱干支；传入公历日期时间与可选经度校正分钟 */
  function pillarsFor(y, m, d, hour, minute) {
    const total = hour * 60 + minute;
    let date = new Date(Date.UTC(y, m - 1, d));
    if (total < 0) date = new Date(Date.UTC(y, m - 1, d - 1));
    if (total >= 1440) date = new Date(Date.UTC(y, m - 1, d + 1));
    const yy = date.getUTCFullYear(), mm = date.getUTCMonth() + 1, dd = date.getUTCDate();
    const hh = ((total % 1440) + 1440) % 1440 / 60;

    // 年柱：以立春（约 2 月 4 日）为界
    let yearForPillar = yy;
    if (mm < 2 || (mm === 2 && dd < 4)) yearForPillar = yy - 1;
    const yearIdx = ((yearForPillar - 4) % 60 + 60) % 60;
    const yearStem = yearIdx % 10;
    const yearBranch = yearIdx % 12;

    // 月柱：以节气为界，月干由年干推得（甲己之年丙作首）
    const order = solarMonthOrder(mm, dd);
    const monthBranch = (2 + order) % 12;
    const monthStem = (yearStem * 2 + 2 + order) % 10;

    // 日柱：儒略日偏移法，己知锚点 2000-01-01 为戊午日
    const dayIdx = (jdn(yy, mm, dd) + 49) % 60;
    const dayStem = dayIdx % 10;
    const dayBranch = dayIdx % 12;

    // 时柱：由日干与时辰推时干（甲己还加甲）
    const hBranchIdx = hourBranchIndex(Math.floor(hh));
    const hourStem = (dayStem * 2 + hBranchIdx) % 10;

    return {
      year: STEMS[yearStem] + BRANCHES[yearBranch],
      month: STEMS[monthStem] + BRANCHES[monthBranch],
      day: STEMS[dayStem] + BRANCHES[dayBranch],
      hour: STEMS[hourStem] + BRANCHES[hBranchIdx],
      yearStem: yearStem, monthBranch: monthBranch, dayStem: dayStem, hourBranch: hBranchIdx,
      dateLabel: yy + "-" + pad(mm) + "-" + pad(dd),
      timeLabel: pad(Math.floor(hh)) + ":" + pad(minute < 0 ? 0 : minute)
    };
  }

  /* 统计八字五行分布（天干本气 + 地支本气） */
  function wuxingCount(pillars) {
    const count = { 木:0, 火:0, 土:0, 金:0, 水:0 };
    [pillars.year, pillars.month, pillars.day, pillars.hour].forEach(function (p) {
      count[STEM_EL[p[0]]] += 1;
      count[BRANCH_EL[p[1]]] += 1;
    });
    return count;
  }

  /* 判断日主强弱，并给出「得令 / 得地 / 得生」三条依据 */
  function strengthOf(pillars, count) {
    const dayEl = STEM_EL[STEMS[pillars.dayStem]];
    const monthEl = BRANCH_EL[BRANCHES[pillars.monthBranch]];
    const resourceEl = Object.keys(GENERATES).find(function (k) { return GENERATES[k] === dayEl; });
    const deLing = monthEl === dayEl || monthEl === resourceEl;

    // 地支中与日主同类的数量
    const branchChars = [pillars.year[1], pillars.month[1], pillars.day[1], pillars.hour[1]];
    const deDi = branchChars.filter(function (b) { return BRANCH_EL[b] === dayEl; }).length >= 1;

    // 生扶日主的五行总量（含同我）
    const deSheng = (count[dayEl] || 0) + (count[resourceEl] || 0) >= 4;

    let score = 0;
    if (deLing) score += 2;
    if (deDi) score += 1;
    if (deSheng) score += 1;
    const label = score >= 3 ? "偏强" : (score <= 1 ? "偏弱" : "中和");

    return {
      dayEl: dayEl, resourceEl: resourceEl, monthEl: monthEl,
      label: label, score: score,
      basis: [
        "得令：" + (deLing ? "是" : "否") + "（月令为" + monthEl + "）",
        "得地：" + (deDi ? "是" : "否") + "（地支同类 " + branchChars.filter(function (b) { return BRANCH_EL[b] === dayEl; }).length + " 个）",
        "得生：" + (deSheng ? "是" : "否") + "（同我与生我合计 " + ((count[dayEl] || 0) + (count[resourceEl] || 0)) + "）"
      ]
    };
  }

  /* 三派取用：扶抑 / 调候 / 格局，各自给出取用五行与一句理由 */
  function schoolsOf(pillars, strength) {
    const dayEl = strength.dayEl;
    const resourceEl = strength.resourceEl;
    // 克我者
    const controlsMe = Object.keys(CONTROLS).find(function (k) { return CONTROLS[k] === dayEl; });

    let fuyi;
    if (strength.label === "偏弱") {
      fuyi = [resourceEl, dayEl];
    } else if (strength.label === "偏强") {
      fuyi = [controlsMe, GENERATES[dayEl]];
    } else {
      fuyi = [CONTROLS[dayEl], resourceEl];
    }

    const season = Math.floor(pillars.monthBranch / 3); // 0 春 1 夏 2 秋 3 冬（按地支序）
    const tiaohouMap = [["火","木"], ["水","金"], ["水","土"], ["火","木"]];
    const seasonName = ["春","夏","秋","冬"][season];
    const tiaohou = tiaohouMap[season];

    const gejuEl = BRANCH_EL[BRANCHES[pillars.monthBranch]];
    const geju = [gejuEl];

    const schools = [
      {
        id:"fuyi", name:"扶抑",
        elements: fuyi,
        reason: "日主" + dayEl + "在月令" + strength.monthEl + "下判定为" + strength.label +
          "，" + (strength.label === "偏弱" ? "宜先扶助，取生我之" + resourceEl + "与同我之" + dayEl : "宜先疏导，取制约日主的" + controlsMe + "与我生之" + GENERATES[dayEl]) + "。"
      },
      {
        id:"tiaohou", name:"调候",
        elements: tiaohou,
        reason: "生于" + seasonName + "季（月支" + BRANCHES[pillars.monthBranch] + "），先论寒暖燥湿，取" + tiaohou[0] + "为先、" + tiaohou[1] + "为辅。"
      },
      {
        id:"geju", name:"格局",
        elements: geju,
        reason: "月令本气为" + gejuEl + "，以" + gejuEl + "为格，用神随格，取" + gejuEl + "。"
      }
    ];

    // 三派主取是否一致
    const primaries = schools.map(function (s) { return s.elements[0]; });
    const consensus = primaries.every(function (el) { return el === primaries[0]; });
    schools.forEach(function (s) {
      s.verdict = consensus ? "一致" : "分歧";
    });

    return { list: schools, consensus: consensus };
  }

  /* 重名等级：四级表达，判定只依赖清单与字频，不输出百分比
     - L1      全国重名榜整名（含姓氏），如「张伟」
     - L1Given 近五年官方榜单榜首的“名”，如「瑞泽」「锦程」
     - L2      当前高撞名用字；给定名两个都用 L2 字即判极高
  */
  function dupLevel(fullName, givenChars) {
    const names = givenChars.map(function (c) { return c.c; });
    const given = names.join("");
    const l1 = DB.blacklist.L1 || [];
    const l1Given = DB.blacklist.L1Given || [];
    const l2 = DB.blacklist.L2 || [];
    const common = DB.commonChars || [];
    if (l1.indexOf(fullName) >= 0) {
      return { level:"极高", basis:"命中全国重名榜整名" };
    }
    if (given && l1Given.indexOf(given) >= 0) {
      /* 回溯源数据，把“哪一年、哪个地区的官方榜首”写进依据 */
      const hits = DB.researchDerived && DB.researchDerived.givenHits
        ? DB.researchDerived.givenHits[given] : null;
      const latest = hits && hits.length ? hits[hits.length - 1] : null;
      return {
        level:"极高",
        basis: latest
          ? "该名为 " + latest.year + " 年" + latest.area + "官方榜单榜首"
          : "该名为近五年多地官方榜单榜首"
      };
    }
    const hitL2 = names.filter(function (c) { return l2.indexOf(c) >= 0; });
    if (names.length && hitL2.length === names.length) {
      return { level:"极高", basis:"用字全部在当前高撞名字清单内" };
    }
    const hitCommon = names.filter(function (c) { return l2.indexOf(c) < 0 && common.indexOf(c) >= 0; });
    if (hitL2.length + hitCommon.length > 0) {
      return { level:"高", basis:"含 " + (hitL2.length + hitCommon.length) + " 个高频用字" };
    }
    const avgProm = givenChars.length ? givenChars.reduce(function (s, ch) {
      return s + (ch.prom || 0);
    }, 0) / givenChars.length : 0;
    if (avgProm >= 55) return { level:"中", basis:"用字意象常见度偏高" };
    return { level:"低", basis:"不在高频整名与高频字清单内" };
  }

  /* 取用方向卡：把三派结论聚合成人话方向
     - 第一层只给一句话与票型，方向卡只给词、示例字与后果
     - 流派名与依据留在第三层折叠区
  */
  function buildDirections(schools, toneOrId) {
    const tone = toneOrId ? normalizeTone(toneOrId) : null;
    const toneTags = tone ? tone.tags : [];
    const primaries = schools.map(function (s) { return s.elements[0]; });
    const isConsensus = primaries.every(function (p) { return p === primaries[0]; });

    // 票型按各派首要取用统计，辅行合并展示，例如「1 派取金水」
    const byPrimary = {};
    const order = [];
    schools.forEach(function (s) {
      const p = s.elements[0];
      if (!byPrimary[p]) { byPrimary[p] = { n:0, elements:[] }; order.push(p); }
      byPrimary[p].n += 1;
      s.elements.forEach(function (e) {
        if (byPrimary[p].elements.indexOf(e) < 0) byPrimary[p].elements.push(e);
      });
    });
    let voteSummary = order.map(function (p) {
      return byPrimary[p].n + " 派取" + byPrimary[p].elements.join("");
    }).join("，");

    if (isConsensus) {
      return {
        consensus: true,
        voteSummary: voteSummary,
        summary: "三种算法结论一致：取" + primaries[0],
        list: [],
        note: "",
        defaultId: null
      };
    }

    // 按人话方向归并：金、水同属「清冷」，避免用户面对五个近似方向
    const groups = [];
    schools.forEach(function (s) {
      const fam = DB.directionFamilies[s.elements[0]] || DB.directionFamilies[primaries[0]];
      let g = groups.find(function (x) { return x.key === fam.key; });
      if (!g) {
        g = { key: fam.key, label: fam.label, why: fam.why, tags: fam.tags, elements: [], schoolIds: [], votes: 0, fixedSample: fam.sample || [] };
        groups.push(g);
      }
      g.votes += 1;
      g.schoolIds.push(s.id);
      s.elements.forEach(function (e) { if (g.elements.indexOf(e) < 0) g.elements.push(e); });
    });

    /* 票型按人话方向合并：金派与水派支持同一方向时，合并为「2 派取金水」 */
    voteSummary = groups.map(function (g) {
      return g.votes + " 派取" + g.elements.join("");
    }).join("，");

    /* 示例字：PRD 指定词表优先；不足 5 个时，再按「方向 tag → 定调 tag → 显性度 → 笔画」动态补足 */
    groups.forEach(function (g) {
      // 固定示例字只取字库中存在且未被拦截的字，避免展示不存在的字
      const picked = (g.fixedSample || []).filter(function (c) {
        const ch = DB.charMap[c];
        return !!(ch && !ch.flag);
      }).slice(0, 5);

      if (picked.length < 5) {
        const pool = Object.keys(DB.charMap).map(function (k) { return DB.charMap[k]; })
          .filter(function (ch) { return !ch.flag && g.elements.indexOf(ch.el) >= 0 && picked.indexOf(ch.c) < 0; });
        pool.sort(function (a, b) {
          const fa = a.tags.filter(function (t) { return g.tags.indexOf(t) >= 0; }).length;
          const fb = b.tags.filter(function (t) { return g.tags.indexOf(t) >= 0; }).length;
          const ta = a.tags.filter(function (t) { return toneTags.indexOf(t) >= 0; }).length;
          const tb = b.tags.filter(function (t) { return toneTags.indexOf(t) >= 0; }).length;
          return fb - fa || tb - ta || a.prom - b.prom || a.strokes - b.strokes;
        });
        pool.forEach(function (ch) {
          if (picked.length < 5) picked.push(ch.c);
        });
      }

      g.sample = picked;
      g.toneMatch = g.tags.filter(function (t) { return toneTags.indexOf(t) >= 0; }).length;
    });

    // 票数优先；同票时按当前定调的匹配度择一（对应 1:1:1 的处理）
    groups.sort(function (a, b) { return b.votes - a.votes || b.toneMatch - a.toneMatch; });
    const list = groups.slice(0, 2).map(function (g, i) {
      return {
        id: "dir" + (i + 1),
        letter: String.fromCharCode(65 + i),
        label: g.label,
        why: g.why,
        elements: g.elements,
        sample: g.sample,
        schoolIds: g.schoolIds,
        votes: g.votes,
        toneMatch: g.toneMatch,
        voteText: g.votes + " / " + schools.length + " 支持"
      };
    });

    return {
      consensus: false,
      voteSummary: voteSummary,
      summary: list.length === 1
        ? "两种取法并存，但都落在同一个方向，已为你合并展示。"
        : "两种取法并存，已为你默认选择方向 " + list[0].letter + "，可直接继续。",
      list: list,
      defaultId: list[0] ? list[0].id : null,
      note: groups.length > 2 ? "三个方向差异较大，建议看到名字后都对比一下。" : ""
    };
  }

  /* 组装排盘快照：输入原文、校正、四柱、五行、强弱、三派、精度说明 */
  function buildSnapshot(intake) {
    const surname = DB.surnameMap[intake.surname] || {
      c: intake.surname, py: "", tone: 0, initial: "", final: "", strokes: 0
    };
    /* 真太阳时 = 经度时差 + 均时差；均时差需要出生日期，按 intake 里的日期与时间计算 */
    const correction = solarCorrection(intake.city, intake.lon, intake.noCorrect, intake);
    const parts = (intake.date || "2026-03-08").split("-").map(Number);
    const y = parts[0], m = parts[1], d = parts[2];

    let baseHour = 12, baseMinute = 0;
    if (intake.precision === "A" && intake.time) {
      const t = intake.time.split(":").map(Number);
      baseHour = t[0]; baseMinute = t[1];
    } else if (intake.precision === "B") {
      const br = DB.hours.find(function (h) { return h.name === intake.hourBranch || h.branch === intake.hourBranch; });
      const idx = br ? DB.hours.indexOf(br) : 6;
      baseHour = DB.hours[idx].start === 23 ? 23 : DB.hours[idx].start + 1;
      baseMinute = 0;
    } else {
      baseHour = 12; baseMinute = 0;
    }

    const correctedTotal = baseHour * 60 + baseMinute + correction.minutes;
    const correctedHour = Math.floor(((correctedTotal % 1440) + 1440) % 1440 / 60);
    const correctedMinute = ((correctedTotal % 60) + 60) % 60;

    const primary = pillarsFor(y, m, d, correctedHour, correctedMinute);
    const before = pillarsFor(y, m, d, baseHour, baseMinute);

    const count = wuxingCount(primary);
    const strength = strengthOf(primary, count);
    const schools = schoolsOf(primary, strength);

    const notes = [];
    notes.push("月柱以节气交接为界，不按农历月初。");
    /* 明细拆成经度时差与均时差两项，避免把 25 分钟全部归因到经度 */
    notes.push("时柱采用出生地真太阳时校正：" + (correction.skipped
      ? "本次未校正。"
      : "经度时差 " + (correction.lonMinutes >= 0 ? "+" : "") + correction.lonMinutes +
        " 分钟、均时差 " + (correction.eotMinutes >= 0 ? "+" : "") + correction.eotMinutes +
        " 分钟，合计 " + (correction.minutes >= 0 ? "+" : "") + correction.minutes +
        " 分钟（" + correction.source + "）。"));
    /* 报告首屏需要的「未校正」标注：境外或用户主动跳过时必须可见 */
    let reportNote = "";
    if (correction.skipped) {
      reportNote = correction.source === "用户选择不校正"
        ? "本次未做真太阳时校正（你选择了不校正），时柱按填写时间原样计算。"
        : "本次未做真太阳时校正（出生地未匹配经度），时柱按填写时间原样计算。";
      notes.push(reportNote);
    }
    if (before.hour !== primary.hour) {
      notes.push("校正前时柱为" + before.hour + "，校正后为" + primary.hour + "，已按校正后版本展示。");
    }
    if (intake.precision === "B") {
      notes.push("时间精度为「只知道时辰」，按该时辰区间排盘，结论强度为倾向性。");
    }

    // 精度 C：只知日期 → 十二时辰并列；先把 12 个变体算出来，后面用于降级展示
    let cVariantSchools = null;
    if (intake.precision === "C") {
      cVariantSchools = DB.hours.map(function (h) {
        const hh = h.start === 23 ? 23 : Math.min(23, h.start + 1);
        const v = pillarsFor(y, m, d, hh, 0);
        const c2 = wuxingCount(v), s2 = strengthOf(v, c2), sc2 = schoolsOf(v, s2);
        return sc2.list;
      });
      const primaryStrings = cVariantSchools.map(function (list) {
        return list.map(function (x) { return x.elements[0]; }).join("");
      });
      const unique = Array.from(new Set(primaryStrings));
      notes.push("时间精度为「只知道日期」，已排十二时辰：" + (unique.length === 1 ? "各时辰取用方向一致。" : "各时辰取用方向不一致，仅输出用字偏好区间，建议补录时间。"));
      if (unique.length > 1) {
        const unionChars = Array.from(new Set(unique.join("").split(""))).join("、");
        notes.push("用字偏好区间：" + unionChars + "（并列展示，不合并为单一结论）。");
      }
    }
    if (intake.cesarean) {
      notes.push("该时间为计划时间，实际出生时间可能存在偏差，建议以出生证明为准。");
    }

    /* 最终产出：精度 C 时把时柱、日主强弱与三派取用降级为「未定 / 并集」，
       避免把午时示例当成确定排盘结果 */
    let hourPillar = { k:"时柱", v: primary.hour, el: STEM_EL[primary.hour[0]] + "·" + BRANCH_EL[primary.hour[1]] };
    let schoolsOut = schools.list;
    let consensusOut = schools.consensus;
    let strengthOut = strength;
    let elapsed = primary.dateLabel + " " + pad(baseHour) + ":" + pad(baseMinute) +
      "（校正后 " + pad(correctedHour) + ":" + pad(correctedMinute) + "）";

    if (cVariantSchools) {
      schoolsOut = schools.list.map(function (base) {
        const union = [];
        cVariantSchools.forEach(function (list) {
          const hit = list.find(function (x) { return x.id === base.id; });
          if (hit) hit.elements.forEach(function (e) { if (union.indexOf(e) < 0) union.push(e); });
        });
        return {
          id: base.id, name: base.name, elements: union, verdict: "分歧",
          reason: "仅知出生日期，十二时辰并列；该派取用方向随出生时辰变化，此处展示并集，不合并为单一结论。"
        };
      });
      consensusOut = false;
      strengthOut = {
        dayEl: strength.dayEl, resourceEl: strength.resourceEl, monthEl: strength.monthEl,
        label: "未定", score: strength.score,
        basis: ["仅知出生日期：日主强弱随出生时辰变化，不给出单一判定。"]
      };
      hourPillar = { k:"时柱", v:"未定", el:"十二时辰并列" };
      elapsed = primary.dateLabel + "（仅日期 · 十二时辰未定）";
    }

    return {
      version: DB.versions.snapshotRule,
      createdAt: new Date().toISOString(),
      input: Object.assign({}, intake),
      precision: intake.precision,
      correction: correction,
      before: before,
      primary: primary,
      pillars: [
        { k:"年柱", v: primary.year, el: STEM_EL[primary.year[0]] + "·" + BRANCH_EL[primary.year[1]] },
        { k:"月柱", v: primary.month, el: STEM_EL[primary.month[0]] + "·" + BRANCH_EL[primary.month[1]] },
        { k:"日柱", v: primary.day, el: STEM_EL[primary.day[0]] + "·" + BRANCH_EL[primary.day[1]] },
        hourPillar
      ],
      wuxing: count,
      wuxingMax: Math.max.apply(null, ELEMENTS.map(function (e) { return count[e]; })),
      strength: strengthOut,
      schools: schoolsOut,
      consensus: consensusOut,
      notes: notes,
      reportNote: reportNote,
      elapsedLabel: elapsed,
      precisionLabel: intake.precision === "A" ? "确定性" : (intake.precision === "B" ? "倾向性" : "参考性")
    };
  }

  /* 统一解析气质：既接受本地原型 id，也接受服务端下发 / 用户选中的 AI 方向对象。
     AI 方向可能缺少字段，这里补齐为引擎可直接消费的形态 */
  function normalizeTone(toneOrId) {
    if (toneOrId && typeof toneOrId === "object") {
      return {
        id: toneOrId.id || "ai",
        name: toneOrId.name || "自定义方向",
        tags: Array.isArray(toneOrId.tags) ? toneOrId.tags : [],
        avoid: Array.isArray(toneOrId.avoid) ? toneOrId.avoid : [],
        promLimit: typeof toneOrId.promLimit === "number" ? toneOrId.promLimit : 60
      };
    }
    return DB.toneMap[toneOrId] || DB.tones[0];
  }

  /* 按定调与取用方向筛出全部合格字（不做展示截断）
     展示字池只在首屏截断到 18/20/10 个，这里返回的是同一套筛选规则下的全集，
     组名阶段允许从「建议 + 中性」全集中补字，避免 16 个种子字覆盖不到词条 */
  function eligibleChars(surnameChar, toneOrId, elements) {
    const surname = DB.surnameMap[surnameChar] || { initial:"", final:"", tone:0 };
    const tone = normalizeTone(toneOrId);
    const recommend = [], neutral = [], caution = [], blocked = [];

    // 用 charMap 去重后再分组
    Object.keys(DB.charMap).forEach(function (key) {
      const ch = DB.charMap[key];
      if (ch.flag) { blocked.push(ch); return; }
      const initialClash = surname.initial && ch.initial === surname.initial;
      const finalClash = surname.final && ch.final === surname.final;
      const avoidTag = ch.tags.some(function (t) { return tone.avoid.indexOf(t) >= 0; });

      if (initialClash || finalClash) {
        caution.push(ch);
        return;
      }
      if (avoidTag) return;

      const elMatch = elements.indexOf(ch.el) >= 0;
      const tagMatch = ch.tags.some(function (t) { return tone.tags.indexOf(t) >= 0; });
      if (elMatch && !avoidTag) recommend.push(ch);
      else if (tagMatch || elMatch) neutral.push(ch);
    });

    return { recommend: recommend, neutral: neutral, caution: caution, blocked: blocked };
  }

  /* 字在组名词条中的分布：字池排序用，保证首屏「建议补用」的字真能组出名字
     动宾与虚词词条最稀缺，单独统计，排序时优先给这两类结构留种子字 */
  let comboStatsMap = null;
  function comboStats(ch) {
    if (!comboStatsMap) {
      comboStatsMap = {};
      DB.combos.forEach(function (row) {
        const isRare = row[1] === "verb" || row[1] === "func";
        row[0].split("").forEach(function (c) {
          const s = comboStatsMap[c] || (comboStatsMap[c] = { total:0, rare:0 });
          s.total += 1;
          if (isRare) s.rare += 1;
        });
      });
    }
    return comboStatsMap[ch] || { total:0, rare:0 };
  }

  /* 按定调与取用方向筛字，提前代入姓氏做音韵预筛 */
  function buildPools(surnameChar, toneOrId, elements) {
    const tone = normalizeTone(toneOrId);
    const groups = eligibleChars(surnameChar, tone, elements);
    const recommend = groups.recommend;
    const neutral = groups.neutral;
    const caution = groups.caution;
    const blocked = groups.blocked;

    // 建议补用：先分层「能补动宾/虚词 / 只能进并列 / 进不了词条」，同层内按显性度从低到高
    recommend.sort(function (a, b) {
      const sa = comboStats(a.c), sb = comboStats(b.c);
      const ta = sa.rare > 0 ? 0 : (sa.total > 0 ? 1 : 2);
      const tb = sb.rare > 0 ? 0 : (sb.total > 0 ? 1 : 2);
      return (ta - tb) || a.prom - b.prom;
    });
    neutral.sort(function (a, b) {
      const sa = a.tags.filter(function (t) { return tone.tags.indexOf(t) >= 0; }).length;
      const sb = b.tags.filter(function (t) { return tone.tags.indexOf(t) >= 0; }).length;
      return sb - sa || a.prom - b.prom;
    });
    blocked.sort(function (a, b) { return a.prom - b.prom; });

    // 每类截断，保证一屏内可用
    return {
      recommend: recommend.slice(0, 18),
      neutral: neutral.slice(0, 20),
      caution: caution.slice(0, 10),
      blocked: blocked.slice(0, 14)
    };
  }

  /* 由姓氏与名字推平仄串，例如「仄平平」 */
  function tonePattern(surname, givenChars) {
    const tones = [surname.tone].concat(givenChars.map(function (c) { return c.tone; }));
    return tones.map(function (t) { return t <= 2 ? "平" : "仄"; }).join("");
  }

  /* 判断名字的响亮度：是否至少有一个开口度大的音节 */
  function loudnessOf(surname, givenChars) {
    const finals = [surname.final].concat(givenChars.map(function (c) { return c.final; }));
    const loud = finals.some(function (f) { return LOUD_FINALS.indexOf(f) >= 0; });
    return loud ? "响亮" : "偏闷";
  }

  /* 无声调拼音，用于负面谐音匹配 */
  function flatPinyin(surname, givenChars) {
    return [surname.py].concat(givenChars.map(function (c) { return c.py; }))
      .join("").replace(/[āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]/g, function (ch) {
        const map = { "ā":"a","á":"a","ǎ":"a","à":"a","ē":"e","é":"e","ě":"e","è":"e","ī":"i","í":"i","ǐ":"i","ì":"i","ō":"o","ó":"o","ǒ":"o","ò":"o","ū":"u","ú":"u","ǔ":"u","ù":"u","ǖ":"v","ǘ":"v","ǚ":"v","ǜ":"v" };
        return map[ch] || ch;
      });
  }

  /* 单名硬校验：规范字 / 壁垒 / 谐音 / 多音 / 显性度 / 平仄 */
  function evalName(fullName, surname, givenChars, tone, prominence) {
    const reasons = [], soft = [];
    if (!givenChars.length || givenChars.some(function (c) { return !c; })) {
      return { ok:false, reasons:["用字不在字库中"], soft:[], prominence:99, promLabel:"直白", dup:{ level:"低", basis:"无法判定" }, pattern:"", loudness:"", flat:"" };
    }
    if (givenChars.some(function (c) { return c.flag; })) {
      reasons.push("命中壁垒清单: " + givenChars.filter(function (c) { return c.flag; }).map(function (c) { return c.c + "（" + c.flag + "）"; }).join("、"));
    }
    if (DB.blacklist.L1.indexOf(fullName) >= 0) reasons.push("命中 L1 名级黑名单");
    if (prominence > tone.promLimit) reasons.push("寓意写法超过当前定调上限（" + promBand(prominence) + " > " + promBand(tone.promLimit) + "）");

    const tones = [surname.tone].concat(givenChars.map(function (c) { return c.tone; }));
    const polar = tones.map(function (t) { return t <= 2 ? "平" : "仄"; });
    if (polar.every(function (p) { return p === "平"; })) reasons.push("三字全平，读感轻飘");
    if (polar.every(function (p) { return p === "仄"; })) reasons.push("三字全仄，读感生硬");
    if (new Set(tones).size === 1) reasons.push("三字同调，节奏平板");
    if (givenChars.length === 1 && polar[0] === polar[1]) reasons.push("双字名缺少平仄交替");

    // 软校验：声母连缀 / 韵母撞车 / 二级字 / 多音字
    const all = [surname].concat(givenChars);
    for (let i = 0; i < all.length - 1; i++) {
      if (all[i].initial && all[i].initial === all[i + 1].initial) soft.push("「" + all[i].c + all[i + 1].c + "」声母相同");
      if (all[i].final && all[i].final === all[i + 1].final) soft.push("「" + all[i].c + all[i + 1].c + "」韵母相同");
    }
    givenChars.forEach(function (c) {
      if (c.level === 2) soft.push("「" + c.c + "」为二级规范字");
      if (c.poly) soft.push("「" + c.c + "」为多音字");
    });
    const loudness = loudnessOf(surname, givenChars);
    if (loudness === "偏闷") soft.push("响亮度偏闷");

    const flat = flatPinyin(surname, givenChars);
    DB.homophones.forEach(function (h) {
      if (flat.indexOf(h.py) >= 0) reasons.push("负面谐音：" + h.word + "（" + h.note + "）");
    });

    const dup = dupLevel(fullName, givenChars);

    return {
      ok: reasons.length === 0,
      reasons: reasons,
      soft: Array.from(new Set(soft)),
      prominence: prominence,
      promLabel: promBand(prominence),
      dup: dup,
      pattern: tonePattern(surname, givenChars),
      loudness: loudness,
      flat: flat
    };
  }

  /* 生成候选名：模板配额 + 种子字与增补字 + 硬校验 + 轮次记忆
     匹配规则：词条里只要命中一个已选字即可出候选，剩下未选的字从方向合格全集补入，
     并在结果里用 borrowed 标出。先跑「纯已选字」一轮，再用增补补缺口，
     保证不因为放宽匹配而把用户选过的字挤出优先位 */
  function generateCandidates(payload) {
    const surname = DB.surnameMap[payload.surname] || { c:payload.surname, py:"", tone:0, initial:"", final:"", strokes:0 };
    /* 组名与字池必须使用同一份气质：路由会同时传入 tone 对象与 toneId */
    const tone = normalizeTone(payload.tone || payload.toneId);
    const selected = new Set(payload.selected || []);
    const memory = new Set(payload.memory || []);
    /* AI 荐字可能超出本地字库：这些字只随本次请求注入，不写回全局 DB，
       避免不同项目的荐字互相污染 */
    const extraChars = payload.extraChars || {};
    function charOf(c) { return extraChars[c] || DB.charMap[c]; }
    /* 姓氏入景词条极不均匀：101 个姓里只有 7 个有词条，配额按实际条数收敛，避免永久红字 */
    const sceneEntries = DB.surnameIdioms.filter(function (x) { return x[0] === surname.c; });
    const quotas = { scene: Math.min(4, sceneEntries.length), verb:4, pair:4, func:2, single:2 };
    /* 增补字只取「建议 + 中性」的方向合格全集，不含谨慎组与壁垒字；
       AI 荐字已按同一气质筛过，同样可以作为增补来源 */
    const eligible = eligibleChars(payload.surname, tone, payload.elements || []);
    const borrowable = new Set(eligible.recommend.concat(eligible.neutral).map(function (c) { return c.c; }));
    Object.keys(extraChars).forEach(function (c) { borrowable.add(c); });
    const seen = new Set();
    const candidates = [];
    const shortfall = [];
    const pool = { scene:[], verb:[], pair:[], func:[], single:[] };
    /* 历史轮次出现过的名字 → 最早出现的轮次。第一遍完全跳过这些名字，
       配额仍有空缺时才在第二遍补回并打上 repeatRound，做到「尽量不重复、重复必标记」 */
    const avoidRounds = payload.avoidRounds || {};

    /* 尝试加入一个候选：去重、避雷、硬校验；allowBorrow 时才允许补入未选字；
       allowRepeat 时才允许与历史轮次重名。
       extra 用于标记候选来源（AI 组名 / 本地引擎）与模型给出的成立理由 */
    function tryAdd(given, template, meaning, source, prominence, allowBorrow, allowRepeat, extra) {
      const meta = extra || {};
      if (pool[template].length >= quotas[template]) return;
      const full = surname.c + given;
      if (seen.has(full) || memory.has(full)) return;
      const repeatRound = avoidRounds[full] || 0;
      if (repeatRound && !allowRepeat) return;
      const givenChars = given.split("");
      const chars = givenChars.map(charOf);
      if (!chars.length || chars.some(function (c) { return !c; })) return;
      const borrowed = givenChars.filter(function (c) { return !selected.has(c); });
      /* 必须命中至少一个已选字，否则整条都是从字库借来的，等于绕开了「筛字」这一步 */
      if (borrowed.length === givenChars.length) return;
      if (borrowed.length) {
        if (!allowBorrow) return;
        if (borrowed.some(function (c) { return !borrowable.has(c); })) return;
      }
      const prom = typeof prominence === "number" ? prominence : Math.round(chars.reduce(function (s, c) { return s + c.prom; }, 0) / chars.length);
      const result = evalName(full, surname, chars, tone, prom);
      if (!result.ok) return;
      seen.add(full);
      pool[template].push({
        name: full, given: given, template: template,
        pattern: result.pattern, prom: prom, promLabel: result.promLabel,
        dupLevel: result.dup.level, dupBasis: result.dup.basis,
        loudness: result.loudness, soft: result.soft,
        meaning: meaning, source: source || "",
        chars: chars.map(function (c) { return c.c; }),
        borrowed: borrowed,
        /* ai：组合由模型给出；local：本地模板生成 */
        origin: meta.origin || "local",
        insight: meta.insight || "",
        /* 0 表示本轮新组合；>0 表示与历史轮次重名，值是最早出现的轮次 */
        repeatRound: repeatRound,
        raw: result
      });
    }

    /* AI 组名：模型给出的候选先入池，占满配额后本地模板只补缺口。
       结构标记仍由本地复核：单字归 single，scene 必须命中姓氏入景词条 */
    const aiNames = Array.isArray(payload.aiNames) ? payload.aiNames : [];
    function aiTemplate(label, given) {
      if (given.length === 1) return "single";
      if (label === "scene") {
        return sceneEntries.some(function (x) { return x[1] === given; }) ? "scene" : "pair";
      }
      if (label === "verb" || label === "func") return label;
      return "pair";
    }
    aiNames.forEach(function (item) {
      const full = typeof item && typeof item.name === "string" ? item.name.trim() : "";
      if (!full || full.indexOf(surname.c) !== 0) return;
      const given = full.slice(surname.c.length);
      if (!given || given.length > 2) return;
      const chars = given.split("").map(charOf);
      if (chars.some(function (c) { return !c; })) return;
      const meaning = chars.map(function (c) { return c.meaning; }).join("；");
      const source = chars.map(function (c) { return c.source; }).filter(Boolean).join("；");
      tryAdd(
        given,
        aiTemplate(item.structure, given),
        meaning,
        source,
        undefined,
        true,
        false,
        { origin: "ai", insight: typeof item.insight === "string" ? item.insight : "" }
      );
    });

    const offset = ((payload.round || 1) - 1) * 5;
    const combos = DB.combos.slice(offset % DB.combos.length).concat(DB.combos.slice(0, offset % DB.combos.length));
    const selectedKeys = Array.from(selected);
    const singleKeys = Object.keys(DB.charMap).concat(Object.keys(extraChars));
    const singleOrder = singleKeys.slice(offset % singleKeys.length).concat(singleKeys.slice(0, offset % singleKeys.length));

    /* 两遍生成：第一遍排除历史重名，第二遍只补配额空缺并标记重复。
       重复判断放在最外层，保证「新组合」永远优先于「重名但用字更纯」的组合 */
    [false, true].forEach(function (allowRepeat) {
      // 1) 姓氏入景：姓氏本身参与意象，必须命中姓氏词条库
      sceneEntries.forEach(function (x) {
        tryAdd(x[1], "scene", x[2], x[3], x[4], false, allowRepeat);
        tryAdd(x[1], "scene", x[2], x[3], x[4], true, allowRepeat);
      });

      // 2) 动宾 / 并列 / 虚词：先只用已选字，再用方向合格字补缺；每轮轮换词条起点
      [false, true].forEach(function (allowBorrow) {
        combos.forEach(function (x) {
          tryAdd(x[0], x[1], x[2], x[3], x[4], allowBorrow, allowRepeat);
        });
      });

      // 2.5) AI 荐字通常不在字库词条里：含 AI 字的已选组合直接成对，避免选完却组不出名字
      for (let i = 0; i < selectedKeys.length; i++) {
        for (let j = i + 1; j < selectedKeys.length; j++) {
          const a = selectedKeys[i], b = selectedKeys[j];
          if (!extraChars[a] && !extraChars[b]) continue;
          const ca = charOf(a), cb = charOf(b);
          if (!ca || !cb) continue;
          tryAdd(
            a + b,
            "pair",
            ca.meaning + "；" + cb.meaning,
            [ca.source, cb.source].filter(Boolean).join("；"),
            Math.round(((ca.prom || 0) + (cb.prom || 0)) / 2),
            false,
            allowRepeat
          );
        }
      }

      // 3) 单字名：任意已选字，优先显性度低的；同样按轮次轮换起点
      singleOrder.forEach(function (key) {
        const ch = charOf(key);
        if (!ch || !selected.has(ch.c) || ch.role === "func") return;
        tryAdd(ch.c, "single", "单字留白：" + ch.meaning, ch.source, Math.min(100, ch.prom + 8), false, allowRepeat);
      });
    });

    // 4) 配额未满时如实记录缺口，不补凑名字
    ["scene","verb","pair","func","single"].forEach(function (t) {
      if (quotas[t] > 0 && pool[t].length < quotas[t]) {
        shortfall.push({ template:t, need: quotas[t] - pool[t].length, text: templateName(t) + "不足 " + (quotas[t] - pool[t].length) + " 个" });
      }
    });

    ["scene","verb","pair","func","single"].forEach(function (t) {
      pool[t].forEach(function (c) { candidates.push(c); });
    });

    // 整批按模板顺序输出；同一模板内 AI 组名在前，其余按显性度升序
    const order = { scene:0, verb:1, pair:2, func:3, single:4 };
    candidates.sort(function (a, b) {
      return order[a.template] - order[b.template] ||
        (a.origin === b.origin ? 0 : (a.origin === "ai" ? -1 : 1)) ||
        a.prom - b.prom;
    });

    return {
      surname: surname.c,
      toneId: tone.id,
      round: payload.round || 1,
      quotas: quotas,
      candidates: candidates.slice(0, 20),
      shortfall: shortfall,
      total: Math.min(candidates.length, 20),
      signature: surname.c + "|" + tone.id + "|" + (payload.elements || []).join("") + "|" + (payload.selected || []).join("") + "|" + (payload.round || 1)
    };
  }

  /* 独立盲评：按字义 / 谐音 / 歧义外号 / 读音 / 书写录入 五维逐项挑硬伤 */
  function reviewNames(items, context) {
    const extraChars = context.extraChars || {};
    return items.map(function (item) {
      const surname = DB.surnameMap[context.surname] || { c:context.surname, py:"", tone:0, initial:"", final:"" };
      const given = item.name.slice(surname.c.length).split("");
      const chars = given.map(function (c) { return extraChars[c] || DB.charMap[c]; }).filter(Boolean);
      const issues = [];
      const flat = flatPinyin(surname, chars);

      /* 1) 谐音：普通话负面词命中即 P0 */
      const homophoneHits = [];
      DB.homophones.forEach(function (h) {
        if (flat.indexOf(h.py) >= 0) {
          homophoneHits.push(h);
          issues.push({ level:"P0", dim:"谐音", text:"「" + item.name + "」与「" + h.word + "」近音：" + h.note });
        }
      });

      /* 2) 歧义外号：只有能指认近音词时才给风险，不凭空猜外号 */
      let nickname = "未发现可预判的歧义外号。";
      if (homophoneHits.length) {
        nickname = "连读近似「" + homophoneHits[0].word + "」，校园或职场场景可能被据此起外号。";
        issues.push({ level:"P1", dim:"歧义外号", text:nickname });
      }

      /* 3) 读音与书写录入 */
      chars.forEach(function (c) {
        if (c.poly) issues.push({ level:"P1", dim:"读音", text:"「" + c.c + "」为多音字，需确认自然读法唯一。" });
        if (c.level === 0) issues.push({ level:"P2", dim:"书写录入", text:"「" + c.c + "」为 AI 荐字，字库未收录，笔画与释义请核对后使用。" });
        else if (c.level === 2) issues.push({ level:"P1", dim:"书写录入", text:"「" + c.c + "」为二级规范字，低龄书写与录入成本偏高，建议保留为备选。" });
        if (c.strokes >= 16) issues.push({ level:"P1", dim:"书写录入", text:"「" + c.c + "」共 " + c.strokes + " 画，笔画偏繁。" });
      });
      (item.soft || []).forEach(function (s) {
        issues.push({ level:"P2", dim:"读音", text:s });
      });

      /* 4) 重名等级：来自壁垒清单与字频，只给等级不给百分比 */
      const dup = item.dupLevel
        ? { level:item.dupLevel, basis:item.dupBasis || DB.dupBasis }
        : dupLevel(item.name, chars);
      if (dup.level === "极高" || dup.level === "高") {
        issues.push({ level:"P2", dim:"重名", text:"重名等级 " + dup.level + "：" + dup.basis });
      }

      const hasP0 = issues.some(function (i) { return i.level === "P0"; });
      const hasP1 = issues.some(function (i) { return i.level === "P1"; });
      const verdict = hasP0 ? "kill" : (hasP1 ? "fix" : "pass");
      const readingIssues = issues.filter(function (i) { return i.dim === "读音"; }).map(function (i) { return i.text; });
      const writingIssues = issues.filter(function (i) { return i.dim === "书写录入"; }).map(function (i) { return i.text; });

      return {
        name: item.name,
        given: item.given,
        template: item.template,
        pattern: item.pattern,
        meaning: item.meaning,
        source: item.source,
        promLabel: item.promLabel || promBand(item.prom),
        dup: dup,
        issues: issues,
        verdict: verdict,
        lines: {
          meaning: item.meaning + (item.source ? "（" + item.source + "）" : ""),
          homophone: homophoneHits.length ? homophoneHits.map(function (h) { return "「" + h.word + "」近音：" + h.note; }).join("；") : "普通话未命中负面谐音。",
          nickname: nickname,
          reading: item.pattern + "，" + (item.loudness || "一般") +
            (readingIssues.length ? "；" + readingIssues.join("；") : "；无拗口提示。"),
          writing: chars.map(function (c) { return c.c + "（" + c.strokes + "画，" + (c.level === 1 ? "一级字" : "二级字") + "）"; }).join("、") +
            (writingIssues.length ? "；" + writingIssues.join("；") : "")
        }
      };
    }).sort(function () { return Math.random() - 0.5; });
  }

  /* 报告里的候选详情：把候选还原成报告需要的字段 */
  function reportCandidate(cand, review) {
    return {
      name: cand.name,
      meaning: cand.meaning,
      source: cand.source,
      template: templateName(cand.template),
      pattern: cand.pattern,
      prom: cand.prom,
      promLabel: cand.promLabel || promBand(cand.prom),
      dup: cand.dupLevel ? { level:cand.dupLevel, basis:cand.dupBasis || DB.dupBasis } : (review ? review.dup : null),
      verdict: review ? review.verdict : "pass",
      review: review || null
    };
  }

  return {
    jdn: jdn,
    buildSnapshot: buildSnapshot,
    suggestTones: suggestTones,
    buildPools: buildPools,
    buildDirections: buildDirections,
    generateCandidates: generateCandidates,
    reviewNames: reviewNames,
    templateName: templateName,
    reportCandidate: reportCandidate,
    promBand: promBand,
    dupLevel: dupLevel,
    redlineFilter: redlineFilter,
    solarCorrection: solarCorrection,
    EL_COLOR: EL_COLOR,
    ELEMENTS: ELEMENTS,
    STEM_EL: STEM_EL,
    BRANCH_EL: BRANCH_EL
  };
})();
