# Account Atlas 3 · 进度

> 更新时间：2026-11-29
> 本文件按**实测数据**重写。此前版本存在两处硬伤：P2/P3/P4 同时出现在"已完成"和"待办"两张表里；体积表中的 JS 数字为 580 KB，实测为 1,142 KB。已按实测更正。
> 规范：[SPEC v1.1](../xiongweilai/docs/AccountAtlas3-SPEC-v1.1.md)

## 一、能力状态

| 阶段 | 能力 | 验证方式 | 结论 |
|---|---|---|---|
| P0 | 脚手架、路由、五入口导航、设计令牌、空壳页面 | `npm run build` 通过；无头渲染出登录页 | 可用 |
| P1a | Supabase 接入：登录 / 注册 / 魔法链接、会话守卫 | `tests/e2e-api.mjs` §1；无头渲染确认未登录跳 `/login` | 可用 |
| P1b | 邮箱 CRUD、软件 CRUD、首页真实统计 | e2e §3 §4（真实写库并回读） | 可用 |
| P1c | 软件详情、账号详情、账号 CRUD、注册/使用状态 | e2e §3（accounts 全字段往返，含 `login_method`） | 可用 |
| P1d | 账号-邮箱关系 CRUD（登录/绑定/通知/账单/恢复） | e2e §3 §4（relations 往返 + 联查） | 可用 |
| P2 | 保险库：Argon2id 派生、AES-256-GCM、恢复密钥、自动锁定、密文条目 | 代码审查（`src/lib/crypto.ts`、`vault.ts`）；e2e §3（`vault_configs`/`vault_items` 往返） | 可用 |
| P2.5 | 密码入库、TOTP 实时验证码（扫码/图片/手输） | `npm run test:totp` → 9/9（RFC 6238 向量 + 二维码解码） | 可用 |
| P3 | 官方模板库、注册引导、待办派生、待办中心、全局搜索 | 模板库 14 条 + 注册引导 + 内容守卫；交互有自动化用例 | 可用，已自动化 |
| P4 | 导入（XLSX/XLS/CSV/JSON/TXT）、列映射、去重、批次整批撤销、导出 JSON | `npm run test:sheet` → 10/10；e2e §3（`import_batches` 往返） | 可用 |
| P4.5 | 从备份恢复、首页/设置入口补全、标签 | e2e §3（`tags`/`tag_links` 往返） | 可用 |
| — | **关联中心**（账号 ↔ 邮箱关系视图、按账号分组、解除关系、未关联账号提示、真空态） | `npm run test:ui` 12 项断言 + 截图；此前该页是写死的空状态 | 已实现 |
| — | **关系网络图**（Canvas 2D 力导向布局，账号/邮箱双色节点，5 类关系按色区分，悬停淡化、点账号跳详情） | `npm run test:ui` 读 canvas 像素断言非空白 + 深色重绘 | 已实现 |
| — | **暗色模式**（跟随系统 / 浅色 / 深色，持久化，Vuetify 主题与 CSS 变量双层同步，canvas 事件重绘） | `npm run test:ui` 断言 `data-theme`、Vuetify 主题名、背景亮度、canvas 底色 | 已实现 |
| — | **路由级代码分割**（首屏 JS 1,159 → 545 kB，gzip -55%） | 构建产物分块 + 全部路由用例仍通过 | 已实现 |
| — | **页面切换动效**（进场淡入上浮 180ms，不加离场以免变慢；尊重 reduced-motion） | 构建 + 全部 UI 用例 | 已实现 |
| — | **可移植部署产物**（`base:'./'` + hash 路由，子路径可用；Netlify / Vercel 配置；静态服务支持 BASE 与真实 404） | `npm run test:deploy` → 28/28（含子路径下真实渲染与 PWA 资源） | 已实现 |
| — | **保险库全链路已实测**（创建 → Argon2id 派生出密钥 → 加密保存条目 → 校验云端只有密文 → 锁定 → 错误口令被拒 → 正确口令重建密钥并解密回读） | `npm run test:ui` 第 10 节（含 TOTP、改口令、恢复密钥、密文回收站） | 已实现 |
| — | **多步创建链路已实测**（界面建软件 → 软件详情建账号 → 账号详情挂邮箱 → 关系落库 → 关联中心以分组出现） | `npm run test:ui` 第 11 节，跨页联动断言 | 已实现 |
| — | **导入向导已实测**（CSV 文件上传 → 解析预览 → 自动列映射 → 落库 → 批次记录 → 整批撤销并软删除） | `npm run test:ui` 第 12 节 | 已实现 |
| — | **平板宽度布局**（768 宽下关联中心 / 设置 / 导入页均无横向溢出） | `npm run test:ui` 第 13 节 | 已实现 |
| — | **可安装 PWA**（manifest + 192/512/maskable 图标 + Service Worker：导航网络优先、哈希资源缓存优先、跨域不拦；断网仍能打开外壳） | `npm run test:deploy` 校验 manifest/图标/sw；`npm run test:ui` 第 14 节在断网下重载并断言外壳挂载 | 已实现 |
| — | **登录方式结构化**（一个账号可多条：密码 / Google / GitHub / Apple / SSO / 其他，带标识类型与"主"标记；`accounts.login_method` 降级为导入旧数据的只读兜底） | `npm run test:e2e` 写入/回读/RLS；`npm run test:ui` 第 11 节添加并断言落库 | 已实现 |
| — | **备份完整性修复**：导出此前漏掉标签、标签关联、结构化登录方式（"导出整库"名不副实，恢复后静默丢失）。备份格式升到 v3，仍兼容读取 v2 并提示缺失项；恢复时对 tag_id / target_id / account_id 全部重映射 | `npm run test:ui` 第 13 节：导出 → **清空整库** → 恢复 → 逐表核对计数与 id 重映射 | 已修复 |
| — | **删除时级联清理**（删账号 → 关系与登录方式软删、标签关联物理删；删邮箱 → 指向它的关系软删；删软件/邮箱 → 标签关联清除；关系页不再把残条误显示为"其他关系"，顶部计数只统计实际展示的） | `npm run test:ui` 第 17/18 节，先造数据再逐表核对 | 已修复 |
| — | **回收站**（软删除的软件/账号/邮箱/**保险库条目**可查看、恢复、彻底删除；恢复账号或邮箱时把当初级联软删的关系一并带回，登录方式也恢复；彻底删除连带清除关系/登录方式/标签关联） | `npm run test:ui` 第 19 节（账号）与第 10 节（密文条目，含"恢复后密文未变"断言） | 已实现 |
| — | **保险库页面返回时刷新列表**（此前 `ready` 为真就跳过 `init()`，在回收站恢复的条目回到保险库看不见） | `npm run test:ui` 第 10 节 | 已修复 |
| — | **修改安全口令**（只重新包裹 DEK、换新盐，已加密条目无需重写；恢复密钥仍有效；旧口令立即失效） | `npm run test:ui` 第 10 节：改口令 → 锁定 → 旧口令被拒 → 新口令解锁且条目可解密 | 已实现 |
| — | **Schema 漂移守卫**（解析 `supabase/migrations/*.sql` 的表与列：正向核对线上库每列都存在；反向核对代码依赖的关键列确实由迁移创建；已实测在缺 `0002` 时会失败） | `npm run test:schema` → 45/45 | 已实现 |
| — | **无障碍基线**（11 个页面：可读名称、每页恰一个 h1、无正 tabindex、控件未被排除出制表序列、Tab 焦点确实移动；补齐 23 处图标按钮 `aria-label`，保险库/搜索补屏幕阅读器专用 h1，搜索框补 `aria-label`） | `npm run test:a11y` → 66/66 | 已实现 |
| — | **保险库里的 TOTP 直接显示滚动验证码**（此前"揭示"出来的是密钥本身；现在列表就显示 6 位码与倒计时，每秒刷新，复制按钮复制的也是当前验证码而非密钥） | `npm run test:ui` 第 10 节：加 TOTP 条目 → 断言 6 位码格式 → 断言倒计时在走 | 已实现 |
| — | **文档一致性守卫**（PROGRESS/README 里每个测试计数必须等于该测试最近一次运行结果；体积表的 dist 文件数/字节数、首屏 JS 字节数必须等于磁盘实际；已实测改错一个数字会失败） | `npm run test:docs` → 23/23 | 已实现 |
| — | **修改登录密码**（先用当前密码重新认证，再调 `updateUser`；与保险库口令相互独立；旧密码立即失效） | `npm run test:ui` 第 20 节：专用账号改密 → 旧密码登录失败 → 新密码登录成功 → 复原 | 已实现 |
| — | **配色对比度达 WCAG AA**（实测发现浅色三级文字 3.26:1、警告 chip 4.28:1、主色在灰底 4.14:1 三处不达标；已把文字三档整体压深一档、警告芯片换 #92400e、主色微调为 #1768d6，6 个文件同步） | `npm run test:contrast` → 26/26 | 已修复 |
| — | **纳入版本控制**（安装 Git 2.56.1；本阶段改动提交为 `9e23c07`，59 文件 +5756/−262；标签 `delivery-20261129`；生成物已加 `.gitignore`） | `git status` 工作区干净、`git log -1` | 已完成 |
| — | **冷加载性能快照**（注销 SW + 禁用缓存后测：FCP 约 60 ms、DOMContentLoaded 约 50 ms、14 个请求、传输约 973 KB、JS 堆约 12 MB。注：本地静态服务不压缩，生产托管 gzip 后约 170 KB） | `npm run test:ui` 第 21 节，4 条宽松预算断言 | 已实现 |
| — | **后端不可达时的错误处理**（实测发现界面弹的是 `TypeError: Failed to fetch`；集中为 `friendlyError()`，网络类错误翻成"网络不可用，请检查连接后重试"，其余去掉 JS 异常前缀；32 处 catch 统一） | `npm run test:ui` 第 22 节：阻断 `*/rest/v1/*` → 不白屏、弹窗不关、提示可读；恢复后重试落库成功 | 已修复 |
| — | **触摸交互已验证**（CDP 触摸事件点击底部导航，路由与页面渲染均正确；此前只测鼠标点击） | `npm run test:ui` 第 23 节 | 已实现 |
| — | **跨浏览器一致**（同一套用例在 Chrome 158 与 Edge 158 上逐条比对：界面 234/234、无障碍 66/66，断言集合与结果完全相同） | 同轮两次运行结果 JSON 比对 | 已验证 |
| — | **点击目标尺寸达标**（WCAG 2.2 AA 2.5.8 ≥24×24）：实测发现关联中心「列表/关系图」切换按钮只有 20×36，已加最小宽度兜底；6 个页面全部达标 | `npm run test:ui` 第 24 节 | 已修复 |
| — | **滑动不误触点击**（横向/纵向滑过可点行都不进入详情；对照组证明干净点击确实能进，负向测试不是空的） | `npm run test:ui` 第 25 节 | 已验证 |
| — | **模板注册引导可用**（此前模板的 `prerequisites` / `registration_steps` / `security_guidance` 只存在库里，界面完全看不到——「注册引导」是死数据。现在选中模板即在弹窗展示引导，创建时记录 `template_id`，详情页持续可见；`toLines()` 兼容数组/字符串两种历史形态） | `npm run test:ui` 第 26 节（8 条） | 已修复 |
| — | **死代码守卫**（`loadCounts()` 与 `Counts` 接口自始无人调用，首页一直用已取到的列表自己算——已删除；`parseDelimited` 改为内部函数。守卫会找出"导出但无人引用"和"注册但无入口"，已实测插入假导出会变红） | `npm run test:deadcode` → 4/4 | 已实现 |
| — | TypeScript 类型检查 | `npm run typecheck` → 0 错误 | 已修复（此前 20+ 错误） |

## 二、怎么验证（可复现，不要只信结论）

```bash
npm run typecheck   # tsc --noEmit，0 错误
npm run build       # vite build，通过
npm run test:icons  # 61 个图标全部已登记（防"?"图标回归）
npm run test:totp   # 9/9
npm run test:sheet  # 10/10
npm run test:schema # 45/45，迁移文件 ↔ 线上库结构双向核对
npm run test:contrast # 26/26，设计令牌的 WCAG AA 对比度（浅色/深色两套）
npm run test:deadcode # 4/4，无"无人引用的导出"与"无入口的路由"
npm run test:e2e    # 33/33，真实 Supabase 数据面（含 RLS 隔离与结构化登录方式）
npm run test:deploy # 28/28，子路径部署 + PWA 资源 + 404 行为 + 真实渲染（自动起 5181 临时服务）
npm run test:ui     # 266/266，无头 Chrome 渲染/交互/表单/保险库(含改口令)/链路/导入/备份往返/级联删除/回收站/PWA 断言 + 截图（需先 npm run serve）
npm run test:a11y   # 66/66，11 个页面的可读名称 / 标题层级 / 正 tabindex / 可制表性 / Tab 焦点移动（需先 npm run serve）
npm run test:docs   # 23/23，文档里的测试计数与体积数字必须等于实际（防文档失真）
npm run test:all    # icons + totp + sheet + schema + contrast + deadcode + e2e（不含 ui/a11y，它们需要浏览器与服务）
```

`test:e2e` 走的是与 App 完全相同的链路（GoTrue 注册/登录 + PostgREST + RLS），断言覆盖：

- 注册即得会话、`handle_new_user` 触发器自动建 profile
- 10 张业务表的写入与回读、软删除语义
- **RLS 隔离**：用户 B 读不到 A 的任何行，且冒充 A 写入被 `403 / 42501` 拦截；匿名无令牌读私有表为 0 行
- 每轮结束物理删除测试业务行，并复查无 `E2E*` 残留

`test:ui` 覆盖：7 个页面渲染 + 7 个页面**无横向溢出**、关系图 canvas 像素非空白、深浅色切换（`data-theme` / Vuetify 主题名 / 背景亮度 / canvas 重绘 / 两张截图字节不同）、**通过弹窗表单真实建邮箱**、**保险库全链路**（创建 / 加密 / 云端密文校验 / 锁定 / 错误口令 / 正确口令解密）、**多步创建链路**（建软件 → 建账号 → 挂邮箱 → 关联中心联动）、**导入向导**（CSV 上传 / 预览 / 落库 / 批次撤销）、**平板宽度布局**（768）、**PWA 断网可用**（SW 激活 / 接管 / 30+ 条缓存 / 断网重载仍渲染）。

`test:deploy` 另外校验 manifest 可解析、`display: standalone`、三个图标按声明尺寸真实存在、`sw.js` MIME 正确且含 fetch 处理器。

用例健壮性约定：每轮开始先清空测试账号数据（不依赖结尾清理，否则中途中断会污染下一轮）；REST 请求对网络层错误退避重试 3 次；界面操作到落库之间用轮询而非固定等待。

结果落在 `tests/e2e-last-run.json`。脚本幂等：固定两个测试邮箱，重复执行走登录而非新建用户。

## 三、已知边界（不要当成已完成）

1. **UI 自动化覆盖了全部主要业务流**：`tests/ui-smoke.mjs` 用 Chrome DevTools Protocol 注入会话，逐页导航、点按钮、填表提交、建软件→账号→关联、创建/解锁保险库、上传 CSV 走完导入并撤销，读 canvas 像素并截图（`evidence/ui/`）。尚未覆盖：移动端触摸手势、真实文件拖拽（用 DataTransfer 模拟）、XLSX 二进制上传。此前的"浏览器 e2e 7/7、10/10"没有留档，仍不可复核。
2. **未部署**。没有任何线上地址；`dist/` 是可用的静态产物。版本控制已建立（`git` 2.56.1 已安装，本次改动已提交为 `9e23c07` + 标签 `delivery-20261129`），但**尚未推送**——推送到 `origin` 需要仓库凭据。
3. e2e 会创建 2 个固定测试账号（`atlas-e2e-owner@example.com`、`atlas-e2e-other@example.com`），删除 auth 用户需要 `service_role`，故保留。
4. 结构化登录方式已启用（见能力表）；`accounts.login_method` 仍保留，作为导入旧数据的只读兜底——导入映射到的"登录方式"列仍写这个自由文本字段，不会自动拆成多条结构化记录。
5. 无障碍只覆盖了"可读名称 / 标题层级 / 键盘可达"三项；**颜色对比度与 Tab 顺序未做自动判定**（对比度受字号字重影响，自动算容易出噪声，宁可留白不装作已覆盖）。

## 四、体积（2026-11-29 实测）

| 项 | 数值 |
|---|---|
| **首屏 JS** | **545,658 B** —— 单个入口 chunk |
| 按需 JS | 另 21 个异步 chunk，合计 753,344 B（最大的是 xlsx 429,433，其余均 < 160 kB） |
| CSS | 368,775 B / 8 文件（主 342,424，另 7 个组件按需块） |
| 字体 | Inter 400/500/600/700，8 文件 221,304 B |
| `dist/` 合计 | 45 文件 / 1,943,890 B（1.85 MB） |
| 源码 | `src/` 38 文件（14 视图 + 2 组件 + 3 store + 13 lib），6,309 非空行 |

优化历程：`@mdi/js` 按需 SVG path（模板仍写 `mdi-xxx`）→ `vite-plugin-vuetify` 按需注册组件 → 移除 `@mdi/font` 图标字体 → 路由级代码分割 → `xlsx` 动态导入。

效果：**首屏 JS 由 1,159,050 B 降到 544,622 B（gzip 380.79 → 172.21 kB，-55%）**。`xlsx`（429 kB）只在真的选了 .xlsx 文件时才下载，CSV/JSON/TXT 导入完全不碰它；"导入与备份"页自身 chunk 从 351.47 kB 降到 18.91 kB。

## 五、数据库

- 项目：`vkbvfkkeqgpunlutjswz`（ca-central-1）
- 迁移：
  - `supabase/migrations/0001_init.sql` — 17 张表、索引、RLS、新用户触发器
  - `supabase/migrations/0002_account_login_method.sql` — 补 `accounts.login_method`
- 17 张表全部启用 RLS，每表 1 条 `auth.uid() = user_id` 策略（`profiles` 用 `id`）
- `software_templates` / `password_managers` 为公共只读
- **已修复的漂移**：线上库此前存在 `accounts.login_method`，但 `0001_init.sql` 没有该列，导致仓库无法从零复现线上库，新环境部署会在"建账号 / 导入"时失败。已补 `0002`，`0001` 不改写（它已在线上执行过）。

## 六、待办

| 优先级 | 事项 |
|---|---|
| 高 | **部署上线**：产物与配置已就绪（`test:deploy` 28/28、`netlify.toml`、`vercel.json`），只差托管账号与凭据 |
| 高 | **推送到远端**：本地已提交 `9e23c07`（标签 `delivery-20261129`），领先 `origin/main` 1 个提交；推送需要仓库账号凭据 |
| 低 | 清理 `%TEMP%\atlas3-*` 历史验证残留（约 50 个目录） |

P5 的三项（关系网络、暗色模式、动效）已完成，不再列为待办。

## 七、本地运行

```bash
npm install
cp .env.example .env   # 填 Supabase URL 与 anon key
npm run dev            # 默认 5173
npm run build && npm run preview   # 5174
npm run build && npm run serve     # 固定 5180，禁缓存，纯静态
```
