/**
 * 一条命令复现全部验证证据。
 *
 *   npm run verify            单次全量验证
 *   npm run verify -- --twice 连跑两遍并逐条比对（验证"证据本身可重复"）
 *
 * 做的事：
 *   1. typecheck（tsc --noEmit）
 *   2. build（vite build）
 *   3. 确保有一个静态服务在跑（没有就自己起，结束时收掉）
 *   4. 依次跑 test:all / test:deploy / test:ui / test:a11y
 *   5. 最后跑 test:docs（它比对的是前面刚写出的数字，顺序不能乱）
 *   6. 把每一步的输出与结论写进 evidence/verify-<时间戳>.txt
 *
 * --twice 的意义：单次全绿可能只是运气（时序、缓存、机器负载）。连跑两遍
 * 并对 10 个套件的每一条断言做逐项比对，才能说"这套证据是可重复的"。
 *
 * 退出码：任何一步失败，或两遍结果不一致，即为 1。
 */

import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const PORT = Number(process.env.PORT || 5180)
const BASE_URL = `http://127.0.0.1:${PORT}`
const IS_WIN = process.platform === 'win32'
const NPM = IS_WIN ? 'npm.cmd' : 'npm'
const TWICE = process.argv.includes('--twice')

const SUITES = [
  ['test:icons', 'icons'],
  ['test:totp', 'totp'],
  ['test:sheet', 'sheet'],
  ['test:schema', 'schema'],
  ['test:contrast', 'contrast'],
  ['test:deadcode', 'deadcode'],
  ['test:e2e', 'e2e'],
  ['test:deploy', 'deploy'],
  ['test:ui', 'ui'],
  ['test:a11y', 'a11y']
]

const now = new Date()
const pad = (n) => String(n).padStart(2, '0')
const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`
const LOG_PATH = path.join(REPO, 'evidence', `verify-${stamp}.txt`)

const lines = []
function log(s = '') {
  lines.push(s)
  console.log(s)
}

function runNpm(script, env) {
  const res = spawnSync(NPM, ['run', script], { cwd: REPO, encoding: 'utf8', shell: IS_WIN, env })
  return { ok: res.status === 0, code: res.status ?? -1, out: `${res.stdout ?? ''}${res.stderr ?? ''}` }
}

function runNode(args) {
  const res = spawnSync(process.execPath, args, { cwd: REPO, encoding: 'utf8' })
  return { ok: res.status === 0, code: res.status ?? -1, out: `${res.stdout ?? ''}${res.stderr ?? ''}` }
}

/** 只保留有信息量的行，避免日志被构建清单淹没 */
function interesting(output) {
  const keep = [
    /^PASS \d+ \/ \d+/,
    /^FAIL/,
    /^\s*\[FAIL\]/,
    /\d+\/\d+ 通过$/,
    /^OK$/,
    /built in/,
    /error TS|Cannot|failed/i
  ]
  return output
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l.trim() && keep.some((re) => re.test(l)))
}

/**
 * 后端（Supabase）是否可达。
 *
 * 这台机器上出现过「GitHub 能连、Cloudflare 网段全超时」的情况：
 * 那不是产品故障，而是网络环境问题。两者必须区分开，否则会产出假红，
 * 让"证据"失去意义。
 */
async function backendReachable() {
  const envFile = path.join(REPO, '.env')
  if (!fs.existsSync(envFile)) return { ok: false, detail: '缺少 .env' }
  const map = {}
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = /^([A-Za-z_]\w*)=(.*)$/.exec(line.trim())
    if (m) map[m[1]] = m[2].trim()
  }
  const url = map.VITE_SUPABASE_URL
  const key = map.VITE_SUPABASE_ANON_KEY
  if (!url || !key) return { ok: false, detail: '缺少 VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY' }
  try {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 8000)
    // 判据是「能拿到 HTTP 响应」，不是某个特定状态码。
    // 曾经用 GET /rest/v1/ + 只认 200/404 判断，结果 PostgREST 返回 401，
    // 就被误判成"后端不可达"——那是假阴性，比不检查更糟。
    const r = await fetch(`${url}/rest/v1/`, { headers: { apikey: key }, signal: ctrl.signal })
    clearTimeout(timer)
    return { ok: true, detail: `HTTP ${r.status}（能收到响应即视为可达）` }
  } catch (e) {
    return { ok: false, detail: `连接失败（${e instanceof Error ? e.message : String(e)}）` }
  }
}

async function serverUp() {
  try {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 1500)
    const r = await fetch(`${BASE_URL}/`, { signal: ctrl.signal })
    clearTimeout(timer)
    return r.ok
  } catch {
    return false
  }
}

async function waitServer(timeoutMs = 20_000) {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    if (await serverUp()) return true
    await new Promise((r) => setTimeout(r, 300))
  }
  return false
}

/** 读取各套件"最近一次运行"的结果，做规范化快照用于两遍比对 */
function snapshot() {
  const out = {}
  for (const [, key] of SUITES) {
    const f = path.join(REPO, 'tests', `${key}-last-run.json`)
    if (!fs.existsSync(f)) {
      out[key] = null
      continue
    }
    try {
      const j = JSON.parse(fs.readFileSync(f, 'utf8'))
      const items = Array.isArray(j.results) ? j.results : []
      out[key] = items
        .map((r) => `${r.name}=${r.pass}`)
        .sort()
        .join('\n')
    } catch {
      out[key] = null
    }
  }
  return out
}

function compareSnapshots(a, b) {
  const diffs = []
  for (const [, key] of SUITES) {
    if (a[key] === b[key]) continue
    if (a[key] === null || b[key] === null) {
      diffs.push(`${key}: 有一遍缺少结果文件`)
      continue
    }
    const setA = new Set(a[key].split('\n'))
    const setB = new Set(b[key].split('\n'))
    const onlyA = [...setA].filter((x) => !setB.has(x))
    const onlyB = [...setB].filter((x) => !setA.has(x))
    diffs.push(`${key}: 仅第一遍 ${onlyA.length} 条 / 仅第二遍 ${onlyB.length} 条${onlyA.length ? '（如 ' + onlyA[0] + '）' : ''}`)
  }
  return diffs
}

/** 跑一整轮 8 步，返回步骤结果 */
async function pipeline(title) {
  if (title) log(`\n${'#'.repeat(64)}\n# ${title}\n${'#'.repeat(64)}`)

  const steps = []
  const record = (name, ok, detail = '') => {
    steps.push({ name, ok, detail })
    log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`)
  }

  log(`\n[0/9] 前置检查`)
  log(`  .env: ${fs.existsSync(path.join(REPO, '.env')) ? '存在' : '缺失（test:e2e 会失败）'}`)
  log(`  端口: ${PORT}`)

  log(`\n[1/9] typecheck`)
  {
    const r = runNode([path.join('node_modules', 'typescript', 'bin', 'tsc'), '--noEmit'])
    interesting(r.out).forEach((l) => log('  ' + l))
    record('typecheck', r.ok, r.ok ? '0 错误' : `exit ${r.code}`)
  }

  log(`\n[2/9] build`)
  {
    const r = runNpm('build', process.env)
    interesting(r.out).forEach((l) => log('  ' + l))
    record('build', r.ok, r.ok ? '产物已生成' : `exit ${r.code}`)
  }

  log(`\n[3/9] 静态服务`)
  {
    let up = await serverUp()
    if (!up) {
      log(`  ${BASE_URL} 未监听，启动 scripts/serve.mjs`)
      const child = spawn(process.execPath, [path.join('scripts', 'serve.mjs')], {
        cwd: REPO,
        env: { ...process.env, PORT: String(PORT) },
        stdio: 'ignore'
      })
      childRef = child
      up = await waitServer()
    }
    record('静态服务可用', up, up ? BASE_URL : '启动失败')
    if (!up) return steps
  }

  const env = { ...process.env, AA_APP_URL: `${BASE_URL}/` }

  const backend = await backendReachable()
  if (!backend.ok) {
    log(`  后端不可达（${backend.detail}）——这是环境问题，不是产品缺陷`)
    log('  跳过依赖真实数据库的套件（test:schema / test:e2e / test:ui / test:a11y），只跑本地可判定的套件')
    for (const s of ['test:icons', 'test:totp', 'test:sheet', 'test:contrast', 'test:deadcode']) {
      const r = runNpm(s, env)
      interesting(r.out).forEach((l) => log('  ' + l))
      record(s, r.ok, `exit ${r.code}`)
    }
    skipped.push('test:schema', 'test:e2e', 'test:ui', 'test:a11y')
    envUnavailable = true
    return steps
  }
  log(`  后端可达（${backend.detail}）`)

  log(`\n[4/9] test:all（图标 / TOTP / 解析 / schema / 对比度 / 死代码 / 数据面）`)
  {
    const r = runNpm('test:all', env)
    interesting(r.out).forEach((l) => log('  ' + l))
    record('test:all', r.ok, `exit ${r.code}`)
  }

  for (const [idx, script, label] of [
    [5, 'test:deploy', '可部署性'],
    [6, 'test:ui', '界面端到端'],
    [7, 'test:a11y', '无障碍']
  ]) {
    log(`\n[${idx}/8] ${script}（${label}）`)
    const r = runNpm(script, env)
    interesting(r.out).forEach((l) => log('  ' + l))
    record(script, r.ok, `exit ${r.code}`)
  }

  log(`\n[8/9] test:degraded（登录失败提示，不依赖后端）`)
  {
    const r = runNpm('test:degraded', env)
    interesting(r.out).forEach((l) => log('  ' + l))
    record('test:degraded', r.ok, `exit ${r.code}`)
  }

  log(`\n[9/9] test:docs（文档一致性，必须最后）`)
  {
    const r = runNpm('test:docs', env)
    interesting(r.out).forEach((l) => log('  ' + l))
    record('test:docs', r.ok, `exit ${r.code}`)
  }

  return steps
}

let childRef = null
const skipped = []
let envUnavailable = false

async function main() {
  log(`Account Atlas 3 · 一键验证${TWICE ? '（连跑两遍）' : ''}  ${new Date().toLocaleString('sv-SE')}`)
  log('='.repeat(64))

  const all = await pipeline(TWICE ? '第 1 遍' : null)
  let reproduce = []

  if (TWICE) {
    const snap1 = snapshot()
    const second = await pipeline('第 2 遍')
    const snap2 = snapshot()
    reproduce = compareSnapshots(snap1, snap2)

    log('\n' + '='.repeat(64))
    log('两遍逐条比对')
    for (const [, key] of SUITES) {
      const same = snap1[key] === snap2[key]
      log(`  ${same ? 'PASS' : 'FAIL'}  ${key}${same ? '' : '  — 结果不一致'}`)
    }
    for (const d of reproduce) log(`  ${d}`)

    all.push({ name: '两遍结果一致', ok: reproduce.length === 0, detail: reproduce.length ? `${reproduce.length} 个套件不一致` : '10 个套件逐条相同' })
    all.push(...second.map((s) => ({ ...s, name: `第二遍 ${s.name}` })))
  }

  finish(all)
}

function finish(steps) {
  log('\n' + '='.repeat(64))
  const failed = steps.filter((s) => !s.ok)
  log(`总结：${steps.length - failed.length}/${steps.length} 项通过`)
  for (const s of steps) log(`  ${s.ok ? 'PASS' : 'FAIL'}  ${s.name}${s.detail ? '  — ' + s.detail : ''}`)
  if (failed.length) log(`\n失败项：${failed.map((f) => f.name).join(', ')}`)
  if (skipped.length) log(`\n因后端不可达而跳过：${skipped.join(', ')}（这些套件本次未被验证，不代表通过）`)
  log(`\n日志：${path.relative(REPO, LOG_PATH)}`)

  fs.mkdirSync(path.dirname(LOG_PATH), { recursive: true })
  fs.writeFileSync(LOG_PATH, lines.join('\r\n') + '\r\n', 'utf8')
  if (childRef) childRef.kill()
  // 退出码约定：0 全通过 / 1 真失败 / 2 环境不可用（后端不可达，未能完整验证）
  process.exit(failed.length ? 1 : envUnavailable ? 2 : 0)
}

main().catch((e) => {
  console.error('验证中断:', e instanceof Error ? e.message : e)
  if (childRef) childRef.kill()
  process.exit(1)
})
