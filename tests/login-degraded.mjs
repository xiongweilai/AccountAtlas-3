/**
 * 后端不可用时的登录体验检查。
 *
 * 为什么单独一个套件：其它界面用例都要先拿到会话（要连 Supabase），
 * 网络一断就全跑不了；而这个检查**恰恰要求后端连不上或凭据无效**，
 * 所以它在故障期仍可执行，用来回答"用户这时候看到什么"。
 *
 * 检查点：
 *   1. 应用外壳能打开（不是白屏）
 *   2. 登录失败时给出可读提示（不含 TypeError 这类原始 JS 异常）
 *   3. 提交不会把页面搞崩，表单仍可再次操作
 *
 * 不对"必须报网络错误"下断言：后端恢复时这里会返回"账号或密码不正确"，
 * 同样是正确行为。断言的是「错误对用户可读」这件事本身。
 *
 * 用法：npm run test:degraded（需先 npm run serve）
 */

import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const APP = process.env.AA_APP_URL || 'http://127.0.0.1:5180/'
const CHROME = process.env.AA_CHROME || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'

const results = []
let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  results.push({ name, pass: Boolean(ok), detail })
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${name}${detail ? '  — ' + detail : ''}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

class CDP {
  constructor(ws) {
    this.ws = ws
    this.id = 0
    this.pending = new Map()
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data)
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id)
        this.pending.delete(msg.id)
        if (msg.error) reject(new Error(msg.error.message))
        else resolve(msg.result)
      }
    })
  }
  send(method, params = {}, sessionId) {
    const id = ++this.id
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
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
  const profile = path.join(os.tmpdir(), `aa3-degraded-${Date.now()}`)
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

async function main() {
  console.log('Account Atlas 3 · 登录降级体验')
  console.log(`App: ${APP}\n`)

  const port = 9900 + Math.floor(Math.random() * 90)
  const launched = await launchChrome(port)
  const ws = new WebSocket(launched.wsUrl)
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true })
    ws.addEventListener('error', () => reject(new Error('WebSocket 连接失败')), { once: true })
  })
  const cdp = new CDP(ws)

  const targets = await cdp.send('Target.getTargets')
  const page = targets.targetInfos.find((t) => t.type === 'page')
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: page.targetId, flatten: true })

  const evaluate = async (expression) => {
    const r = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId)
    return r.result?.value
  }

  try {
    await cdp.send('Page.enable', {}, sessionId)
    await cdp.send('Page.navigate', { url: APP }, sessionId)
    await sleep(3000)

    const shell = await evaluate(`(() => {
      const app = document.getElementById('app')
      return { mounted: Boolean(app && app.children.length), textLen: (document.body.innerText || '').length }
    })()`)
    check('应用外壳可打开（不白屏）', shell?.mounted && shell.textLen > 20, JSON.stringify(shell))

    const hasForm = await evaluate(`Boolean(document.querySelector('input[type="email"], input[autocomplete="username"], input'))`)
    check('登录表单存在', Boolean(hasForm))

    if (hasForm) {
      const filled = await evaluate(`(() => {
        const inputs = [...document.querySelectorAll('input')]
        const email = inputs.find((i) => (i.type === 'email') || /邮箱|email/i.test(i.getAttribute('placeholder') || '')) || inputs[0]
        const pass = inputs.find((i) => i.type === 'password') || inputs[1]
        if (!email || !pass) return 'no-input'
        const set = (el, v) => {
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
          setter.call(el, v)
          el.dispatchEvent(new Event('input', { bubbles: true }))
        }
        set(email, 'degraded-probe@example.com')
        set(pass, 'WrongPass!2026')
        return 'ok'
      })()`)
      check('填入测试凭据', filled === 'ok', String(filled))

      // 页面上有「登录/注册」两个标签页和「改用邮箱链接登录」按钮，
      // 提交按钮是带 v-btn--block 的那个——按文字找会误点标签页。
      const clicked = await evaluate(`(() => {
        const btns = [...document.querySelectorAll('button.v-btn--block')]
        const btn = btns.find((b) => /登录|注册|sign in/i.test(b.innerText || ''))
        if (!btn) return 'no-btn:' + [...document.querySelectorAll('button')].map((b) => (b.innerText || '').trim()).join('|')
        btn.click()
        return 'ok'
      })()`)
      check('提交登录', clicked === 'ok', String(clicked))

      // 等提示出现（后端不可达时要等连接超时，给足时间）
      let alertText = ''
      for (let i = 0; i < 40; i++) {
        await sleep(500)
        alertText = await evaluate(`(() => {
          const a = [...document.querySelectorAll('.v-alert, .aa-error, [role="alert"]')]
            .map((el) => (el.innerText || '').trim())
            .filter(Boolean)
          return a[0] || ''
        })()`)
        if (alertText) break
      }
      check('失败时给出提示', Boolean(alertText), alertText.slice(0, 80))
      // 只断言「不含 TypeError」是不够的：英文原文也能通过。
      // 界面是中文的，提示里必须出现中文，否则说明 friendlyError 的映射没生效。
      check(
        '提示是中文且不含原始 JS 异常',
        Boolean(alertText) && /[\u4e00-\u9fa5]/.test(alertText) && !/TypeError|undefined|\[object/i.test(alertText),
        alertText.slice(0, 80)
      )

      const stillAlive = await evaluate(`Boolean(document.getElementById('app') && document.getElementById('app').children.length)`)
      check('提交后页面未崩溃', Boolean(stillAlive))

      const canRetry = await evaluate(`Boolean([...document.querySelectorAll('button.v-btn--block')].find((b) => /登录|注册|sign in/i.test(b.innerText || '')))`)
      check('可以再次尝试（按钮仍在）', Boolean(canRetry))
    } else {
      check('失败时给出提示', false, '登录表单未出现，跳过后续检查')
    }
  } finally {
    cdp.close()
    try {
      launched.child.kill()
    } catch {
      /* ignore */
    }
    try {
      fs.rmSync(launched.profile, { recursive: true, force: true })
    } catch {
      /* Windows 上 Chrome 可能仍占用目录，忽略 */
    }
  }

  console.log(`\n${'='.repeat(52)}`)
  console.log(`PASS ${results.length - failed} / ${results.length}${failed ? `   FAIL ${failed}` : ''}`)
  console.log('='.repeat(52))
  fs.writeFileSync(
    path.join(REPO, 'tests', 'degraded-last-run.json'),
    JSON.stringify({ at: new Date().toISOString(), pass: results.length - failed, fail: failed, results }, null, 2)
  )
  process.exit(failed ? 1 : 0)
}

main().catch((e) => {
  console.error('\n登录降级检查中断:', e instanceof Error ? e.message : e)
  process.exit(2)
})
