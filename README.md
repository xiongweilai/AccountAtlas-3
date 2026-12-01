# ⚠️ 已停止维护（烂尾）

本项目已停止开发，仓库仅作历史记录保留，**不建议部署或依赖**。
云端数据已于 2026-12-01 清空且未备份。详情见 [ABANDONED.md](./ABANDONED.md)。

---
# Account Atlas 3

个人数字身份与应用关系管理中心。管理「邮箱 ↔ 软件账号 ↔ 手机号」之间的真实关系，不是密码管理器。

## 技术栈

- Vue 3 + Vite + TypeScript
- Vuetify 3（Material Design 3）+ 自定义 SVG 图标集（`@mdi/js`）
- Inter 字体（自托管，`@fontsource/inter`）
- Supabase：Auth + PostgreSQL + RLS

## 本地运行

在**仓库根目录**（即本文件所在目录）执行：

```bash
npm install
cp .env.example .env   # 填入自己的 Supabase URL 与 anon key
npm run dev            # http://127.0.0.1:5173
```

生产预览：

```bash
npm run build
npm run preview        # http://127.0.0.1:5174
npm run serve          # http://127.0.0.1:5180，固定端口、禁缓存，纯静态
```

`base` 为 `./`、路由为 hash 模式，所以 `dist/` 可直接丢到任意静态托管（含子路径），不需要服务端重写规则。

已带 PWA 支持：`dist/manifest.webmanifest` + `dist/sw.js` + 图标，手机浏览器可"添加到主屏幕"，断网时仍能打开应用外壳。Service Worker **只在生产构建注册**，开发模式不注册，不会干扰热更新。若发版后想强制刷新，改 `public/sw.js` 里的缓存版本号即可。

## 验证

一条命令跑完全部验证（没有服务会自动起一个、跑完收掉，日志写入 `evidence/`）：

```bash
npm run verify
```

也可以单独跑：

```bash
npm run typecheck     # tsc --noEmit，0 错误
npm run build         # vite build（路由级分块，体积详见 PROGRESS 的体积表）
npm run test:icons    # 图标登记守卫：71 个图标全部已登记
npm run test:totp     # TOTP / 二维码 / 默认参数：15/15
npm run test:sheet    # 表格解析与列映射：10/10
npm run test:vault    # AES-GCM 原语（AAD 绑定 / 篡改必败）：11/11
npm run test:schema   # 迁移 ↔ 线上库结构核对：48/48
npm run test:contrast # 设计令牌 WCAG AA 对比度：26/26
npm run test:deadcode # 死代码 / 孤立路由 / 恒真断言：6/6
npm run test:degraded # 后端故障时的登录提示：8/8（不依赖后端）
npm run test:e2e      # 真实 Supabase 数据面：32/32（含 RLS 隔离断言）
npm run test:deploy   # 可部署性：27/27（子路径部署 + 404 行为 + PWA 资源 + 真实渲染）
npm run test:ui       # 无头 Chrome 端到端：430/430（需先 npm run serve）
npm run test:a11y     # 无障碍审计（名称/标题/键盘）：66/66（需先 npm run serve）
npm run test:docs     # 文档数字与实际的一致性核对（需先跑完上面各套件）
npm run test:all      # icons + totp + sheet + vault + schema + contrast + deadcode + e2e
```

`test:e2e` 需要可用的 `.env`，会真实注册/登录两个固定测试账号并写库，结束时清理业务行。结果写入 `tests/e2e-last-run.json`。
`test:ui` 走 Chrome DevTools Protocol，不依赖 Playwright；截图落在 `evidence/ui/`。
`test:deploy` 会自动在 5181 起一个 `BASE=/atlas` 的临时静态服务，验证产物放到子路径也能跑。
`test:docs` 自己不写死数字：它把每个套件"最近一次运行结果"与文档里的计数逐条比对，不一致就失败。

## 数据库

迁移文件按顺序执行：

- `supabase/migrations/0001_init.sql` — 17 张表、索引、RLS、新用户自动建 profile 的触发器
- `supabase/migrations/0002_account_login_method.sql` — 补 `accounts.login_method`（线上已有该列，0001 曾缺）

17 张表全部启用 RLS，策略为 `auth.uid() = user_id`；`software_templates` / `password_managers` 为公共只读。可在 Supabase SQL Editor 中整段执行。

## 设计系统

见 [`design-system/account-atlas/MASTER.md`](design-system/account-atlas/MASTER.md)：Soft UI Evolution 风格、Inter 字体、中性灰 + 蓝主色、18px 圆角、无重阴影。

## 当前阶段

P0–P5 功能已全部实现（含关联中心、Canvas 2D 关系图、暗色模式、页面动效），数据面 / 界面 / 可部署性均有可复现的自动化验证——**保险库的加密与解锁链路已被真实浏览器用例覆盖**。首屏 JS 经路由分割与 `xlsx` 动态导入降至 538 kB（gzip 171 kB）。**尚未上线**——产物与 `netlify.toml` / `vercel.json` 已就绪，只差托管账号。详见 [`PROGRESS.md`](PROGRESS.md)。

## 安全

- 前端只持有 anon key（受 RLS 保护），`service_role` 不进前端
- `.env` 不入库，仓库只提供 `.env.example`
- 保险库：Argon2id（19 MiB / t=2 / p=1）派生 KEK → 包裹随机 DEK → AES-256-GCM 加密条目，每条密文用 AAD 绑定自身 id；DEK 仅存内存，锁定时清空
