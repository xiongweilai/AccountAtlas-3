import { supabase } from './supabase'
import type { ColumnMapping, ParsedSheet } from './sheet'

export * from './sheet'

const now = () => Date.now()

function userIdOf(): Promise<string> {
  return supabase.auth.getUser().then(({ data }) => {
    const id = data.user?.id
    if (!id) throw new Error('未登录')
    return id
  })
}

/* ---------------- 导入 ---------------- */

export interface ImportResult {
  batchId: string
  inserted: number
  skipped: number
}

export async function runImport(sheet: ParsedSheet, mapping: ColumnMapping): Promise<ImportResult> {
  const userId = await userIdOf()
  const t = now()

  const [{ data: emailRows }, { data: swRows }] = await Promise.all([
    supabase.from('emails').select('id,address').is('deleted_at', null),
    supabase.from('software').select('id,name').is('deleted_at', null)
  ])
  const emailMap = new Map<string, string>(((emailRows ?? []) as { id: string; address: string }[]).map((r) => [r.address.toLowerCase(), r.id]))
  const swMap = new Map<string, string>(((swRows ?? []) as { id: string; name: string }[]).map((r) => [r.name.toLowerCase(), r.id]))

  const ids = { emails: [] as string[], software: [] as string[], accounts: [] as string[], relations: [] as string[] }
  let inserted = 0
  let skipped = 0

  for (const row of sheet.rows) {
    const email = mapping.email ? row[mapping.email]?.trim() ?? '' : ''
    const softwareName = mapping.software ? row[mapping.software]?.trim() ?? '' : ''
    const nickname = (mapping.nickname ? row[mapping.nickname]?.trim() : '') || (mapping.username ? row[mapping.username]?.trim() : '') || ''
    const username = mapping.username ? row[mapping.username]?.trim() ?? '' : ''
    const loginMethod = mapping.loginMethod ? row[mapping.loginMethod]?.trim() ?? '' : ''
    const note = mapping.note ? row[mapping.note]?.trim() ?? '' : ''

    if (!email && !softwareName) {
      skipped++
      continue
    }

    let emailId: string | null = null
    if (email) {
      const key = email.toLowerCase()
      emailId = emailMap.get(key) ?? null
      if (!emailId) {
        const { data, error } = await supabase
          .from('emails')
          .insert({ user_id: userId, address: email, provider: email.split('@')[1] ?? '', purpose: [], verification_status: 'unverified', usage_status: 'active', twofa_status: 'unknown', note: '', created_at: t, updated_at: t, version: 1 })
          .select('id')
          .single()
        if (error) throw new Error(error.message)
        emailId = (data as { id: string }).id
        emailMap.set(key, emailId)
        ids.emails.push(emailId)
        inserted++
      }
    }

    let swId: string | null = null
    if (softwareName) {
      const key = softwareName.toLowerCase()
      swId = swMap.get(key) ?? null
      if (!swId) {
        const { data, error } = await supabase
          .from('software')
          .insert({ user_id: userId, name: softwareName, category: '', official_url: '', signup_url: '', intro: '', note: '', tags: [], created_at: t, updated_at: t, version: 1 })
          .select('id')
          .single()
        if (error) throw new Error(error.message)
        swId = (data as { id: string }).id
        swMap.set(key, swId)
        ids.software.push(swId)
        inserted++
      }
    }

    if (!swId) {
      skipped++
      continue
    }

    const { data: existing } = await supabase
      .from('accounts')
      .select('id')
      .eq('software_id', swId)
      .eq('nickname', nickname || '导入账号')
      .is('deleted_at', null)
      .maybeSingle()
    if (existing) {
      skipped++
      continue
    }

    const { data, error } = await supabase
      .from('accounts')
      .insert({
        user_id: userId,
        software_id: swId,
        nickname: nickname || '导入账号',
        display_name: '',
        username,
        login_method: loginMethod,
        purpose: 'personal',
        register_status: 'created',
        usage_status: 'active',
        note,
        created_at: t,
        updated_at: t,
        version: 1
      })
      .select('id')
      .single()
    if (error) throw new Error(error.message)
    const accountId = (data as { id: string }).id
    ids.accounts.push(accountId)
    inserted++

    if (emailId) {
      const { data: rel } = await supabase
        .from('relations')
        .insert({
          user_id: userId,
          source_type: 'account',
          source_id: accountId,
          target_type: 'email',
          target_id: emailId,
          relation_type: 'login_email',
          is_primary: true,
          note: '',
          created_at: t,
          updated_at: t
        })
        .select('id')
        .single()
      if (rel) ids.relations.push((rel as { id: string }).id)
    }
  }

  const { data: batch, error: batchError } = await supabase
    .from('import_batches')
    .insert({
      user_id: userId,
      filename: sheet.filename,
      format: sheet.format,
      mapping: { mapping, ids },
      status: 'done',
      inserted,
      skipped,
      failed: 0,
      created_at: t
    })
    .select('id')
    .single()
  if (batchError) throw new Error(batchError.message)

  return { batchId: (batch as { id: string }).id, inserted, skipped }
}

/* ---------------- 批次 ---------------- */

export interface BatchRow {
  id: string
  filename: string
  format: string
  inserted: number
  skipped: number
  created_at: number
  undone_at: number | null
}

export async function listBatches(): Promise<BatchRow[]> {
  const { data, error } = await supabase.from('import_batches').select('id,filename,format,inserted,skipped,created_at,undone_at').order('created_at', { ascending: false }).limit(20)
  if (error) throw new Error(error.message)
  return (data ?? []) as BatchRow[]
}

export async function undoBatch(id: string): Promise<number> {
  const { data, error } = await supabase.from('import_batches').select('mapping').eq('id', id).maybeSingle()
  if (error) throw new Error(error.message)
  const mapping = (data as { mapping: { ids?: { emails?: string[]; software?: string[]; accounts?: string[]; relations?: string[] } } } | null)?.mapping
  const ids = mapping?.ids ?? {}
  let removed = 0
  const t = now()
  const tableMap: Record<string, string> = { emails: 'emails', software: 'software', accounts: 'accounts', relations: 'relations' }
  for (const [key, list] of Object.entries(ids) as [string, string[]][]) {
    if (!list?.length) continue
    const table = tableMap[key]
    if (!table) continue
    const { error: delErr } = await supabase.from(table).update({ deleted_at: t, updated_at: t }).in('id', list)
    if (delErr) throw new Error(delErr.message)
    removed += list.length
  }
  await supabase.from('import_batches').update({ undone_at: t }).eq('id', id)
  return removed
}

/* ---------------- 从备份恢复 ---------------- */

export interface BackupPayload {
  format: string
  version: number
  software?: Record<string, unknown>[]
  emails?: Record<string, unknown>[]
  accounts?: Record<string, unknown>[]
  relations?: Record<string, unknown>[]
  vault_items?: Record<string, unknown>[]
  /** v3 新增：此前导出漏掉的三张表 */
  account_login_methods?: Record<string, unknown>[]
  tags?: Record<string, unknown>[]
  tag_links?: Record<string, unknown>[]
}

export interface BackupPreview {
  payload: BackupPayload
  counts: {
    software: number
    accounts: number
    emails: number
    relations: number
    secrets: number
    tags: number
    methods: number
  }
  vaultIncluded: boolean
  /** 老备份（v2）不含标签与登录方式，界面上要提示 */
  legacy: boolean
}

export async function readBackupFile(file: File): Promise<BackupPreview> {
  let payload: BackupPayload
  try {
    payload = JSON.parse(await file.text())
  } catch {
    throw new Error('文件不是合法 JSON')
  }
  if (payload.format !== 'account-atlas-backup') throw new Error('不是 Account Atlas 备份文件')
  // v2 是加入标签/登录方式之前的格式，仍然可读
  if (payload.version !== 2 && payload.version !== 3) {
    throw new Error(`备份版本 ${String(payload.version)} 不受支持`)
  }
  const c = {
    software: payload.software?.length ?? 0,
    accounts: payload.accounts?.length ?? 0,
    emails: payload.emails?.length ?? 0,
    relations: payload.relations?.length ?? 0,
    secrets: payload.vault_items?.length ?? 0,
    tags: payload.tags?.length ?? 0,
    methods: payload.account_login_methods?.length ?? 0
  }
  if (!c.software && !c.accounts && !c.emails) throw new Error('备份里没有可恢复的数据')
  return { payload, counts: c, vaultIncluded: c.secrets > 0, legacy: payload.version < 3 }
}

function uuid(): string {
  return crypto.randomUUID()
}

/** 恢复到当前账号：保留结构，重复项跳过，id 全部重映射 */
export async function restoreBackup(preview: BackupPreview): Promise<{ inserted: number; skipped: number }> {
  const userId = await userIdOf()
  const t = now()
  const p = preview.payload
  const idMap = new Map<string, string>()
  let inserted = 0
  let skipped = 0

  const { data: swRows } = await supabase.from('software').select('id,name').is('deleted_at', null)
  const { data: emailRows } = await supabase.from('emails').select('id,address').is('deleted_at', null)
  const swByName = new Map<string, string>(((swRows ?? []) as { id: string; name: string }[]).map((r) => [r.name.toLowerCase(), r.id]))
  const emailByAddr = new Map<string, string>(((emailRows ?? []) as { id: string; address: string }[]).map((r) => [r.address.toLowerCase(), r.id]))

  for (const row of p.software ?? []) {
    const name = String(row.name ?? '').trim()
    if (!name) {
      skipped++
      continue
    }
    const exist = swByName.get(name.toLowerCase())
    if (exist) {
      idMap.set(String(row.id), exist)
      skipped++
      continue
    }
    const id = uuid()
    const { error } = await supabase.from('software').insert({
      id,
      user_id: userId,
      name,
      category: String(row.category ?? ''),
      official_url: String(row.official_url ?? ''),
      signup_url: String(row.signup_url ?? ''),
      intro: String(row.intro ?? ''),
      note: String(row.note ?? ''),
      tags: Array.isArray(row.tags) ? row.tags : [],
      created_at: t,
      updated_at: t,
      version: 1
    })
    if (error) throw new Error(error.message)
    idMap.set(String(row.id), id)
    swByName.set(name.toLowerCase(), id)
    inserted++
  }

  // 标签：按名称去重（没有 deleted_at 列，不能按软删过滤）
  const tagIdMap = new Map<string, string>()
  const { data: tagRows } = await supabase.from('tags').select('id,name')
  const tagByName = new Map<string, string>(((tagRows ?? []) as { id: string; name: string }[]).map((r) => [r.name, r.id]))
  for (const row of p.tags ?? []) {
    const name = String(row.name ?? '').trim()
    if (!name) {
      skipped++
      continue
    }
    const exist = tagByName.get(name)
    if (exist) {
      tagIdMap.set(String(row.id), exist)
      skipped++
      continue
    }
    const { data, error } = await supabase
      .from('tags')
      .insert({ user_id: userId, name, color: String(row.color ?? 'blue'), created_at: t, updated_at: t })
      .select('id')
      .single()
    if (error) throw new Error(error.message)
    const newTagId = (data as { id: string }).id
    tagIdMap.set(String(row.id), newTagId)
    tagByName.set(name, newTagId)
    inserted++
  }

  for (const row of p.emails ?? []) {
    const address = String(row.address ?? '').trim()
    if (!address) {
      skipped++
      continue
    }
    const exist = emailByAddr.get(address.toLowerCase())
    if (exist) {
      idMap.set(String(row.id), exist)
      skipped++
      continue
    }
    const id = uuid()
    const { error } = await supabase.from('emails').insert({
      id,
      user_id: userId,
      address,
      provider: String(row.provider ?? ''),
      purpose: Array.isArray(row.purpose) ? row.purpose : [],
      verification_status: String(row.verification_status ?? 'unverified'),
      usage_status: String(row.usage_status ?? 'active'),
      twofa_status: String(row.twofa_status ?? 'unknown'),
      backup_code_saved: Boolean(row.backup_code_saved),
      note: String(row.note ?? ''),
      created_at: t,
      updated_at: t,
      version: 1
    })
    if (error) throw new Error(error.message)
    idMap.set(String(row.id), id)
    emailByAddr.set(address.toLowerCase(), id)
    inserted++
  }

  for (const row of p.accounts ?? []) {
    const softwareId = idMap.get(String(row.software_id ?? ''))
    if (!softwareId) {
      skipped++
      continue
    }
    const nickname = String(row.nickname ?? '未命名账号')
    const username = String(row.username ?? '')
    const { data: dup } = await supabase
      .from('accounts')
      .select('id')
      .eq('software_id', softwareId)
      .eq('nickname', nickname)
      .eq('username', username)
      .is('deleted_at', null)
      .maybeSingle()
    if (dup) {
      idMap.set(String(row.id), (dup as { id: string }).id)
      skipped++
      continue
    }
    const id = uuid()
    const { error } = await supabase.from('accounts').insert({
      id,
      user_id: userId,
      software_id: softwareId,
      nickname,
      display_name: String(row.display_name ?? ''),
      username,
      login_method: String(row.login_method ?? ''),
      purpose: String(row.purpose ?? 'personal'),
      register_status: String(row.register_status ?? 'created'),
      usage_status: String(row.usage_status ?? 'active'),
      note: String(row.note ?? ''),
      created_at: t,
      updated_at: t,
      version: 1
    })
    if (error) throw new Error(error.message)
    idMap.set(String(row.id), id)
    inserted++
  }

  // 结构化登录方式：account_id 需要重映射到新账号
  for (const row of p.account_login_methods ?? []) {
    const accountId = idMap.get(String(row.account_id ?? ''))
    if (!accountId) {
      skipped++
      continue
    }
    const { error } = await supabase.from('account_login_methods').insert({
      user_id: userId,
      account_id: accountId,
      method: String(row.method ?? 'other'),
      identifier: String(row.identifier ?? ''),
      identifier_kind: String(row.identifier_kind ?? 'email'),
      is_primary: Boolean(row.is_primary),
      created_at: t,
      updated_at: t
    })
    if (error) throw new Error(error.message)
    inserted++
  }

  for (const row of p.relations ?? []) {
    const from = idMap.get(String(row.source_id ?? ''))
    const to = idMap.get(String(row.target_id ?? ''))
    if (!from || !to) {
      skipped++
      continue
    }
    const { error } = await supabase.from('relations').insert({
      user_id: userId,
      source_type: String(row.source_type ?? 'account'),
      source_id: from,
      target_type: String(row.target_type ?? 'email'),
      target_id: to,
      relation_type: String(row.relation_type ?? 'login_email'),
      is_primary: Boolean(row.is_primary),
      note: String(row.note ?? ''),
      created_at: t,
      updated_at: t
    })
    if (error) throw new Error(error.message)
    inserted++
  }

  // 标签关联：tag_id 与 target_id 都要重映射，任一缺失就跳过
  for (const row of p.tag_links ?? []) {
    const tagId = tagIdMap.get(String(row.tag_id ?? ''))
    const targetId = idMap.get(String(row.target_id ?? ''))
    const targetType = String(row.target_type ?? '')
    if (!tagId || !targetId || !['software', 'account', 'email'].includes(targetType)) {
      skipped++
      continue
    }
    const { error } = await supabase.from('tag_links').insert({
      user_id: userId,
      tag_id: tagId,
      target_type: targetType,
      target_id: targetId
    })
    if (error) throw new Error(error.message)
    inserted++
  }

  for (const row of p.vault_items ?? []) {
    const ownerId = row.owner_id ? idMap.get(String(row.owner_id)) ?? null : null
    const { error } = await supabase.from('vault_items').insert({
      user_id: userId,
      owner_type: ownerId ? String(row.owner_type ?? 'account') : 'other',
      owner_id: ownerId,
      item_type: String(row.item_type ?? 'note'),
      label: String(row.label ?? '导入密文'),
      cipher_iv: String(row.cipher_iv ?? ''),
      cipher_ct: String(row.cipher_ct ?? ''),
      remaining_count: row.remaining_count ?? null,
      created_at: t,
      updated_at: t,
      version: 1
    })
    if (error) throw new Error(error.message)
    inserted++
  }

  return { inserted, skipped }
}

export async function exportBackup(): Promise<number> {
  // 之前只导 5 张表，标签 / 标签关联 / 结构化登录方式会静默丢失；
  // 现在按表声明是否按软删除过滤（tags 与 tag_links 没有 deleted_at 列）。
  const specs: { table: string; softDelete: boolean }[] = [
    { table: 'software', softDelete: true },
    { table: 'emails', softDelete: true },
    { table: 'accounts', softDelete: true },
    { table: 'relations', softDelete: true },
    { table: 'vault_items', softDelete: true },
    { table: 'account_login_methods', softDelete: true },
    { table: 'tags', softDelete: false },
    { table: 'tag_links', softDelete: false }
  ]

  const payload: Record<string, unknown> = {
    format: 'account-atlas-backup',
    version: 3,
    exportedAt: new Date().toISOString()
  }

  let total = 0
  for (const spec of specs) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let query: any = supabase.from(spec.table).select('*')
    if (spec.softDelete) query = query.is('deleted_at', null)
    const { data, error } = await query
    if (error) throw new Error(error.message)
    payload[spec.table] = data ?? []
    total += (data ?? []).length
  }

  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `account-atlas-backup-${new Date().toISOString().slice(0, 10)}.json`
  a.click()
  URL.revokeObjectURL(url)
  return total
}
