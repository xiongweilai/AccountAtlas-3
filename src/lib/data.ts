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

/* ---------------- 导出 ---------------- */

export async function exportBackup(): Promise<number> {
  const tables = ['software', 'accounts', 'emails', 'relations', 'vault_items'] as const
  const payload: Record<string, unknown> = {
    format: 'account-atlas-backup',
    version: 2,
    exportedAt: new Date().toISOString()
  }
  let total = 0
  for (const table of tables) {
    const { data, error } = await supabase.from(table).select('*').is('deleted_at', null)
    if (error) throw new Error(error.message)
    payload[table] = data ?? []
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
