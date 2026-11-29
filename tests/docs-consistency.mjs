/**
 * 文档一致性守卫
 *
 * 为什么需要：这个项目的历史里，文档失真本身就是一条真实缺陷
 * （PROGRESS 曾同时把 P2/P3/P4 标成"已完成"和"待办"，体积数字写小了一半）。
 * 人工对账会漏，所以把"文档里的数字必须等于最近一次跑出来的数字"变成命令。
 *
 * 检查：
 *   1. PROGRESS.md / README.md 里每个 `npm run test:X  # N/N` 必须等于该测试
 *      最近一次运行的 tests/X-last-run.json
 *   2. 图标守卫按"图标数量"记（61 个），单独核对
 *   3. PROGRESS 体积表里的 dist 文件数与字节数必须等于磁盘上的 dist
 *
 * 用法：npm run test:docs
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DOCS = ['PROGRESS.md', 'README.md'].map((f) => path.join(REPO, f))

const results = []
let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  results.push({ name, pass: Boolean(ok), detail })
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${name}${detail ? '  — ' + detail : ''}`)
}

function readRun(file) {
  const p = path.join(REPO, 'tests', file)
  if (!fs.existsSync(p)) return null
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'))
  } catch {
    return null
  }
}

/** 从文档里抓 `npm run test:xxx<若干空格># ...` 这一行 */
function docLine(text, key) {
  const re = new RegExp(`npm run ${key.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&')}\\s+#\\s*(.+)`)
  const m = re.exec(text)
  return m ? m[1].trim() : ''
}

const SUITES = [
  { key: 'test:totp', file: 'totp-last-run.json' },
  { key: 'test:sheet', file: 'sheet-last-run.json' },
  { key: 'test:vault', file: 'vault-last-run.json' },
  { key: 'test:schema', file: 'schema-last-run.json' },
  { key: 'test:contrast', file: 'contrast-last-run.json' },
  { key: 'test:deadcode', file: 'deadcode-last-run.json' },
  { key: 'test:degraded', file: 'degraded-last-run.json' },
  { key: 'test:e2e', file: 'e2e-last-run.json' },
  { key: 'test:deploy', file: 'deploy-last-run.json' },
  { key: 'test:ui', file: 'ui-last-run.json' },
  { key: 'test:a11y', file: 'a11y-last-run.json' }
]

function main() {
  console.log('Account Atlas 3 · 文档一致性检查\n')

  const texts = {}
  for (const p of DOCS) {
    texts[path.basename(p)] = fs.readFileSync(p, 'utf8')
  }

  console.log('1. 文档里的测试计数 vs 最近一次运行结果')
  for (const suite of SUITES) {
    const run = readRun(suite.file)
    if (!run) {
      check(`${suite.key} 有最近一次运行结果`, false, `缺 tests/${suite.file}（先跑 ${suite.key}）`)
      continue
    }
    const total = (run.pass ?? 0) + (run.fail ?? 0)
    const expected = `${run.pass}/${total}`

    for (const [name, text] of Object.entries(texts)) {
      const line = docLine(text, suite.key)
      if (!line) continue
      const m = /(\d+)\s*\/\s*(\d+)/.exec(line)
      const documented = m ? `${m[1]}/${m[2]}` : ''
      check(`${name} 中 ${suite.key} 写的是 ${expected}`, documented === expected, documented ? `文档写 ${documented}` : '文档里没有 N/N 形式')
    }
  }

  console.log('\n1.4 文档中任何 N/N 提及都要与最近一次运行一致')
  // 前面的检查只看 `npm run test:X  # N/N` 这种命令行；能力表里的
  // “→ 28/28” 之类写法是同一份事实的另一种表述，也必须受检，
  // 否则改完计数只改一处、另一处继续撒谎。
  for (const suite of SUITES) {
    const run = readRun(suite.file)
    if (!run) continue
    const total = (run.pass ?? 0) + (run.fail ?? 0)
    const expected = `${run.pass}/${total}`
    for (const [name, text] of Object.entries(texts)) {
      const lines = text.split(/\r?\n/).filter((l) => l.includes(suite.key))
      const bad = []
      for (const line of lines) {
        for (const m of line.matchAll(/(\d+)\s*\/\s*(\d+)/g)) {
          const pair = `${m[1]}/${m[2]}`
          // 只比较分母等于该套件断言总数的片段；
          // 否则 "1/1/1"、"2/3" 这类正文数字会被误判。
          if (Number(m[2]) === total) {
            if (pair !== expected) bad.push(`${pair}（应 ${expected}）`)
          }
        }
      }
      check(`${name} 里 ${suite.key} 的所有 N/N 提及都正确`, bad.length === 0, bad.slice(0, 3).join('; '))
    }
  }

  console.log('\n1.5 文档里出现的每个套件都必须在受检清单内')
  const KNOWN = new Set([...SUITES.map((s) => s.key), 'test:icons', 'test:docs', 'test:all', 'test:build'])
  for (const [name, text] of Object.entries(texts)) {
    const mentioned = new Set([...text.matchAll(/npm run (test:[a-z]+)\s+#/g)].map((m) => m[1]))
    const unknown = [...mentioned].filter((k) => !KNOWN.has(k))
    check(`${name} 里的套件都在受检范围内`, unknown.length === 0, unknown.join(', '))

    // test:docs 检查自己会形成"数字自我指涉"，所以它那行不允许写死计数
    const selfLine = docLine(text, 'test:docs')
    if (selfLine) {
      check(`${name} 不为 test:docs 写死计数`, !/\d+\s*\/\s*\d+/.test(selfLine), selfLine.slice(0, 40))
    }
  }

  console.log('\n1.6 没有「运行中断」的未处理标记')
  // 崩溃的运行会写 *-aborted.json 而不覆盖 last-run.json。
  // 如果中断标记比结果文件新，说明当前比对的是更早的结果——必须报出来，
  // 否则文档会拿陈旧数字自我背书。
  for (const suite of SUITES) {
    const abortedPath = path.join(REPO, 'tests', suite.file.replace('-last-run.json', '-aborted.json'))
    if (!fs.existsSync(abortedPath)) continue
    const runPath = path.join(REPO, 'tests', suite.file)
    const runTime = fs.existsSync(runPath) ? fs.statSync(runPath).mtimeMs : 0
    const abortedTime = fs.statSync(abortedPath).mtimeMs
    let at = ''
    try {
      at = JSON.parse(fs.readFileSync(abortedPath, 'utf8')).at ?? ''
    } catch {
      at = ''
    }
    check(
      `${suite.key} 最近一次运行是完整的`,
      abortedTime < runTime,
      abortedTime >= runTime ? `上次运行中断于 ${at}，当前比对的是更早的结果` : ''
    )
  }

  console.log('\n2. 图标守卫按图标数量核对')
  const iconsRun = readRun('icons-last-run.json')
  if (!iconsRun) {
    check('图标守卫有运行结果', false, '缺 tests/icons-last-run.json')
  } else {
    for (const [name, text] of Object.entries(texts)) {
      const line = docLine(text, 'test:icons')
      if (!line) continue
      const m = /(\d+)\s*个图标/.exec(line)
      check(
        `${name} 中图标数量写的是 ${iconsRun.icons}`,
        Boolean(m) && Number(m[1]) === iconsRun.icons,
        m ? `文档写 ${m[1]}` : '文档里没有"N 个图标"'
      )
    }
    check('图标守卫本身是通过的', iconsRun.fail === 0, `fail=${iconsRun.fail}`)
    check('登记的图标数覆盖全部扫描到的图标', iconsRun.icons === iconsRun.registered, `${iconsRun.registered}/${iconsRun.icons}`)
  }

  console.log('\n3. 体积表 vs 磁盘 dist')
  const dist = path.join(REPO, 'dist')
  if (!fs.existsSync(dist)) {
    check('dist 存在', false, '先跑 npm run build')
  } else {
    const files = []
    const walk = (dir) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, e.name)
        if (e.isDirectory()) walk(full)
        else files.push({ name: e.name, size: fs.statSync(full).size })
      }
    }
    walk(dist)
    const bytes = files.reduce((n, f) => n + f.size, 0)
    const text = texts['PROGRESS.md'] ?? ''
    const m = /\|\s*`dist\/`\s*合计\s*\|\s*(\d+)\s*文件\s*\/\s*([\d,]+)\s*B/.exec(text)
    check('PROGRESS 体积表里有 dist 合计行', Boolean(m), m ? m[0].slice(0, 60) : '未找到')
    if (m) {
      check('dist 文件数与磁盘一致', Number(m[1]) === files.length, `文档 ${m[1]} / 磁盘 ${files.length}`)
      const documented = Number(m[2].replace(/,/g, ''))
      check('dist 字节数与磁盘一致', documented === bytes, `文档 ${documented} / 磁盘 ${bytes}`)
    }

    const entry = files.find((f) => /^index-.*\.js$/.test(f.name))
    const em = /\|\s*\*\*首屏 JS\*\*\s*\|\s*\*\*([\d,]+)\s*B/.exec(text)
    check('PROGRESS 体积表里有首屏 JS 行', Boolean(em), em ? em[0].slice(0, 50) : '未找到')
    if (em && entry) {
      check(
        '首屏 JS 字节数与入口 chunk 一致',
        Number(em[1].replace(/,/g, '')) === entry.size,
        `文档 ${em[1]} / 实际 ${entry.size}（${entry.name}）`
      )
    }
  }

  console.log(`\n${'='.repeat(52)}`)
  console.log(`PASS ${results.length - failed} / ${results.length}${failed ? `   FAIL ${failed}` : ''}`)
  console.log('='.repeat(52))
  process.exit(failed ? 1 : 0)
}

main()
