# Account Atlas 3 · 进度

> 更新时间：2026-11-29
> 规范：[SPEC v1.1](../xiongweilai/docs/AccountAtlas3-SPEC-v1.1.md)

## 已完成

| 阶段 | 内容 | 验证方式 |
|---|---|---|
| P0 | 脚手架、路由、五入口导航、设计令牌、空壳页面 | 构建通过 + 无数据空态实拍 |
| P1a | Supabase 接入：登录/注册/魔法链接、会话守卫 | 未登录跳转 → 注册 → 进入首页 |
| P1b | 邮箱 CRUD、软件 CRUD、首页真实统计 | 浏览器 e2e 7/7 + 数据库回落核对 |
| P1c | 软件详情、账号详情、账号 CRUD、登录方式/注册状态/使用状态 | 浏览器 e2e 7/7（建软件 → 详情 → 建账号 → 账号详情） |
| P1d | 账号-邮箱关系 CRUD（登录/绑定/通知/账单/恢复） | 浏览器 e2e 10/10（含解除关联与 204 请求核对） |
| P2 | 保险库：口令派生、AES-256-GCM、恢复密钥、自动锁定、密文条目 CRUD | 浏览器 e2e 11/11（创建 → 错误口令拒绝 → 正确口令 → 刷新锁定 → 恢复密钥解锁） |
| P2.5 | 密码入库、TOTP 实时验证码（扫码/图片/手输）、条目绑定到账号 | 单测 9/9（RFC 6238 向量 + 二维码解码）；浏览器 e2e 10/10（密码解密显示、验证码与本地计算一致） |
| P3 | 官方模板库（14 个）、注册引导、待办派生、待办中心、全局搜索 | 浏览器 e2e 12/12（模板建软件 → 注册中 → 待办出现 → 搜索命中） |
| P4 | 导入（XLSX/XLS/CSV/JSON/TXT）、列映射、去重、批次记录与整批撤销；导出 JSON 全库备份 | 单测 10/10（CSV/JSON/XLSX 解析与自动映射）；浏览器 e2e 8/8（上传 → 预览 → 导入 → 撤销 → 导出） |
| P4.5 | 从备份恢复、首页/设置入口补全、标签（创建/删除/挂到账号） | e2e 10/10（恢复） + 5/5（标签） |

## 数据库

- 项目：`vkbvfkkeqgpunlutjswz`（ca-central-1）
- 迁移：`supabase/migrations/0001_init.sql`
- 17 张表，全部启用 RLS，每表 1 条 `auth.uid() = user_id` 策略
- `software_templates` / `password_managers` 为公共只读

## 待办

| 阶段 | 内容 |
|---|---|
| P3 | 注册引导、官方模板库、注册进度、待办派生、全局搜索、标签 |
| P2 | 保险库：口令、Argon2id、AES-256-GCM、恢复密钥、自动锁定 |
| P3 | 注册引导、模板库、注册进度、待办派生、搜索、标签 |
| P4 | 智能导入（XLSX/CSV/JSON/HTML/TXT）、导出、批次撤销 |
| P5 | 邮箱档案 Canvas 2D 关系网络、动效、暗色模式、部署 |

## 体积

| 项 | 换 UI 前（Vuetify 全量 + MDI 字体） | 现在 |
|---|---|---|
| JS | 760 KB（gzip 232） | **580 KB（gzip 181）** |
| CSS | 765 KB（gzip 109） | **362 KB（gzip 45）** |
| 图标字体 | 3.6 MB（4 个文件） | **0** |
| dist 总计 | 5.1 MB | **0.90 MB（-82%）** |
| 实际传输（gzip + woff2） | ~744 KB | **~226 KB（-70%）** |

手段：`@mdi/js` 按需打包 SVG path（自定义图标集，模板仍写 `mdi-xxx`）、`vite-plugin-vuetify` 按需注册组件、移除 `@mdi/font`。

## 本地运行

```bash
cd "D:\GitHub\Acc tools\AccountAtlas-3"
npm run dev        # 5173
npm run build && npm run preview   # 5174
```

`.env` 里是 Supabase URL 与 anon key（可公开，受 RLS 保护）。
