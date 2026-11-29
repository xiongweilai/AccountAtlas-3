/**
 * 一条命令复现全部验证证据。
 *
 *   npm run verify
 *
 * 做的事：
 *   1. typecheck（tsc --noEmit）
 *   2. build（vite build）
 *   3. 确保有一个静态服务在跑（没有就自己起，结束时收掉）
 *   4. 依次跑 test:all / test:deploy / test:ui / test:a11y / test:docs
 *   5. 把每一步的输出与结论写进 evidence/verify-<时间戳>.txt
 *
 * 为什么要这个脚本：之前要人工按固定顺序敲 7 条命令、还要记得先后关系
 * （docs 必须在其它套件之后，否则比对的是上一次的数字），任何一步漏掉
 * 都会让"证据"变得不可信。把它固化下来，比再多写几条断言有用。
 *
 * 退出码：任何一步失败即为 1。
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

const now = new Date()
const pad = (n) => String(n).padStart(2, '0')
const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`
const LOG_PATH = path.join(REPO, 'evidence', `verify-${stamp}.txt`)

const lines = []
function log(s = '') {
  lines.push(s)
  console.log(s)
}

function runNpm(script) {
  const res = spawnSync(NPM, ['run', script], { cwd: REPO, encoding: 'utf8', shell: IS_WIN })
  return {
    ok: res.status === 0,
    code: res.status ?? -1,
    out: `${res.stdout ?? ''}${res.stderr ?? ''}`
  }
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
    /^\d+\/\d+ 通过$/,
    /^OK$/,
    /built in/,
    /exit code/,
    /Error|error TS|Cannot|failed/i
  ]
  return output
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l.trim() && keep.some((re) => re.test(l)))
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

async function main() {
  log(`Account Atlas 3 · 一键验证  ${new Date().toLocaleString('sv-SE')}`)
  log('='.repeat(64))

  const steps = []
  const record = (name, ok, detail = '') => {
    steps.push({ name, ok, detail })
    log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`)
  }

  // 0. 前置：.env 与构建产物
  const hasEnv = fs.existsSync(path.join(REPO, '.env'))
  log(`\n[0/8] 前置检查`)
  log(`  .env: ${hasEnv ? '存在' : '缺失（test:e2e 会失败）'}`)
  log(`  端口: ${PORT}`)

  // 1. typecheck
  log(`\n[1/8] typecheck`)
  {
    const r = runNode([path.join('node_modules', 'typescript', 'bin', 'tsc'), '--noEmit'])
    interesting(r.out).forEach((l) => log('  ' + l))
    record('typecheck', r.ok, r.ok ? '0 错误' : `exit ${r.code}`)
  }

  // 2. build
  log(`\n[2/8] build`)
  {
    const r = runNpm('build')
    interesting(r.out).forEach((l) => log('  ' + l))
    record('build', r.ok, r.ok ? '产物已生成' : `exit ${r.code}`)
  }

  // 3. 服务
  log(`\n[3/8] 静态服务`)
  let child = null
  {
    let up = await serverUp()
    if (!up) {
      log(`  ${BASE_URL} 未监听，启动 scripts/serve.mjs`)
      child = spawn(process.execPath, [path.join('scripts', 'serve.mjs')], {
        cwd: REPO,
        env: { ...process.env, PORT: String(PORT) },
        stdio: 'ignore'
      })
      up = await waitServer()
    }
    record('静态服务可用', up, up ? BASE_URL : '启动失败')
    if (!up) {
      finish(steps)
      return
    }
  }

  const envForApp = { ...process.env, AA_APP_URL: `${BASE_URL}/` }

  // 4. test:all
  log(`\n[4/8] test:all（图标 / TOTP / 解析 / schema / 对比度 / 死代码 / 数据面）`)
  {
    const r = spawnSync(NPM, ['run', 'test:all'], { cwd: REPO, encoding: 'utf8', shell: IS_WIN, env: envForApp })
    const out = `${r.stdout ?? ''}${r.stderr ?? ''}`
    interesting(out).forEach((l) => log('  ' + l))
    record('test:all', r.status === 0, `exit ${r.status ?? -1}`)
  }

  // 5. test:deploy + test:ui + test:a11y
  for (const [idx, script, label] of [
    [5, 'test:deploy', 'test:deploy（可部署性）'],
    [6, 'test:ui', 'test:ui（界面端到端）'],
    [7, 'test:a11y', 'test:a11y（无障碍）']
  ]) {
    log(`\n[${idx}/7] ${label}`)
    const r = spawnSync(NPM, ['run', script], { cwd: REPO, encoding: 'utf8', shell: IS_WIN, env: envForApp })
    const out = `${r.stdout ?? ''}${r.stderr ?? ''}`
    interesting(out).forEach((l) => log('  ' + l))
    record(script, r.status === 0, `exit ${r.status ?? -1}`)
  }

  // 8. docs 必须最后跑（它比对的是其它套件刚写出的数字）
  log(`\n[8/8] test:docs（文档一致性，必须最后）`)
  {
    const r = spawnSync(NPM, ['run', 'test:docs'], { cwd: REPO, encoding: 'utf8', shell: IS_WIN, env: envForApp })
    const out = `${r.stdout ?? ''}${r.stderr ?? ''}`
    interesting(out).forEach((l) => log('  ' + l))
    record('test:docs', r.status === 0, `exit ${r.status ?? -1}`)
  }

  finish(steps)
  if (child) child.kill()
}

function finish(steps) {
  log('\n' + '='.repeat(64))
  const failed = steps.filter((s) => !s.ok)
  log(`总结：${steps.length - failed.length}/${steps.length} 个步骤通过`)
  for (const s of steps) log(`  ${s.ok ? 'PASS' : 'FAIL'}  ${s.name}`)
  if (failed.length) log(`\n失败项：${failed.map((f) => f.name).join(', ')}`)
  log(`\n日志：${path.relative(REPO, LOG_PATH)}`)

  fs.mkdirSync(path.dirname(LOG_PATH), { recursive: true })
  fs.writeFileSync(LOG_PATH, lines.join('\r\n') + '\r\n', 'utf8')
  process.exit(failed.length ? 1 : 0)
}

main().catch((e) => {
  console.error('验证中断:', e instanceof Error ? e.message : e)
  process.exit(1)
})
