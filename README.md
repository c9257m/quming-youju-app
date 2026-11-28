# 取名有据 · 可部署版

姓名文化参考服务。排盘、定调、筛字、组名、盲评、冰箱贴三日全流程可跑通，订单与权限落在服务端；付费后每个通过盲评的名字都能单独生成报告。

## 技术结构

- **前端**：Next.js 15 App Router。原有视图层迁入 [app.js](src/legacy/app.js)，通过 [api.js](src/legacy/api.js) 调用真实接口，样式沿用原型。
- **规则引擎**：原型的 `engine.js` / `mock.js` / 调研数据转为 ESM 模块，放在 `src/lib/engine/`。其中排盘、字池、组名、盲评只在服务端运行；客户端仅打包展示层 [display.js](src/lib/engine/display.js)。
- **持久化**：仓储层 [repositories](src/lib/repositories/)（接口 + SQLite 实现），通过 `DB_DRIVER` 选择驱动，启动时自动建表。
- **身份**：匿名 httpOnly Cookie（`qmyj_uid`），项目与订单按访客绑定，不做账号体系。
- **权限**：档位、轮次、金额、报告姓名、分享资格全部由服务端判定，前端只做展示与请求编排。
- **报告**：服务端用 pdfkit 生成真实 PDF，中文字体由 `PDF_FONT_PATH` 指定。

## 一键启动（Docker）

Windows 下双击 `start.cmd`，或在 PowerShell 里执行：

```powershell
.\start.ps1              # 默认：按源码改动自动判断是否重建镜像
.\start.ps1 -Rebuild     # 强制重建镜像
.\start.ps1 -NoBrowser   # 不自动打开浏览器
```

脚本会依次完成：检测 Docker 引擎（未启动则拉起 Docker Desktop）→ 比对源码最新修改时间与镜像创建时间，有改动才构建 → 启动容器 → 轮询 `/api/health` → 打开 http://localhost:3000。

构建判定覆盖 `src/`、`public/`、`Dockerfile`、`.dockerignore`、`package.json`、`package-lock.json`、`next.config.mjs`、`tsconfig.json`；改这些文件下次启动自动重建，其余情况直接复用镜像。

## 本地运行

```bash
npm install
npm run dev            # http://localhost:3000
# 或生产模式
npm run build && npm start
```

另开一个终端可直接跑接口冒烟（需服务已启动）：

```bash
npm run smoke          # 默认 http://localhost:3000，可用 BASE_URL 覆盖
```

`npm run smoke` 会完整执行：健康检查 → 排盘 → 字池下发 → 组名 → 评审 → 下单 → 支付 → 独立报告 → PDF 下载 → 分享 → 恢复项目 → 限流拦截。

## 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `APP_URL` | 请求来源 | 生成分享链接的对外域名 |
| `APP_VERSION` | `1.0.0` | 健康检查返回的版本号 |
| `DB_DRIVER` | `sqlite` | 仓储驱动；目前仅 `sqlite`，新增驱动见下文 |
| `DATABASE_PATH` | `./data/app.db` | SQLite 文件路径 |
| `COOKIE_SECURE` | `false` | HTTPS 部署时设为 `true` |
| `PAYMENT_MODE` | `mock` | `mock` 模拟支付；`alipay` 走真实通道（需自行实现下单） |
| `PDF_FONT_PATH` | 自动探测 | 报告 PDF 的中文字体路径；未配置时按 simhei → simsun → Noto → wqy → msyh 顺序查找 |
| `PDF_FONT_FAMILY` | 依字体推断 | TTC 字体需要显式 PostScript 名，如 `NotoSansCJKsc-Regular`（显示名 `Noto Sans CJK SC` 会让 fontkit 解析失败） |
| `RATE_LIMIT_<BUCKET>` | 见「接口限流」 | 覆盖单个桶的每分钟额度，如 `RATE_LIMIT_ORDERS=10` |

## Docker 部署

```bash
cp .env.example .env   # 修改 APP_URL、COOKIE_SECURE
mkdir -p data && sudo chown -R 1000:1000 data   # 容器以 node(uid 1000) 运行，需可写
docker compose up -d --build
```

- 数据文件挂载在 `./data/app.db`，容器重建不丢数据。
- Linux 下如果跳过 `chown`，宿主目录属主为 root，容器内 SQLite 无法建库，启动会报 `SQLITE_CANTOPEN`。
- 健康检查：`GET /api/health`。
- 备份：先 `docker compose stop app`，再 `sqlite3 data/app.db ".backup 'backup.db'"`；WAL 模式下直接拷贝文件必须同时拷贝 `-wal`、`-shm`。

## 阿里云 ECS 部署步骤

1. 安全组放行 22 / 80 / 443，不要直接暴露 3000。
2. 安装 Docker 与 Compose 插件，拉取代码。
3. `cp .env.example .env`，把 `APP_URL` 改成正式域名，`COOKIE_SECURE=true`。
4. `docker compose up -d --build`。
5. Nginx 反向代理到 `127.0.0.1:3000`：

```nginx
server {
  listen 443 ssl http2;
  server_name your-domain.example;

  ssl_certificate     /etc/nginx/ssl/fullchain.pem;
  ssl_certificate_key /etc/nginx/ssl/privkey.pem;

  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
  }
}
```

6. 国内域名需完成 ICP 备案后 80/443 才会放通。

## 支付接入（当前为模拟）

`PAYMENT_MODE=mock` 时，`POST /api/orders/:id/pay` 在服务端直接结算，不产生真实扣款。接入支付宝时：

1. 在 [payment.ts](src/lib/payment.ts) 的 `createPaymentIntent` 中调用统一下单，返回 `payUrl`。
2. 新增 `POST /api/payments/alipay/notify`，验签后调用 [repositories/sqlite.ts](src/lib/repositories/sqlite.ts) 的 `settleOrder`（已实现幂等与档位只升不降）。
3. 前端支付后轮询 `GET /api/orders/:id` 等待状态变为 `paid`。
4. 订单金额只取自服务端 `DB.plans`，回调时需再次核对金额与订单号。

## 冰箱贴三日与独立报告

- 原观察期按自然日解锁评分、需要连续三天回访，用户容易断签，服务端也要处理封窗与补录，已整体移除。
- 现在第 6 步只给纸面自测提示：把名字写下来贴冰箱，连续三天每天读一遍，第 3 天再决定；程序不记录评分、不做日期校验。
- 付费档每个通过盲评的名字都可以单独生成报告：`state.reportName` 记录当前报告姓名，前端可切换，切换不消耗轮次。
- `PATCH /api/projects/:id` 只接受白名单字段，`reportName` 可写；观察期相关字段与接口已删除。

## 接口限流

进程内滑动窗口，key 为「桶名 + 客户端 IP」，默认窗口 60 秒：

| 桶 | 默认额度 / 分钟 | 覆盖变量 |
| --- | --- | --- |
| `orders` | 5 | `RATE_LIMIT_ORDERS` |
| `pay` | 10 | `RATE_LIMIT_PAY` |
| `generate` | 12 | `RATE_LIMIT_GENERATE` |
| `review` | 12 | `RATE_LIMIT_REVIEW` |
| `snapshot` | 10 | `RATE_LIMIT_SNAPSHOT` |
| `share` | 10 | `RATE_LIMIT_SHARE` |
| `free` | 10 | `RATE_LIMIT_FREE` |
| `report` | 10 | `RATE_LIMIT_REPORT` |
| `pools` | 60 | `RATE_LIMIT_POOLS` |

超限返回 429 `RATE_LIMITED`，并带 `Retry-After`、`X-RateLimit-Limit`、`X-RateLimit-Reset`。客户端 IP 取自 `X-Forwarded-For` 首段，Nginx 需按上文配置透传。内存计数只在单实例内有效，多实例部署需在 Nginx 或 Redis 再限一次。

## 报告 PDF

`GET /api/projects/:id/report.pdf` 实时生成，下载前校验：项目归属、档位已付费、报告姓名已通过盲评、评审版本完整、存在已支付订单。`?name=` 可指定候选，缺省使用 `state.reportName`。

- 字体：优先 `PDF_FONT_PATH`，否则依次探测 simhei / simsun / Noto / wqy / msyh；TTC 需配 `PDF_FONT_FAMILY`（PostScript 名）。
- 缺少可用字体时返回 503 `PDF_FONT_MISSING`；单个候选解析失败会自动尝试下一个。
- Docker 镜像已安装 `fonts-noto-cjk` 并预设字体变量。
- `postbuild` 脚本会把 pdfkit 的依赖闭包复制进 standalone 产物，避免运行时 `MODULE_NOT_FOUND`。

## 字库维护

- 字库数据在 `src/lib/engine/`（`db.js` 及调研数据），当前为 CHARLIB v2.3，共 1557 字（一级 952 / 二级 605 / 三级 0）。
- `npm run check:charlib` 校验字条目的必填字段、声调/笔画/等级/标签、`DB.combos` 与 `DB.surnameIdioms` 引用的字是否存在、方向卡示例字是否在库、是否有重复字，并禁止三级字入库；低于 380 字会告警。该脚本挂在 `prebuild` 上，构建时自动执行。
- 新增字走 `scripts/build-charlib.mjs`：人工字段写在 `scripts/charlib/extra-chars.json`，拼音、声调、笔画、规范等级由 `pinyin-pro` / `cnchar` / `togscc` 生成并校验，避免手写笔误。
- `DB.combos` 现有 670 条组名词条（verb 157 / pair 417 / func 96），新增词条写在 `scripts/charlib/extra-combos.json`，用 `node scripts/build-combos.mjs` 校验引用字是否在库、是否重复。
- 五行口径：草木归木、水雨归水、光火归火、山石土田归土、金属与文字言语类归金；玉部字（玉、瑞、瑜、琛、琬等）按《康熙字典》五行属土，全库统一归土。
- 出处口径：确有典籍原句的字标注原句；无可确证原句的字统一标注 `《现代汉语词典》第7版` 作为释义依据（`sourceKind=lexicon`），不虚构古籍原文。
- 出处覆盖：1557 字中 964 字有典籍出处（《诗经》313 / 《楚辞》147 / 《宋词》144 / 《唐诗三百首》86 / 《论语》57 / 《古文观止》51 / 《说文解字》48 / 《易经》27 / 《千家诗》18 / 《道德经》15 / 《礼记》11 / 《幼学琼林》11 / 其余典籍 36），593 字以《现代汉语词典》第7版为释义依据。
- 出处匹配口径：句子里必须同时出现该字的**义项词**才引用该篇——义项词只取两处可信来源，条目释义中含该字的词（如「桔梗」之于「桔」）与组名词条（如「枇杷」「兰舟」）。匹配不到义项词的字不写出处，落回词典依据，避免「字只是碰巧出现在诗里」的沾边引用。
- 出处回检：964 条出处已用脚本逐条回检，其中 679 条可由本地语料验证（诗经、楚辞、论语、礼记、易经、唐诗三百首、古文观止、千家诗、宋词、声律启蒙、幼学琼林、增广贤文、千字文，以及说文解字按字头比对），**0 条虚引**；679 条中 347 条义项词可在篇中直接检索到，287 条只对上单字，45 条为说文有字头但义项词未落在释文。另 285 条暂不可机检：其中 10 条写作「作者《篇名》」格式，3 条（涵、寻、揽）说文本地语料未收字头，其余出自《尚书》《周礼》《孟子》《荀子》《庄子》等尚未收录的典籍。说文以古字、异体作字头，查字时按春→萅、晨→曟、晴→夝、暖→煖、耀→燿、睿→叡、烨→爗、处→処对应。
- 出处降级记录：汐、曦、灯、钰、途原引《说文解字》，经比对说文无对应字头（多半为后起字，灯的本字为「锭」、途的本字为「涂」），已改写为词典依据，不保留无据的古籍出处。取自繁体语料的部分已用 OpenCC 繁简表统一转简体（「乾」例外，避免乾坤被转成干坤）。
- `GET /api/health` 返回当前字库版本与条目统计，便于上线核对。

## 多实例部署

- 仓储层 [repositories](src/lib/repositories/) 定义了 `Repository` 接口，SQLite 实现位于 `sqlite.ts`。
- 新增 MySQL / PostgreSQL：实现同一接口，在 [repositories/index.ts](src/lib/repositories/index.ts) 中按 `DB_DRIVER` 注册即可，路由层无需改动。
- 多实例时还需要：数据库换成共享实例、限流改 Redis、订单时间以数据库或统一时钟为准。

## 服务端强制规则

| 规则 | 免费 | 完整报告 | 家族协作版 |
| --- | --- | --- | --- |
| 价格 | ¥0 | ¥39 | ¥59 |
| 生成轮次 | 1 | 3 | 5 |
| 评审轮次 | 1 | 3 | 5 |
| 盲评名单上限 | 3 | 不限数量 | 不限数量 |
| 报告候选上限（生成独立报告） | — | 3 | 6 |
| 独立报告（每个通过候选） | 否 | 是 | 是 |
| 分享 / 下载 | 否 | 是 | 是 |
| 家庭投票 | 否 | 否 | 是 |
| 家族档案 PDF（合并候选 + 投票） | 否 | 否 | 是 |

档位能力只在 [tiers.ts](src/lib/tiers.ts) 判定，路由层不得直接比较档位字符串；金额与档位文案只从 `DB.plans` 读取，前端拿不到可篡改的价格来源。

- 生成与评审由服务端计数（`projects.round`、`projects.review_rounds`），前端改数字无效。
- 轮次只增不减，避免回退轮次重复消耗。
- 分享内容由服务端脱敏后写入 `shares` 表，分享页不读取出生信息与订单；同一项目下每个姓名各占一条记录，互不覆盖。

## 数据表

- `projects`：项目状态（`state_json`）、档位、生成/评审轮次、归档标记。
- `orders`：订单号、金额（分）、状态、支付渠道、第三方流水号。
- `shares`：分享 token、项目、姓名、脱敏后的分享内容。

## 剩余注意事项

- 字库已扩充至 1557 字（一级 952 / 二级 605 / 三级 0），后续增字请按 `scripts/charlib/extra-chars.json` 的字段口径补充并重跑 `npm run check:charlib`。
- 重名分级只依据 `naming-research.js` 收录的官方榜单样本；未进入样本的新增收字可能被低估，需持续补充官方数据源。
- 报告不再依赖自然日计时；三日自测是线下纸面动作，服务端只保留提示文案。
- 进程内限流不跨实例共享，多实例前需接入 Redis 或 Nginx 限流。
- SQLite 适用于单机；多实例前请先切换驱动。
