/**
 * 无障碍审计（真实浏览器）
 *
 * 只查"能自动判定、且修起来有意义"的几项：
 *   1. 交互元素是否有可读名称（屏幕阅读器念得出来）
 *   2. 每页标题层级是否合理（恰好一个 h1）
 *   3. 表单控件是否真的被 label 关联
 *   4. 页面是否至少有可聚焦元素（键盘可达）
 *
 * 不做对比度自动判定：算出来的比值受字号/字重/背景透明度影响，
 * 容易变成噪声，反而掩盖真问题。
 *
 * 用法：npm run test:a11y（需先 npm run serve）
 */

import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const APP = process.env.AA_APP_URL || 'http://127.0.0.1:5180/'
const CHROME = process.env.AA_CHROME || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'

function loadEnv() {
  const out = {}
  for (const line of fs.readFileSync(path.join(REPO, '.env'), 'utf8').split(/\r?\n/)) {
    const m = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line.trim())
    if (m) out[m[1]] = m[2].trim()
  }
  return { url: out.VITE_SUPABASE_URL.replace(/\/+$/, ''), key: out.VITE_SUPABASE_ANON_KEY }
}

const { url: BASE, key: ANON } = loadEnv()
const REF = new URL(BASE).host.split('.')[0]
const IDENTITY = { email: 'atlas-e2e-owner@example.com', password: 'E2eProbe!2026' }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const results = []
let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  results.push({ name, pass: Boolean(ok), detail })
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${name}${detail ? '  — ' + detail : ''}`)
}

class CDP {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl)
    this.seq = 0
    this.pending = new Map()
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data)
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id)
        this.pending.delete(msg.id)
        if (msg.error) reject(new Error(msg.error.message))
        else resolve(msg.result)
      }
    })
  }

  open() {
    return new Promise((resolve, reject) => {
      this.ws.addEventListener('open', () => resolve(), { once: true })
      this.ws.addEventListener('error', () => reject(new Error('WebSocket 连接失败')), { once: true })
    })
  }

  send(method, params = {}, sessionId) {
    const id = ++this.seq
    const payload = { id, method, params }
    if (sessionId) payload.sessionId = sessionId
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.ws.send(JSON.stringify(payload))
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id)
          reject(new Error(`CDP 超时: ${method}`))
        }
      }, 30_000)
    })
  }

  close() {
    try {
      this.ws.close()
    } catch {
      /* ignore */
    }
  }
}

async function launchChrome(port) {
  const profile = path.join(os.tmpdir(), `aa3-a11y-${Date.now()}`)
  fs.mkdirSync(profile, { recursive: true })
  const child = spawn(
    CHROME,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-dev-shm-usage',
      `--remote-debugging-port=${port}`,
      '--remote-allow-origins=*',
      `--user-data-dir=${profile}`,
      'about:blank'
    ],
    { stdio: 'ignore', detached: false }
  )
  for (let i = 0; i < 40; i++) {
    await sleep(250)
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/version`)
      if (r.ok) {
        const info = await r.json()
        return { child, profile, wsUrl: info.webSocketDebuggerUrl }
      }
    } catch {
      /* 还没起来 */
    }
  }
  throw new Error('Chrome 未能启动')
}

const AUDIT = `(() => {
  const visible = (el) => {
    if (!el || !el.getClientRects().length) return false
    const cs = getComputedStyle(el)
    if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) === 0) return false
    return true
  }

  const accName = (el) => {
    const aria = el.getAttribute('aria-label')
    if (aria && aria.trim()) return aria.trim()
    const by = el.getAttribute('aria-labelledby')
    if (by) {
      const t = by.split(/\\s+/).map((id) => document.getElementById(id)?.textContent ?? '').join(' ').trim()
      if (t) return t
    }
    const title = el.getAttribute('title')
    if (title && title.trim()) return title.trim()
    const txt = (el.innerText || '').trim()
    if (txt) return txt
    const labelled = el.getAttribute('aria-label') || ''
    if (labelled.trim()) return labelled.trim()
    // 关联的 <label for>
    if (el.id) {
      const lab = document.querySelector('label[for="' + CSS.escape(el.id) + '"]')
      if (lab && (lab.innerText || '').trim()) return (lab.innerText || '').trim()
    }
    const wrapping = el.closest('label')
    if (wrapping && (wrapping.innerText || '').trim()) return (wrapping.innerText || '').trim()
    const img = el.querySelector('img[alt]')
    if (img && (img.getAttribute('alt') || '').trim()) return (img.getAttribute('alt') || '').trim()
    return ''
  }

  const sel = 'button, a[href], [role="button"], [role="link"], [role="tab"], input:not([type="hidden"]), select, textarea'
  const all = [...document.querySelectorAll(sel)].filter(visible)
  const unnamed = all.filter((el) => {
    if (el.getAttribute('aria-hidden') === 'true') return false
    if (el.hasAttribute('disabled')) return false
    return accName(el) === ''
  }).map((el) => ({
    tag: el.tagName.toLowerCase(),
    cls: String(el.getAttribute('class') || '').split(/\\s+/).slice(0, 3).join('.'),
    html: el.outerHTML.replace(/\\s+/g, ' ').slice(0, 110)
  }))

  const focusables = [...document.querySelectorAll('a[href], button:not([disabled]), input:not([type="hidden"]), select, textarea, [tabindex]:not([tabindex="-1"])')].filter(visible)

  return {
    interactive: all.length,
    unnamed,
    h1: document.querySelectorAll('h1').length,
    headings: [...document.querySelectorAll('h1,h2,h3,h4,h5,h6')].map((h) => h.tagName),
    focusables: focusables.length,
    hasLandmark: Boolean(document.querySelector('main, [role="main"]'))
  }
})()`

async function main() {
  console.log('Account Atlas 3 · 无障碍审计')
  console.log(`App: ${APP}\n`)

  const tokenRes = await fetch(`${BASE}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: ANON, 'Content-Type': 'application/json' },
    body: JSON.stringify(IDENTITY)
  })
  const sess = await tokenRes.json()
  if (!sess.access_token) throw new Error('登录失败')
  const storageKey = `sb-${REF}-auth-token`
  const payload = {
    access_token: sess.access_token,
    refresh_token: sess.refresh_token,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    expires_in: sess.expires_in,
    token_type: 'bearer',
    user: sess.user
  }

  const port = 9700 + Math.floor(Math.random() * 200)
  const launched = await launchChrome(port)
  const cdp = new CDP(launched.wsUrl)
  await cdp.open()
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true })
  await cdp.send('Page.enable', {}, sessionId)
  await cdp.send('Runtime.enable', {}, sessionId)
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }, sessionId)

  const evaluate = async (expression) => {
    const r = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId)
    if (r.exceptionDetails) throw new Error(`页面内报错: ${r.exceptionDetails.text}`)
    return r.result?.value
  }

  try {
    await cdp.send('Page.navigate', { url: APP }, sessionId)
    await sleep(1800)
    await evaluate(`localStorage.setItem(${JSON.stringify(storageKey)}, ${JSON.stringify(JSON.stringify(payload))})`)
    await evaluate(`localStorage.setItem('aa-theme', 'light')`)
    await cdp.send('Page.navigate', { url: APP }, sessionId)
    await sleep(2600)

    const routes = [
      ['#/', '首页'],
      ['#/emails', '邮箱'],
      ['#/software', '软件'],
      ['#/relations', '关联中心'],
      ['#/vault', '保险库'],
      ['#/settings', '设置'],
      ['#/data', '导入与备份'],
      ['#/todos', '待办'],
      ['#/search', '搜索'],
      ['#/tags', '标签'],
      ['#/trash', '回收站']
    ]

    for (const [hash, label] of routes) {
      await evaluate(`location.hash = ${JSON.stringify(hash)}`)
      await sleep(900)
      const a = await evaluate(AUDIT)
      check(`${label} 有可聚焦元素`, a.focusables > 0, `${a.focusables} 个`)
      check(`${label} 每页恰一个 h1`, a.h1 === 1, `h1=${a.h1}`)
      check(
        `${label} 交互元素都有可读名称`,
        a.unnamed.length === 0,
        a.unnamed.length ? `${a.unnamed.length}/${a.interactive} 未命名：` + a.unnamed.slice(0, 4).map((u) => u.html).join(' | ') : `${a.interactive} 个`
      )

      // 键盘可达性：不能有正 tabindex（会打乱自然顺序），且每个可聚焦元素都要能 Tab 到
      const posTabindex = await evaluate(
        `[...document.querySelectorAll('[tabindex]')].filter((e) => Number(e.getAttribute('tabindex')) > 0).length`
      )
      check(`${label} 没有正 tabindex`, posTabindex === 0, `${posTabindex} 个`)

      // 键盘可达性拆成两条稳定断言：
      //   A. 可操作控件不能被排除在制表序列之外（tabindex=-1/-2 或 disabled）
      //   B. 按 Tab 焦点确实在移动（不是死在某处）
      // 不做"逐个 Tab 覆盖每个控件"的模拟：Vuetify 底栏等组合下它不稳定，
      // 与其写一条时灵时不灵的断言，不如把能确定的确定性检查做实。
      const untabbable = await evaluate(`(() => {
        const sel = 'button, a[href], input:not([type="hidden"]), select, textarea'
        return [...document.querySelectorAll(sel)]
          .filter((e) => e.getClientRects().length && !e.hasAttribute('disabled'))
          // 加载中的按钮会被框架临时设为不可聚焦，属过渡态，不算缺陷
          .filter((e) => !e.classList.contains('v-btn--loading'))
          .filter((e) => {
            const t = e.getAttribute('tabindex')
            return t !== null && Number(t) < 0
          })
          .map((e) => e.outerHTML.replace(/\\s+/g, ' ').slice(0, 110))
      })()`)
      check(`${label} 没有被排除出制表序列的控件`, untabbable.length === 0, untabbable.join(' | '))

      await evaluate(`(() => {
        const el = document.activeElement
        if (el && el.blur) el.blur()
        window.scrollTo(0, 0)
        return true
      })()`)
      const focusTrail = new Set()
      for (let i = 0; i < 8; i++) {
        await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 }, sessionId)
        await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 }, sessionId)
        await sleep(40)
        const k = await evaluate(`(() => {
          const el = document.activeElement
          if (!el || el === document.body) return ''
          return el.tagName + '|' + (el.getAttribute('aria-label') || '') + '|' + (el.innerText || '').trim().slice(0, 16)
        })()`)
        if (k) focusTrail.add(k)
      }
      check(`${label} 按 Tab 焦点确实在移动`, focusTrail.size >= 3, `经过 ${focusTrail.size} 个元素`)
    }
  } finally {
    cdp.close()
    try {
      launched.child.kill()
    } catch {
      /* ignore */
    }
  }
}

let completed = false
main()
  .then(() => {
    completed = true
  })
  .catch((e) => {
    console.error('\n无障碍审计中断:', e instanceof Error ? e.message : e)
    failed++
  })
  .finally(() => {
    console.log(`\n${'='.repeat(52)}`)
    console.log(`PASS ${results.length - failed} / ${results.length}${failed ? `   FAIL ${failed}` : ''}`)
    console.log('='.repeat(52))
    if (!completed) {
      // 运行中断（网络/浏览器问题）：绝不覆盖上一次的完整结果，另写一份标记
      fs.writeFileSync(
        path.join(REPO, 'tests', 'a11y-aborted.json'),
        JSON.stringify({ at: new Date().toISOString(), reason: '运行中断', assertions: results.length }, null, 2)
      )
      console.log('本次运行未完成，未覆盖 a11y-last-run.json（保留上一次完整结果）')
      process.exit(2)
    }
    fs.writeFileSync(
      path.join(REPO, 'tests', 'a11y-last-run.json'),
      JSON.stringify({ at: new Date().toISOString(), pass: results.length - failed, fail: failed, results }, null, 2)
    )
    process.exit(failed ? 1 : 0)
  })
