/**
 * Schema 漂移守卫：用迁移文件核对线上库的真实结构。
 *
 * 为什么需要它：本项目最初就栽在这里——线上库有 accounts.login_method，
 * 而 migrations 里没有，导致"从仓库建新库"会在建账号/导入时失败，
 * 直到有人手动 ALTER 过才发现。这个检查把该问题变成一条命令。
 *
 * 做法（只读，不写库）：
 *   1. 解析 supabase/migrations/*.sql，收集 create table 的列与 alter table add column
 *   2. 用 PostgREST 的 select 探针逐个核对：未知列会返回 42703
 *   3. 额外核对一批"代码依赖但不由迁移创建"的列（防反向漂移）
 *
 * 用法：npm run test:schema
 * 退出码：0 = 一致；1 = 有漂移
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const MIGRATIONS = path.join(REPO, 'supabase', 'migrations')

function loadEnv() {
  const file = path.join(REPO, '.env')
  const out = {}
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line.trim())
    if (m) out[m[1]] = m[2].trim()
  }
  if (!out.VITE_SUPABASE_URL || !out.VITE_SUPABASE_ANON_KEY) throw new Error('.env 不完整')
  return { url: out.VITE_SUPABASE_URL.replace(/\/+$/, ''), key: out.VITE_SUPABASE_ANON_KEY }
}

/** 解析迁移 SQL：表 → 列集合 */
export function parseMigrations(dir) {
  const tables = new Map()
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort()

  for (const file of files) {
    const sql = fs.readFileSync(path.join(dir, file), 'utf8')
    // 去注释，避免把说明文字当成 DDL
    const clean = sql.replace(/--[^\n]*/g, '')

    // create table [if not exists] public.X ( ... );
    const createRe = /create\s+table\s+(?:if\s+not\s+exists\s+)?public\.(\w+)\s*\(([\s\S]*?)\)\s*;/gi
    for (const m of clean.matchAll(createRe)) {
      const [, table, body] = m
      const cols = tables.get(table) ?? new Set()
      for (const rawLine of body.split('\n')) {
        const line = rawLine.trim()
        if (!line) continue
        // 跳过表级约束
        if (/^(constraint|primary\s+key|unique|foreign\s+key|check|exclude)\b/i.test(line)) continue
        const col = /^(\w+)\s+/.exec(line)
        if (col) cols.add(col[1])
      }
      tables.set(table, cols)
    }

    // alter table public.X add column [if not exists] Y
    const alterRe = /alter\s+table\s+(?:if\s+exists\s+)?public\.(\w+)\s+add\s+column\s+(?:if\s+not\s+exists\s+)?(\w+)/gi
    for (const m of clean.matchAll(alterRe)) {
      const [, table, column] = m
      const cols = tables.get(table) ?? new Set()
      cols.add(column)
      tables.set(table, cols)
    }
  }

  return tables
}

/** 代码里依赖、但不一定由迁移创建的关键列（防"线上多一列"这类反向漂移） */
const CODE_CRITICAL = {
  accounts: ['login_method', 'nickname', 'software_id', 'register_status', 'usage_status'],
  emails: ['address', 'provider', 'purpose', 'verification_status', 'usage_status'],
  software: ['name', 'category', 'official_url', 'signup_url', 'tags'],
  relations: ['source_type', 'source_id', 'target_type', 'target_id', 'relation_type', 'is_primary'],
  account_login_methods: ['account_id', 'method', 'identifier', 'identifier_kind', 'is_primary'],
  vault_configs: ['kdf_params', 'salt', 'wrapped_dek_pass', 'wrapped_dek_recovery', 'verifier'],
  vault_items: ['owner_type', 'owner_id', 'item_type', 'label', 'cipher_iv', 'cipher_ct'],
  tags: ['name', 'color'],
  tag_links: ['tag_id', 'target_type', 'target_id'],
  import_batches: ['filename', 'format', 'mapping', 'inserted', 'skipped', 'undone_at']
}

const results = []
let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  results.push({ name, pass: Boolean(ok), detail })
  const mark = ok ? 'PASS' : 'FAIL'
  console.log(`  [${mark}] ${name}${detail ? '  — ' + detail : ''}`)
}

async function probe(base, key, query) {
  const res = await fetch(`${base}/rest/v1/${query}`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
    signal: AbortSignal.timeout(15_000)
  })
  const text = await res.text()
  let body = null
  try {
    body = text ? JSON.parse(text) : null
  } catch {
    body = text
  }
  return { status: res.status, ok: res.ok, body }
}

async function main() {
  const { url, key } = loadEnv()
  const tables = parseMigrations(MIGRATIONS)

  console.log('Account Atlas 3 · Schema 漂移检查')
  console.log(`目标: ${url}`)
  console.log(`迁移文件解析出 ${tables.size} 张表\n`)

  check('迁移文件解析出表', tables.size >= 17, `${tables.size} 张`)

  console.log('1. 迁移声明的表结构是否都在线上存在')
  for (const [table, cols] of [...tables.entries()].sort()) {
    const list = [...cols]
    // 一次探针查全部列：缺任何一列都会 42703
    const r = await probe(url, key, `${table}?select=${list.join(',')}&limit=0`)
    const missing = []
    if (!r.ok) {
      const msg = String(r.body?.message ?? '')
      const m = /column\s+\w+\.(\w+)\s+does not exist/i.exec(msg)
      if (m) missing.push(m[1])
    }
    check(
      `表 ${table}（${list.length} 列）`,
      r.ok,
      r.ok ? '' : `HTTP ${r.status} ${missing.length ? '缺列: ' + missing.join(',') : String(r.body?.message ?? '').slice(0, 80)}`
    )
  }

  console.log('\n2. 代码依赖的关键列是否都在线上存在')
  for (const [table, cols] of Object.entries(CODE_CRITICAL)) {
    const r = await probe(url, key, `${table}?select=${cols.join(',')}&limit=0`)
    check(`关键列 ${table}`, r.ok, r.ok ? '' : `HTTP ${r.status} ${String(r.body?.message ?? '').slice(0, 80)}`)
  }

  console.log('\n3. 迁移里出现但代码没用到的表至少可访问')
  for (const table of ['profiles', 'phones', 'audit_logs', 'todo_states', 'import_mapping_profiles', 'software_templates', 'password_managers']) {
    const r = await probe(url, key, `${table}?select=*&limit=0`)
    check(`表 ${table} 可访问`, r.ok, r.ok ? '' : `HTTP ${r.status}`)
  }

  // 反向：代码依赖的列必须"由迁移创建"。
  // 这一条正是当初 login_method 洞的形态——线上有、迁移没有，
  // 只看线上是发现不了的，必须回到迁移文件核对。
  console.log('\n4. 代码依赖的关键列是否都由迁移创建')
  for (const [table, cols] of Object.entries(CODE_CRITICAL)) {
    const declared = tables.get(table)
    if (!declared) {
      check(`迁移里存在表 ${table}`, false, '迁移未创建该表')
      continue
    }
    const missing = cols.filter((c) => !declared.has(c))
    check(`迁移声明 ${table} 的关键列`, missing.length === 0, missing.length ? `缺: ${missing.join(', ')}` : '')
  }

  console.log(`\n${'='.repeat(52)}`)
  console.log(`PASS ${results.length - failed} / ${results.length}${failed ? `   FAIL ${failed}` : ''}`)
  console.log('='.repeat(52))
  fs.writeFileSync(
    path.join(REPO, 'tests', 'schema-last-run.json'),
    JSON.stringify({ at: new Date().toISOString(), target: url, pass: results.length - failed, fail: failed, results }, null, 2)
  )
  process.exit(failed ? 1 : 0)
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (invokedDirectly) {
  main().catch((e) => {
    console.error('\nSchema 检查中断:', e instanceof Error ? e.message : e)
    process.exit(1)
  })
}
