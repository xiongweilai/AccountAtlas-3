-- Account Atlas 3 · 0002_account_login_method
--
-- 背景（2026-11-29 实测）：
--   0001_init.sql 的 public.accounts 没有 login_method 列，
--   但线上库存在该列，且前端 src/lib/api.ts（createAccount）与
--   src/lib/data.ts（runImport / restoreBackup）都会写入它。
--   也就是说：仓库无法从零复现线上数据库，新环境部署会在"建账号 / 导入"时失败。
--
-- 处理：把线上实际结构补成正向迁移，保持与线上一致；0001 不做改写
--      （它已在线上执行过，改写已应用的迁移会破坏可追溯性）。
--
-- 幂等：重复执行安全。

alter table public.accounts
  add column if not exists login_method text not null default '';

comment on column public.accounts.login_method is
  '登录方式，自由文本（如 邮箱密码 / Google / Apple）。结构化、可多条的登录方式见 account_login_methods 表（当前前端未使用，属技术债）。';
