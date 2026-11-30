/**
 * Account Atlas 3 · 数据面端到端验收（真实 Supabase，不是 mock）
 *
 * 目的：把"浏览器 e2e X/X 通过"这类不可复现的口头结论，替换成一条可重复执行的命令。
 * 它走的是 App 完全相同的路径：GoTrue 注册/登录 + PostgREST + RLS。
 *
 * 覆盖：
 *   1. 注册即拿到会话（mailer_autoconfirm 生效）
 *   2. handle_new_user 触发器自动建 profiles
 *   3. emails / software / accounts / relations / tags / tag_links /
 *      vault_configs / vault_items / import_batches 的真实写入与回读
 *   4. accounts.login_method 列存在（迁移文件曾缺失该列）
 *   5. 软删除语义（deleted_at 过滤生效）
 *   6. RLS 隔离：用户 B 读不到用户 A 的任何行，且不能替 A 写入
 *   7. 清理：测试创建的业务行全部物理删除
 *
 * 幂等：同一对测试账号固定邮箱口令，重复执行走登录而不是新建用户，
 *       不会在 auth.users 里无限堆积。
 *
 * 用法：npm run test:e2e
 * 退出码：0 = 全通过；1 = 有失败
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/* ---------------- 环境 ---------------- */

function loadEnv() {
  const file = path.join(REPO, '.env')
  if (!fs.existsSync(file)) throw new Error('缺少 .env（需 VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY）')
  const out = {}
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line.trim())
    if (m) out[m[1]] = m[2].trim()
  }
  const url = out.VITE_SUPABASE_URL
  const key = out.VITE_SUPABASE_ANON_KEY
  if (!url || !key) throw new Error('.env 缺少 VITE_SUPABASE_URL 或 VITE_SUPABASE_ANON_KEY')
  return { url: url.replace(/\/+$/, ''), key }
}

const { url: BASE, key: ANON } = loadEnv()

const ACCOUNTS = {
  owner: { email: 'atlas-e2e-owner@example.com', password: 'E2eProbe!2026' },
  other: { email: 'atlas-e2e-other@example.com', password: 'E2eProbe!2026' }
}

/* ---------------- 极简测试框架 ---------------- */

const results = []
let failed = 0

function record(name, pass, detail = '') {
  results.push({ name, pass, detail })
  if (!pass) failed++
  const mark = pass ? 'PASS' : 'FAIL'
  console.log(`  [${mark}] ${name}${detail ? '  — ' + detail : ''}`)
}

function check(name, cond, detail = '') {
  record(name, Boolean(cond), detail)
}

function section(title) {
  console.log(`\n${title}`)
}

/* ---------------- HTTP ---------------- */

async function req(method, pathname, { token, body, prefer, headers = {} } = {}) {
  const res = await fetch(`${BASE}${pathname}`, {
    method,
    headers: {
      apikey: ANON,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(prefer ? { Prefer: prefer } : {}),
      ...headers
    },
    body: body !== undefined ? JSON.stringify(body) : undefined
  })
  const text = await res.text()
  let data = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    data = text
  }
  return { status: res.status, ok: res.ok, data }
}

const rest = (method, table, opts = {}) => req(method, `/rest/v1/${table}`, opts)

function expectOk(label, r) {
  if (!r.ok) throw new Error(`${label} 失败 HTTP ${r.status}: ${JSON.stringify(r.data)}`)
  return r.data
}

/* ---------------- 认证 ---------------- */

async function obtain(identity) {
  // 先注册；已存在则登录。两条路都返回 access_token。
  const up = await req('POST', '/auth/v1/signup', { body: identity })
  if (up.ok && up.data?.access_token) return { token: up.data.access_token, userId: up.data.user.id, via: 'signup' }

  const inRes = await req('POST', '/auth/v1/token?grant_type=password', { body: identity })
  if (inRes.ok && inRes.data?.access_token) {
    return { token: inRes.data.access_token, userId: inRes.data.user.id, via: 'signin' }
  }
  throw new Error(
    `无法取得会话 (${identity.email})：signup=${up.status} ${JSON.stringify(up.data)} / signin=${inRes.status} ${JSON.stringify(inRes.data)}`
  )
}

/* ---------------- 主流程 ---------------- */

const created = {
  emails: [],
  software: [],
  accounts: [],
  relations: [],
  tags: [],
  tag_links: [],
  vault_items: [],
  account_login_methods: []
}

async function main() {
  console.log(`Account Atlas 3 · 数据面 E2E`)
  console.log(`目标: ${BASE}`)

  /* 1. 会话 */
  section('1. 认证')
  const owner = await obtain(ACCOUNTS.owner)
  check('用户 A 取得会话', Boolean(owner.token), `via=${owner.via} uid=${owner.userId.slice(0, 8)}…`)
  const other = await obtain(ACCOUNTS.other)
  check('用户 B 取得会话', Boolean(other.token), `via=${other.via} uid=${other.userId.slice(0, 8)}…`)
  check('两个测试用户相互独立', owner.userId !== other.userId)

  const me = expectOk('GET /auth/v1/user', await req('GET', '/auth/v1/user', { token: owner.token }))
  check('会话可自省', me?.id === owner.userId)

  /* 2. 触发器建 profile */
  section('2. 新用户 profile 触发器')
  const ownProfile = expectOk('读自己的 profile', await rest('GET', 'profiles?select=id,display_name', { token: owner.token }))
  check('A 的 profile 已由触发器创建', Array.isArray(ownProfile) && ownProfile.length === 1 && ownProfile[0].id === owner.userId,
    Array.isArray(ownProfile) ? `rows=${ownProfile.length}` : 'no array')

  /* 3. 业务写入 */
  section('3. 业务写入与回读')
  const t = Date.now()

  const emailRow = expectOk(
    '插入 emails',
    await rest('POST', 'emails', {
      token: owner.token,
      prefer: 'return=representation',
      body: {
        user_id: owner.userId,
        address: 'e2e-probe@example.com',
        provider: 'example.com',
        purpose: ['AI'],
        verification_status: 'unverified',
        usage_status: 'active',
        twofa_status: 'unknown',
        note: 'e2e',
        created_at: t,
        updated_at: t,
        version: 1
      }
    })
  )[0]
  created.emails.push(emailRow.id)
  check('emails 写入并回读', emailRow?.id && emailRow.address === 'e2e-probe@example.com')

  const swRow = expectOk(
    '插入 software',
    await rest('POST', 'software', {
      token: owner.token,
      prefer: 'return=representation',
      body: {
        user_id: owner.userId,
        name: `E2E 软件 ${t}`,
        category: '测试',
        official_url: 'https://example.com',
        signup_url: 'https://example.com/signup',
        intro: '',
        note: '',
        tags: [],
        created_at: t,
        updated_at: t,
        version: 1
      }
    })
  )[0]
  created.software.push(swRow.id)
  check('software 写入并回读', Boolean(swRow?.id))

  // 关键：login_method 列（0001_init.sql 里没有，线上库有）
  const accRow = expectOk(
    '插入 accounts(含 login_method)',
    await rest('POST', 'accounts', {
      token: owner.token,
      prefer: 'return=representation',
      body: {
        user_id: owner.userId,
        software_id: swRow.id,
        nickname: 'E2E 主账号',
        display_name: '',
        username: 'e2e-user',
        login_method: '邮箱密码',
        purpose: 'personal',
        register_status: 'created',
        usage_status: 'active',
        note: '',
        created_at: t,
        updated_at: t,
        version: 1
      }
    })
  )[0]
  created.accounts.push(accRow.id)
  check('accounts 写入成功（证明 login_method 列真实存在）', accRow?.login_method === '邮箱密码',
    `login_method=${JSON.stringify(accRow?.login_method)}`)

  // 结构化登录方式（多条）：这张表长期闲置，从未被验收过
  const methods = expectOk(
    '插入 account_login_methods',
    await rest('POST', 'account_login_methods', {
      token: owner.token,
      prefer: 'return=representation',
      body: [
        {
          user_id: owner.userId,
          account_id: accRow.id,
          method: 'password',
          identifier: 'owner@example.com',
          identifier_kind: 'email',
          is_primary: true,
          created_at: t,
          updated_at: t
        },
        {
          user_id: owner.userId,
          account_id: accRow.id,
          method: 'google',
          identifier: '',
          identifier_kind: 'email',
          is_primary: false,
          created_at: t + 1,
          updated_at: t + 1
        }
      ]
    })
  )
  for (const m of methods) created.account_login_methods.push(m.id)
  check('一个账号可存多条登录方式', Array.isArray(methods) && methods.length === 2,
    Array.isArray(methods) ? methods.map((m) => m.method).join('+') : 'not array')

  const relRow = expectOk(
    '插入 relations',
    await rest('POST', 'relations', {
      token: owner.token,
      prefer: 'return=representation',
      body: {
        user_id: owner.userId,
        source_type: 'account',
        source_id: accRow.id,
        target_type: 'email',
        target_id: emailRow.id,
        relation_type: 'login_email',
        is_primary: true,
        note: '',
        created_at: t,
        updated_at: t
      }
    })
  )[0]
  created.relations.push(relRow.id)
  check('relations 写入并回读', relRow?.relation_type === 'login_email')

  const tagRow = expectOk(
    '插入 tags',
    await rest('POST', 'tags', {
      token: owner.token,
      prefer: 'return=representation',
      body: { user_id: owner.userId, name: 'e2e-标签', color: 'blue', created_at: t, updated_at: t }
    })
  )[0]
  created.tags.push(tagRow.id)
  check('tags 写入并回读', tagRow?.name === 'e2e-标签')

  const linkRow = expectOk(
    '插入 tag_links',
    await rest('POST', 'tag_links', {
      token: owner.token,
      prefer: 'return=representation',
      body: { user_id: owner.userId, tag_id: tagRow.id, target_type: 'account', target_id: accRow.id }
    })
  )[0]
  created.tag_links.push(linkRow.id)
  check('tag_links 写入并回读', Boolean(linkRow?.id))

  const cfg = expectOk(
    '写入 vault_configs',
    await rest('POST', 'vault_configs', {
      token: owner.token,
      prefer: 'return=representation',
      body: {
        user_id: owner.userId,
        vault_version: 1,
        kdf_algorithm: 'argon2id',
        kdf_params: { m: 19456, t: 2, p: 1 },
        salt: 'ZQUFBQUFBQUFBQUFBQQ==',
        wrapped_dek_pass: JSON.stringify({ iv: 'aXY=', ct: 'Y3Q=' }),
        wrapped_dek_recovery: JSON.stringify({ salt: 'c2FsdA==', blob: { iv: 'aXY=', ct: 'Y3Q=' } }),
        verifier: JSON.stringify({ iv: 'aXY=', ct: 'Y3Q=' }),
        created_at: t,
        updated_at: t
      }
    })
  )[0]
  check('vault_configs 写入并回读', cfg?.kdf_algorithm === 'argon2id')

  const viRow = expectOk(
    '插入 vault_items',
    await rest('POST', 'vault_items', {
      token: owner.token,
      prefer: 'return=representation',
      body: {
        user_id: owner.userId,
        owner_type: 'account',
        owner_id: accRow.id,
        item_type: 'password',
        label: 'E2E 密码',
        cipher_iv: 'aXY=',
        cipher_ct: 'Y3Q=',
        remaining_count: null,
        created_at: t,
        updated_at: t,
        version: 1
      }
    })
  )[0]
  created.vault_items.push(viRow.id)
  check('vault_items 写入并回读', viRow?.item_type === 'password')

  const batchRow = expectOk(
    '插入 import_batches',
    await rest('POST', 'import_batches', {
      token: owner.token,
      prefer: 'return=representation',
      body: {
        user_id: owner.userId,
        filename: 'e2e.csv',
        format: 'csv',
        mapping: { mapping: {}, ids: {} },
        status: 'done',
        inserted: 0,
        skipped: 0,
        failed: 0,
        created_at: t
      }
    })
  )[0]
  check('import_batches 写入并回读', batchRow?.status === 'done')

  /* 4. 计数与查询（App 首页路径） */
  section('4. App 实际查询路径')
  const counts = expectOk(
    '首页计数查询',
    await rest('GET', 'emails?select=id&deleted_at=is.null', {
      token: owner.token,
      headers: { Prefer: 'count=exact', Range: '0-0' }
    })
  )
  check('按 deleted_at 过滤的查询可用', Array.isArray(counts))

  const joined = expectOk(
    '关系+邮箱联查',
    await rest('GET', `relations?select=*&source_type=eq.account&source_id=eq.${accRow.id}&target_type=eq.email&deleted_at=is.null`, {
      token: owner.token
    })
  )
  check('账号→邮箱关系可查回', Array.isArray(joined) && joined.length === 1, `rows=${joined.length}`)

  /* 5. 软删除 */
  section('5. 软删除语义')
  expectOk('软删 emails', await rest('PATCH', `emails?id=eq.${emailRow.id}`, {
    token: owner.token,
    body: { deleted_at: Date.now(), updated_at: Date.now() }
  }))
  const afterDelete = expectOk('复读 emails', await rest('GET', `emails?select=id&id=eq.${emailRow.id}&deleted_at=is.null`, { token: owner.token }))
  check('软删后默认查询不再返回', Array.isArray(afterDelete) && afterDelete.length === 0, `rows=${afterDelete.length}`)

  /* 6. RLS 隔离 */
  section('6. RLS 隔离（核心安全断言）')
  const bEmails = expectOk('B 读 emails', await rest('GET', 'emails?select=id', { token: other.token }))
  check('B 看不到 A 的邮箱', Array.isArray(bEmails) && bEmails.length === 0, `rows=${bEmails.length}`)

  const bAccounts = expectOk('B 读 accounts', await rest('GET', 'accounts?select=id', { token: other.token }))
  check('B 看不到 A 的账号', Array.isArray(bAccounts) && bAccounts.length === 0, `rows=${bAccounts.length}`)

  const bVault = expectOk('B 读 vault_items', await rest('GET', 'vault_items?select=id', { token: other.token }))
  check('B 看不到 A 的密文条目', Array.isArray(bVault) && bVault.length === 0, `rows=${bVault.length}`)

  const bVaultCfg = expectOk('B 读 vault_configs', await rest('GET', 'vault_configs?select=user_id', { token: other.token }))
  check('B 拿不到 A 的保险库配置', Array.isArray(bVaultCfg) && bVaultCfg.length === 0, `rows=${bVaultCfg.length}`)

  const bMethods = expectOk('B 读 account_login_methods', await rest('GET', 'account_login_methods?select=id', { token: other.token }))
  check('B 看不到 A 的登录方式', Array.isArray(bMethods) && bMethods.length === 0, `rows=${bMethods.length}`)

  const bProfile = expectOk('B 读 profiles', await rest('GET', 'profiles?select=id', { token: other.token }))
  check('B 只能看到自己的 profile', Array.isArray(bProfile) && bProfile.length === 1 && bProfile[0].id === other.userId,
    `rows=${bProfile?.length}`)

  // 反向写入：B 冒充 A
  const forge = await rest('POST', 'emails', {
    token: other.token,
    prefer: 'return=representation',
    body: {
      user_id: owner.userId,
      address: 'forged@example.com',
      provider: '',
      purpose: [],
      verification_status: 'unverified',
      usage_status: 'active',
      twofa_status: 'unknown',
      note: '',
      created_at: t,
      updated_at: t,
      version: 1
    }
  })
  check('B 不能替 A 写入（RLS with check 拦截）', !forge.ok, `HTTP ${forge.status} code=${forge.data?.code ?? '-'}`)

  // 匿名读私有表
  const anonRead = await rest('GET', 'emails?select=id', {})
  const anonRows = Array.isArray(anonRead.data) ? anonRead.data.length : -1
  // 只接受两种正确结局：401/403（被拒）或 0 行（RLS 过滤）。
  // 原来的 `!anonRead.ok` 会把 500/网络失败也当成通过。
  check(
    '匿名无令牌读不到私有表',
    [401, 403].includes(anonRead.status) || anonRows === 0,
    `HTTP ${anonRead.status} rows=${anonRows}`
  )

  /* 6.5 模板库内容守卫：界面上的"注册引导"依赖这批数据，删空了功能就变空壳 */
  section('6.5 模板库内容')
  const tplRes = await rest('GET', 'software_templates?select=name,category,prerequisites,registration_steps,security_guidance,is_active', {})
  const tpls = Array.isArray(tplRes.data) ? tplRes.data : []
  check('模板库可读', tplRes.ok, `HTTP ${tplRes.status}`)
  check('模板数量不少于 50 条（防被删空）', tpls.length >= 50, `${tpls.length} 条`)
  check('每条模板都有名称与分类', tpls.every((t) => String(t.name || '').trim() && String(t.category || '').trim()), '')

  const asLines = (v) => (Array.isArray(v) ? v.filter(Boolean).length : typeof v === 'string' ? v.trim().length : 0)
  const withGuide = tpls.filter(
    (t) => asLines(t.prerequisites) + asLines(t.registration_steps) + asLines(t.security_guidance) > 0
  )
  check('每条模板都至少带一条引导内容', withGuide.length === tpls.length, `${withGuide.length}/${tpls.length}`)

  const badShape = tpls.filter((t) =>
    ['prerequisites', 'registration_steps', 'security_guidance'].some((k) => {
      const v = t[k]
      if (v === null || v === undefined) return false
      if (Array.isArray(v)) return v.some((x) => typeof x !== 'string')
      return typeof v !== 'string'
    })
  )
  check('引导字段只有数组/字符串两种形态', badShape.length === 0, badShape.map((t) => t.name).slice(0, 3).join(', '))

  /* 7. 清理 */
  section('7. 清理测试数据')
  let cleaned = 0
  for (const [table, ids] of Object.entries(created)) {
    if (!ids.length) continue
    const list = ids.map((id) => `"${id}"`).join(',')
    const del = await rest('DELETE', `${table}?id=in.(${list})`, { token: owner.token })
    if (del.ok) cleaned += ids.length
    else record(`清理 ${table}`, false, JSON.stringify(del.data))
  }
  const delCfg = await rest('DELETE', `vault_configs?user_id=eq.${owner.userId}`, { token: owner.token })
  if (delCfg.ok) cleaned += 1
  const delBatch = await rest('DELETE', `import_batches?id=eq.${batchRow?.id}`, { token: owner.token })
  if (delBatch.ok) cleaned += 1
  console.log(`  已清理 ${cleaned} 行（真实结论由下一条残留检查给出）`)

  const residual = expectOk('清理后复读', await rest('GET', 'software?select=id&name=like.E2E*', { token: owner.token }))
  check('无 E2E 残留业务行', Array.isArray(residual) && residual.length === 0, `rows=${residual.length}`)

  /* 汇总 */
  console.log(`\n${'='.repeat(52)}`)
  console.log(`PASS ${results.length - failed} / ${results.length}${failed ? `   FAIL ${failed}` : ''}`)
  console.log('='.repeat(52))
  const out = path.join(REPO, 'tests', 'e2e-last-run.json')
  fs.writeFileSync(
    out,
    JSON.stringify({ at: new Date().toISOString(), target: BASE, pass: results.length - failed, fail: failed, results }, null, 2)
  )
  console.log(`结果已写入 ${path.relative(REPO, out)}`)
  process.exit(failed ? 1 : 0)
}

main().catch((e) => {
  console.error('\nE2E 中断:', e instanceof Error ? e.message : e)
  process.exit(1)
})
