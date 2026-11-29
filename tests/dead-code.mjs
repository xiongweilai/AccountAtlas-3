/**
 * 死代码守卫
 *
 * 为什么需要：本项目出过一次"写了但没接上"的真实缺陷——模板的
 * prerequisites / registration_steps / security_guidance 在库里、也被
 * listTemplates() 取回，但界面从没读过，功能等于不存在。这类问题点界面
 * 很难发现，静态扫描能发现。
 *
 * 规则：src/lib 里导出的符号，必须至少在"其它 src 文件"或"tests 目录"
 * 里出现一次。允许清单用于少数确有用途但当前无引用的符号，新增时要写清原因。
 *
 * 用法：npm run test:deadcode
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SRC = path.join(REPO, 'src')
const TESTS = path.join(REPO, 'tests')

/** 允许"导出但当前无引用"的符号：说明为什么保留 */
const ALLOW = new Map([
  // 无（历史上这里应该有内容；现在每一个导出都有引用）
])

function walk(dir, filter, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) walk(p, filter, out)
    else if (filter(e.name)) out.push(p)
  }
  return out
}

const results = []
let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  results.push({ name, pass: Boolean(ok), detail })
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${name}${detail ? '  — ' + detail : ''}`)
}

console.log('Account Atlas 3 · 死代码检查\n')

const srcFiles = walk(SRC, (n) => /\.(ts|vue)$/.test(n))
const testFiles = walk(TESTS, (n) => /\.mjs$/.test(n))
const texts = new Map([...srcFiles, ...testFiles].map((f) => [f, fs.readFileSync(f, 'utf8')]))

const exported = []
for (const f of srcFiles.filter((f) => f.endsWith('.ts'))) {
  const t = texts.get(f)
  for (const m of t.matchAll(/export (?:async )?function (\w+)/g)) exported.push({ name: m[1], file: f })
  for (const m of t.matchAll(/export const (\w+)/g)) exported.push({ name: m[1], file: f })
}
check('扫描到导出符号', exported.length > 0, `${exported.length} 个`)

const unreferenced = []
for (const e of exported) {
  if (ALLOW.has(e.name)) continue
  let refs = 0
  for (const [f, t] of texts) {
    if (f === e.file) continue
    refs += (t.match(new RegExp(`\\b${e.name}\\b`, 'g')) || []).length
  }
  if (refs === 0) unreferenced.push(e)
}

check(
  '没有无人引用的导出符号',
  unreferenced.length === 0,
  unreferenced.length ? unreferenced.map((u) => `${u.name} (${path.relative(REPO, u.file)})`).join(', ') : `${exported.length} 个全部有引用`
)

// 允许清单里如果已经重新被引用，就应当移除，避免清单腐烂
const staleAllow = []
for (const name of ALLOW.keys()) {
  let refs = 0
  const owner = exported.find((e) => e.name === name)?.file
  for (const [f, t] of texts) {
    if (f === owner) continue
    refs += (t.match(new RegExp(`\\b${name}\\b`, 'g')) || []).length
  }
  if (refs > 0) staleAllow.push(name)
}
check('允许清单没有过期条目', staleAllow.length === 0, staleAllow.join(', '))

// 路由：每条路由都应至少被一个非 router 文件引用
const routerText = texts.get(path.join(SRC, 'router.ts'))
const routes = [...routerText.matchAll(/path:\s*'([^']+)'/g)].map((m) => m[1])
const orphans = []
for (const r of routes) {
  const key = r.split('/:')[0].replace(/^\//, '')
  if (!key || r.includes('pathMatch')) continue
  let refs = 0
  for (const [f, t] of texts) {
    if (f.endsWith('router.ts') || f.startsWith(TESTS)) continue
    if (t.includes(`'/${key}`) || t.includes(`"${key}`) || t.includes(`\`/${key}`) || t.includes(`/${key}\``)) refs++
  }
  if (refs === 0) orphans.push(r)
}
check('每条路由都有入口引用', orphans.length === 0, orphans.length ? orphans.join(', ') : `${routes.length} 条路由`)

/* 恒真断言守卫
   本项目出现过 8 条 `check('...', true)` —— 它们永远不会失败，却计入断言总数，
   等于往"覆盖率"里掺水。这里静态拦住这种写法。 */
const tautologies = []
for (const f of testFiles) {
  if (f.endsWith('dead-code.mjs')) continue // 审计脚本自身含检测用的正则文本
  const t = texts.get(f)
  const lines = t.split(/\r?\n/)
  lines.forEach((line, i) => {
    if (/check\(\s*'[^']*'\s*,\s*true\b/.test(line) || /check\(\s*`[^`]*`\s*,\s*true\b/.test(line)) {
      tautologies.push(`${path.basename(f)}:${i + 1}`)
    }
  })
}
check('没有恒真断言（check(..., true)）', tautologies.length === 0, tautologies.join(', '))

const alwaysTrueCmp = []
for (const f of testFiles) {
  if (f.endsWith('dead-code.mjs')) continue
  const t = texts.get(f)
  const lines = t.split(/\r?\n/)
  lines.forEach((line, i) => {
    if (/\.length\s*>=\s*0(?!\d)/.test(line)) alwaysTrueCmp.push(`${path.basename(f)}:${i + 1}`)
  })
}
check('没有恒真比较（length >= 0）', alwaysTrueCmp.length === 0, alwaysTrueCmp.join(', '))

console.log(`\n${'='.repeat(52)}`)
console.log(`PASS ${results.length - failed} / ${results.length}${failed ? `   FAIL ${failed}` : ''}`)
console.log('='.repeat(52))
fs.writeFileSync(
  path.join(TESTS, 'deadcode-last-run.json'),
  JSON.stringify({ at: new Date().toISOString(), pass: results.length - failed, fail: failed, results }, null, 2)
)
process.exit(failed ? 1 : 0)
