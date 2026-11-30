-- 0009：用户主动创建的任务（含去重）
--
-- 任务书 §8.1 A / §8.5：
--   · 任务来源之一是「用户主动创建」
--   · 每条任务要有：名称、目标资产、具体行动、完成条件、状态、来源、创建时间、可跳转位置
--   · 去重键：任务类型 + 目标资产 + 目标字段 + 活动状态
--     同一目标同一字段不允许存在多条活动任务
--
-- 兼容：全新表；不动 todo_states（那是"派生待办的忽略状态"）。

create table if not exists public.todos (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users (id) on delete cascade,
  title        text not null,
  detail       text not null default '',
  action       text not null default '',
  done_when    text not null default '',
  target_type  text not null default 'none',
  target_id    uuid,
  target_field text not null default '',
  route        text not null default '',
  status       text not null default 'pending',
  due_at       bigint,
  done_at      bigint,
  created_at   bigint not null,
  updated_at   bigint not null,
  constraint todos_status_check check (status in ('pending', 'completed', 'snoozed', 'dismissed'))
);

create index if not exists todos_user_idx on public.todos (user_id, status, created_at desc);

-- 去重：同一用户 + 同一目标 + 同一字段 + 活动状态，只允许一条
-- （已忽略/已完成的旧记录不参与，允许之后重新创建）
create unique index if not exists todos_active_dedupe
  on public.todos (user_id, target_type, coalesce(target_id, '00000000-0000-0000-0000-000000000000'::uuid), target_field)
  where status in ('pending', 'snoozed');

alter table public.todos enable row level security;

drop policy if exists "own todos" on public.todos;
create policy "own todos" on public.todos
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
