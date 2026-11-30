-- 0003：待办状态对齐
--
-- 背景：原设计的 todo_states.state 只允许 ('ignored','in_progress')，
-- 没有唯一键，且前端从未使用过。任务书 §8.4 要求支持
-- PENDING / COMPLETED / SNOOZED / DISMISSED 四种状态，并能按
-- (用户, 待办键) 去重。
--
-- 本迁移只做三件事，全部向后兼容：
--   1. 放宽 state 的 CHECK，保留旧值（ignored / in_progress）避免历史数据报错
--   2. 补 (user_id, todo_key) 唯一约束，供 upsert 使用
--   3. 补 updated_at 默认值，便于按时间排序
-- 不动任何业务表，不清数据。

alter table public.todo_states drop constraint if exists todo_states_state_check;
alter table public.todo_states
  add constraint todo_states_state_check
  check (state in ('pending', 'completed', 'snoozed', 'dismissed', 'ignored', 'in_progress'));

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'todo_states_user_todo_key'
      and conrelid = 'public.todo_states'::regclass
  ) then
    alter table public.todo_states
      add constraint todo_states_user_todo_key unique (user_id, todo_key);
  end if;
end $$;

alter table public.todo_states alter column updated_at set default (extract(epoch from now()) * 1000)::bigint;
