-- 0004：邮箱↔账号关系支持多用途
--
-- 任务书 §6.1 / §6.3：一条关系可以拥有多个用途
-- （登录 / 注册 / 辅助 / 恢复 / 通知），但现有 relations.relation_type
-- 是单值，且带有 CHECK 约束。
--
-- 兼容策略：
--   · 新增 purposes text[]，默认空数组——老数据不受影响
--   · relation_type 继续保留并写首个用途，旧代码/旧数据仍可工作
--   · 读取时以 purposes 为准，为空则回退到 relation_type
-- 不改约束、不删列、不动历史行。

alter table public.relations
  add column if not exists purposes text[] not null default '{}';

-- 把已有单值关系回填成单元素数组（幂等：只补空数组的行）
update public.relations
   set purposes = array[relation_type]
 where (purposes is null or cardinality(purposes) = 0)
   and relation_type is not null;
