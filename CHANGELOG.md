# Changelog

本仓遵循 [SemVer](https://semver.org/lang/zh-CN/)：使用者可见的行为变化才升主版本/次版本，纯内部重构走修订号。

## [0.5.8] - 2026-12-15

### 修复（使用者可见）

- **鉴权宿主上 boot 清单恒 401 ⇒ 面板里永远是「加载状态未知」**（issue #1）：`lib/state.js#fetchBootEntries`
  原来只发不带任何凭据的 `fetch`。现在**同进程优先**读宿主公开的 `ctx.clientModules.graph()`
  （不打 HTTP、不需要凭据）；旧宿主没有该服务时回退 HTTP，并支持新配置键 `bootHeaders`
  （插件 config 对象 / 环境变量 `DSH_ECOSYSTEM_PANEL_BOOT_HEADERS` 写 JSON 对象串 / 配置文件同名键），
  例如 `{"cookie":"…"}`。
- **不配 = 原行为**：不带任何头；401 仍是 `bootEntries: null` + 黄·未知（绝不降级成 0 条）。
  配错凭据仍 401，错误文案会写明「已带 bootHeaders，但未被接受」。`meta.config` 只列头名、不泄露值。
- **「插件挂载不上」两条误判**（issue #1 附带报告）：`collectClientGraph()` 的 B 层现在认 insert.name 的
  两种宿主合法写法 —— 相对路径（相对 patch 文件所在目录，如 `./index.js`）与包内子路径导出
  （如 `billion-context/dsh-compaction-gate`，含 `@scope/pkg/sub` 与 `exports` 的 `./*` 通配）——不再误红。
  解析不到的仍判红，但文案改成针对该写法的建议，不再叫用户「改成包真名」。
- **随机端口实例的 webUrl 提示**（issue #1 附带报告）：`README.md` / `README.en.md` 配置表点明
  「端口必须显式配置」；抓取失败时 `bootError` 也提示核对 `webUrl`。

### 测试

- 新增 `scripts/test-boot-auth.mjs` 36 条（配置层 / 401 HTTP 回退 / 同进程优先 / 预热透传）、
  `scripts/test-insert-spec.mjs` 13 条（insert.name 两种合法写法 + 反例）；
  `npm run test:all` 合计 193 通过 / 0 失败；`npm run verify` 脱敏扫描 29 文件 / 7242 行 / 命中 0。

## [0.5.7] - 2026-11-09

### 修复（使用者可见）

- **宿主 API 变了不再拖崩 profile**：服务端启动先探测 `ctx.effect` 与 `webServer.register`
  （服务名可被 `DSH_ECOSYSTEM_PANEL_WEBSERVER_SERVICE` 覆盖），缺了打一行
  `[@kira905/dsh-ecosystem-panel] 宿主缺 <API>（版本可能不匹配），本插件已跳过，不影响其它插件`
  后整插件 no-op；`ctx.effect` 里注册 `/state` 路由失败也改成 warn + 清理
  （此前会 rethrow，同样能连累整个 profile）。客户端只依赖 `ctx.effect`，缺失时同样一行 warn + no-op。
- **服务名覆盖真正生效**：取 web server 改走 `ctx.get(服务名)` → `ctx[服务名]` 两级兜底。
  过去写死 `ctx.webServer`，设了覆盖环境变量反而取不到服务。

### 影响面

宿主 API 齐全时行为与 0.5.6 一致（原有 124 条测试全绿，新增 `scripts/test-fail-soft.mjs` 20 条）。
**无需迁移动作**。

## [0.5.6] - 2026-11-09

### Changed

- **面板卡片宽度 780px → 680px**：宽窗口下两侧留白太少 —— 窗口约 900px 时卡片要占八成以上，
  看着像"贴着左右边撑满、跟着界面宽度走"。窄窗口仍按 `100vw - 48px` 自适应收缩，不会溢出。
  （主人 2026-11-09 08:30 当面定的值。）

## [0.5.5] - 2026-11-09

### Fixed

- **「刷新」按钮现在真的重取「客户端装配」**：这一类判的是"你刚把哪个目录改坏 / 改回来了"，
  过去跟着 5 分钟 TTL 走 —— 照面板的话把东西改回来、再点刷新，还显示旧结论，
  等于把人往沟里带。按钮现在带 `refresh=1`，服务端据此连这一类一起重算
  （静默那次后台刷新（`silent`）仍走缓存，不额外加压）。

## [0.5.4] - 2026-11-09

### Fixed（0.5.2/0.5.3 的同日修订，**请直接装 0.5.4**）

- **「客户端装配」在真机上整类不可得**：`dsh.bundle.patch` 可以是**字符串数组**（宿主自己的
  `@deepseek-ai/dsh-base` 就是 5 个 patch 文件），0.5.2/0.5.3 只按字符串处理，
  `path.resolve()` 收到数组直接抛 `The "paths[1]" argument must be of type string`，
  这一格降级成「不可探测」，整类形同不存在。现在数组/字符串两种写法都扫。
  夹具把 `dual-owner` 的 patch 改成数组，兼作回归。
- 附带读数：真桌面版（`profiles/desktop`）上本条从「不可探测」变成正常出数（0.5.4 实测）。

## [0.5.3] - 2026-11-09

### Fixed（0.5.2 的同日修订，**装 0.5.2 的请直接升 0.5.3**）

- **core 包不再报「缺模块」**：`@deepseek-ai/dsh-base` / `dsh-web-app` 这类随宿主主包发行、
  profile 里本来就没有实体目录的包，按 `coreBundles` 白名单跳过（与「插件包」类目同一张白名单）。
  0.5.2 会把它们误报成红。
- **external 判定改成按「包的真名」而不是目录名**：npm 别名安装（`"x": "npm:@s/x"`）会让目录叫
  `x`、`package.json#name` 却带 scope，而 boot graph 的行 id 用的是后者 —— 按目录判会把
  「名字对不上」误判成「实体在但没挂」，给出的修法也是错的。
- **反假阳性**：同一条 `dsh.client.external` 里**同时列了真名与裸名**、且真名那份装着也挂了 ⇒
  裸名那条不报红（典型形态：代码先试 `@s/x`，裸名是历史残留）。
- 夹具补两条断言（core 白名单 + 双名反假阳性），通过数 60 → 61。

## [0.5.2] - 2026-11-09

### 变更（使用者可见）

- **默认读"正在跑的那个 profile"，不再写死 `web`。** 桌面版（Electron）用的是
  `<数据根>/profiles/desktop`：过去本面板永远只读 `profiles/web`，于是在桌面版上把某个包
  改坏，面板读数**一个数都不变**（2026-11-09 A-8 关 4 实测，受控破坏前后都是
  45 正常 / 21 风险 / 0 异常 / 66 项）。取值链：显式配置（cli/env/配置文件）＞
  宿主报的 `profileContext` ＞ 默认 `web`；标题里现在写着 `（profile: desktop）`，
  不翻源码就能看出它读的是谁。
- **新增「客户端装配」类目**（第七张标签页，`GET /state` 的 `groups.client`）。这一类专门抓
  "文件全在、读数全绿、界面上却什么都没有"的那一类坏法，每条红项都给**三段**：
  **缺什么 / 该改哪个文件（或装哪个包）/ 改完怎么验证**。四类病灶：
  1. 组合列表（`dsh.profile.bundles`）里有、`node_modules` 里没有实体目录；
  2. 包自带的 `cordis.patch.yml` 里 `name:` 与自己的 `package.json#name` 不一致
     （**这就是 2026-11-09 那个"装完侧边栏没有管家面板、且没有任何报错"的真凶**：
     宿主解析不到那一行 ⇒ 宿主半不挂 ⇒ 它的 `dsh.client` 也不会进 boot graph）；
  3. 声明了 `dsh.client` 却没有 `exports["./client"]`、或指向的浏览器 bundle 不存在；
  4. `dsh.client.external` 里的名字不等于任何已装包的 `package.json#name`
     （同步 `require` 必 MISS ⇒ 整个客户端 bundle 在 factory 顶层就抛）。
  判定**全离线**（不抓 boot、不联网）：boot 图里有没有那一行，取决于"宿主半挂没挂"，
  而挂没挂由组合列表 + 自带 patch 的 name 解析结果决定，两样都在磁盘上。

### 不变

- 顶栏那行「N 正常 / N 风险 / N 异常」的**分母不变**（仍是 bundles / inserts / patches /
  skills / decoupling 五类）：新增类目只在自己的标签页上有计数，历史读数可与旧版直接比。
- API 形状向后兼容：只新增 `groups.client` 与 `meta.profileName`，没有删除或改语义。

### 夹具

- `test-fixture.mjs` 新增 [1b] 段：四类病灶各一条 + **阴性对照**（完全健康的包不得产出任何行），
  含"给人话行号"（patch 第 N 行）与"每行必须带齐三段"的断言；通过数 50 → 60。

## [0.5.1] - 2026-11-06

### 变更（使用者可见）

- **不再用 `peerDependencies` 声明宿主版本**，也不再带 `peerDependenciesMeta`。
  原因见 README「支持哪个版本的 DSH」：那句区间在每一个真实宿主上都会误报，纯噪音。
- 支持范围改为写在 README（DSH **0.2.x**），靠**运行时特性探测 + 降级**而不是靠包管理器卡版本。
- `engines.dsh` 同步放宽为 `>=0.2.0`。

### 影响面

装的时候不再出现 `missing peer @deepseek-ai/dsh` 这类警告；API 与行为无变化，**无需迁移动作**。

## [0.5.0] - 2026-10-30

### Added

- **首屏三件：SWR + 周期预热 + 分片取数（含单飞 / 超时预算 / 局部降级）+ 页脚 SLI** —— 数据块自带 `fetchedAt`，过期判据 = `now - fetchedAt > ttlMs`（缺省 **300 s**，出处 = 文档仓《只读监控面板的设计纪律》§3.2「复用既有的五分钟节奏，不新增定时作业」）；过期先渲染旧值并标「旧了 N 秒」、后台刷新回来再替换，冷启动阻塞取真值并**单独记 `coldMiss`**（不许把冷启动算成命中）；周期预热**缺省关闭**（配置层 + 三个环境变量口：`WARMUP` / `WARMUP_MS` / `WARMUP_SOURCES`，缺省只预热纯本地五源），周期与 TTL 同源；数据源清单参数化为 `lib/state.js` 的 `SOURCES`（加源不改装配主流程，运行时也可 `registerSource()`），同一源同一时刻只允许一次在途取数（并发请求共享它），每源单独超时 + 整页总预算，某源超时/报错/未配置 ⇒ **只有那一格**标「不可探测 + 原因」、其余照出；页脚一行给 SLI：取数耗时（每源 + 总）/ 命中率（命中 · 未命中 · 冷启动分开）/ 降级次数（每源）/ 预热状态。新增夹具四件（`test-swr` / `test-warmup-negctl` / `test-singleflight` / `test-degrade`，其中预热**阴性对照**关掉后必须看得见冷窗：冷启动 0 → 10、首屏 1 ms → 159 ms）+ 新文件行级同源度自查 `sim-selfcheck.mjs`（7 个新文件最高 22.4%，全部 < 50%）。`GET /state?refresh=all` 可整屏丢缓存重取。

### Fixed

- **boot 清单把 HTTP 401 当成"空清单"**（隔离实例实测）：需要 token 的实例（`/?token=…`）对服务端的无 cookie 抓取回 401，旧代码把 401 的正文当宿主 HTML、解析出 0 条 ⇒ 每一行插件都报「boot 无 client 条目（疑似未加载/崩溃）」。现在**非 2xx 一律按"抓不到"处理**（`meta.bootEntries = null` = 未知，`bootError` 写明状态码），插件行如实显示「加载状态未知」；夹具新增 401 断言。

## [0.4.5] - 2026-10-19

### Fixed

- 🔴 **侧边栏齿轮上方的面板按钮在 DSH 0.2.0 主包上不出现 —— 已修**。`lib/client.js` 的
  `__ModuleLoader__.load({ id })` 登记的是旧名 `dsh-ecosystem-panel`，而 0.2.0 的
  `dsh-client-modules` 按**条目 id = 包名**（`@kira905/dsh-ecosystem-panel`）找 factory ⇒
  资源 HTTP 200、控制台报 `loaded without registering … via __ModuleLoader__.load`，
  插件永不挂载。本版把登记 id 改成包名。
  影响面：**只影响浏览器端是否挂载**；host 半（`/api/dsh-ecosystem-panel/state` 与只读体检脚本）
  此前一直可用。
- 说明：本仓 `lib/` 是**手写源码**（无构建步骤、无 `src/`），因此没有「改 src 再 build」这一步，
  `lib/client.js` 就是源头。

## [0.4.4] - 2026-10-16

### Changed

- 🔴 **许可**：**自本版起为 `AGPL-3.0-only` + 商业授权（双许可）**。README 中英双份的「许可」段此前只讲 AGPL，本版补**商业授权**段（`LICENSE` 与 `package.json#license` 不变）。⚠️ 术语必须读准：**AGPL 本身不禁商用**（AGPL / MIT / Apache 本身都不禁商用，AGPL 只要求**衍生作品也开源**）；「+ 商业授权」= **双许可** —— 「要么按 AGPL 衍生开源、要么取得商业授权」。
- **宿主兼容区间据实补齐 + 端到端实测**：此前 `peerDependencies` 是**空对象**（不声明 ⇒ 宿主不校验也不保证）；本版补为 **`>=0.2.0-rc.2 <0.3.0`**。依据 = **隔离实例（端口 3090，主包 `0.2.0-rc.2`）上的真装真跑**：本仓 `scripts/verify-state.mjs`（只读六类体检）对运行中的实例 **rc=0 跑通**；客户端半 `client.js` 出现在实例启动 HTML 的插件资源清单里。README 同步写明「**实测过的宿主版本**」与「**未实测不作承诺**」。
- **本轮无代码与行为改动**（推送内容为 `package.json` + `README.md` / `README.en.md` + 本文件）。

## [0.4.3] - 2026-10-12

### Changed

- **本轮文档更新（本次发版内容）**：新增**英文 README**（`README.en.md`，与中文 `README.md` 内容对等、章节 1:1）—— 补齐文档仓《发布说明》§4.8「组件仓 README 英文必备」的语言政策欠账（开源主档待办 24）；中文 README 顶部加英文版互链。本轮**无代码与行为改动**（推送内容为改动后的 `README.md` + 新增 `README.en.md`）。

## [0.4.2] - 2026-09-28

### Changed

- **本轮文档更新（本次发版内容）**：README 新增**「设计依据」节**（回链文档仓的具体章节，补齐文档仓 §4.2 / §4.3 规定的组件仓必备节）；「相关组件」互链节补入两件新发布的伴生组件。本轮**无代码与行为改动**（推送内容仅 `README.md`）。

## [0.4.1] - 2026-09-22

### Changed

- **本轮文档更新（本次发版内容）**：README 新增「相关组件」互链节（回链同系已发布组件）；「宿主版本兼容区间」按 2026-09-21 静态兼容性审计更新（未实测项已如实标注）。本轮**无代码与行为改动**（推送内容仅 `README.md`）。

## [0.4.0] - 2026-09-21

首个开源形态版本（通用化改造）。

### Added

- **配置层 `lib/config.js`**：所有路径 / 清单 / 白名单 / 文案统一走
  `显式传入 > 环境变量 > 配置文件 > 自动探测 > 内置默认`，并输出「配置来源自证」（每个键从哪读到的）。
- **清单外置**：补丁清单、升级规则表、断裂符号表、包名简介字典默认全空，由使用者用配置文件提供；
  字符串里支持 `${HOME}` / `${PROFILE_NM}` / `${MAIN_NM}` / `${MAIN_PKG_DIR}` 占位符。
- **`lib/host-protocol.js`**：自带的宿主服务名常量（本插件只用 `webServer` 一个），
  可经 `DSH_ECOSYSTEM_PANEL_WEBSERVER_SERVICE` 覆盖；发布集不再携带宿主适配层生成副本。
- **`examples/`**：五份可直接抄的配置示例（总览 / 补丁清单 / 升级规则 / 断裂符号 / 简介字典）。
- **`scripts/verify-source.mjs`**：发布前静态验证（语法 + 配置层行为断言 + 脱敏扫描，标识靠 `BUILD_*` 注入）。
- **`scripts/test-fixture.mjs`**：干净临时路径上的端到端夹具，现场造最小数据根与四个外部工具 stub。
- **`scripts/verify-state.mjs`**：不依赖 GUI 的只读状态验证器（打印六类结果 + 配置来源自证）。
- **停用类目**：`disabledGroups` 可把某一类整组标为「已按配置停用」（显式提示，且不计入汇总）。
- **文案可覆盖**：`text.title` / `text.note` / `text.tabs` 经服务端 `meta.ui` 下发给前端。

### Changed

- 数据根解析口径改为 `DSH_ECOSYSTEM_PANEL_HOME` > `DSH_HOME` > `~/.dsh`（不再读取其它内部变量名）。
- 前端类目名中性化：`patch insert`、`补丁健康`（原为更口语化的内部说法）。
- 面板版本号改为从自身 `package.json` 读（原来写死在源码里）。
- 外部脚本路径全部改为配置层解析（原来部分写死在源码里）。

### Fixed

- **boot 清单不可用时会假绿**：宿主未响应或基址配错时，声明了 client 能力的插件原来仍显示 🟢；
  现在判 🟡 并说明「加载状态未知」（读不到 ≠ 已加载）。
- **档位 CLI 路径不随配置层解析**：有配置覆盖（隔离实例 / 夹具 / 使用者自定义路径）时，
  原来会静默退回默认路径；现在按当前配置取。
- **`disabledGroups` 只认字符串形态**：显式传数组时被静默忽略（当成了"未设置"）；现在数组 /
  逗号分隔字符串 / 不设三种形态都认，并在来源自证里标明来自哪一层。
- 清单文件坏 JSON 时不再有任何副作用：回落空表并把原因记入 `meta.configErrors`。

### Breaking

- 环境变量前缀统一为 `DSH_ECOSYSTEM_PANEL_*`；旧的内部变量名不再读取。
- 补丁清单 / 升级规则表 / 断裂符号表**默认空**：从内嵌清单的旧版迁移时，需要把原来的清单导出成
  JSON 并用 `*_FILE` 配置项指过来（否则 ③ 显示「未配置 ⇒ 不可判定」）。
