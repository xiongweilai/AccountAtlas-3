import type { AccountRow, SoftwareRow } from './api'

/**
 * 待办推导。
 *
 * 业务规则（任务书 §8）：
 *   - 只有三类来源：用户任务、注册任务、满足明确规则的系统提醒。
 *   - **不允许**因为资产缺少资料（没关联邮箱、没存密码、邮箱未验证）就自动生成待办。
 *     空字段不等于待办。
 *
 * 所以这里只保留"用户自己把账号状态推进到注册中"这一类——
 * 那是用户主动发起的流程，不是系统凭空猜测。
 *
 * 其余字段用于告诉用户"为什么"和"去哪儿做"（任务书 §8.3）。
 */
export interface DerivedTodo {
  id: string
  kind: 'register'
  title: string
  /** 为什么需要处理 */
  detail: string
  /** 具体要做什么 */
  action: string
  /** 完成条件 */
  doneWhen: string
  route: string
  severity: 'warn' | 'info'
  source: 'registration'
}

export interface TodoInput {
  accounts: AccountRow[]
  software: SoftwareRow[]
}

const REGISTER_ACTION: Record<string, string> = {
  pending: '开始注册：打开该账号，在「注册状态」里改成「注册中」，按模板步骤操作。',
  in_progress: '继续注册：完成后把「注册状态」改成「已完成」，并补上登录标识。'
}

export function deriveTodos(input: TodoInput): DerivedTodo[] {
  const out: DerivedTodo[] = []
  const softwareName = (id: string) => input.software.find((s) => s.id === id)?.name ?? '未知软件'

  for (const a of input.accounts) {
    if (a.register_status !== 'pending' && a.register_status !== 'in_progress') continue
    const sw = softwareName(a.software_id)
    const name = a.nickname || sw
    out.push({
      id: `register:${a.id}`,
      kind: 'register',
      title: `完成「${name}」的注册`,
      detail: `${sw} · 你把这个账号标记为「${a.register_status === 'pending' ? '未开始' : '注册中'}」，注册流程还没走完。`,
      action: REGISTER_ACTION[a.register_status] ?? '打开该账号继续完成注册。',
      doneWhen: '把「注册状态」改成「已完成」，或改成「已取消」。',
      route: `/accounts/${a.id}`,
      severity: 'warn',
      source: 'registration'
    })
  }

  return out
}
