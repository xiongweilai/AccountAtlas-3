/**
 * 设计令牌对比度检查（WCAG AA，正文 4.5:1）
 *
 * 为什么只查令牌、不扫 DOM：
 *   基于 DOM 的对比度检测要处理透明度、渐变、背景图、字重字号，
 *   噪声极大；而本项目的配色全部来自 app.css 里的少数变量，
 *   直接算这几十对比值既准确又稳定，改坏了立刻红。
 *
 * 覆盖：浅色/深色两套的正文三档、主色、危险色、白字按钮、三种 chip。
 *
 * 用法：npm run test:contrast
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const CSS_PATH = path.join(REPO, 'src', 'styles', 'app.css')

const results = []
let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  results.push({ name, pass: Boolean(ok), detail })
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${name}${detail ? '  — ' + detail : ''}`)
}

function hexToRgb(hex) {
  const s = hex.replace('#', '')
  const full = s.length === 3 ? s.split('').map((c) => c + c).join('') : s
  return [parseInt(full.slice(0, 2), 16), parseInt(full.slice(2, 4), 16), parseInt(full.slice(4, 6), 16)]
}

function luminance(hex) {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const c = v / 255
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function ratio(fg, bg) {
  const a = luminance(fg)
  const b = luminance(bg)
  const [hi, lo] = a > b ? [a, b] : [b, a]
  return (hi + 0.05) / (lo + 0.05)
}

function varsFrom(text) {
  const out = {}
  for (const m of text.matchAll(/--(aa-[a-z0-9-]+):\s*(#[0-9a-fA-F]{3,6})/g)) out[m[1]] = m[2]
  return out
}

function main() {
  const css = fs.readFileSync(CSS_PATH, 'utf8')

  const lightStart = css.indexOf(':root {')
  const lightEnd = css.indexOf('html,\nbody')
  const darkStart = css.indexOf(":root[data-theme='dark'] {")
  const darkEnd = css.indexOf('}', darkStart)
  if (lightStart < 0 || lightEnd < 0 || darkStart < 0) throw new Error('找不到 :root / 暗色变量块')

  const light = varsFrom(css.slice(lightStart, lightEnd))
  const dark = varsFrom(css.slice(darkStart, darkEnd))

  check('浅色令牌解析完整', ['aa-bg', 'aa-surface', 'aa-surface-2', 'aa-text', 'aa-text-2', 'aa-text-3', 'aa-primary', 'aa-danger'].every((k) => light[k]), Object.keys(light).join(','))
  check('暗色令牌解析完整', ['aa-bg', 'aa-surface', 'aa-text', 'aa-text-2', 'aa-text-3', 'aa-primary'].every((k) => dark[k]), Object.keys(dark).join(','))

  // 文字令牌：正文/次要/三级都要在白底和灰底上达到 AA
  const textMatrix = [
    ['浅色 正文', light['aa-text'], light['aa-surface']],
    ['浅色 正文（灰底）', light['aa-text'], light['aa-bg']],
    ['浅色 次要', light['aa-text-2'], light['aa-surface']],
    ['浅色 次要（灰底）', light['aa-text-2'], light['aa-bg']],
    ['浅色 三级', light['aa-text-3'], light['aa-surface']],
    ['浅色 三级（灰底）', light['aa-text-3'], light['aa-bg']],
    ['暗色 正文', dark['aa-text'], dark['aa-surface']],
    ['暗色 正文（灰底）', dark['aa-text'], dark['aa-bg']],
    ['暗色 次要', dark['aa-text-2'], dark['aa-surface']],
    ['暗色 三级', dark['aa-text-3'], dark['aa-surface']]
  ]

  console.log('\n1. 文字令牌（阈值 4.5:1）')
  for (const [name, fg, bg] of textMatrix) {
    if (!fg || !bg) {
      check(name, false, `令牌缺失 ${fg} / ${bg}`)
      continue
    }
    const r = ratio(fg, bg)
    check(`${name} ${fg} on ${bg}`, r >= 4.5, `${r.toFixed(2)}:1`)
  }

  console.log('\n2. 主色 / 危险色 / 按钮（阈值 4.5:1）')
  const accents = [
    ['浅色 主色文字', light['aa-primary'], light['aa-surface']],
    ['浅色 主色文字（灰底）', light['aa-primary'], light['aa-bg']],
    ['浅色 主按钮白字', '#ffffff', light['aa-primary']],
    ['浅色 危险色文字', light['aa-danger'], light['aa-surface']],
    ['暗色 主色文字', dark['aa-primary'], dark['aa-surface']],
    ['暗色 主按钮字', '#0B1B33', dark['aa-primary']]
  ]
  for (const [name, fg, bg] of accents) {
    if (!fg || !bg) {
      check(name, false, `令牌缺失 ${fg} / ${bg}`)
      continue
    }
    const r = ratio(fg, bg)
    check(`${name} ${fg} on ${bg}`, r >= 4.5, `${r.toFixed(2)}:1`)
  }

  console.log('\n3. Chip（阈值 4.5:1）')
  const chipPairs = [
    ['浅色 chip', light['aa-text'], light['aa-surface-2']],
    ['浅色 chip-warn', '#92400e', '#ffe9d9'],
    ['浅色 chip-ok', '#137333', '#e6f4ea'],
    ['暗色 chip', '#d8d8dc', dark['aa-surface-2']],
    ['暗色 chip-warn', '#fdd663', '#3a2a17'],
    ['暗色 chip-ok', '#81c995', '#17301f']
  ]
  for (const [name, fg, bg] of chipPairs) {
    if (!fg || !bg) {
      check(name, false, `取值缺失 ${fg} / ${bg}`)
      continue
    }
    const r = ratio(fg, bg)
    check(`${name} ${fg} on ${bg}`, r >= 4.5, `${r.toFixed(2)}:1`)
  }

  console.log('\n4. CSS 里确实用了这些色值（防"只改常量不改样式"）')
  check('浅色 chip-warn 文案色已更新', css.includes('color: #92400e'), '')
  check('三级文字令牌已加深', (light['aa-text-3'] ?? '').toLowerCase() !== '#8e8e93', light['aa-text-3'] ?? '')

  console.log(`\n${'='.repeat(52)}`)
  console.log(`PASS ${results.length - failed} / ${results.length}${failed ? `   FAIL ${failed}` : ''}`)
  console.log('='.repeat(52))
  fs.writeFileSync(
    path.join(REPO, 'tests', 'contrast-last-run.json'),
    JSON.stringify({ at: new Date().toISOString(), pass: results.length - failed, fail: failed }, null, 2)
  )
  process.exit(failed ? 1 : 0)
}

main()
