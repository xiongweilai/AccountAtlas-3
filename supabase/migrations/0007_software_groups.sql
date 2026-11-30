-- 0007：软件账号分组
--
-- 任务书 §4.1：
--   · 每个软件可以有多个自定义分组，分组平级、不允许嵌套
--   · 每个软件账号同一时间只属于一个分组；未分组的进统一「未分组」区
--   · 可以创建 / 编辑 / 排序 / 归档分组
--   · 删除分组不得删除其下账号——账号自动回到未分组
--   · 分组不影响账号是否正常使用
--
-- 兼容策略：
--   · 新建 software_groups 表；accounts 只加一列 group_id（可空）
--   · 外键用 on delete set null：就算直接删组，账号也只会变成"未分组"，
--     不会被级联删除
--   · 历史账号 group_id 为 null，自然落在未分组区

create table if not exists public.software_groups (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  software_id uuid not null references public.software (id) on delete cascade,
  name        text not null,
  sort_order  integer not null default 0,
  archived_at bigint,
  created_at  bigint not null,
  updated_at  bigint not null
);

create index if not exists software_groups_software_idx
  on public.software_groups (software_id, sort_order);

alter table public.software_groups enable row level security;

drop policy if exists "own groups" on public.software_groups;
create policy "own groups" on public.software_groups
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- 账号归属分组：可空；删组时置空（不会删账号）
alter table public.accounts
  add column if not exists group_id uuid references public.software_groups (id) on delete set null;

create index if not exists accounts_group_idx on public.accounts (group_id);
