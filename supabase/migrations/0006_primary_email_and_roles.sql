-- 0006：主邮箱（全局唯一）+ 邮箱自定义角色
--
-- 任务书 §5：
--   · 全系统只允许一个全局主邮箱，且必须对应真实存在的邮箱资产
--   · 一个邮箱可以拥有多个角色（个人/工作/注册专用/备用/商务/其他 + 自定义）
--   · 更换主邮箱不自动修改任何账号的登录邮箱、不自动建立关联
--   · 删除主邮箱前必须先更换
--
-- 兼容策略：
--   · emails.roles 新列，默认空数组——历史行不受影响
--   · profiles.primary_email_id 新列；只给"还没有主邮箱且已有邮箱"的用户
--     回填最早创建的那一个（可被用户随时改掉），不覆盖任何已设置的值
--   · 删除保护放在应用层（deleteEmail 检查），不改现有外键行为

alter table public.emails
  add column if not exists roles text[] not null default '{}';

alter table public.profiles
  add column if not exists primary_email_id uuid;

-- 回填：每个用户把最早创建的有效邮箱设为主邮箱（仅当尚未设置）
update public.profiles p
   set primary_email_id = (
     select e.id
       from public.emails e
      where e.user_id = p.id
        and e.deleted_at is null
      order by e.created_at asc
      limit 1
   )
 where p.primary_email_id is null
   and exists (
     select 1 from public.emails e
      where e.user_id = p.id and e.deleted_at is null
   );
