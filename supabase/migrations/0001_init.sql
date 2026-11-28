-- Account Atlas 3 · 0001_init
-- 依据 docs/AccountAtlas3-SPEC-v1.1.md §4
-- 时间统一 bigint 毫秒；敏感内容只存密文；普通数据明文 + RLS。

create extension if not exists pgcrypto;

-- ============ profiles ============
create table if not exists public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  display_name text not null default '',
  avatar_url  text,
  created_at  bigint not null,
  updated_at  bigint not null
);

-- ============ phones ============
create table if not exists public.phones (
  id                  uuid primary key default gen_random_uuid(),
  user_id             uuid not null references auth.users (id) on delete cascade,
  country_code        text not null default '+86',
  number_masked       text not null default '',
  number_encrypted    text,
  verification_status text not null default 'unknown'
                      check (verification_status in ('verified', 'unverified', 'unknown')),
  note                text not null default '',
  created_at          bigint not null,
  updated_at          bigint not null,
  version             integer not null default 1,
  deleted_at          bigint
);

-- ============ emails ============
create table if not exists public.emails (
  id                  uuid primary key default gen_random_uuid(),
  user_id             uuid not null references auth.users (id) on delete cascade,
  address             text not null default '',
  provider            text not null default '',
  purpose             text[] not null default '{}',
  phone_id            uuid references public.phones (id) on delete set null,
  verification_status text not null default 'unverified'
                      check (verification_status in ('unverified', 'user_confirmed', 'verified', 'invalid')),
  usage_status        text not null default 'active'
                      check (usage_status in ('active', 'paused', 'disabled')),
  twofa_status        text not null default 'unknown'
                      check (twofa_status in ('enabled', 'disabled', 'unknown')),
  backup_code_saved   boolean not null default false,
  note                text not null default '',
  created_at          bigint not null,
  updated_at          bigint not null,
  version             integer not null default 1,
  archived_at         bigint,
  deleted_at          bigint
);

-- ============ software ============
create table if not exists public.software (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users (id) on delete cascade,
  template_id   uuid,
  name          text not null default '',
  category      text not null default '',
  official_url  text not null default '',
  signup_url    text not null default '',
  intro         text not null default '',
  note          text not null default '',
  tags          text[] not null default '{}',
  created_at    bigint not null,
  updated_at    bigint not null,
  version       integer not null default 1,
  archived_at   bigint,
  deleted_at    bigint
);

-- ============ accounts ============
create table if not exists public.accounts (
  id                    uuid primary key default gen_random_uuid(),
  user_id               uuid not null references auth.users (id) on delete cascade,
  software_id           uuid not null,
  nickname              text not null default '',
  display_name          text not null default '',
  username              text not null default '',
  purpose               text not null default 'personal'
                        check (purpose in ('personal', 'work', 'project')),
  register_status       text not null default 'not_planned'
                        check (register_status in ('not_planned', 'pending', 'in_progress', 'created', 'completed')),
  usage_status          text not null default 'active'
                        check (usage_status in ('active', 'paused', 'invalid', 'archived')),
  twofa_status          text not null default 'unknown'
                        check (twofa_status in ('enabled', 'disabled', 'unknown')),
  authenticator_status  text not null default 'unknown'
                        check (authenticator_status in ('enabled', 'disabled', 'unknown')),
  passkey_status        text not null default 'unknown'
                        check (passkey_status in ('enabled', 'disabled', 'unknown')),
  trusted_device_status text not null default 'unknown'
                        check (trusted_device_status in ('enabled', 'disabled', 'unknown')),
  recovery_note         text not null default '',
  note                  text not null default '',
  last_checked_at       bigint,
  created_at            bigint not null,
  updated_at            bigint not null,
  version               integer not null default 1,
  archived_at           bigint,
  deleted_at            bigint
);

-- ============ account_login_methods ============
create table if not exists public.account_login_methods (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references auth.users (id) on delete cascade,
  account_id      uuid not null,
  method          text not null default 'password'
                  check (method in ('password', 'google', 'github', 'apple', 'sso', 'other')),
  identifier      text not null default '',
  identifier_kind text not null default 'email'
                  check (identifier_kind in ('email', 'username', 'phone')),
  is_primary      boolean not null default false,
  created_at      bigint not null,
  updated_at      bigint not null,
  deleted_at      bigint
);

-- ============ relations ============
create table if not exists public.relations (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users (id) on delete cascade,
  source_type   text not null check (source_type in ('account', 'email', 'phone')),
  source_id     uuid not null,
  target_type   text not null check (target_type in ('account', 'email', 'phone')),
  target_id     uuid not null,
  relation_type text not null check (relation_type in (
                  'login_email', 'bound_email', 'notification_email', 'billing_email', 'recovery_email',
                  'login_phone', 'bound_phone', 'recovery_phone', 'security_key')),
  is_primary    boolean not null default false,
  note          text not null default '',
  created_at    bigint not null,
  updated_at    bigint not null,
  deleted_at    bigint
);

-- ============ vault ============
create table if not exists public.vault_configs (
  user_id            uuid primary key references auth.users (id) on delete cascade,
  vault_version      integer not null default 1,
  kdf_algorithm      text not null default 'argon2id',
  kdf_params         jsonb not null default '{}'::jsonb,
  salt               text not null,
  wrapped_dek_pass   text not null,
  wrapped_dek_recovery text not null,
  verifier           text not null,
  created_at         bigint not null,
  updated_at         bigint not null
);

create table if not exists public.vault_items (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references auth.users (id) on delete cascade,
  owner_type      text not null check (owner_type in ('account', 'email', 'software', 'other')),
  owner_id        uuid,
  item_type       text not null check (item_type in ('recovery_code', 'backup_code', 'token', 'note')),
  label           text not null default '',
  cipher_iv       text not null,
  cipher_ct       text not null,
  remaining_count integer,
  last_used_at    bigint,
  created_at      bigint not null,
  updated_at      bigint not null,
  version         integer not null default 1,
  deleted_at      bigint
);

-- ============ tags ============
create table if not exists public.tags (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  name       text not null,
  color      text not null default 'blue',
  created_at bigint not null,
  updated_at bigint not null
);

create table if not exists public.tag_links (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  tag_id      uuid not null references public.tags (id) on delete cascade,
  target_type text not null check (target_type in ('software', 'account', 'email')),
  target_id   uuid not null
);

-- ============ audit / todo / import ============
create table if not exists public.audit_logs (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  action      text not null,
  target_type text not null default '',
  target_id   uuid,
  result      text not null default 'ok',
  summary     text not null default '',
  at          bigint not null
);

create table if not exists public.todo_states (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  todo_key   text not null,
  state      text not null check (state in ('ignored', 'in_progress')),
  updated_at bigint not null
);

create table if not exists public.import_batches (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  filename   text not null default '',
  format     text not null default '',
  mapping    jsonb not null default '{}'::jsonb,
  status     text not null default 'done',
  inserted   integer not null default 0,
  skipped    integer not null default 0,
  failed     integer not null default 0,
  created_at bigint not null,
  undone_at  bigint
);

create table if not exists public.import_mapping_profiles (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users (id) on delete cascade,
  signature    text not null,
  mapping      jsonb not null default '{}'::jsonb,
  last_used_at bigint not null
);

-- ============ 公共模板（只读） ============
create table if not exists public.software_templates (
  id                  uuid primary key default gen_random_uuid(),
  name                text not null,
  category            text not null default '',
  official_url        text not null default '',
  signup_url          text not null default '',
  description         text not null default '',
  registration_steps  jsonb not null default '[]'::jsonb,
  prerequisites       jsonb not null default '[]'::jsonb,
  security_guidance   jsonb not null default '[]'::jsonb,
  template_version    integer not null default 1,
  verified_at         bigint,
  is_active           boolean not null default true
);

create table if not exists public.password_managers (
  id   uuid primary key default gen_random_uuid(),
  name text not null
);

-- ============ 索引 ============
create index if not exists emails_user_idx    on public.emails (user_id, updated_at desc);
create index if not exists software_user_idx  on public.software (user_id, updated_at desc);
create index if not exists accounts_user_idx  on public.accounts (user_id, software_id);
create index if not exists accounts_status_idx on public.accounts (user_id, register_status);
create index if not exists relations_user_idx on public.relations (user_id, source_id);
create index if not exists relations_target_idx on public.relations (user_id, target_id);
create index if not exists vault_items_owner_idx on public.vault_items (user_id, owner_type, owner_id);
create index if not exists audit_user_idx     on public.audit_logs (user_id, at desc);
create index if not exists todo_user_idx      on public.todo_states (user_id, todo_key);

-- ============ RLS ============
do $$
declare
  t text;
begin
  foreach t in array array[
    'phones', 'emails', 'software', 'accounts', 'account_login_methods', 'relations',
    'vault_configs', 'vault_items', 'tags', 'tag_links', 'audit_logs',
    'todo_states', 'import_batches', 'import_mapping_profiles'
  ]
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "own rows" on public.%I', t);
    execute format(
      'create policy "own rows" on public.%I for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id)',
      t
    );
  end loop;
end $$;

alter table public.profiles enable row level security;
drop policy if exists "own profile" on public.profiles;
create policy "own profile" on public.profiles
  for all to authenticated using (auth.uid() = id) with check (auth.uid() = id);

alter table public.software_templates enable row level security;
drop policy if exists "templates readable" on public.software_templates;
create policy "templates readable" on public.software_templates
  for select to anon, authenticated using (is_active);

alter table public.password_managers enable row level security;
drop policy if exists "managers readable" on public.password_managers;
create policy "managers readable" on public.password_managers
  for select to anon, authenticated using (true);

-- ============ 新用户自动建 profile ============
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, display_name, created_at, updated_at)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'display_name', ''),
    (extract(epoch from now()) * 1000)::bigint,
    (extract(epoch from now()) * 1000)::bigint
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();
