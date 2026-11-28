/* ==========================================================
   naming-research.js · 姓名调研参考数据（项目唯一数据源）
   来源：Q1-姓名数据调研报告（2026-11-14 整理）
   用途：给「取名有据」提供可核验的重名壁垒清单、时代用字与地域差异参考。

   口径声明（务必不要跨口径比较）：
   - 全国口径只有 2019、2020、2021 三年，来自公安部全国姓名报告；
   - 2022–2025 没有全国数据，只有各地公安机关的年度榜单；
   - 地方榜的统计对象分为「全市落户 / 全市出生登记 / 全省户籍 / 三年累计」，
     辖区人口与统计截止时间都不同，排名与人数不可横向比较，也不可相加求平均。
   ========================================================== */
export const NamingResearch = (function () {
  "use strict";

  /* ---------------- 元信息 ---------------- */
  const meta = {
    version: "NR-2026.11",
    updatedAt: "2026-11-14",
    nationalScope: "2019–2021（公安部全国姓名报告）",
    localScope: "2021–2025（各地公安机关年度榜单）",
    provinceCovered: 13,
    provinceTotal: 31,
    cityCovered: 24,
    localRecordCount: 0,
    sourceCount: 0,
    /* 可直接展示给用户的一句话依据 */
    dupBasis: "依据：公安部 2019–2021 全国姓名报告 + 2022–2025 年 13 个省级行政区 24 个城市公安年度取名榜；只给等级，不推测百分比。",
    caliberNote: "各地榜单口径不同（全市落户 / 全市出生登记 / 全省户籍 / 三年累计），数字不可跨城市比较。",
    disclaimer: "本数据为公开资料汇编，仅用于撞名风险提示与文化参考，不构成对个人命运、健康、性格或成就的任何预测。"
  };

  /* ---------------- 一、官方全国重名榜（公安部） ---------------- */
  /* 全国户籍人口中使用人数最多的 10 个姓名（2019 报告口径） */
  const officialRepeatNames = [
    { rank: 1, name: "张伟", gender: "通用", note: "全国重名第一" },
    { rank: 2, name: "王伟", gender: "男", note: "" },
    { rank: 3, name: "李娜", gender: "女", note: "" },
    { rank: 4, name: "王芳", gender: "女", note: "" },
    { rank: 5, name: "李伟", gender: "男", note: "" },
    { rank: 6, name: "王静", gender: "女", note: "" },
    { rank: 7, name: "李静", gender: "女", note: "" },
    { rank: 8, name: "张敏", gender: "女", note: "" },
    { rank: 9, name: "刘伟", gender: "男", note: "" },
    { rank: 10, name: "张静", gender: "女", note: "" }
  ];

  /* 全国单字名 Top10（2021 报告），仅榜首公布人数 */
  const singleCharTop = [
    { rank: 1, name: "伟", count: 3236000, gender: "男" },
    { rank: 2, name: "敏", gender: "女" },
    { rank: 3, name: "静", gender: "女" },
    { rank: 4, name: "杰", gender: "男" },
    { rank: 5, name: "丽", gender: "女" },
    { rank: 6, name: "勇", gender: "男" },
    { rank: 7, name: "涛", gender: "男" },
    { rank: 8, name: "艳", gender: "女" },
    { rank: 9, name: "军", gender: "男" },
    { rank: 10, name: "强", gender: "男" }
  ];

  /* 全国双字名 Top10（2021 报告），仅榜首公布人数 */
  const doubleCharTop = [
    { rank: 1, name: "秀英", count: 2169000, gender: "女" },
    { rank: 2, name: "桂英", gender: "女" },
    { rank: 3, name: "秀兰", gender: "女" },
    { rank: 4, name: "玉兰", gender: "女" },
    { rank: 5, name: "婷婷", gender: "女" },
    { rank: 6, name: "建华", gender: "男" },
    { rank: 7, name: "桂兰", gender: "女" },
    { rank: 8, name: "玉梅", gender: "女" },
    { rank: 9, name: "秀珍", gender: "女" },
    { rank: 10, name: "海燕", gender: "女" }
  ];

  /* 全国名字用字 Top10：上一代“安全字”，与新生儿榜单几乎不重叠 */
  const legacyCharTop = ["英", "华", "文", "玉", "秀", "明", "丽", "兰", "红", "金"];

  /* 姓名结构统计：双字名是重名主战场 */
  const nameStructure = [
    { scope: "全国姓名（2021）", single: 13.97, dual: 84.55, other: 1.48, unit: "%" },
    { scope: "新生儿姓名（2019）", three: 93.2, two: 4.5, four: 1.7, unit: "%" }
  ];

  /* ---------------- 二、全国新生儿 Top10（2019–2021） ---------------- */
  const nationalNewborn = [
    {
      year: 2019, births: "1179 万", scope: "全国出生登记",
      boys: ["浩宇", "浩然", "宇轩", "宇航", "铭泽", "子墨", "梓豪", "子睿", "子轩", "梓睿"],
      girls: ["一诺", "依诺", "欣怡", "梓涵", "诗涵", "欣妍", "雨桐", "佳怡", "佳琪", "梓萱"],
      topChars: ["梓", "子", "宇", "泽", "涵"],
      note: "仅公布排名", sourceId: 1
    },
    {
      year: 2020, births: "1003.5 万", scope: "全国出生登记",
      boys: ["奕辰", "宇轩", "浩宇", "亦辰", "宇辰", "子墨", "宇航", "浩然", "梓豪", "亦宸"],
      girls: ["一诺", "依诺", "欣怡", "梓涵", "语桐", "欣妍", "可欣", "语汐", "雨桐", "梦瑶"],
      topChars: ["梓", "子", "宇", "辰", "一"],
      note: "仅公布排名", sourceId: 2
    },
    {
      year: 2021, births: "887.3 万", scope: "全国出生登记",
      boys: ["沐宸", "浩宇", "沐辰", "茗泽", "奕辰", "宇泽", "浩然", "奕泽", "宇轩", "沐阳"],
      girls: ["若汐", "一诺", "艺涵", "依诺", "梓涵", "苡沫", "雨桐", "欣怡", "语桐", "语汐"],
      topChars: ["泽", "梓", "子", "宇", "沐"],
      counts: { 沐宸: 23000, 若汐: 18000 },
      note: "“沐宸”“若汐”为官方公布的绝对人数", sourceId: 3
    }
  ];

  /* ---------------- 三、2021–2025 地方官方榜单 ---------------- */
  /* 字段说明：
     year        榜单对应年份（襄阳为 2020–2022 累计）
     region      六大地理分区
     area        展示用地区名
     province    省级行政区
     scopeType   统计口径类型
     scopeDetail 口径细节（出生规模、性别拆分等）
     genderMode  split 分男女 / total 不分性别总榜 / partial 只公布一侧 / summary 只公布汇总
     boys/girls  榜单名次（按官方公布顺序）
     topBoy/topGirl/topTotal  各自榜首
     counts/shares            可核验的绝对人数与占比（%）
     charsMale/charsFemale    官方公布的高频字
     sourceId    对应 sources 数组
  */
  const localRankings = [
    /* ---- 华北 ---- */
    {
      year: 2022, region: "华北", province: "河北", area: "河北·沧州", city: "沧州",
      scopeType: "全市落户", scopeDetail: "43919 人（男 23500 / 女 20419）", genderMode: "split",
      boys: ["瑞泽", "沐宸", "瑞霖", "屹琛", "沐泽"],
      girls: ["沐瑶", "梦瑶", "一诺", "若汐", "沐妍"],
      topBoy: "瑞泽", topGirl: "沐瑶",
      counts: { 瑞泽: 228, 沐瑶: 169, "含梓": 1830 },
      shares: { 瑞泽: 0.97, 沐瑶: 0.82 },
      charsMale: ["梓", "子", "瑞", "沐", "嘉", "泽", "奕", "浩", "屹", "铭"],
      charsFemale: ["梓", "沐", "诗", "佳", "若", "依", "思", "子", "梦", "欣"],
      note: "1830 人名字含“梓”（男 920 / 女 910）", sourceId: 4
    },

    /* ---- 华东 ---- */
    {
      year: 2022, region: "华东", province: "浙江", area: "浙江·杭州", city: "杭州",
      scopeType: "全市落户", scopeDetail: "全市户籍登记", genderMode: "split",
      boys: ["子屹", "奕辰", "瑞泽"], girls: ["玥", "一诺", "昕玥"],
      topBoy: "子屹", topGirl: "玥",
      shares: { 子屹: 0.26, 玥: 0.36 },
      charsMale: ["泽", "辰", "子"], charsFemale: ["玥", "一", "可"],
      note: "女宝“玥”每 1 万人约 36 个", sourceId: 5
    },
    {
      year: 2022, region: "华东", province: "浙江", area: "浙江·宁波", city: "宁波",
      scopeType: "全市", scopeDetail: "全市出生登记", genderMode: "split",
      boys: ["沐辰", "珩", "沐宸", "子屹", "奕辰"],
      girls: ["玥", "一诺", "昕玥", "亦可", "诗玥"],
      topBoy: "沐辰", topGirl: "玥",
      charsMale: ["宸", "辰", "沐", "宇", "泽", "奕"], charsFemale: ["诺", "汐", "一", "玥", "欣"],
      note: "未公布人数；女宝前八中“玥”字占三席", sourceId: 6
    },
    {
      year: 2022, region: "华东", province: "浙江", area: "浙江·衢州", city: "衢州",
      scopeType: "全市", scopeDetail: "全市出生登记", genderMode: "split",
      boys: ["沐辰", "亦辰", "沐宸", "奕辰", "宇泽"],
      girls: ["语汐", "若汐", "一诺", "苡沫", "依诺"],
      topBoy: "沐辰", topGirl: "语汐",
      charsMale: ["泽", "熠", "睿", "禾", "辰"], charsFemale: ["悦", "妍", "艺", "诺", "玥"],
      note: "男名“yi chen”读音合计占 40%；女名含“汐”字占 34%；语汐蝉联第一", sourceId: 6
    },
    {
      year: 2022, region: "华东", province: "江苏", area: "江苏·苏州", city: "苏州",
      scopeType: "全市落户", scopeDetail: "全市户籍登记", genderMode: "split",
      boys: ["瑞泽", "子屹", "星辰", "泽瑞", "奕辰"],
      girls: ["玥", "沐瑶", "悠然", "昕玥", "一诺"],
      topBoy: "瑞泽", topGirl: "玥",
      shares: { 瑞泽: 0.34, 玥: 0.42 },
      charsMale: ["泽", "辰", "瑞"], charsFemale: ["玥", "一", "瑶"],
      note: "瑞泽 0.34%、玥 0.42%", sourceId: 7
    },
    {
      year: 2022, region: "华东", province: "江苏", area: "江苏·无锡", city: "无锡",
      scopeType: "全市", scopeDetail: "全市出生登记", genderMode: "split",
      boys: ["子屹", "瑞泽", "奕辰", "瑞霖", "沐辰"],
      girls: ["昕玥", "一诺", "玥", "沐瑶", "语桐"],
      topBoy: "子屹", topGirl: "昕玥",
      counts: { "含父母姓": 595 },
      charsMale: [], charsFemale: [],
      note: "595 人名字含父母姓", sourceId: 7
    },
    {
      year: 2022, region: "华东", province: "安徽", area: "安徽·合肥", city: "合肥",
      scopeType: "全市出生登记", scopeDetail: "全市出生登记", genderMode: "split",
      boys: ["沐辰", "子屹", "瑞泽", "沐阳", "瑞霖"],
      girls: ["沐瑶", "一诺", "沐妍"],
      topBoy: "沐辰", topGirl: "沐瑶",
      counts: { 沐辰: 163, 沐瑶: 123 },
      charsMale: ["子", "泽", "沐", "辰", "璟", "安"],
      charsFemale: ["沐", "玥", "瑾", "瑶", "妍", "欣", "柠"],
      note: "“一诺”是 2018 年以来合肥三冠王，2022 年退居女宝第 2", sourceId: 8
    },
    {
      year: 2023, region: "华东", province: "浙江", area: "浙江·杭州", city: "杭州",
      scopeType: "全市落户", scopeDetail: "全市户籍登记", genderMode: "split",
      boys: ["茗泽", "予安", "星辰"], girls: ["一诺", "苡沫", "悠然"],
      topBoy: "茗泽", topGirl: "一诺",
      shares: { 茗泽: 0.22, 一诺: 0.30 },
      charsMale: ["泽", "辰", "一"], charsFemale: ["一", "悦", "玥"],
      note: "茗泽占男宝 0.22%，一诺占女宝 0.30%", sourceId: 28
    },
    {
      year: 2023, region: "华东", province: "浙江", area: "浙江全省", city: "浙江全省",
      scopeType: "全省户籍", scopeDetail: "全省户籍登记，仅公布女宝榜", genderMode: "partial",
      boys: [], girls: ["一诺"],
      topGirl: "一诺",
      counts: { 一诺: 695 },
      charsMale: [], charsFemale: [],
      note: "“一诺”连续 6 年全省第一；其余名次以图片发布，未取到文字榜", sourceId: 18
    },
    {
      year: 2023, region: "华东", province: "安徽", area: "安徽·合肥", city: "合肥",
      scopeType: "全市出生登记", scopeDetail: "全市出生登记", genderMode: "split",
      boys: ["茗泽", "沐辰", "沐阳", "星辰"], girls: ["一诺", "伊一", "苡沫"],
      topBoy: "茗泽", topGirl: "一诺",
      counts: { 茗泽: 218, 一诺: 141 },
      charsMale: ["子", "泽", "沐", "辰"], charsFemale: ["一", "玥", "悦"],
      note: "星辰从 2022 年第 8 升至第 4；苡沫首次进入前三；新晋高频字 硕、逸、玥、悦", sourceId: 19
    },
    {
      year: 2024, region: "华东", province: "福建", area: "福建·福州", city: "福州",
      scopeType: "全市出生登记", scopeDetail: "全市出生登记，男女合并总榜", genderMode: "total",
      boys: [], girls: [],
      total: ["昕玥", "昱珩", "星辰", "星泽", "璟泽", "瑞泽", "铭泽", "沐妍", "奕辰", "予安"],
      topBoy: "昱珩", topGirl: "昕玥", topTotal: "昕玥",
      charsMale: [], charsFemale: [],
      note: "男宝第一昱珩、女宝第一昕玥；昕玥、星辰连续三年霸榜；泽为第一高频字，其后为辰、睿、梓", sourceId: 20
    },
    {
      year: 2024, region: "华东", province: "江苏", area: "江苏·淮安", city: "淮安",
      scopeType: "全市出生登记", scopeDetail: "全市出生登记", genderMode: "split",
      boys: ["瑞泽", "璟泽", "沐辰", "星辰", "璟言"],
      girls: ["沐瑶", "沐妍", "汐玥", "一诺", "欣怡"],
      topBoy: "瑞泽", topGirl: "沐瑶",
      shares: { 瑞泽: 0.8, 沐瑶: 0.8, "含泽": 5 },
      charsMale: ["泽", "沐", "辰", "一", "璟", "子"], charsFemale: ["汐", "星", "安", "玥"],
      note: "官方原话：瑞泽约每 1000 个男孩 8 个；每 20 个新生儿就有 1 个名字带“泽”", sourceId: 23
    },
    {
      year: 2024, region: "华东", province: "江苏", area: "江苏·南通", city: "南通",
      scopeType: "全市", scopeDetail: "全市出生登记", genderMode: "split",
      boys: ["沐辰"], girls: ["沐瑶"],
      topBoy: "沐辰", topGirl: "沐瑶",
      charsMale: [], charsFemale: [],
      note: "“沐辰”连续两年第二后登顶", sourceId: 31
    },
    {
      year: 2024, region: "华东", province: "山东", area: "山东·临沂", city: "临沂",
      scopeType: "全市出生登记", scopeDetail: "全市出生登记", genderMode: "split",
      boys: ["瑞泽"], girls: ["一诺"],
      topBoy: "瑞泽", topGirl: "一诺",
      charsMale: [], charsFemale: [],
      note: "未公布人数；带“ze”音的名字受青睐", sourceId: 24
    },
    {
      year: 2025, region: "华东", province: "福建", area: "福建·福州", city: "福州",
      scopeType: "全市出生登记", scopeDetail: "全市出生登记", genderMode: "partial",
      boys: ["铭泽"], girls: [],
      topBoy: "铭泽",
      charsMale: ["泽", "锦", "宸", "汐"], charsFemale: [],
      note: "铭泽由 2024 年第 7 升至第 1（总榜）；予安、昕玥连续三年稳居前十", sourceId: 32
    },
    {
      year: 2025, region: "华东", province: "福建", area: "福建·莆田", city: "莆田",
      scopeType: "全市出生登记", scopeDetail: "全市出生登记", genderMode: "split",
      boys: ["沐宸"], girls: ["书瑶"],
      topBoy: "沐宸", topGirl: "书瑶",
      charsMale: ["泽"], charsFemale: [],
      note: "未公布人数；泽为第一高频字", sourceId: 32
    },
    {
      year: 2025, region: "华东", province: "山东", area: "山东·临沂", city: "临沂",
      scopeType: "全市出生登记", scopeDetail: "全市出生登记", genderMode: "split",
      boys: ["铭泽"], girls: ["一诺"],
      topBoy: "铭泽", topGirl: "一诺",
      charsMale: [], charsFemale: [],
      note: "未公布人数；一诺连续多年第一", sourceId: 24
    },

    /* ---- 华中 ---- */
    {
      year: 2022, region: "华中", province: "河南", area: "河南·郑州", city: "郑州",
      scopeType: "全市出生登记", scopeDetail: "全市出生登记", genderMode: "split",
      boys: ["铭泽", "屹泽", "瑞泽", "沐宸", "弈泽"],
      girls: ["一诺", "沐瑶", "雨桐", "若汐", "沐妍"],
      topBoy: "铭泽", topGirl: "一诺",
      counts: { 铭泽: 163, 一诺: 138, "一诺含男女": 179 },
      charsMale: ["泽", "沐", "辰", "奕", "屹"], charsFemale: ["一", "诺", "沐", "瑶", "玥"],
      note: "叫“一诺”的新生儿共 179 人（含男女），该名连续 3 年第一", sourceId: 9
    },
    {
      year: 2022, region: "华中", province: "湖北", area: "湖北·十堰", city: "十堰",
      scopeType: "全市上户", scopeDetail: "20146 人（男 10499 / 女 9647）", genderMode: "split",
      boys: ["瑞泽", "沐阳", "瑞霖", "浩宇", "宇轩"],
      girls: ["梦瑶", "梓涵", "欣怡", "一诺", "欣玥"],
      topBoy: "瑞泽", topGirl: "梦瑶",
      counts: { 瑞泽: 48, 沐阳: 47, 瑞霖: 43, 浩宇: 38, 宇轩: 36, 梦瑶: 54, 梓涵: 52, 欣怡: 48, 一诺: 46, 欣玥: 40 },
      shares: { 瑞泽: 0.46, 梦瑶: 0.56 },
      charsMale: ["玥", "瑞", "悦", "旭", "妍", "洋", "程", "诺", "宇", "煜"], charsFemale: [],
      note: "瑞泽 48/10499≈0.46%，梦瑶 54/9647≈0.56%，可直接复算", sourceId: 11
    },
    {
      year: "2020–2022", region: "华中", province: "湖北", area: "湖北·襄阳", city: "襄阳",
      scopeType: "三年累计", scopeDetail: "2020–2022 三年合并统计，非单年", genderMode: "split",
      boys: ["一诺", "宇辰", "沐宸", "浩宇", "奕辰"],
      girls: ["一诺", "欣怡", "依诺", "若汐", "可欣"],
      topBoy: "一诺", topGirl: "一诺",
      charsMale: [], charsFemale: [],
      note: "三年累计口径，不可与任何单年榜比较", sourceId: 11
    },

    /* ---- 华南 ---- */
    {
      year: 2021, region: "华南", province: "广东", area: "广东·佛山", city: "佛山",
      scopeType: "全市出生登记", scopeDetail: "全市出生登记", genderMode: "split",
      boys: ["梓豪"], girls: ["芷晴"],
      topBoy: "梓豪", topGirl: "芷晴",
      charsMale: [], charsFemale: [],
      note: "全市重名最多为“陈俊杰”，约每 1 万人 1 个", sourceId: 6
    },
    {
      year: 2022, region: "华南", province: "广东", area: "广东·深圳", city: "深圳",
      scopeType: "全市户籍", scopeDetail: "户籍 9.3 万（男 4.9 万 / 女 4.4 万）", genderMode: "split",
      boys: ["瑞霖", "奕辰", "宇辰", "沐宸", "泽瑞"],
      girls: ["玥", "昕玥", "一诺", "心玥", "雨桐"],
      topBoy: "瑞霖", topGirl: "玥",
      shares: { 瑞霖: 0.118, 玥: 0.115 },
      counts: { 子: 2400, 梓: 2100, 一: 2000 },
      charsMale: ["泽", "宇", "瑞", "子", "辰", "宸", "奕", "霖", "梓", "睿"],
      charsFemale: ["玥", "悦", "瑶", "昕", "欣", "语", "梓", "一", "诗", "可"],
      note: "官方原话：瑞霖约每 850 个男孩 1 个，玥约每 870 个女孩 1 个", sourceId: 10
    },
    {
      year: 2022, region: "华南", province: "广东", area: "广东·中山", city: "中山",
      scopeType: "全市出生登记", scopeDetail: "全市出生登记", genderMode: "split",
      boys: ["梓睿", "宇轩", "子睿", "梓轩", "铭轩"],
      girls: ["诗玥", "心玥", "芷晴", "玥瑶", "梓琳"],
      topBoy: "梓睿", topGirl: "诗玥",
      shares: { 梓睿: 0.2, 诗玥: 0.3 },
      charsMale: ["梓", "睿"], charsFemale: ["玥", "诗"],
      note: "梓睿约 2/1000，诗玥约 3/1000；梓、玥走势强", sourceId: 6
    },
    {
      year: 2022, region: "华南", province: "广东", area: "广东·佛山", city: "佛山",
      scopeType: "全市出生登记", scopeDetail: "全市出生登记", genderMode: "split",
      boys: ["宇轩", "梓睿", "梓豪", "梓轩", "俊宇"],
      girls: ["心玥", "梓晴", "玥瑶", "昕玥", "芷晴"],
      topBoy: "宇轩", topGirl: "心玥",
      shares: { 宇轩: 0.1, 心玥: 0.3 },
      counts: { "父母双姓": 199 },
      charsMale: ["睿", "翊", "朗", "毅", "宇"], charsFemale: ["玥", "悦", "琳", "可", "瑶"],
      note: "宇轩约 1/1000，心玥约 3/1000；199 人用父母双姓取名", sourceId: 6
    },
    {
      year: 2023, region: "华南", province: "广东", area: "广东·中山", city: "中山",
      scopeType: "全市出生登记", scopeDetail: "全市出生登记", genderMode: "split",
      boys: ["铭轩"], girls: ["芷晴"],
      topBoy: "铭轩", topGirl: "芷晴",
      counts: { 子涵: 860 },
      charsMale: ["宇"], charsFemale: ["苡"],
      note: "铭轩击败梓睿、梓轩登顶；子涵全市 860 人，未进榜；新增“苡”，“宇”走强", sourceId: 15
    },
    {
      year: 2023, region: "华南", province: "广东", area: "广东·佛山", city: "佛山",
      scopeType: "全市出生登记", scopeDetail: "全市出生登记", genderMode: "split",
      boys: ["宇轩"], girls: ["芷晴"],
      topBoy: "宇轩", topGirl: "芷晴",
      charsMale: [], charsFemale: [],
      note: "宇轩连续两年第一；男 2–5 梓轩、俊宇、梓睿、铭轩；女 2–3 可昕、梓晴；单字第一“玥”", sourceId: 27
    },
    {
      year: 2025, region: "华南", province: "广东", area: "广东·惠州", city: "惠州",
      scopeType: "全市出生登记", scopeDetail: "42378 人", genderMode: "summary",
      boys: [], girls: [],
      topBoy: null, topGirl: null,
      counts: { 雨桐: 237, 奕辰: 220, 昕玥: 151, "含泽约": 424 },
      shares: { 含泽: 1 },
      charsMale: ["泽", "安", "宇", "子", "铭", "霖"],
      charsFemale: ["玥", "辰", "钰", "昕", "妍"],
      note: "Top10 仅公布图片，未取到文字榜；带“泽”字约 1%（约 424 人）", sourceId: 37
    },

    /* ---- 西南 ---- */
    {
      year: 2022, region: "西南", province: "重庆", area: "重庆", city: "重庆",
      scopeType: "全市入户", scopeDetail: "全市入户登记", genderMode: "split",
      boys: ["瑞霖", "奕辰", "子屹", "星辰", "瑞泽"],
      girls: ["欣怡", "梦瑶", "梓涵", "雨桐", "欣玥"],
      topBoy: "瑞霖", topGirl: "欣怡",
      counts: { 瑞: 4056, 辰: 4004, 玥: 3583, 单名瑞: 229, 单名玥: 162 },
      charsMale: ["瑞", "辰", "宇", "宸", "霖", "泽", "轩", "屹", "阳", "睿"],
      charsFemale: ["玥", "瑶", "妍", "汐", "涵", "怡", "悦", "彤", "桐", "然"],
      note: "单名“瑞”229 人排男宝第 7，“玥”162 人排女宝第 14", sourceId: 12
    },
    {
      year: 2022, region: "西南", province: "四川", area: "四川·成都", city: "成都",
      scopeType: "全市出生登记", scopeDetail: "全市出生登记", genderMode: "split",
      boys: ["瑞霖"], girls: ["伊一"],
      topBoy: "瑞霖", topGirl: "伊一",
      shares: { 瑞霖: 0.4, 伊一: 0.2 },
      charsMale: [], charsFemale: [],
      note: "瑞霖约 4/1000，伊一约 2/1000", sourceId: 30
    },
    {
      year: 2022, region: "西南", province: "云南", area: "云南全省", city: "云南全省",
      scopeType: "全省户籍", scopeDetail: "全省总榜，不分性别", genderMode: "total",
      boys: [], girls: [], total: ["梓涵"],
      topTotal: "梓涵",
      counts: { 梓涵: 818, 梓涵女: 614, 梓涵男: 204, 含涵: 8192 },
      charsMale: ["涵"], charsFemale: [],
      note: "梓涵 818 人（女 614 / 男 204）；名字含“涵”8192 人，为第一高频字", sourceId: 13
    },
    {
      year: 2023, region: "西南", province: "重庆", area: "重庆", city: "重庆",
      scopeType: "全市入户", scopeDetail: "全市入户登记", genderMode: "split",
      boys: ["茗泽", "星辰", "奕辰", "亦辰", "宇辰"],
      girls: ["芸汐", "欣怡", "艺可", "若汐", "艺涵"],
      topBoy: "茗泽", topGirl: "芸汐",
      counts: { 芸汐: 246, 辰男宝: 3571, 含辰: 62294 },
      charsMale: ["瑞", "辰", "玥", "瑶", "宸", "然", "宇", "涵", "霖", "妍"],
      charsFemale: ["玥", "瑶", "妍", "汐", "涵", "怡"],
      note: "用“辰”的男宝 3571 人；全市 62294 人名字含“辰”；芸汐 2022 年未进前十，2023 年重回第一", sourceId: 16
    },
    {
      year: 2023, region: "西南", province: "云南", area: "云南全省", city: "云南全省",
      scopeType: "全省户籍", scopeDetail: "全省总榜，不分性别", genderMode: "total",
      boys: [], girls: [], total: ["欣怡"],
      topTotal: "欣怡",
      counts: { 欣怡: 764, 含宇: 12352 },
      charsMale: ["宇"], charsFemale: [],
      note: "欣怡 764 人为总榜第一；名字含“宇”12352 人为全省第一；梓涵从 2022 年第 1 退居第 6", sourceId: 17
    },
    {
      year: 2024, region: "西南", province: "重庆", area: "重庆", city: "重庆",
      scopeType: "全市入户", scopeDetail: "全市入户登记", genderMode: "split",
      boys: ["瑞泽", "星辰", "璟泽", "沐辰", "奕辰"],
      girls: ["汐玥", "诗涵", "沐妍", "沐瑶", "昕玥"],
      topBoy: "瑞泽", topGirl: "汐玥",
      counts: { 辰: 5064 },
      charsMale: ["辰", "泽", "霖"], charsFemale: ["玥", "汐", "瑶", "妍", "一", "然", "涵", "言"],
      note: "用“辰”5064 人；伊一由 2023 年第 6 降至 2024 年第 10", sourceId: 22
    },
    {
      year: 2024, region: "西南", province: "四川", area: "四川全省", city: "四川全省",
      scopeType: "全省户籍", scopeDetail: "全省户籍 63.33 万", genderMode: "split",
      boys: ["浩宇", "星辰", "瑞泽", "奕辰", "浩然"],
      girls: ["汐玥", "沐瑶", "欣怡", "诗涵", "汐瑶"],
      topBoy: "浩宇", topGirl: "汐玥",
      charsMale: ["泽", "辰", "锦"], charsFemale: ["汐"],
      note: "浩宇 2023–2024 连续两年第一；辰字在男孩名中反复出现；锦为上升字", sourceId: 21
    },
    {
      year: 2024, region: "西南", province: "四川", area: "四川·成都", city: "成都",
      scopeType: "全市出生登记", scopeDetail: "全市出生登记，男女合并总榜", genderMode: "total",
      boys: [], girls: [], total: ["汐玥", "瑞泽", "璟泽", "星辰", "沐辰", "奕辰", "沐阳", "亦可", "沐瑶", "昱珩"],
      topBoy: "瑞泽", topGirl: "汐玥", topTotal: "汐玥",
      charsMale: [], charsFemale: [],
      note: "男宝第一瑞泽，女宝第一汐玥", sourceId: 30
    },
    {
      year: 2025, region: "西南", province: "四川", area: "四川全省", city: "四川全省",
      scopeType: "全省户籍", scopeDetail: "全省户籍登记", genderMode: "split",
      boys: ["锦程", "泽安"], girls: ["雨桐", "锦汐"],
      topBoy: "锦程", topGirl: "雨桐",
      charsMale: ["锦", "泽", "安"], charsFemale: ["辰", "宇", "汐"],
      note: "锦程由 2024 年第 8 升至第 1，雨桐同为由第 8 升至第 1；锦汐、书瑶连续两年稳居前 20；子涵/梓涵连续两年未进前 20；锦为第一爆款字", sourceId: 25
    },
    {
      year: 2025, region: "西南", province: "四川", area: "四川·成都", city: "成都",
      scopeType: "全市出生登记", scopeDetail: "全市出生登记", genderMode: "split",
      boys: ["沐宸"], girls: ["锦汐"],
      topBoy: "沐宸", topGirl: "锦汐",
      counts: { 沐宸: 268, 泽: 3609 },
      charsMale: ["泽"], charsFemale: [],
      note: "沐宸由 2024 年第 8 升至第 1；泽字 3609 人使用；瑞泽、沐阳继续靠前", sourceId: 33
    },
    {
      year: 2025, region: "西南", province: "四川", area: "四川·德阳", city: "德阳",
      scopeType: "全市出生登记", scopeDetail: "全市出生登记", genderMode: "split",
      boys: ["锦程", "璟泽", "亦辰", "浩宇", "星辰"],
      girls: ["汐玥", "沐瑶", "亦可", "书瑶", "汐瑶"],
      topBoy: "锦程", topGirl: "汐玥",
      counts: { 锦程: 61, 汐玥: 100, 璟泽: 59, 亦辰: 58, 浩宇: 56, 星辰: 54, 沐瑶: 60, 亦可: 53, 书瑶: 51, 汐瑶: 48 },
      charsMale: ["锦", "泽", "一", "安", "辰", "沐"], charsFemale: ["汐", "宸", "宇", "乐"],
      note: "男宝锦程 61 人，女宝汐玥 100 人；新晋字 柠、瑶、知、玥、璟、宥、书", sourceId: 36
    },
    {
      year: 2025, region: "西南", province: "四川", area: "四川·宜宾", city: "宜宾",
      scopeType: "全市出生登记", scopeDetail: "全市出生登记", genderMode: "split",
      boys: ["锦程"], girls: ["锦汐"],
      topBoy: "锦程", topGirl: "锦汐",
      counts: { "锦程约": 100 },
      charsMale: ["锦", "泽", "汐", "辰", "宇"], charsFemale: ["安", "宸", "沐", "瑶"],
      note: "锦程由 2024 年第 2 升至第 1，锦汐由第 6 升至第 1；约 100 名新生儿取名锦程", sourceId: 26
    },
    {
      year: 2025, region: "西南", province: "云南", area: "云南全省", city: "云南全省",
      scopeType: "全省户籍", scopeDetail: "全省总榜，不分性别", genderMode: "total",
      boys: [], girls: [], total: ["锦程", "书瑶", "沐瑶"],
      topTotal: "锦程",
      counts: { 锦程: 930, 泽: 13375 },
      charsMale: ["泽", "锦"], charsFemale: [],
      note: "锦程 930 人为总榜第一；第 2 书瑶、第 3 沐瑶；泽字 13375 人全省第一，锦第二", sourceId: 35
    },

    /* ---- 西北 ---- */
    {
      year: 2022, region: "西北", province: "宁夏", area: "宁夏·银川", city: "银川",
      scopeType: "全市出生登记", scopeDetail: "全市出生登记", genderMode: "split",
      boys: ["沐辰"], girls: ["沐瑶"],
      topBoy: "沐辰", topGirl: "沐瑶",
      counts: { 王沐辰: 9, 王沐瑶: 10 },
      charsMale: ["子", "梓", "沐", "玥", "奕", "泽"], charsFemale: ["瑾", "瑶", "玥"],
      note: "仅公布榜首重名示例数（王沐辰 9 人、王沐瑶 10 人），无出生总量；前十名以图片发布", sourceId: 14
    }
  ];

  /* ---------------- 四、高频用字迁移（按官方公布顺序） ---------------- */
  const charTrend = [
    { year: 2019, area: "全国新生儿", male: [], female: [], order: ["梓", "子", "宇", "泽", "涵", "晨", "佳", "一", "欣", "雨"], rising: ["锦", "瑶", "煜", "安"] },
    { year: 2020, area: "全国新生儿", male: [], female: [], order: ["梓", "子", "宇", "辰", "一"], rising: ["玥", "伊", "昕", "可"] },
    { year: 2021, area: "全国新生儿", male: [], female: [], order: ["泽", "梓", "子", "宇", "沐"], rising: ["汐", "芮", "霖", "航"] },
    { year: 2022, area: "浙江·杭州", male: ["泽", "辰", "子"], female: ["玥", "一", "可"], order: [], rising: ["玥", "屹", "瑞"] },
    { year: 2022, area: "江苏·苏州", male: ["泽", "辰", "瑞"], female: ["玥", "一", "瑶"], order: [], rising: ["瑞", "屹", "珩"] },
    { year: 2022, area: "河北·沧州", male: ["梓", "子", "瑞", "沐", "嘉", "泽", "奕", "浩", "屹", "铭"], female: ["梓", "沐", "诗", "佳", "若", "依", "思", "子", "梦", "欣"], order: [], rising: ["瑞", "屹", "沐"] },
    { year: 2022, area: "广东·深圳", male: ["泽", "宇", "瑞", "子", "辰", "宸", "奕", "霖", "梓", "睿"], female: ["玥", "悦", "瑶", "昕", "欣", "语", "梓", "一", "诗", "可"], order: [], rising: ["瑞", "霖", "宸"] },
    { year: 2022, area: "重庆", male: ["瑞", "辰", "宇", "宸", "霖", "泽", "轩", "屹", "阳", "睿"], female: ["玥", "瑶", "妍", "汐", "涵", "怡", "悦", "彤", "桐", "然"], order: [], rising: ["瑞", "屹", "汐"] },
    { year: 2022, area: "河南·郑州", male: ["泽", "沐", "辰", "奕", "屹"], female: ["一", "诺", "沐", "瑶", "玥"], order: [], rising: ["铭", "屹", "弈"] },
    { year: 2023, area: "浙江·杭州", male: ["泽", "辰", "一"], female: ["一", "悦", "玥"], order: [], rising: [] },
    { year: 2023, area: "重庆", male: ["瑞", "辰", "玥", "瑶", "宸"], female: ["然", "宇", "涵", "霖", "妍"], order: [], rising: ["霖", "然"] },
    { year: 2023, area: "安徽·合肥", male: [], female: [], order: ["硕", "逸", "玥", "悦"], rising: ["硕", "逸"] },
    { year: 2024, area: "四川全省", male: ["泽", "辰", "锦"], female: ["汐"], order: [], rising: ["锦", "汐"] },
    { year: 2024, area: "重庆", male: ["辰", "泽", "霖"], female: ["玥", "汐", "瑶", "妍", "一", "然", "涵", "言"], order: [], rising: ["言", "然"] },
    { year: 2024, area: "福建·福州", male: ["泽", "辰", "睿", "梓"], female: [], order: [], rising: ["珩", "昱", "璟"] },
    { year: 2024, area: "江苏·淮安", male: ["泽", "沐", "辰", "一", "璟", "子"], female: ["汐", "星", "安", "玥"], order: [], rising: ["璟", "珺", "澈", "洵"] },
    { year: 2025, area: "四川全省", male: ["锦", "泽", "安"], female: ["辰", "宇", "汐"], order: [], rising: ["锦", "书"] },
    { year: 2025, area: "云南全省", male: [], female: [], order: ["泽", "锦"], rising: ["锦", "书"] },
    { year: 2025, area: "福建·福州 / 莆田", male: ["泽", "锦", "宸", "汐"], female: [], order: [], rising: ["锦", "珩"] },
    { year: 2025, area: "广东·惠州", male: ["泽", "安", "宇", "子", "铭", "霖"], female: ["玥", "辰", "钰", "昕", "妍"], order: [], rising: ["玥", "辰", "钰", "昕", "妍"] },
    { year: 2025, area: "四川·德阳", male: ["锦", "泽", "一", "安", "辰", "沐"], female: ["汐", "宸", "宇", "乐"], order: [], rising: ["柠", "瑶", "知", "玥", "璟", "宥", "书"] }
  ];

  /* ---------------- 五、可核验的重名占比样本 ---------------- */
  const dupSamples = [
    { year: 2022, area: "河北·沧州", gender: "男", name: "瑞泽", share: 0.97, count: 228, base: 23500, note: "每 1 万个男宝约 97 人同名" },
    { year: 2022, area: "河北·沧州", gender: "女", name: "沐瑶", share: 0.82, count: 169, base: 20419, note: "每 1 万个女宝约 82 人同名" },
    { year: 2022, area: "浙江·杭州", gender: "女", name: "玥", share: 0.36, note: "每 1 万个女宝约 36 人同名" },
    { year: 2022, area: "浙江·杭州", gender: "男", name: "子屹", share: 0.26, note: "每 1 万个男宝约 26 人同名" },
    { year: 2022, area: "江苏·苏州", gender: "女", name: "玥", share: 0.42, note: "每 1 万个女宝约 42 人同名" },
    { year: 2022, area: "江苏·苏州", gender: "男", name: "瑞泽", share: 0.34, note: "每 1 万个男宝约 34 人同名" },
    { year: 2022, area: "湖北·十堰", gender: "男", name: "瑞泽", share: 0.46, count: 48, base: 10499, note: "可直接复算" },
    { year: 2022, area: "广东·深圳", gender: "男", name: "瑞霖", share: 0.12, note: "官方原话：约每 850 个男孩 1 个" },
    { year: 2023, area: "浙江·杭州", gender: "女", name: "一诺", share: 0.3, note: "每 1 万个女宝约 30 人同名" },
    { year: 2023, area: "浙江·杭州", gender: "男", name: "茗泽", share: 0.22, note: "每 1 万个男宝约 22 人同名" },
    { year: 2024, area: "江苏·淮安", gender: "男", name: "瑞泽", share: 0.8, note: "官方原话：约每 1000 个男孩 8 个" },
    { year: 2024, area: "江苏·淮安", gender: "全体", name: "含“泽”字", share: 5, note: "官方原话：每 20 个新生儿就有 1 个名字带泽" },
    { year: 2025, area: "广东·惠州", gender: "全体", name: "含“泽”字", share: 1, count: 424, note: "按 42378 名新生儿估算" },
    { year: 2021, area: "广东·佛山", gender: "全体", name: "陈俊杰", share: 0.01, note: "每 1 万人约 1 个（全市口径）" },
    { year: 2025, area: "云南全省", gender: "全体", name: "锦程", count: 930, note: "绝对人数，需除以当年出生登记数才是占比" },
    { year: 2025, area: "四川·成都", gender: "男", name: "沐宸", count: 268, note: "绝对人数，官方未公布当年出生登记总数" },
    { year: 2025, area: "四川·德阳", gender: "女", name: "汐玥", count: 100, note: "可与德阳当年出生数相除" }
  ];

  /* ---------------- 六、31 个省级行政区覆盖扫描 ---------------- */
  const coverage = [
    { region: "华北", province: "北京", hasData: false, detail: "仅提供新生儿重名查询，未发布年度榜" },
    { region: "华北", province: "天津", hasData: false, detail: "公安民生服务平台提供同名同姓查询" },
    { region: "华北", province: "河北", hasData: true, detail: "沧州 2022（全省唯一一例）" },
    { region: "华北", province: "山西", hasData: false, detail: "太原、运城均未检索到年度取名榜" },
    { region: "华北", province: "内蒙古", hasData: false, detail: "呼和浩特、包头均未检索到" },
    { region: "东北", province: "辽宁", hasData: false, detail: "沈阳仅 2021 年 0–10 岁存量高频名，非年度榜" },
    { region: "东北", province: "吉林", hasData: false, detail: "长春可查到 2018 年旧榜，不在区间内" },
    { region: "东北", province: "黑龙江", hasData: false, detail: "哈尔滨仅有 2014/2017 存量重名统计" },
    { region: "华东", province: "上海", hasData: false, detail: "仅提供新生儿取名 / 重名查询" },
    { region: "华东", province: "江苏", hasData: true, detail: "苏州、无锡 2022；淮安、南通 2024" },
    { region: "华东", province: "浙江", hasData: true, detail: "杭州 2022–2023；宁波、衢州 2022；全省 2023" },
    { region: "华东", province: "安徽", hasData: true, detail: "合肥 2022–2023" },
    { region: "华东", province: "福建", hasData: true, detail: "福州 2024–2025；莆田 2025" },
    { region: "华东", province: "江西", hasData: false, detail: "南昌未发布年度榜" },
    { region: "华东", province: "山东", hasData: true, detail: "临沂 2024–2025；济南仅有图片榜" },
    { region: "华中", province: "河南", hasData: true, detail: "郑州 2022" },
    { region: "华中", province: "湖北", hasData: true, detail: "十堰 2022；襄阳 2020–2022 累计" },
    { region: "华中", province: "湖南", hasData: false, detail: "长沙仅有“叫国庆人数”等专题统计" },
    { region: "华南", province: "广东", hasData: true, detail: "深圳、中山、佛山 2022；中山、佛山 2023；惠州 2025" },
    { region: "华南", province: "广西", hasData: false, detail: "南宁、柳州、桂林均未检索到" },
    { region: "华南", province: "海南", hasData: false, detail: "仅转载公安部全国报告" },
    { region: "西南", province: "重庆", hasData: true, detail: "2022、2023、2024 连续三年" },
    { region: "西南", province: "四川", hasData: true, detail: "全省 2024–2025；成都 2022/2024/2025；德阳、宜宾 2025" },
    { region: "西南", province: "贵州", hasData: false, detail: "贵阳未检索到 2022–2025 年度榜" },
    { region: "西南", province: "云南", hasData: true, detail: "全省 2022、2023、2025（总榜口径）" },
    { region: "西南", province: "西藏", hasData: false, detail: "未检索到公开官方数据" },
    { region: "西北", province: "陕西", hasData: false, detail: "西安、咸阳仅有重名查询" },
    { region: "西北", province: "甘肃", hasData: false, detail: "兰州未发布年度榜" },
    { region: "西北", province: "青海", hasData: false, detail: "仅见 2021 年省级榜" },
    { region: "西北", province: "宁夏", hasData: true, detail: "银川 2022" },
    { region: "西北", province: "新疆", hasData: false, detail: "乌鲁木齐未发布年度榜" }
  ];

  /* ---------------- 七、来源清单 ---------------- */
  const sources = [
    { id: 1, title: "《二〇一九年全国姓名报告》发布", url: "https://www.mps.gov.cn/n2254098/n4904352/c6874655/content.html", publisher: "公安部", type: "官方" },
    { id: 2, title: "《二〇二〇年全国姓名报告》发布", url: "https://www.mps.gov.cn/n2254314/n6409334/c7726021/content.html", publisher: "公安部", type: "官方" },
    { id: 3, title: "《二〇二一年全国姓名报告》发布", url: "https://www.mps.gov.cn/n2254314/n6409334/c8349265/content.html", publisher: "公安部", type: "官方" },
    { id: 4, title: "2022 年沧州新生儿“爆款”名字出炉：男“瑞泽”女“沐瑶”", url: "https://www.hebtv.com/19/19js/zx/tt/11046633.shtml", publisher: "沧州晚报 / 冀云", type: "官方地方" },
    { id: 5, title: "2022 年杭州新生儿“爆款”名字公布", url: "https://www.hzzx.gov.cn/cshz/content/2023-01/18/content_8451639.htm", publisher: "杭州发布 / 杭州市公安局", type: "官方地方" },
    { id: 6, title: "多地公布新生儿爆款名字（杭州、宁波、衢州、佛山 2022）", url: "https://m.gmw.cn/2023-01/19/content_1303259715.htm", publisher: "光明网转广州日报", type: "官方转述" },
    { id: 7, title: "江苏两地公布去年新生儿爆款名（苏州、无锡 2022）", url: "https://m.gmw.cn/2023-02/20/content_1303289688.htm", publisher: "澎湃新闻 / 环球网", type: "官方转述" },
    { id: 8, title: "合肥新生儿，这俩名字第一！（2022）", url: "http://ah.people.com.cn/BIG5/n2/2023/0211/c358339-40297806.html", publisher: "人民网安徽", type: "官方转述" },
    { id: 9, title: "新生儿“爆款”名出炉，男女分别是……（郑州 2022）", url: "https://m.thepaper.cn/newsDetail_forward_22019623", publisher: "中原网 / 郑州警民通", type: "官方转述" },
    { id: 10, title: "最新统计出炉！深圳新生儿名字这些字使用频率高（2022）", url: "https://www.sznews.com/news/content/2023-09/06/content_30456385.htm", publisher: "深圳特区报", type: "官方转述" },
    { id: 11, title: "新生儿爆款名字出炉（十堰 2022、襄阳 2020–2022）", url: "https://m.thepaper.cn/newsDetail_forward_22080483", publisher: "湖北发布", type: "官方转述" },
    { id: 12, title: "2022 年重庆新生儿取名：男宝“瑞霖”第一，女宝“欣怡”居首", url: "http://m.toutiao.com/group/7200746305906442786/", publisher: "重庆日报", type: "官方转述" },
    { id: 13, title: "2022 年云南省姓名报告：新生儿“梓涵”第一", url: "http://m.toutiao.com/group/7185199183060533793/", publisher: "云南发布", type: "官方转述" },
    { id: 14, title: "银川新生儿“爆款”姓名是……（2022）", url: "https://m.thepaper.cn/newsDetail_forward_22018123", publisher: "银川发布", type: "官方转述" },
    { id: 15, title: "榜单大翻新！2023 中山新生儿爆款名字出炉", url: "http://www.zsnews.cn/news/index/view/cateid/35/id/719620.html", publisher: "中山网", type: "官方转述" },
    { id: 16, title: "重庆发布 2023 年新生儿取名排行榜", url: "https://pacq.gov.cn/archives/162438.html", publisher: "重庆法治报 / 重庆长安网", type: "官方转述" },
    { id: 17, title: "最新排行出炉！云南省叫这个名字的人最多（2023）", url: "https://m.yunnan.cn/system/2024/01/09/032902715.shtml", publisher: "春城晚报 / 云南网", type: "官方转述" },
    { id: 18, title: "它已连续 6 次卫冕！浙江宝宝最新爆款名字出炉（2023）", url: "http://www.shaoxing.com.cn/p/3172810.html", publisher: "绍兴网 / 浙江公安", type: "官方转述" },
    { id: 19, title: "“茗泽”“一诺”最受青睐：2023 年合肥新生儿爆款名字出炉", url: "https://szb.ahnews.com.cn/ncb/pc/con/202401/05/c1012280.html", publisher: "安徽日报农村版", type: "官方转述" },
    { id: 20, title: "福州新生儿爆款姓名出炉（2024）", url: "https://m.fznews.com.cn/fzxw/20250124/yBUdL95ni4.shtml", publisher: "福州晚报", type: "官方转述" },
    { id: 21, title: "“浩宇”“汐玥”第一！2024 年四川新生儿名字爆款", url: "https://m.gmw.cn/2025-01/13/content_1303945955.htm", publisher: "中国青年网 / 光明网", type: "官方转述" },
    { id: 22, title: "重庆警方发布 2024 年新生儿入户用名排行榜", url: "https://gaj.cq.gov.cn/sy_245/bmdt/202501/t20250123_14202140.html", publisher: "重庆市公安局", type: "官方" },
    { id: 23, title: "江苏一地最新公布新生儿“爆款”名字（淮安 2024）", url: "https://m.gmw.cn/2025-01/05/content_1303939534.htm", publisher: "潇湘晨报 / 江苏新闻", type: "官方转述" },
    { id: 24, title: "2024 年临沂新生儿爆款姓名出炉：第一是……", url: "https://m.thepaper.cn/newsDetail_forward_30089380", publisher: "费县发布 / 临沂公安", type: "官方转述" },
    { id: 25, title: "2025 四川新生儿爆款名字出炉：“雨桐”“锦程”逆袭登顶", url: "http://sc.people.com.cn/BIG5/n2/2026/0104/c379470-41462615.html", publisher: "人民网四川 / 华西都市报", type: "官方转述" },
    { id: 26, title: "2025 宜宾新生儿爆款名字：男“锦程”女“锦汐”", url: "http://m.toutiao.com/group/7598007613210182194/", publisher: "川观新闻", type: "官方转述" },
    { id: 27, title: "2023 年新生儿爆款名字出炉！男女榜首分别是…（佛山）", url: "http://www.cditv.cn/show/4813-1709507.html", publisher: "北青网", type: "官方转述" },
    { id: 28, title: "连续多年霸榜，女宝们最爱叫“一诺”，2023 杭州新生儿爆款名字来了", url: "https://tidenews.com.cn/news.html?id=2690545", publisher: "潮新闻", type: "官方转述" },
    { id: 29, title: "此地新生儿“爆款”名字出炉！排名第一的是……（四川 2024）", url: "https://m.gmw.cn/2025-01/11/content_1303945101.htm", publisher: "新华网", type: "官方转述" },
    { id: 30, title: "汐玥、瑞泽第一！成都 2024 年新生儿名字还有这些爆款", url: "http://m.toutiao.com/group/7464246938499547648/", publisher: "成都公安", type: "官方地方" },
    { id: 31, title: "2024 南通最火新生儿名字出炉：男“沐辰”、女“沐瑶”", url: "http://www.zgnt.net/jhwbszb/pc/att/202501/20/4211a741-6fe4-44d7-a97a-5363516db8da.pdf", publisher: "南通公安", type: "官方地方" },
    { id: 32, title: "福建两地公布新生儿爆款名字！（福州/莆田 2025）", url: "http://fjnews.fjsen.com/wap/2026-01/23/content_32121315.htm", publisher: "东南网", type: "官方转述" },
    { id: 33, title: "2025 成都新生儿爆款名字揭晓", url: "https://m.gmw.cn/2026-01/07/content_1304294265.htm", publisher: "四川日报 / 成都公安", type: "官方转述" },
    { id: 34, title: "2025 成都新生儿爆款名出炉，“沐宸”“锦汐”登顶，3609 人用“泽”字", url: "http://static.cdsb.com/micropub/Articles/202601/9eb41a377956164727ac8bd8b8119b0a.html", publisher: "红星新闻", type: "官方转述" },
    { id: 35, title: "一地 2025 年“爆款”名字出炉！（云南）", url: "http://m.toutiao.com/group/7595831054297039406/", publisher: "光明网 / 云南警方", type: "官方转述" },
    { id: 36, title: "男“锦程”女“汐玥”，德阳娃的名字越来越有古韵", url: "https://www.deyang.gov.cn/xwdt/bmdt/1940017.htm", publisher: "德阳日报", type: "官方转述" },
    { id: 37, title: "爆款出炉！你家娃上榜了吗？（惠州 2025）", url: "https://content.foshanplus.com/newsDetails.html?newsId=300340739", publisher: "南方 plus", type: "官方转述" },
    { id: 38, title: "被“梓”掉的一代：谁限制了起名的想象力？", url: "https://news.cctv.com/2019/09/20/ARTIlqu6JjoETDw6Ly3VSdkm190920.shtml", publisher: "央视网", type: "媒体分析" },
    { id: 39, title: "小学新生起名褪去“网红风”，多元审美成主流", url: "https://news.china.com/socialgd/10000169/20260904/49720690.html", publisher: "中华网", type: "媒体分析" },
    { id: 40, title: "从“子涵”到“扶苏”，花名册换了一茬人", url: "http://www.hangzhou.com.cn/pinglun/content/2026-09/07/content_9301046.htm", publisher: "杭州网", type: "媒体评论" },
    { id: 41, title: "中国重名最多 50 姓名公布，“张伟”居首近 30 万人", url: "https://news.cctv.com/society/20070725/105888.shtml", publisher: "央视网转载", type: "不可引用" }
  ];

  /* ---------------- 八、时代用字分组（产品可直接用） ---------------- */
  const eras = {
    legacy: {
      label: "2010s 高撞名", chars: ["梓", "子", "轩", "萱", "涵", "宇", "浩", "欣", "怡", "彤"],
      names: ["梓轩", "梓涵", "子轩", "子涵", "浩然", "浩宇", "宇轩", "欣怡", "诗涵", "梓萱"],
      hint: "上一代模板名，当前仍是大姓重灾区的存量"
    },
    current: {
      label: "2020s 高撞名", chars: ["泽", "辰", "沐", "汐", "玥", "诺", "瑞", "宸", "锦"],
      names: ["瑞泽", "沐宸", "沐辰", "茗泽", "子屹", "汐玥", "一诺", "若汐", "锦程"],
      hint: "近五年跨省同步登顶的模板名"
    },
    emerging: {
      label: "2025+ 新兴", chars: ["锦", "书", "安", "璟"],
      names: ["锦程", "锦汐", "书瑶", "雨桐", "铭泽", "昱珩"],
      hint: "上升快、随时可能变成新扎堆"
    }
  };

  /* ---------------- 派生逻辑 ---------------- */
  /* 2010s 历史高撞名用字：即使新榜单不再出现，也要保留在壁垒清单里，
     否则存量重名（很多孩子已经叫这些名字）会被漏判。 */
  const LEGACY_CORE_CHARS = ["梓", "涵", "沐", "宸", "汐", "诺", "睿", "轩", "萱", "怡", "彤", "泽", "浩", "子", "一", "欣", "辰"];

  /* 历史正文里用过的通用用字串，作为“高”档的兜底集合 */
  const LEGACY_COMMON_CHARS = "雨欣怡宇浩轩子涵梓诺一依可心语妍佳嘉俊杰晨曦诗雅静博文思梦婷玥睿".split("");

  /* 把一条榜单里的名字拆成用字，并记录来源，便于回溯 */
  function collectChars(record) {
    const out = [];
    ["boys", "girls", "total"].forEach(function (key) {
      (record[key] || []).forEach(function (name) {
        if (name && name.length <= 3) out.push.apply(out, name.split(""));
      });
    });
    (record.charsMale || []).forEach(function (ch) { out.push(ch); });
    (record.charsFemale || []).forEach(function (ch) { out.push(ch); });
    return out;
  }

  /* 判断榜单是否属于“近期”口径（2023 年及以后），用于计算当前爆款字 */
  function isRecent(record) {
    return String(record.year).indexOf("2023") === 0 ||
           String(record.year).indexOf("2024") === 0 ||
           String(record.year).indexOf("2025") === 0;
  }

  /* 生成壁垒清单：
     - blacklistFull  全国级整名（公安部全国重名榜）
     - blacklistGiven 近五年各地榜首名（跨区域同步即判极高）
     - coreChars      近期榜单出现 >=2 次的字 + 历史高撞名字
     - commonChars    近期榜单出现 >=1 次的字 + 历史高撞名字 + 历史通用字
     返回值为纯数据，不修改上面的原始数组。 */
  function derive() {
    const givenHits = {};
    const givenOrder = [];

    function addGiven(name, year, area) {
      if (!name || name.length > 3) return;
      if (!givenHits[name]) { givenHits[name] = []; givenOrder.push(name); }
      givenHits[name].push({ year: year, area: area });
    }

    /* 全国榜首同样视为极高风险名 */
    nationalNewborn.forEach(function (r) {
      addGiven(r.boys[0], r.year, "全国");
      addGiven(r.girls[0], r.year, "全国");
    });

    /* 地方榜首（含总榜第一） */
    localRankings.forEach(function (r) {
      addGiven(r.topBoy, r.year, r.area);
      addGiven(r.topGirl, r.year, r.area);
      addGiven(r.topTotal, r.year, r.area);
    });

    /* 用字频次：只统计 2023 年及以后的榜单，反映“当前”撞名风险 */
    const charCount = {};
    const charOrder = [];
    localRankings.filter(isRecent).forEach(function (r) {
      collectChars(r).forEach(function (ch) {
        if (!ch) return;
        if (!charCount[ch]) { charCount[ch] = 0; charOrder.push(ch); }
        charCount[ch] += 1;
      });
    });

    const recentCore = charOrder.filter(function (ch) { return charCount[ch] >= 2; });
    const recentAll = charOrder.slice();

    /* 历史字在前，保证“梓/涵/轩”这类存量重名不会被新数据挤掉 */
    const coreChars = LEGACY_CORE_CHARS.concat(recentCore).filter(function (ch, i, arr) {
      return arr.indexOf(ch) === i;
    });
    const commonChars = coreChars.concat(recentAll, LEGACY_COMMON_CHARS).filter(function (ch, i, arr) {
      return arr.indexOf(ch) === i;
    });

    return {
      blacklistFull: officialRepeatNames.map(function (x) { return x.name; }),
      blacklistGiven: givenOrder,
      givenHits: givenHits,
      coreChars: coreChars,
      commonChars: commonChars,
      charCount: charCount,
      eras: eras
    };
  }

  /* 统计信息补齐（避免手写数字与数据不一致） */
  meta.localRecordCount = localRankings.length;
  meta.sourceCount = sources.length;

  return {
    meta: meta,
    officialRepeatNames: officialRepeatNames,
    singleCharTop: singleCharTop,
    doubleCharTop: doubleCharTop,
    legacyCharTop: legacyCharTop,
    nameStructure: nameStructure,
    nationalNewborn: nationalNewborn,
    localRankings: localRankings,
    charTrend: charTrend,
    dupSamples: dupSamples,
    coverage: coverage,
    sources: sources,
    eras: eras,
    derive: derive
  };
})();
