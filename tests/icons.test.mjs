/**
 * 图标登记守卫
 *
 * 背景：自定义图标集把未登记的 mdi-xxx 静默回退成问号（见 src/plugins/icons.ts）。
 * 结果就是界面上出现"?"图标而不报错——关系页的刷新和解除关联按钮就这么上线过一次。
 *
 * 本测试扫描全部 src 下的 .vue/.ts，收集实际用到的 mdi-* 名称，
 * 与 icons.ts 里 paths 的键做差集；有遗漏就失败。
 *
 * 用法：npm run test:icons
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SRC = path.join(REPO, 'src')
const ICONS = path.join(SRC, 'plugins', 'icons.ts')

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else if (/\.(vue|ts)$/.test(entry.name)) out.push(full)
  }
  return out
}

/** 去掉注释，避免文档里的示例名（如 "mdi-xxx"）被当成真实用法 */
function stripComments(text) {
  return text
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|\s)\/\/[^\n]*/g, '$1')
}

const used = new Map()
for (const file of walk(SRC)) {
  const text = stripComments(fs.readFileSync(file, 'utf8'))
  for (const m of text.matchAll(/mdi-[a-z0-9-]+/g)) {
    const name = m[0]
    if (!used.has(name)) used.set(name, new Set())
    used.get(name).add(path.relative(REPO, file))
  }
}

const iconsText = fs.readFileSync(ICONS, 'utf8')
const registered = new Set([...iconsText.matchAll(/'(mdi-[a-z0-9-]+)':/g)].map((m) => m[1]))

const missing = [...used.keys()].filter((n) => !registered.has(n)).sort()
const unused = [...registered].filter((n) => !used.has(n)).sort()

let failed = 0
let total = 0
const check = (name, ok, detail = '') => {
  total++
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  → ' + detail : ''}`)
}

console.log(`扫描 ${used.size} 个图标名，已登记 ${registered.size} 个\n`)

check('所有用到的图标都已登记', missing.length === 0, missing.length ? missing.join(', ') : '')
for (const name of missing) {
  console.log(`      ${name}  ← ${[...used.get(name)].join(', ')}`)
}

// 未使用不算失败，只提示（避免误删后又被模板引用）
if (unused.length) console.log(`\n提示: ${unused.length} 个已登记但未使用: ${unused.join(', ')}`)

console.log(`\n${failed ? 'FAIL' : 'OK'}`)
fs.writeFileSync(
  new URL('./icons-last-run.json', import.meta.url),
  JSON.stringify({ at: new Date().toISOString(), pass: total - failed, fail: failed, icons: used.size, registered: registered.size }, null, 2)
)
process.exit(failed ? 1 : 0)
