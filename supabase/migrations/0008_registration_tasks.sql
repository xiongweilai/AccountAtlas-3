-- 0008：注册任务（两阶段转换）
--
-- 任务书 §7：
--   · 注册任务是独立实体，创建它不能自动创建软件账号
--   · 状态：未开始 / 准备中 / 注册中 / 待验证 / 注册失败 / 已取消 / 待转换 / 已转换
--   · 用户确认注册成功后，才「转换为正式账号」：
--       建账号 → 记录任务与账号的关系 → 任务标记已转换 → 按确认建邮箱关系
--       → 保留任务历史 → 不重复建软件目录 → 不自动建密码/TOTP/恢复码
--   · 转换必须幂等：重复转换不能再建一个账号
--
-- 兼容：全新表，不动任何现有表与数据。

create table if not exists public.registration_tasks (
  id                   uuid primary key default gen_random_uuid(),
  user_id              uuid not null references auth.users (id) on delete cascade,
  software_id          uuid not null references public.software (id) on delete cascade,
  planned_email_id     uuid references public.emails (id) on delete set null,
  planned_nickname     text not null default '',
  planned_username     text not null default '',
  status               text not null default 'not_started',
  steps                jsonb not null default '[]',
  progress             integer not null default 0,
  note                 text not null default '',
  converted_account_id uuid references public.accounts (id) on delete set null,
  converted_at         bigint,
  created_at           bigint not null,
  updated_at           bigint not null,
  constraint registration_tasks_status_check check (
    status in ('not_started', 'preparing', 'registering', 'verifying', 'failed', 'cancelled', 'ready_to_convert', 'converted')
  )
);

create index if not exists registration_tasks_software_idx
  on public.registration_tasks (software_id, created_at desc);

alter table public.registration_tasks enable row level security;

drop policy if exists "own registration tasks" on public.registration_tasks;
create policy "own registration tasks" on public.registration_tasks
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
