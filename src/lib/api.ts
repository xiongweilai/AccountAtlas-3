import { markFailed, markSynced, markSyncing } from './sync'
import { supabase } from './supabase'
import { VAULT_ITEM_LABEL } from './vaultApi'

const now = () => Date.now()

export type VerificationStatus = 'unverified' | 'user_confirmed' | 'verified' | 'invalid'
export type UsageStatus = 'active' | 'paused' | 'disabled'
export type YesNoUnknown = 'enabled' | 'disabled' | 'unknown'

export interface EmailRow {
  id: string
  address: string
  provider: string
  purpose: string[]
  verification_status: VerificationStatus
  usage_status: UsageStatus
  twofa_status: YesNoUnknown
  /** 邮箱自身的角色（可多个）：个人 / 工作 / 注册专用 … 与"关联用途"是两回事 */
  roles?: string[] | null
  note: string
  created_at: number
  updated_at: number
}

export interface SoftwareRow {
  id: string
  name: string
  category: string
  official_url: string
  signup_url: string
  intro: string
  template_id: string | null
  created_at: number
  updated_at: number
}

export const VERIFICATION_LABEL: Record<VerificationStatus, string> = {
  unverified: '未验证',
  user_confirmed: '用户确认',
  verified: '已验证',
  invalid: '无效'
}

export const USAGE_LABEL: Record<UsageStatus, string> = {
  active: '正常',
  paused: '暂停',
  disabled: '已停用'
}

function unwrap<T>(res: { data: T | null; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message)
  return res.data as T
}

/* ---------------- 邮箱 ---------------- */

export async function listEmails(): Promise<EmailRow[]> {
  const res = await supabase
    .from('emails')
    .select('*')
    .is('deleted_at', null)
    .order('updated_at', { ascending: false })
  return unwrap(res) as EmailRow[]
}

export async function createEmail(input: {
  address: string
  provider?: string
  purpose?: string[]
  verification_status?: VerificationStatus
}): Promise<EmailRow> {
  const t = now()
  const { data: userData } = await supabase.auth.getUser()
  const userId = userData.user?.id
  if (!userId) throw new Error('未登录')

  const res = await supabase
    .from('emails')
    .insert({
      user_id: userId,
      address: input.address.trim(),
      provider: input.provider?.trim() ?? '',
      purpose: input.purpose ?? [],
      verification_status: input.verification_status ?? 'unverified',
      usage_status: 'active',
      twofa_status: 'unknown',
      note: '',
      created_at: t,
      updated_at: t,
      version: 1
    })
    .select()
    .single()
  if (res.error) markFailed(res.error.message)
  else markSynced()
  const row = unwrap(res) as EmailRow
  // 用户的第一个邮箱自动成为主邮箱（之后可随时更换）
  try {
    const primary = await getPrimaryEmailId()
    if (!primary) await setPrimaryEmail(row.id)
  } catch {
    /* 主邮箱设置失败不应阻塞邮箱创建 */
  }
  return row
}

export async function deleteEmail(id: string): Promise<void> {
  // 主邮箱是全局唯一身份，不能直接删（任务书 §5.1）
  const primary = await getPrimaryEmailId().catch(() => null)
  if (primary && primary === id) {
    throw new Error('这是当前的主邮箱，请先把另一个邮箱设为主邮箱，再删除它')
  }
  const t = now()
  // 邮箱没了，指向它的关联关系也失去意义；不做这步账号详情会继续显示一个已删邮箱
  const rel = await supabase
    .from('relations')
    .update({ deleted_at: t, updated_at: t })
    .eq('target_type', 'email')
    .eq('target_id', id)
  if (rel.error) throw new Error(rel.error.message)

  // 标签关联没有外键级联，随对象一起清掉，避免留下悬空引用
  const tl = await supabase.from('tag_links').delete().eq('target_type', 'email').eq('target_id', id)
  if (tl.error) throw new Error(tl.error.message)

  const res = await supabase.from('emails').update({ deleted_at: t, updated_at: t }).eq('id', id)
  if (res.error) throw new Error(res.error.message)
}

/* ---------------- 软件 ---------------- */

export async function listSoftware(): Promise<SoftwareRow[]> {
  const res = await supabase
    .from('software')
    .select('*')
    .is('deleted_at', null)
    .order('updated_at', { ascending: false })
  return unwrap(res) as SoftwareRow[]
}

export async function createSoftware(input: {
  name: string
  category?: string
  official_url?: string
  signup_url?: string
  /** 从模板创建时记下来，详情页据此展示注册引导 */
  templateId?: string | null
  intro?: string
}): Promise<SoftwareRow> {
  const t = now()
  const { data: userData } = await supabase.auth.getUser()
  const userId = userData.user?.id
  if (!userId) throw new Error('未登录')

  const res = await supabase
    .from('software')
    .insert({
      user_id: userId,
      template_id: input.templateId ?? null,
      name: input.name.trim(),
      category: input.category?.trim() ?? '',
      official_url: input.official_url?.trim() ?? '',
      signup_url: input.signup_url?.trim() ?? '',
      intro: input.intro ?? '',
      note: '',
      tags: [],
      created_at: t,
      updated_at: t,
      version: 1
    })
    .select()
    .single()
  return unwrap(res) as SoftwareRow
}

export async function deleteSoftware(id: string): Promise<void> {
  const t = now()
  // 账号不随软件删除（界面文案已声明），但软件自己的标签关联要清掉
  const tl = await supabase.from('tag_links').delete().eq('target_type', 'software').eq('target_id', id)
  if (tl.error) throw new Error(tl.error.message)
  const res = await supabase.from('software').update({ deleted_at: t, updated_at: t }).eq('id', id)
  if (res.error) throw new Error(res.error.message)
}

/* ---------------- 统计 ---------------- */

/* ---------------- 账号 ---------------- */

export type RegisterStatus = 'not_planned' | 'pending' | 'in_progress' | 'created' | 'completed'
export type AccountUsage = 'active' | 'paused' | 'invalid' | 'archived'

export interface AccountRow {
  id: string
  software_id: string
  /** 所属分组；null 表示未分组 */
  group_id?: string | null
  nickname: string
  display_name: string
  username: string
  login_method: string
  purpose: 'personal' | 'work' | 'project'
  register_status: RegisterStatus
  usage_status: AccountUsage
  note: string
  created_at: number
  updated_at: number
}

export const REGISTER_LABEL: Record<RegisterStatus, string> = {
  not_planned: '未计划',
  pending: '待创建',
  in_progress: '注册中',
  created: '已创建',
  completed: '已完成'
}

export const ACCOUNT_USAGE_LABEL: Record<AccountUsage, string> = {
  active: '正常',
  paused: '暂停',
  invalid: '失效',
  archived: '已归档'
}

export async function getSoftware(id: string): Promise<SoftwareRow | null> {
  const res = await supabase.from('software').select('*').eq('id', id).is('deleted_at', null).maybeSingle()
  if (res.error) throw new Error(res.error.message)
  return (res.data as SoftwareRow) ?? null
}

export async function listAccounts(
  softwareId: string,
  opts: { includeArchived?: boolean } = {}
): Promise<AccountRow[]> {
  let q = supabase
    .from('accounts')
    .select('*')
    .eq('software_id', softwareId)
    .is('deleted_at', null)
  // 归档账号默认从日常列表隐藏（任务书 §9.3）；搜索走 listAllAccounts 仍能看到
  if (!opts.includeArchived) q = q.is('archived_at', null)
  const res = await q.order('updated_at', { ascending: false })
  return unwrap(res) as AccountRow[]
}

/** 归档 / 恢复：只改归档标记，不动状态、关系、保险库（任务书 §9.2） */
export async function archiveAccount(id: string, archived: boolean): Promise<void> {
  const t = now()
  const res = await supabase
    .from('accounts')
    .update({ archived_at: archived ? t : null, updated_at: t })
    .eq('id', id)
  if (res.error) throw new Error(res.error.message)
}

export async function getAccount(id: string): Promise<AccountRow | null> {
  const res = await supabase.from('accounts').select('*').eq('id', id).is('deleted_at', null).maybeSingle()
  if (res.error) throw new Error(res.error.message)
  return (res.data as AccountRow) ?? null
}

export async function createAccount(
  softwareId: string,
  input: {
    nickname: string
    username?: string
    login_method?: string
    register_status?: RegisterStatus
    usage_status?: AccountUsage
  }
): Promise<AccountRow> {
  const t = now()
  const { data: userData } = await supabase.auth.getUser()
  const userId = userData.user?.id
  if (!userId) throw new Error('未登录')

  markSyncing()
  const res = await supabase
    .from('accounts')
    .insert({
      user_id: userId,
      software_id: softwareId,
      nickname: input.nickname.trim(),
      display_name: '',
      username: input.username?.trim() ?? '',
      login_method: input.login_method?.trim() ?? '',
      purpose: 'personal',
      register_status: input.register_status ?? 'not_planned',
      usage_status: input.usage_status ?? 'active',
      note: '',
      created_at: t,
      updated_at: t,
      version: 1
    })
    .select()
    .single()
  if (res.error) markFailed(res.error.message)
  else markSynced()
  return unwrap(res) as AccountRow
}

export async function updateAccount(
  id: string,
  patch: Partial<Pick<AccountRow, 'nickname' | 'username' | 'login_method' | 'register_status' | 'usage_status' | 'note'>>
): Promise<void> {
  const res = await supabase
    .from('accounts')
    .update({ ...patch, updated_at: now() })
    .eq('id', id)
  if (res.error) throw new Error(res.error.message)
}

export async function deleteAccount(id: string): Promise<void> {
  const t = now()
  // 账号没了，挂在它身上的关系 / 登录方式 / 标签关联都失去意义。
  // 不做这一步的话，关系页会把这些残条当成"其他关系"显示出来。
  const rel = await supabase
    .from('relations')
    .update({ deleted_at: t, updated_at: t })
    .or(`source_id.eq.${id},target_id.eq.${id}`)
  if (rel.error) throw new Error(rel.error.message)

  const methods = await supabase
    .from('account_login_methods')
    .update({ deleted_at: t, updated_at: t })
    .eq('account_id', id)
  if (methods.error) throw new Error(methods.error.message)

  const tl = await supabase.from('tag_links').delete().eq('target_type', 'account').eq('target_id', id)
  if (tl.error) throw new Error(tl.error.message)

  const res = await supabase.from('accounts').update({ deleted_at: t, updated_at: t }).eq('id', id)
  if (res.error) throw new Error(res.error.message)
}

/* ---------------- 模板 / 全量读取（P3） ---------------- */

export interface SoftwareTemplateRow {
  id: string
  name: string
  category: string
  official_url: string
  signup_url: string
  description: string
  // 线上数据里这两种字段有时是数组、有时是单个字符串，用 toLines() 归一
  registration_steps: string | string[]
  prerequisites: string | string[]
  security_guidance: string | string[]
}

/**
 * 把"字符串或字符串数组"归一成行数组。
 * 模板表里同一个字段存在两种形态（历史数据不一致），不归一会在渲染时炸。
 */
export function toLines(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((v) => String(v)).filter(Boolean)
  if (typeof value === 'string') return value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
  return []
}

export async function listTemplates(): Promise<SoftwareTemplateRow[]> {
  const res = await supabase.from('software_templates').select('*').eq('is_active', true).order('name')
  if (res.error) throw new Error(res.error.message)
  return (res.data ?? []) as SoftwareTemplateRow[]
}

export async function getTemplate(id: string): Promise<SoftwareTemplateRow | null> {
  const res = await supabase.from('software_templates').select('*').eq('id', id).maybeSingle()
  if (res.error) throw new Error(res.error.message)
  return (res.data as SoftwareTemplateRow | null) ?? null
}

export async function listAllAccounts(): Promise<AccountRow[]> {
  const res = await supabase.from('accounts').select('*').is('deleted_at', null)
  if (res.error) throw new Error(res.error.message)
  return (res.data ?? []) as AccountRow[]
}

export async function listAllRelations(): Promise<RelationRow[]> {
  const res = await supabase.from('relations').select('*').is('deleted_at', null)
  if (res.error) throw new Error(res.error.message)
  return (res.data ?? []) as RelationRow[]
}

export async function listAllEmails(): Promise<EmailRow[]> {
  return listEmails()
}

/* ---------------- 标签 ---------------- */

export interface TagRow {
  id: string
  name: string
  color: string
}

export async function listTags(): Promise<TagRow[]> {
  const res = await supabase.from('tags').select('id,name,color').order('created_at')
  if (res.error) throw new Error(res.error.message)
  return (res.data ?? []) as TagRow[]
}

export async function createTag(name: string, color = 'blue'): Promise<TagRow> {
  const { data: userData } = await supabase.auth.getUser()
  const userId = userData.user?.id
  if (!userId) throw new Error('未登录')
  const t = now()
  const res = await supabase.from('tags').insert({ user_id: userId, name: name.trim(), color, created_at: t, updated_at: t }).select('id,name,color').single()
  if (res.error) throw new Error(res.error.message)
  return res.data as TagRow
}

/** 标签改名：只改标签本身，不影响任何账号与关联（任务书 §4.2） */
export async function renameTag(id: string, name: string): Promise<void> {
  const trimmed = name.trim()
  if (!trimmed) throw new Error('标签名称不能为空')
  const res = await supabase.from('tags').update({ name: trimmed, updated_at: now() }).eq('id', id)
  if (res.error) throw new Error(res.error.message)
}

export async function deleteTag(id: string): Promise<void> {
  const res = await supabase.from('tags').delete().eq('id', id)
  if (res.error) throw new Error(res.error.message)
}

export interface TagLinkRow {
  id: string
  tag_id: string
}

export async function listTagLinks(targetType: 'account' | 'software' | 'email', targetId: string): Promise<TagLinkRow[]> {
  const res = await supabase.from('tag_links').select('id,tag_id').eq('target_type', targetType).eq('target_id', targetId)
  if (res.error) throw new Error(res.error.message)
  return (res.data ?? []) as TagLinkRow[]
}

export async function linkTag(tagId: string, targetType: 'account' | 'software' | 'email', targetId: string): Promise<void> {
  const { data: userData } = await supabase.auth.getUser()
  const userId = userData.user?.id
  if (!userId) throw new Error('未登录')
  const res = await supabase.from('tag_links').insert({ user_id: userId, tag_id: tagId, target_type: targetType, target_id: targetId })
  if (res.error) throw new Error(res.error.message)
}

export async function unlinkTag(linkId: string): Promise<void> {
  const res = await supabase.from('tag_links').delete().eq('id', linkId)
  if (res.error) throw new Error(res.error.message)
}

/* ---------------- 登录方式（结构化，多条） ---------------- */

export type LoginMethodType = 'password' | 'google' | 'github' | 'apple' | 'sso' | 'other'
export type IdentifierKind = 'email' | 'username' | 'phone'

export const LOGIN_METHOD_LABEL: Record<LoginMethodType, string> = {
  password: '密码',
  google: 'Google',
  github: 'GitHub',
  apple: 'Apple',
  sso: 'SSO',
  other: '其他'
}

export const IDENTIFIER_KIND_LABEL: Record<IdentifierKind, string> = {
  email: '邮箱',
  username: '用户名',
  phone: '手机号'
}

export interface LoginMethodRow {
  id: string
  account_id: string
  method: LoginMethodType
  identifier: string
  identifier_kind: IdentifierKind
  is_primary: boolean
  created_at: number
}

export async function listLoginMethods(accountId: string): Promise<LoginMethodRow[]> {
  const res = await supabase
    .from('account_login_methods')
    .select('id,account_id,method,identifier,identifier_kind,is_primary,created_at')
    .eq('account_id', accountId)
    .is('deleted_at', null)
    .order('created_at', { ascending: true })
  if (res.error) throw new Error(res.error.message)
  return (res.data ?? []) as LoginMethodRow[]
}

export async function addLoginMethod(
  accountId: string,
  input: { method: LoginMethodType; identifier: string; identifier_kind: IdentifierKind; is_primary?: boolean }
): Promise<LoginMethodRow> {
  const { data: userData } = await supabase.auth.getUser()
  const userId = userData.user?.id
  if (!userId) throw new Error('未登录')
  const t = now()

  const res = await supabase
    .from('account_login_methods')
    .insert({
      user_id: userId,
      account_id: accountId,
      method: input.method,
      identifier: input.identifier.trim(),
      identifier_kind: input.identifier_kind,
      is_primary: input.is_primary ?? false,
      created_at: t,
      updated_at: t
    })
    .select('id,account_id,method,identifier,identifier_kind,is_primary,created_at')
    .single()
  if (res.error) throw new Error(res.error.message)
  return res.data as LoginMethodRow
}

export async function deleteLoginMethod(id: string): Promise<void> {
  const res = await supabase
    .from('account_login_methods')
    .update({ deleted_at: now(), updated_at: now() })
    .eq('id', id)
  if (res.error) throw new Error(res.error.message)
}

/* ---------------- 回收站（软删除记录的归宿） ---------------- */

export type TrashKind = 'software' | 'account' | 'email' | 'vault_item'

export interface TrashItem {
  kind: TrashKind
  id: string
  title: string
  subtitle: string
  deletedAt: number
}

const TRASH_KIND_LABEL: Record<TrashKind, string> = {
  software: '软件',
  account: '账号',
  email: '邮箱',
  vault_item: '保险库条目'
}

export function trashKindLabel(kind: TrashKind): string {
  return TRASH_KIND_LABEL[kind]
}

export async function listTrash(): Promise<TrashItem[]> {
  const [sw, acc, em, vi] = await Promise.all([
    supabase.from('software').select('id,name,deleted_at').not('deleted_at', 'is', null),
    supabase.from('accounts').select('id,nickname,deleted_at').not('deleted_at', 'is', null),
    supabase.from('emails').select('id,address,deleted_at').not('deleted_at', 'is', null),
    supabase.from('vault_items').select('id,label,item_type,deleted_at').not('deleted_at', 'is', null)
  ])
  for (const r of [sw, acc, em, vi]) {
    if (r.error) throw new Error(r.error.message)
  }

  const items: TrashItem[] = [
    ...((sw.data ?? []) as { id: string; name: string; deleted_at: number }[]).map((r) => ({
      kind: 'software' as const,
      id: r.id,
      title: r.name || '未命名软件',
      subtitle: '软件',
      deletedAt: r.deleted_at
    })),
    ...((acc.data ?? []) as { id: string; nickname: string; deleted_at: number }[]).map((r) => ({
      kind: 'account' as const,
      id: r.id,
      title: r.nickname || '未命名账号',
      subtitle: '账号',
      deletedAt: r.deleted_at
    })),
    ...((em.data ?? []) as { id: string; address: string; deleted_at: number }[]).map((r) => ({
      kind: 'email' as const,
      id: r.id,
      title: r.address || '未填地址',
      subtitle: '邮箱',
      deletedAt: r.deleted_at
    })),
    ...((vi.data ?? []) as { id: string; label: string; item_type: string; deleted_at: number }[]).map((r) => ({
      kind: 'vault_item' as const,
      id: r.id,
      // 只显示标题与类型，密文本体不参与列表展示
      title: r.label || '未命名密文',
      subtitle: VAULT_ITEM_LABEL[r.item_type as keyof typeof VAULT_ITEM_LABEL] ?? '密文',
      deletedAt: r.deleted_at
    }))
  ]

  return items.sort((a, b) => b.deletedAt - a.deletedAt)
}

/** 恢复账号时，把它当初被级联软删的关系与登录方式一并恢复（两端都还在的前提下） */
async function restoreAccountCascade(id: string, t: number): Promise<number> {
  const [relRes, mailRes] = await Promise.all([
    supabase.from('relations').select('id,target_id').eq('source_id', id).not('deleted_at', 'is', null),
    supabase.from('emails').select('id').is('deleted_at', null)
  ])
  const alive = new Set(((mailRes.data ?? []) as { id: string }[]).map((r) => r.id))
  const ids = ((relRes.data ?? []) as { id: string; target_id: string }[])
    .filter((r) => alive.has(r.target_id))
    .map((r) => r.id)
  if (ids.length) {
    const upd = await supabase.from('relations').update({ deleted_at: null, updated_at: t }).in('id', ids)
    if (upd.error) throw new Error(upd.error.message)
  }

  const lm = await supabase
    .from('account_login_methods')
    .update({ deleted_at: null, updated_at: t })
    .eq('account_id', id)
    .not('deleted_at', 'is', null)
  if (lm.error) throw new Error(lm.error.message)

  return ids.length
}

async function restoreEmailCascade(id: string, t: number): Promise<number> {
  const [relRes, accRes] = await Promise.all([
    supabase.from('relations').select('id,source_id').eq('target_id', id).not('deleted_at', 'is', null),
    supabase.from('accounts').select('id').is('deleted_at', null)
  ])
  const alive = new Set(((accRes.data ?? []) as { id: string }[]).map((r) => r.id))
  const ids = ((relRes.data ?? []) as { id: string; source_id: string }[])
    .filter((r) => alive.has(r.source_id))
    .map((r) => r.id)
  if (!ids.length) return 0
  const upd = await supabase.from('relations').update({ deleted_at: null, updated_at: t }).in('id', ids)
  if (upd.error) throw new Error(upd.error.message)
  return ids.length
}

const TRASH_TABLE: Record<TrashKind, string> = {
  software: 'software',
  account: 'accounts',
  email: 'emails',
  vault_item: 'vault_items'
}

/** 返回一并恢复的关系条数 */
export async function restoreTrashItem(kind: TrashKind, id: string): Promise<number> {
  const t = now()
  let relations = 0

  const res = await supabase.from(TRASH_TABLE[kind]).update({ deleted_at: null, updated_at: t }).eq('id', id)
  if (res.error) throw new Error(res.error.message)

  if (kind === 'account') relations = await restoreAccountCascade(id, t)
  if (kind === 'email') relations = await restoreEmailCascade(id, t)

  return relations
}

/** 彻底删除：不可恢复。连带清掉挂在它身上的关系、登录方式与标签关联 */
export async function purgeTrashItem(kind: TrashKind, id: string): Promise<void> {
  const fail = (msg: string) => {
    throw new Error(msg)
  }

  if (kind === 'account') {
    const rel = await supabase.from('relations').delete().or(`source_id.eq.${id},target_id.eq.${id}`)
    if (rel.error) fail(rel.error.message)
    const lm = await supabase.from('account_login_methods').delete().eq('account_id', id)
    if (lm.error) fail(lm.error.message)
  }
  if (kind === 'email') {
    const rel = await supabase.from('relations').delete().eq('target_id', id)
    if (rel.error) fail(rel.error.message)
  }

  // 保险库条目不是标签目标，跳过这一步
  if (kind !== 'vault_item') {
    const tl = await supabase.from('tag_links').delete().eq('target_type', kind).eq('target_id', id)
    if (tl.error) fail(tl.error.message)
  }

  const res = await supabase.from(TRASH_TABLE[kind]).delete().eq('id', id)
  if (res.error) fail(res.error.message)
}

/* ---------------- 关系：账号 ↔ 邮箱 ---------------- */

export type RelationType = 'login_email' | 'bound_email' | 'notification_email' | 'billing_email' | 'recovery_email'

export const RELATION_LABEL: Record<RelationType, string> = {
  login_email: '登录邮箱',
  bound_email: '绑定邮箱',
  notification_email: '通知邮箱',
  billing_email: '账单邮箱',
  recovery_email: '恢复邮箱'
}

export interface RelationRow {
  id: string
  source_type: string
  source_id: string
  target_type: string
  target_id: string
  relation_type: RelationType
  /** 多用途：一条关系可以同时是"登录 + 恢复"。老数据为空数组时回退到 relation_type */
  purposes?: string[] | null
  created_at: number
}

/** 读取一条关系的实际用途（兼容只有 relation_type 的老数据） */
export function relationPurposes(r: RelationRow): RelationType[] {
  const list = (r.purposes ?? []).filter(Boolean) as RelationType[]
  if (list.length) return list
  return r.relation_type ? [r.relation_type] : []
}

export interface AccountEmailLink {
  relation: RelationRow
  email: EmailRow
}

async function emailsByIds(ids: string[]): Promise<Map<string, EmailRow>> {
  if (!ids.length) return new Map()
  // 过滤软删除：否则已删邮箱会继续被当成"有效关联"渲染出来
  const res = await supabase.from('emails').select('*').in('id', ids).is('deleted_at', null)
  const rows = unwrap(res) as EmailRow[]
  return new Map(rows.map((r) => [r.id, r]))
}

/** 某个账号关联的邮箱（含关系类型） */
export async function listAccountEmails(accountId: string): Promise<AccountEmailLink[]> {
  const res = await supabase
    .from('relations')
    .select('*')
    .eq('source_type', 'account')
    .eq('source_id', accountId)
    .eq('target_type', 'email')
    .is('deleted_at', null)
    .order('created_at', { ascending: true })
  const relations = unwrap(res) as RelationRow[]
  const emails = await emailsByIds(relations.map((r) => r.target_id))
  return relations
    .filter((r) => emails.has(r.target_id))
    .map((r) => ({ relation: r, email: emails.get(r.target_id) as EmailRow }))
}

/** 某个软件下所有账号关联到的邮箱（去重） */
export async function listSoftwareEmails(softwareId: string): Promise<{ email: EmailRow; count: number }[]> {
  const accounts = await listAccounts(softwareId)
  if (!accounts.length) return []
  const ids = accounts.map((a) => a.id)
  const res = await supabase
    .from('relations')
    .select('*')
    .eq('source_type', 'account')
    .eq('target_type', 'email')
    .in('source_id', ids)
    .is('deleted_at', null)
  const relations = unwrap(res) as RelationRow[]
  const emails = await emailsByIds([...new Set(relations.map((r) => r.target_id))])
  const counts = new Map<string, number>()
  for (const r of relations) counts.set(r.target_id, (counts.get(r.target_id) ?? 0) + 1)
  return [...emails.values()]
    .map((email) => ({ email, count: counts.get(email.id) ?? 0 }))
    .sort((a, b) => b.count - a.count)
}

/** 建立账号→邮箱关系；同一对同一类型不重复创建 */
export async function linkAccountEmail(
  accountId: string,
  emailId: string,
  purposes: RelationType | RelationType[]
): Promise<void> {
  const { data: userData } = await supabase.auth.getUser()
  const userId = userData.user?.id
  if (!userId) throw new Error('未登录')

  const list = Array.isArray(purposes) ? purposes : [purposes]
  if (!list.length) throw new Error('至少选择一个用途')

  const dup = await supabase
    .from('relations')
    .select('id,purposes,relation_type')
    .eq('source_type', 'account')
    .eq('source_id', accountId)
    .eq('target_type', 'email')
    .eq('target_id', emailId)
    .is('deleted_at', null)
    .maybeSingle()
  if (dup.error) throw new Error(dup.error.message)

  // 已存在同一对关系：把新用途并进去，而不是再插一条（任务书 §6.4）
  if (dup.data) {
    const existing = ((dup.data as RelationRow).purposes ?? []).filter(Boolean)
    const merged = [...new Set([...existing, ...list])]
    if (merged.length === existing.length) return
    const upd = await supabase
      .from('relations')
      .update({ purposes: merged, updated_at: now() })
      .eq('id', (dup.data as RelationRow).id)
    if (upd.error) throw new Error(upd.error.message)
    return
  }

  const t = now()
  const res = await supabase.from('relations').insert({
    user_id: userId,
    source_type: 'account',
    source_id: accountId,
    target_type: 'email',
    target_id: emailId,
    relation_type: list[0],
    purposes: list,
    is_primary: false,
    note: '',
    created_at: t,
    updated_at: t
  })
  if (res.error) throw new Error(res.error.message)
}

export async function unlinkRelation(relationId: string): Promise<void> {
  const res = await supabase.from('relations').update({ deleted_at: now(), updated_at: now() }).eq('id', relationId)
  if (res.error) throw new Error(res.error.message)
}

/* ---------------- 以邮箱为中心（P6） ---------------- */

export async function getEmail(id: string): Promise<EmailRow | null> {
  const res = await supabase.from('emails').select('*').eq('id', id).is('deleted_at', null).maybeSingle()
  if (res.error) throw new Error(res.error.message)
  return (res.data as EmailRow | null) ?? null
}

export interface EmailAccountLink {
  relation: RelationRow
  account: AccountRow
  software: SoftwareRow | null
}

/**
 * 这个邮箱绑定了哪些账号（连带软件信息）。
 * 邮箱是一切的起点：从这里能看到它被哪些软件/账号用着。
 */
export async function listEmailAccounts(emailId: string): Promise<EmailAccountLink[]> {
  const res = await supabase
    .from('relations')
    .select('*')
    .eq('target_type', 'email')
    .eq('target_id', emailId)
    .is('deleted_at', null)
    .order('created_at', { ascending: true })
  const relations = unwrap(res) as RelationRow[]
  const accountIds = [...new Set(relations.filter((r) => r.source_type === 'account').map((r) => r.source_id))]
  if (!accountIds.length) return []

  const accRes = await supabase.from('accounts').select('*').in('id', accountIds).is('deleted_at', null)
  const accounts = unwrap(accRes) as AccountRow[]
  const accById = new Map(accounts.map((a) => [a.id, a]))

  const softwareIds = [...new Set(accounts.map((a) => a.software_id).filter(Boolean))] as string[]
  const softwareById = new Map<string, SoftwareRow>()
  if (softwareIds.length) {
    const swRes = await supabase.from('software').select('*').in('id', softwareIds).is('deleted_at', null)
    for (const s of unwrap(swRes) as SoftwareRow[]) softwareById.set(s.id, s)
  }

  return relations
    .filter((r) => r.source_type === 'account' && accById.has(r.source_id))
    .map((r) => {
      const account = accById.get(r.source_id) as AccountRow
      return { relation: r, account, software: softwareById.get(account.software_id) ?? null }
    })
}

/** 每个邮箱绑定了几条账号关系（列表页显示用） */
export async function countEmailAccounts(): Promise<Map<string, number>> {
  const res = await supabase.from('relations').select('target_id').eq('target_type', 'email').is('deleted_at', null)
  const rows = unwrap(res) as { target_id: string }[]
  const counts = new Map<string, number>()
  for (const r of rows) counts.set(r.target_id, (counts.get(r.target_id) ?? 0) + 1)
  return counts
}

/**
 * 邮箱 → 软件：在该软件下建一个账号，并把它绑到这个邮箱。
 * 这是"以邮箱为中心"的主操作：从邮箱出发，一次把两边连起来。
 */
/* ---------------- 待办状态（todo_states） ---------------- */

export type TodoState = 'pending' | 'completed' | 'snoozed' | 'dismissed'

export interface TodoStateRow {
  todo_key: string
  state: TodoState
  updated_at: number
}

/** 待办的完成/忽略状态。待办本身由数据推导，状态单独存，不混进资产表。 */
export async function listTodoStates(): Promise<Map<string, TodoState>> {
  const res = await supabase.from('todo_states').select('todo_key,state,updated_at')
  const rows = unwrap(res) as TodoStateRow[]
  return new Map(rows.map((r) => [r.todo_key, r.state]))
}

export async function setTodoState(todoKey: string, state: TodoState): Promise<void> {
  const { data: userData } = await supabase.auth.getUser()
  const userId = userData.user?.id
  if (!userId) throw new Error('未登录')
  const res = await supabase
    .from('todo_states')
    .upsert({ user_id: userId, todo_key: todoKey, state, updated_at: Date.now() }, { onConflict: 'user_id,todo_key' })
  if (res.error) throw new Error(res.error.message)
}


/**
 * 某个软件下、还没有和这个邮箱建立关系的账号。
 * 邮箱详情页绑定时优先从这里选，避免"每绑定一次就多一个账号"（任务书 §6.2）。
 */
export async function listAccountsWithoutEmail(softwareId: string, emailId: string): Promise<AccountRow[]> {
  const accounts = await listAccounts(softwareId)
  if (!accounts.length) return []
  const res = await supabase
    .from('relations')
    .select('source_id')
    .eq('target_type', 'email')
    .eq('target_id', emailId)
    .in('source_id', accounts.map((a) => a.id))
    .is('deleted_at', null)
  const linked = new Set((unwrap(res) as { source_id: string }[]).map((r) => r.source_id))
  return accounts.filter((a) => !linked.has(a.id))
}


/* ---------------- 邮箱角色与全局主邮箱 ---------------- */

/** 预设角色；用户可以在此基础上自由增删 */
export const EMAIL_ROLE_PRESETS = ['个人', '工作', '注册专用', '备用', '商务', '其他'] as const

/** 把字符串数组归一：去空、去重、保留顺序 */
export function normalizeRoles(input: unknown): string[] {
  const list = Array.isArray(input) ? input : typeof input === 'string' ? input.split(/[,，\s]+/) : []
  const out: string[] = []
  for (const raw of list) {
    const v = String(raw ?? '').trim()
    if (v && !out.includes(v)) out.push(v)
  }
  return out
}

export async function updateEmailRoles(emailId: string, roles: string[]): Promise<void> {
  const res = await supabase
    .from('emails')
    .update({ roles: normalizeRoles(roles), updated_at: now() })
    .eq('id', emailId)
  if (res.error) throw new Error(res.error.message)
}

/** 当前全局主邮箱（未设置时返回 null） */
export async function getPrimaryEmailId(): Promise<string | null> {
  const { data: userData } = await supabase.auth.getUser()
  const userId = userData.user?.id
  if (!userId) return null
  const res = await supabase.from('profiles').select('primary_email_id').eq('id', userId).maybeSingle()
  if (res.error) throw new Error(res.error.message)
  return (res.data as { primary_email_id: string | null } | null)?.primary_email_id ?? null
}

/**
 * 设为主邮箱。全系统只允许一个——写的是 profiles 上的单列，
 * 天然保证唯一；不会改任何账号的登录邮箱，也不会建立关联。
 */
export async function setPrimaryEmail(emailId: string): Promise<void> {
  const { data: userData } = await supabase.auth.getUser()
  const userId = userData.user?.id
  if (!userId) throw new Error('未登录')
  const check = await supabase.from('emails').select('id').eq('id', emailId).is('deleted_at', null).maybeSingle()
  if (check.error) throw new Error(check.error.message)
  if (!check.data) throw new Error('这个邮箱不存在或已被删除，不能设为主邮箱')
  const res = await supabase.from('profiles').update({ primary_email_id: emailId }).eq('id', userId)
  if (res.error) throw new Error(res.error.message)
}


/* ---------------- 软件账号分组（任务书 §4） ---------------- */

export interface SoftwareGroupRow {
  id: string
  software_id: string
  name: string
  sort_order: number
  archived_at: number | null
  created_at: number
  updated_at: number
}

export async function listGroups(softwareId: string, includeArchived = false): Promise<SoftwareGroupRow[]> {
  let q = supabase.from('software_groups').select('*').eq('software_id', softwareId).order('sort_order', { ascending: true })
  if (!includeArchived) q = q.is('archived_at', null)
  const res = await q
  return unwrap(res) as SoftwareGroupRow[]
}

export async function createGroup(softwareId: string, name: string): Promise<SoftwareGroupRow> {
  const { data: userData } = await supabase.auth.getUser()
  const userId = userData.user?.id
  if (!userId) throw new Error('未登录')
  const trimmed = name.trim()
  if (!trimmed) throw new Error('分组名称不能为空')
  // 新分组排到最后
  const existing = await listGroups(softwareId, true)
  const maxOrder = existing.reduce((m, g) => Math.max(m, g.sort_order ?? 0), 0)
  const t = now()
  const res = await supabase
    .from('software_groups')
    .insert({
      user_id: userId,
      software_id: softwareId,
      name: trimmed,
      sort_order: maxOrder + 10,
      created_at: t,
      updated_at: t
    })
    .select()
    .single()
  return unwrap(res) as SoftwareGroupRow
}

export async function renameGroup(id: string, name: string): Promise<void> {
  const trimmed = name.trim()
  if (!trimmed) throw new Error('分组名称不能为空')
  const res = await supabase.from('software_groups').update({ name: trimmed, updated_at: now() }).eq('id', id)
  if (res.error) throw new Error(res.error.message)
}

/** 归档/取消归档：不影响账号，只是从日常分组列表里收起 */
export async function archiveGroup(id: string, archived: boolean): Promise<void> {
  const t = now()
  const res = await supabase
    .from('software_groups')
    .update({ archived_at: archived ? t : null, updated_at: t })
    .eq('id', id)
  if (res.error) throw new Error(res.error.message)
}

/**
 * 删除分组：先把组内账号置为未分组，再删组。
 * 绝不能因为删组而删掉账号（任务书 §4.1）。
 */
export async function deleteGroup(id: string): Promise<void> {
  const cleared = await supabase
    .from('accounts')
    .update({ group_id: null, updated_at: now() })
    .eq('group_id', id)
  if (cleared.error) throw new Error(cleared.error.message)
  const res = await supabase.from('software_groups').delete().eq('id', id)
  if (res.error) throw new Error(res.error.message)
}

export async function reorderGroups(ids: string[]): Promise<void> {
  const t = now()
  for (let i = 0; i < ids.length; i++) {
    const res = await supabase
      .from('software_groups')
      .update({ sort_order: (i + 1) * 10, updated_at: t })
      .eq('id', ids[i])
    if (res.error) throw new Error(res.error.message)
  }
}

/** 把账号放进某个分组；传 null 表示移出分组 */
export async function setAccountGroup(accountId: string, groupId: string | null): Promise<void> {
  const res = await supabase
    .from('accounts')
    .update({ group_id: groupId, updated_at: now() })
    .eq('id', accountId)
  if (res.error) throw new Error(res.error.message)
}


/* ---------------- 注册任务（任务书 §7） ---------------- */

export type RegistrationStatus =
  | 'not_started'
  | 'preparing'
  | 'registering'
  | 'verifying'
  | 'failed'
  | 'cancelled'
  | 'ready_to_convert'
  | 'converted'

export const REGISTRATION_STATUS_LABEL: Record<RegistrationStatus, string> = {
  not_started: '未开始',
  preparing: '准备中',
  registering: '注册中',
  verifying: '待验证',
  failed: '注册失败',
  cancelled: '已取消',
  ready_to_convert: '待转换',
  converted: '已转换'
}

export interface RegistrationTaskRow {
  id: string
  software_id: string
  planned_email_id: string | null
  planned_nickname: string
  planned_username: string
  status: RegistrationStatus
  steps: string[]
  progress: number
  note: string
  converted_account_id: string | null
  converted_at: number | null
  created_at: number
  updated_at: number
}

export async function listRegistrationTasks(softwareId: string): Promise<RegistrationTaskRow[]> {
  const res = await supabase
    .from('registration_tasks')
    .select('*')
    .eq('software_id', softwareId)
    .order('created_at', { ascending: false })
  return unwrap(res) as RegistrationTaskRow[]
}

/** 只创建注册任务本身——不会建账号、不会建密码（任务书 §7.1） */
export async function createRegistrationTask(
  softwareId: string,
  input: { nickname?: string; username?: string; emailId?: string; note?: string } = {}
): Promise<RegistrationTaskRow> {
  const { data: userData } = await supabase.auth.getUser()
  const userId = userData.user?.id
  if (!userId) throw new Error('未登录')
  const t = now()
  const res = await supabase
    .from('registration_tasks')
    .insert({
      user_id: userId,
      software_id: softwareId,
      planned_email_id: input.emailId || null,
      planned_nickname: (input.nickname ?? '').trim(),
      planned_username: (input.username ?? '').trim(),
      status: 'not_started',
      steps: [],
      progress: 0,
      note: input.note ?? '',
      created_at: t,
      updated_at: t
    })
    .select()
    .single()
  return unwrap(res) as RegistrationTaskRow
}

export async function updateRegistrationTask(
  taskId: string,
  patch: Partial<Pick<RegistrationTaskRow, 'planned_nickname' | 'planned_username' | 'planned_email_id' | 'status' | 'note' | 'progress'>>
): Promise<void> {
  const res = await supabase
    .from('registration_tasks')
    .update({ ...patch, updated_at: now() })
    .eq('id', taskId)
  if (res.error) throw new Error(res.error.message)
}

export interface ConvertResult {
  accountId: string
  /** true 表示任务之前已经转换过，本次直接返回原账号，没有新建 */
  reused: boolean
}

/**
 * 第二阶段：把注册任务转换为正式账号（任务书 §7.3 / §7.4）。
 *
 * 一致性：任一步失败都会补偿——删掉本次新建的账号与关系，任务状态不动，
 * 用户可以重试，不会留下半成品。
 * 幂等：任务已转换过就直接返回原账号，绝不重复建。
 * 边界：只建账号 + 按确认建邮箱关系；不会碰保险库、不会建软件目录。
 */
export async function convertRegistrationTask(
  taskId: string,
  opts: {
    nickname?: string
    username?: string
    emailId?: string
    groupId?: string | null
    existingAccountId?: string
  } = {}
): Promise<ConvertResult> {
  const { data: taskData, error } = await supabase.from('registration_tasks').select('*').eq('id', taskId).maybeSingle()
  if (error) throw new Error(error.message)
  const task = taskData as RegistrationTaskRow | null
  if (!task) throw new Error('注册任务不存在')

  if (task.converted_account_id) return { accountId: task.converted_account_id, reused: true }

  let accountId = opts.existingAccountId ?? ''
  let createdAccountId = ''
  let linkedEmailId = ''
  try {
    if (!accountId) {
      const acc = await createAccount(task.software_id, {
        nickname: (opts.nickname ?? task.planned_nickname ?? '').trim() || '新账号',
        username: (opts.username ?? task.planned_username ?? '').trim(),
        login_method: '',
        register_status: 'created',
        usage_status: 'active'
      })
      accountId = acc.id
      createdAccountId = acc.id
    }
    const emailId = opts.emailId ?? task.planned_email_id ?? ''
    if (emailId) {
      await linkAccountEmail(accountId, emailId, ['login_email'])
      linkedEmailId = emailId
    }
    if (opts.groupId) await setAccountGroup(accountId, opts.groupId)

    const t = now()
    const upd = await supabase
      .from('registration_tasks')
      .update({ status: 'converted', converted_account_id: accountId, converted_at: t, updated_at: t })
      .eq('id', taskId)
    if (upd.error) throw new Error(upd.error.message)
    return { accountId, reused: false }
  } catch (e) {
    // 补偿：把这次新建的东西撤掉，绝不留下半成品
    if (linkedEmailId) {
      const rel = await supabase
        .from('relations')
        .select('id')
        .eq('source_id', accountId)
        .eq('target_type', 'email')
        .eq('target_id', linkedEmailId)
        .is('deleted_at', null)
        .maybeSingle()
      if (rel.data) await supabase.from('relations').delete().eq('id', (rel.data as { id: string }).id)
    }
    if (createdAccountId) await supabase.from('accounts').delete().eq('id', createdAccountId)
    throw e
  }
}


/* ---------------- 批量建立关系（任务书 §6.6 / §13） ---------------- */

export type BatchItemStatus = 'new' | 'exists' | 'invalid'

export interface BatchPlanItem {
  accountId: string
  nickname: string
  softwareName: string
  username: string
  /** 计划建立的用途 */
  purposes: RelationType[]
  status: BatchItemStatus
  reason: string
}

/**
 * 预览：算出每个候选账号会「新增关系 / 已存在合并用途 / 无法执行」。
 * 不做任何写操作——用户确认后才执行（任务书 §13）。
 */
export async function planEmailBatch(
  emailId: string,
  accountIds: string[],
  purposes: RelationType[]
): Promise<BatchPlanItem[]> {
  if (!accountIds.length) return []
  const [accounts, software, rels] = await Promise.all([
    listAllAccounts(),
    listSoftware(),
    supabase
      .from('relations')
      .select('*')
      .eq('target_type', 'email')
      .eq('target_id', emailId)
      .is('deleted_at', null)
      .then((r) => unwrap(r) as RelationRow[])
  ])
  const byId = new Map(accounts.map((a) => [a.id, a]))
  const swName = new Map(software.map((s) => [s.id, s.name]))
  const linked = new Map<string, RelationRow>()
  for (const r of rels) {
    if (r.source_type === 'account') linked.set(r.source_id, r)
  }

  return accountIds.map((accountId) => {
    const acc = byId.get(accountId)
    if (!acc) {
      return {
        accountId,
        nickname: '（已删除）',
        softwareName: '',
        username: '',
        purposes,
        status: 'invalid' as BatchItemStatus,
        reason: '账号不存在或已删除'
      }
    }
    const base = {
      accountId,
      nickname: acc.nickname,
      softwareName: swName.get(acc.software_id) ?? '未知软件',
      username: acc.username,
      purposes
    }
    if (linked.has(accountId)) {
      const existing = relationPurposes(linked.get(accountId)!)
      const merged = [...new Set([...existing, ...purposes])]
      return {
        ...base,
        status: 'exists' as BatchItemStatus,
        reason: merged.length === existing.length ? '已经关联，用途无变化' : `已关联，将新增用途：${merged.filter((x) => !existing.includes(x)).join('、')}`
      }
    }
    return { ...base, status: 'new' as BatchItemStatus, reason: '将新建关联' }
  })
}

export interface BatchResultItem {
  accountId: string
  nickname: string
  outcome: 'created' | 'merged' | 'skipped' | 'failed'
  error?: string
}

/**
 * 执行批量关联。逐条独立处理：单条失败不影响其他条（部分成功）。
 * 已存在的关系只合并用途，不会新建重复关系；重试只补失败项。
 */
export async function applyEmailBatch(
  emailId: string,
  items: { accountId: string; nickname: string; purposes: RelationType[]; status: BatchItemStatus }[]
): Promise<BatchResultItem[]> {
  const out: BatchResultItem[] = []
  for (const item of items) {
    if (item.status === 'invalid') {
      out.push({ accountId: item.accountId, nickname: item.nickname, outcome: 'skipped', error: '账号不可用' })
      continue
    }
    try {
      if (item.status === 'exists') {
        await linkAccountEmail(item.accountId, emailId, item.purposes)
        out.push({ accountId: item.accountId, nickname: item.nickname, outcome: 'merged' })
      } else {
        await linkAccountEmail(item.accountId, emailId, item.purposes)
        out.push({ accountId: item.accountId, nickname: item.nickname, outcome: 'created' })
      }
    } catch (e) {
      out.push({
        accountId: item.accountId,
        nickname: item.nickname,
        outcome: 'failed',
        error: e instanceof Error ? e.message : '未知错误'
      })
    }
  }
  return out
}


/* ---------------- 用户主动创建的任务（任务书 §8.1 A / §8.5） ---------------- */

export type UserTodoStatus = 'pending' | 'completed' | 'snoozed' | 'dismissed'

export interface UserTodoRow {
  id: string
  title: string
  detail: string
  action: string
  done_when: string
  target_type: 'none' | 'account' | 'software' | 'email'
  target_id: string | null
  target_field: string
  route: string
  status: UserTodoStatus
  due_at: number | null
  done_at: number | null
  created_at: number
  updated_at: number
}

export async function listUserTodos(activeOnly = false): Promise<UserTodoRow[]> {
  let q = supabase.from('todos').select('*').order('created_at', { ascending: false })
  if (activeOnly) q = q.in('status', ['pending', 'snoozed'])
  const res = await q
  return unwrap(res) as UserTodoRow[]
}

/**
 * 新建任务。按「目标类型 + 目标 ID + 目标字段 + 活动状态」去重：
 * 已有同目标的活动任务时不新建，返回 existed=true（任务书 §8.5）。
 */
export async function createUserTodo(input: {
  title: string
  detail?: string
  action?: string
  doneWhen?: string
  targetType?: UserTodoRow['target_type']
  targetId?: string | null
  targetField?: string
  route?: string
  dueAt?: number | null
}): Promise<{ todo: UserTodoRow; existed: boolean }> {
  const { data: userData } = await supabase.auth.getUser()
  const userId = userData.user?.id
  if (!userId) throw new Error('未登录')
  const title = input.title.trim()
  if (!title) throw new Error('任务名称不能为空')
  const targetType = input.targetType ?? 'none'
  const targetId = input.targetId || null
  const targetField = (input.targetField ?? '').trim()

  const dup = await supabase
    .from('todos')
    .select('*')
    .eq('target_type', targetType)
    .eq('target_field', targetField)
    .in('status', ['pending', 'snoozed'])
  if (dup.error) throw new Error(dup.error.message)
  const same = (dup.data as UserTodoRow[] | null)?.find((r) => (r.target_id ?? null) === targetId)
  if (same) return { todo: same, existed: true }

  const t = now()
  const res = await supabase
    .from('todos')
    .insert({
      user_id: userId,
      title,
      detail: input.detail ?? '',
      action: input.action ?? '',
      done_when: input.doneWhen ?? '',
      target_type: targetType,
      target_id: targetId,
      target_field: targetField,
      route: input.route ?? '',
      status: 'pending',
      due_at: input.dueAt ?? null,
      created_at: t,
      updated_at: t
    })
    .select()
    .single()
  return { todo: unwrap(res) as UserTodoRow, existed: false }
}

export async function setUserTodoStatus(id: string, status: UserTodoStatus): Promise<void> {
  const t = now()
  const res = await supabase
    .from('todos')
    .update({ status, done_at: status === 'completed' ? t : null, updated_at: t })
    .eq('id', id)
  if (res.error) throw new Error(res.error.message)
}

