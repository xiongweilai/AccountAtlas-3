import type { AccountRow, EmailRow, RelationRow, SoftwareRow } from './api'

export interface DerivedTodo {
  id: string
  kind: 'register' | 'email' | 'password' | 'verify'
  title: string
  detail: string
  route: string
  severity: 'warn' | 'info'
}

export interface TodoInput {
  accounts: AccountRow[]
  software: SoftwareRow[]
  emails: EmailRow[]
  relations: RelationRow[]
  secrets: { owner_id: string | null; item_type: string }[]
}

/** 全部由真实数据推导，不落库 */
export function deriveTodos(input: TodoInput): DerivedTodo[] {
  const out: DerivedTodo[] = []
  const softwareName = (id: string) => input.software.find((s) => s.id === id)?.name ?? '未知软件'
  const emailLinked = (accountId: string) =>
    input.relations.some(
      (r) =>
        (r.source_type === 'account' && r.source_id === accountId && r.target_type === 'email') ||
        (r.target_type === 'account' && r.target_id === accountId && r.source_type === 'email')
    )
  const hasSecret = (accountId: string, type: string) =>
    input.secrets.some((s) => s.owner_id === accountId && s.item_type === type)

  for (const a of input.accounts) {
    const name = a.nickname || softwareName(a.software_id)
    if (a.register_status === 'pending' || a.register_status === 'in_progress') {
      out.push({
        id: `register:${a.id}`,
        kind: 'register',
        title: `完成「${name}」的注册`,
        detail: `${softwareName(a.software_id)} · 当前状态：${a.register_status === 'pending' ? '待创建' : '注册中'}`,
        route: `/accounts/${a.id}`,
        severity: 'warn'
      })
    }
    if (!emailLinked(a.id)) {
      out.push({
        id: `email:${a.id}`,
        kind: 'email',
        title: `给「${name}」关联邮箱`,
        detail: '没有邮箱关系，账号出问题时很难找回',
        route: `/accounts/${a.id}`,
        severity: 'info'
      })
    }
    if (!hasSecret(a.id, 'password')) {
      out.push({
        id: `password:${a.id}`,
        kind: 'password',
        title: `把「${name}」的密码存进保险库`,
        detail: '存进去以后就不用自己记了',
        route: `/accounts/${a.id}`,
        severity: 'info'
      })
    }
  }

  for (const e of input.emails) {
    if (e.verification_status === 'unverified') {
      out.push({
        id: `verify:${e.id}`,
        kind: 'verify',
        title: `确认邮箱 ${e.address} 的验证状态`,
        detail: '未验证的邮箱在找回账号时可能不可靠',
        route: '/emails',
        severity: 'info'
      })
    }
  }

  const order: Record<DerivedTodo['kind'], number> = { register: 0, verify: 1, email: 2, password: 3 }
  return out.sort((a, b) => order[a.kind] - order[b.kind])
}
