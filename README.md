# Account Atlas 3

个人数字身份与应用关系管理中心。管理「邮箱 ↔ 软件账号 ↔ 手机号」之间的真实关系，不是密码管理器。

## 技术栈

- Vue 3 + Vite + TypeScript
- Vuetify 3（Material Design 3）+ 自定义 SVG 图标集（`@mdi/js`）
- Inter 字体（自托管，`@fontsource/inter`）
- Supabase：Auth + PostgreSQL + RLS

## 本地运行

```bash
npm install
cp .env.example .env   # 填入自己的 Supabase URL 与 anon key
npm run dev            # http://127.0.0.1:5173
```

生产预览：

```bash
npm run build
npm run preview        # http://127.0.0.1:4174
```

## 数据库

- 迁移文件：[`supabase/migrations/0001_init.sql`](supabase/migrations/0001_init.sql)
- 17 张表，全部启用 RLS，策略为 `auth.uid() = user_id`
- 在 Supabase SQL Editor 中整段执行即可

## 设计系统

见 [`design-system/account-atlas/MASTER.md`](design-system/account-atlas/MASTER.md)：Soft UI Evolution 风格、Inter 字体、中性灰 + 蓝主色、18px 圆角、无重阴影。

## 当前阶段

P1：邮箱 / 软件 CRUD 已接入 Supabase；账号与关系表已建好但界面待做。进度见 [`PROGRESS.md`](PROGRESS.md)。

## 安全

- 前端只持有 anon key（受 RLS 保护），`service_role` 不进前端
- `.env` 不入库，仓库只提供 `.env.example`
- 保险库（P2）将采用 Argon2id 派生 + AES-256-GCM，密文才允许上云
