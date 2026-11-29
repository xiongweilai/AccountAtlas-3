import { supabase } from './supabase'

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
  return unwrap(res) as EmailRow
}

export async function deleteEmail(id: string): Promise<void> {
  const res = await supabase.from('emails').update({ deleted_at: now(), updated_at: now() }).eq('id', id)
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
}): Promise<SoftwareRow> {
  const t = now()
  const { data: userData } = await supabase.auth.getUser()
  const userId = userData.user?.id
  if (!userId) throw new Error('未登录')

  const res = await supabase
    .from('software')
    .insert({
      user_id: userId,
      name: input.name.trim(),
      category: input.category?.trim() ?? '',
      official_url: input.official_url?.trim() ?? '',
      signup_url: input.signup_url?.trim() ?? '',
      intro: '',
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
  const res = await supabase.from('software').update({ deleted_at: now(), updated_at: now() }).eq('id', id)
  if (res.error) throw new Error(res.error.message)
}

/* ---------------- 统计 ---------------- */

export interface Counts {
  emails: number
  software: number
  accounts: number
  /** 未完成登记的账号数（register_status != completed） */
  incomplete: number
}

export async function loadCounts(): Promise<Counts> {
  const [e, s, a, i] = await Promise.all([
    supabase.from('emails').select('id', { count: 'exact', head: true }).is('deleted_at', null),
    supabase.from('software').select('id', { count: 'exact', head: true }).is('deleted_at', null),
    supabase.from('accounts').select('id', { count: 'exact', head: true }).is('deleted_at', null),
    supabase
      .from('accounts')
      .select('id', { count: 'exact', head: true })
      .is('deleted_at', null)
      .neq('register_status', 'completed')
  ])
  return { emails: e.count ?? 0, software: s.count ?? 0, accounts: a.count ?? 0, incomplete: i.count ?? 0 }
}

/* ---------------- 账号 ---------------- */

export type RegisterStatus = 'not_planned' | 'pending' | 'in_progress' | 'created' | 'completed'
export type AccountUsage = 'active' | 'paused' | 'invalid' | 'archived'

export interface AccountRow {
  id: string
  software_id: string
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

export async function listAccounts(softwareId: string): Promise<AccountRow[]> {
  const res = await supabase
    .from('accounts')
    .select('*')
    .eq('software_id', softwareId)
    .is('deleted_at', null)
    .order('updated_at', { ascending: false })
  return unwrap(res) as AccountRow[]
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
  const res = await supabase.from('accounts').update({ deleted_at: now(), updated_at: now() }).eq('id', id)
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
  registration_steps: string[]
  prerequisites: string[]
  security_guidance: string[]
}

export async function listTemplates(): Promise<SoftwareTemplateRow[]> {
  const res = await supabase.from('software_templates').select('*').eq('is_active', true).order('name')
  if (res.error) throw new Error(res.error.message)
  return (res.data ?? []) as SoftwareTemplateRow[]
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
  created_at: number
}

export interface AccountEmailLink {
  relation: RelationRow
  email: EmailRow
}

async function emailsByIds(ids: string[]): Promise<Map<string, EmailRow>> {
  if (!ids.length) return new Map()
  const res = await supabase.from('emails').select('*').in('id', ids)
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
export async function linkAccountEmail(accountId: string, emailId: string, type: RelationType): Promise<void> {
  const { data: userData } = await supabase.auth.getUser()
  const userId = userData.user?.id
  if (!userId) throw new Error('未登录')

  const dup = await supabase
    .from('relations')
    .select('id')
    .eq('source_type', 'account')
    .eq('source_id', accountId)
    .eq('target_type', 'email')
    .eq('target_id', emailId)
    .eq('relation_type', type)
    .is('deleted_at', null)
    .maybeSingle()
  if (dup.error) throw new Error(dup.error.message)
  if (dup.data) throw new Error('这条关系已经存在')

  const t = now()
  const res = await supabase.from('relations').insert({
    user_id: userId,
    source_type: 'account',
    source_id: accountId,
    target_type: 'email',
    target_id: emailId,
    relation_type: type,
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
