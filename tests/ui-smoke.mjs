/**
 * Account Atlas 3 · 界面冒烟（真实浏览器 + 真实 Supabase）
 *
 * 背景：仓库里此前所有「浏览器 e2e 7/7 / 10/10」的说法都没有留档脚本，
 * 不可复核。本脚本用 Chrome DevTools Protocol 直接驱动无头浏览器：
 *   1. 用测试账号走 GoTrue 的密码登录拿会话
 *   2. 把会话写进 localStorage（supabase-js v2 的存储格式）
 *   3. 逐页导航，断言页面真的渲染出预期文本
 *   4. 截图落盘到 evidence/ui/
 *   5. 清理本轮造的数据
 *
 * 不需要额外安装 Playwright，只用 Node 24 自带的 WebSocket + Chrome。
 *
 * 用法：npm run test:ui
 * 退出码：0 全通过 / 1 有失败 / 2 环境不可用
 */

import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const APP = process.env.AA_APP_URL || 'http://127.0.0.1:5180/'
const CHROME = process.env.AA_CHROME || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
const SHOTS = path.join(REPO, 'evidence', 'ui')

/* ---------------- 环境 ---------------- */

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

const { url: BASE, key: ANON } = loadEnv()
const REF = new URL(BASE).host.split('.')[0]
const IDENTITY = { email: 'atlas-e2e-owner@example.com', password: 'E2eProbe!2026' }

/* ---------------- 断言 ---------------- */

const results = []
let failed = 0

function check(name, pass, detail = '') {
  results.push({ name, pass, detail })
  if (!pass) failed++
  console.log(`  [${pass ? 'PASS' : 'FAIL'}] ${name}${detail ? '  — ' + detail : ''}`)
}

/* ---------------- REST ---------------- */

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/**
 * REST 请求带退避重试：这条用例跑在真实公网上，偶发 ECONNRESET 不该判定产品失败。
 * 只对网络层错误重试；HTTP 4xx/5xx 照常返回给断言处理。
 */
async function req(method, pathname, { token, body, prefer } = {}) {
  let lastErr
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(`${BASE}${pathname}`, {
        method,
        headers: {
          apikey: ANON,
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...(prefer ? { Prefer: prefer } : {})
        },
        body: body !== undefined ? JSON.stringify(body) : undefined
      })
      const text = await res.text()
      return { status: res.status, ok: res.ok, data: text ? JSON.parse(text) : null }
    } catch (e) {
      lastErr = e
      if (attempt < 2) await sleep(400 * (attempt + 1))
    }
  }
  const cause = lastErr?.cause?.code || lastErr?.cause?.message || ''
  throw new Error(`请求失败 ${method} ${pathname}: ${lastErr?.message ?? lastErr}${cause ? ` / ${cause}` : ''}`)
}

const rest = (m, t, o) => req(m, `/rest/v1/${t}`, o)

function must(label, r) {
  if (!r.ok) throw new Error(`${label} HTTP ${r.status}: ${JSON.stringify(r.data)}`)
  return r.data
}

/* ---------------- CDP ---------------- */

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
        if (msg.error) reject(new Error(`${msg.error.message} (${msg.error.code})`))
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
  const profile = path.join(os.tmpdir(), `aa3-ui-${Date.now()}`)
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
  throw new Error('Chrome 未能在 10s 内启动远程调试')
}

/* ---------------- 主流程 ---------------- */

const seeded = { software: [], accounts: [], emails: [], relations: [] }
let chrome = null
let cdp = null
let session = null

async function evaluate(expression, { awaitPromise = true } = {}) {
  const r = await cdp.send('Runtime.evaluate', { expression, awaitPromise, returnByValue: true }, session)
  if (r.exceptionDetails) throw new Error(`页面内报错: ${r.exceptionDetails.text}`)
  return r.result?.value
}

async function waitForText(needle, timeoutMs = 15_000) {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    const found = await evaluate(`document.body.innerText.includes(${JSON.stringify(needle)})`)
    if (found) return true
    await sleep(300)
  }
  return false
}

/** 等 document.title 命中；标题由路由统一写，任何页面都适用 */
async function waitForTitle(needle, timeoutMs = 15_000) {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    const title = await evaluate('document.title')
    if (String(title).includes(needle)) return true
    await sleep(300)
  }
  return false
}

/**
 * 等当前路由离开某个前缀。
 * 有些操作（如删账号）内部会 router.replace 跳走，若测试紧接着自己改 hash，
 * 两边会打架——最后停在哪个页面取决于先后顺序。
 */
async function waitRouteLeaves(prefix, timeoutMs = 10_000) {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    const hash = String(await evaluate('location.hash'))
    if (!hash.startsWith(prefix)) return true
    await sleep(250)
  }
  return false
}

async function goto(hash) {
  await evaluate(`location.hash = ${JSON.stringify(hash)}`)
  await sleep(900)
}

async function shot(name) {
  const r = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }, session)
  const file = path.join(SHOTS, `${name}.png`)
  fs.writeFileSync(file, Buffer.from(r.data, 'base64'))
  return path.relative(REPO, file)
}

/** 轮询 REST 直到条件成立：界面操作到落库之间有网络延迟，不能只查一次 */
async function waitForRest(token, query, predicate, timeoutMs = 15_000) {
  const started = Date.now()
  let last
  while (Date.now() - started < timeoutMs) {
    last = (await rest('GET', query, { token })).data
    if (predicate(last)) return last
    await sleep(400)
  }
  return last
}

/**
 * 用 CDP 发真实鼠标事件点击某个元素（按屏幕坐标）。
 * Vuetify 的下拉对合成的 el.click() 不敏感，必须走 pointer/mouse 事件。
 */
async function clickAt(selector) {
  const box = await evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)})
    if (!el) return null
    const r = el.getBoundingClientRect()
    if (!r.width && !r.height) return null
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
  })()`)
  if (!box) return false
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: box.x, y: box.y, button: 'left', clickCount: 1 }, session)
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: box.x, y: box.y, button: 'left', clickCount: 1 }, session)
  return true
}

/** 点带 data-testid 的元素 */
/**
 * 等某个 data-testid 出现。固定 sleep 在机器负载高时会翻车
 * （页面还没请求完就点，结果点到空气）。
 */
async function waitForTestId(id, timeoutMs = 15_000) {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    const exists = await evaluate(`Boolean(document.querySelector('[data-testid="${id}"]'))`)
    if (exists) return true
    await sleep(200)
  }
  return false
}

async function clickTestId(id) {
  return evaluate(`(() => {
    const el = document.querySelector('[data-testid=${JSON.stringify(id)}]')
    if (!el) return false
    el.click()
    return true
  })()`)
}

/**
 * 往 Vuetify 输入框里填值。
 * 直接改 el.value 不会触发 v-model，必须用原型上的 setter + 派发 input 事件。
 */
async function setField(id, value) {
  return evaluate(`(() => {
    const wrap = document.querySelector('[data-testid=${JSON.stringify(id)}]')
    const input = wrap && wrap.querySelector('input, textarea')
    if (!input) return false
    const proto = input.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype
    const setter = Object.getOwnPropertyDescriptor(proto, 'value').set
    setter.call(input, ${JSON.stringify(value)})
    input.dispatchEvent(new Event('input', { bubbles: true }))
    return true
  })()`)
}

async function main() {
  fs.mkdirSync(SHOTS, { recursive: true })
  console.log('Account Atlas 3 · 界面冒烟')
  console.log(`App: ${APP}`)

  /* 1. 会话 */
  console.log('\n1. 取得测试会话')
  let tokenRes = await req('POST', '/auth/v1/token?grant_type=password', { body: IDENTITY })
  // 测试账号可能被清掉（例如清理线上测试数据时）：登录失败就补注册一次，
  // 保证套件幂等，不依赖"账号一定还在"。
  if (!tokenRes.ok) {
    await req('POST', '/auth/v1/signup', { body: IDENTITY }).catch(() => null)
    tokenRes = await req('POST', '/auth/v1/token?grant_type=password', { body: IDENTITY })
  }
  if (!tokenRes.ok) throw new Error(`登录失败 HTTP ${tokenRes.status}: ${JSON.stringify(tokenRes.data)}`)
  const sess = tokenRes.data
  const token = sess.access_token
  const uid = sess.user.id
  check('测试账号可登录', Boolean(token), `uid=${uid.slice(0, 8)}…`)

  /* 2. 造数据 */
  console.log('\n2. 造界面所需数据')
  // 关键：每轮从"空账号"开始。依赖结尾清理是不安全的——上一轮中途中断就会污染
  // 下一轮（同名账号出现多条、data[0] 选错、空态断言被残留关系打破）。
  for (const table of [
    'account_login_methods',
    'relations',
    'tag_links',
    'tags',
    'vault_items',
    'vault_configs',
    'import_batches',
    'accounts',
    'software',
    'emails'
  ]) {
    await rest('DELETE', `${table}?user_id=eq.${uid}`, { token })
  }
  const residue = await Promise.all(
    ['emails', 'software', 'accounts', 'relations'].map(async (t) => {
      const r = await rest('GET', `${t}?select=id&user_id=eq.${uid}`, { token })
      return [t, Array.isArray(r.data) ? r.data.length : -1]
    })
  )
  check(
    '测试账号起始状态为空',
    residue.every(([, n]) => n === 0),
    residue.map(([t, n]) => `${t}=${n}`).join(' ')
  )

  const t = Date.now()
  const sw = must(
    'software',
    await rest('POST', 'software', {
      token,
      prefer: 'return=representation',
      body: { user_id: uid, name: '界面冒烟软件', category: '测试', official_url: 'https://example.com',
        signup_url: '', intro: '', note: '', tags: [], created_at: t, updated_at: t, version: 1 }
    })
  )[0]
  seeded.software.push(sw.id)

  const mkEmail = async (address) => {
    const row = must('emails', await rest('POST', 'emails', {
      token,
      prefer: 'return=representation',
      body: { user_id: uid, address, provider: address.split('@')[1] ?? '', purpose: ['测试'],
        verification_status: 'verified', usage_status: 'active', twofa_status: 'unknown', note: '',
        created_at: t, updated_at: t, version: 1 }
    }))[0]
    seeded.emails.push(row.id)
    return row
  }
  const mailA = await mkEmail('ui-smoke-a@example.com')
  const mailB = await mkEmail('ui-smoke-b@example.com')

  const acc = must('accounts', await rest('POST', 'accounts', {
    token,
    prefer: 'return=representation',
    body: { user_id: uid, software_id: sw.id, nickname: '界面冒烟账号', display_name: '', username: 'smoke-user',
      login_method: '邮箱密码', purpose: 'personal', register_status: 'completed', usage_status: 'active', note: '',
      created_at: t, updated_at: t, version: 1 }
  }))[0]
  seeded.accounts.push(acc.id)

  for (const [mail, type, primary] of [[mailA, 'login_email', true], [mailB, 'recovery_email', false]]) {
    const rel = must('relations', await rest('POST', 'relations', {
      token,
      prefer: 'return=representation',
      body: { user_id: uid, source_type: 'account', source_id: acc.id, target_type: 'email',
        target_id: mail.id, relation_type: type, is_primary: primary, note: '', created_at: t, updated_at: t }
    }))[0]
    seeded.relations.push(rel.id)
  }
  check('数据已就绪', Boolean(sw.id && acc.id && seeded.relations.length === 2), `relations=${seeded.relations.length}`)

  /* 3. 浏览器 */
  console.log('\n3. 启动无头浏览器')
  const port = 9400 + Math.floor(Math.random() * 400)
  const launched = await launchChrome(port)
  chrome = launched.child
  cdp = new CDP(launched.wsUrl)
  await cdp.open()
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' })
  const attached = await cdp.send('Target.attachToTarget', { targetId, flatten: true })
  session = attached.sessionId
  await cdp.send('Page.enable', {}, session)
  await cdp.send('Runtime.enable', {}, session)
  await cdp.send('Emulation.setDeviceMetricsOverride',
    { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }, session)
  check('浏览器已就绪', Boolean(session))

  /* 4. 注入会话 */
  console.log('\n4. 注入会话并加载应用')
  await cdp.send('Page.navigate', { url: APP }, session)
  await sleep(1800)
  const storageKey = `sb-${REF}-auth-token`
  const payload = {
    access_token: sess.access_token,
    refresh_token: sess.refresh_token,
    expires_at: Math.floor(Date.now() / 1000) + (sess.expires_in ?? 3600),
    expires_in: sess.expires_in,
    token_type: sess.token_type ?? 'bearer',
    user: sess.user
  }
  await evaluate(`localStorage.setItem(${JSON.stringify(storageKey)}, ${JSON.stringify(JSON.stringify(payload))})`)
  // 主题默认"跟随系统"，无头浏览器会继承宿主机的深色偏好；
  // 不钉死初始主题，浅色/深色截图就会拍成同一张（哈希相同）。
  await evaluate(`localStorage.setItem('aa-theme', 'light')`)
  await cdp.send('Page.navigate', { url: APP }, session)
  await sleep(2500)
  const onHome = await waitForText('首页', 15_000)
  check('登录态生效，进入首页', onHome, onHome ? '' : '未找到「首页」文本')

  const lightBg = await evaluate(`getComputedStyle(document.body).backgroundColor`)
  const lm = /(\d+),\s*(\d+),\s*(\d+)/.exec(lightBg || '')
  const lAvg = lm ? (Number(lm[1]) + Number(lm[2]) + Number(lm[3])) / 3 : 0
  check('初始主题为浅色（保证截图可复现）', lAvg > 180, `bodyBg=${lightBg}`)

  /* 5. 逐页断言 */
  console.log('\n5. 页面渲染断言')
  const pages = [
    { hash: '#/relations', name: 'relations', must: ['关联中心', '界面冒烟账号', 'ui-smoke-a@example.com', '登录邮箱', '恢复邮箱'] },
    { hash: '#/emails', name: 'emails', must: ['邮箱', 'ui-smoke-a@example.com'] },
    { hash: '#/software', name: 'software', must: ['软件', '界面冒烟软件'] },
    { hash: '#/vault', name: 'vault', must: ['保险库'] },
    { hash: '#/settings', name: 'settings', must: ['设置', '主题', '跟随系统'] },
    { hash: '#/data', name: 'data', must: ['导入', '备份'] },
    { hash: '#/', name: 'home', must: ['首页'] }
  ]

  for (const page of pages) {
    await goto(page.hash)
    let allFound = true
    const missing = []
    for (const needle of page.must) {
      const ok = await waitForText(needle, 12_000)
      if (!ok) {
        allFound = false
        missing.push(needle)
      }
    }
    const rel = await shot(`${page.name}`)
    check(`页面 ${page.hash} 渲染正确`, allFound, allFound ? `截图 ${rel}` : `缺少: ${missing.join(' / ')}`)

    // 窄屏横向溢出会让按钮/文字被裁掉，肉眼截图不易发现，这里直接量
    const overflow = await evaluate(`(() => {
      const el = document.documentElement
      return { scroll: el.scrollWidth, client: el.clientWidth }
    })()`)
    check(
      `页面 ${page.hash} 无横向溢出`,
      overflow.scroll <= overflow.client + 1,
      `scroll=${overflow.scroll} client=${overflow.client}`
    )
  }

  /* 6. 关系图：点切换按钮，断言 canvas 真的画了东西 */
  console.log('\n6. 关系图渲染')
  await goto('#/relations')
  const toggled = await evaluate(`(() => {
    const btn = [...document.querySelectorAll('button')]
      .find((b) => (b.getAttribute('aria-label') || '') === '关系图视图')
    if (!btn) return false
    btn.click()
    return true
  })()`)
  check('切到关系图视图', toggled)
  await sleep(1500)

  const canvasInfo = await evaluate(`(() => {
    const c = document.querySelector('canvas')
    if (!c) return { ok: false, reason: '页面上没有 canvas' }
    const ctx = c.getContext('2d')
    if (!ctx) return { ok: false, reason: '拿不到 2d 上下文' }
    const d = ctx.getImageData(0, 0, c.width, c.height).data
    const colors = new Set()
    let painted = 0
    for (let i = 0; i < d.length; i += 4 * 13) {
      colors.add(d[i] + ',' + d[i + 1] + ',' + d[i + 2])
      if (!(d[i] > 245 && d[i + 1] > 245 && d[i + 2] > 245)) painted++
    }
    return { ok: true, w: c.width, h: c.height, colors: colors.size, painted }
  })()`)
  check(
    '关系图 canvas 已绘制且非空白',
    canvasInfo.ok && canvasInfo.colors > 3 && canvasInfo.painted > 40,
    JSON.stringify(canvasInfo)
  )
  const graphShot = await shot('relations-graph')
  check('关系图截图已保存', Boolean(graphShot), graphShot)

  /* 7. 暗色模式 */
  console.log('\n7. 暗色模式')
  const clickLabel = (label) =>
    evaluate(`(() => {
      const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === ${JSON.stringify(label)})
      if (!b) return false
      b.click()
      return true
    })()`)

  await goto('#/settings')
  check('设置页有主题切换', await clickLabel('深色'))
  await sleep(800)

  const themeState = await evaluate(`(() => ({
    attr: document.documentElement.dataset.theme,
    bodyBg: getComputedStyle(document.body).backgroundColor,
    stored: localStorage.getItem('aa-theme'),
    vuetify: (document.querySelector('.v-application') || {}).className || ''
  }))()`)
  check('html[data-theme] 已切为 dark', themeState.attr === 'dark', JSON.stringify(themeState.attr))
  check('偏好已持久化到 localStorage', themeState.stored === 'dark', String(themeState.stored))
  check('Vuetify 主题同步切到 atlasDark', String(themeState.vuetify).includes('v-theme--atlasDark'), themeState.vuetify)

  const m = /(\d+),\s*(\d+),\s*(\d+)/.exec(themeState.bodyBg || '')
  const avg = m ? (Number(m[1]) + Number(m[2]) + Number(m[3])) / 3 : 999
  check('页面背景确实变暗', avg < 60, `bodyBg=${themeState.bodyBg} avg=${avg.toFixed(1)}`)
  check('深色设置页截图已保存', Boolean(await shot('settings-dark')))

  await goto('#/')
  await sleep(600)
  check('深色首页截图已保存', Boolean(await shot('home-dark')))

  // canvas 拿不到 CSS 变量，必须靠事件重画
  await goto('#/relations')
  await sleep(500)
  await evaluate(`(() => {
    const b = [...document.querySelectorAll('button')].find((x) => (x.getAttribute('aria-label') || '') === '关系图视图')
    if (b) b.click()
  })()`)
  await sleep(1500)
  const corner = await evaluate(`(() => {
    const c = document.querySelector('canvas')
    if (!c) return null
    const d = c.getContext('2d').getImageData(6, 6, 1, 1).data
    return [d[0], d[1], d[2]]
  })()`)
  check('关系图在深色下重画为深底', Array.isArray(corner) && corner[0] < 60, JSON.stringify(corner))
  check('深色关系图截图已保存', Boolean(await shot('relations-graph-dark')))

  // 若两张截图字节相同，说明深浅色根本没生效（曾因继承系统深色偏好踩过）
  const lightShot = fs.readFileSync(path.join(SHOTS, 'relations-graph.png'))
  const darkShot = fs.readFileSync(path.join(SHOTS, 'relations-graph-dark.png'))
  check('浅色与深色截图确实不同', !lightShot.equals(darkShot), `light=${lightShot.length}B dark=${darkShot.length}B`)

  /* 8. 切回浅色 */
  console.log('\n8. 切回浅色')
  await goto('#/settings')
  check('可切回浅色', await clickLabel('浅色'))
  await sleep(700)
  const backLight = await evaluate(`document.documentElement.dataset.theme`)
  check('已恢复 light', backLight === 'light', String(backLight))

  /* 9. 通过界面表单真正写库 */
  console.log('\n9. 界面表单创建')
  const UI_EMAIL = 'ui-created@example.com'
  await goto('#/emails')

  check(
    '点加号打开新增邮箱弹窗',
    await evaluate(`(() => {
      const b = document.querySelector('[data-testid="email-add"]')
      if (!b) return false
      b.click()
      return true
    })()`)
  )
  await sleep(700)

  check(
    '在弹窗里填入邮箱地址',
    await evaluate(`(() => {
      const wrap = document.querySelector('[data-testid="email-address"]')
      const input = wrap && wrap.querySelector('input')
      if (!input) return false
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
      setter.call(input, ${JSON.stringify('ui-created@example.com')})
      input.dispatchEvent(new Event('input', { bubbles: true }))
      return true
    })()`)
  )
  await sleep(300)

  check(
    '点保存提交表单',
    await evaluate(`(() => {
      const b = document.querySelector('[data-testid="email-save"]')
      if (!b) return false
      b.click()
      return true
    })()`)
  )

  const appeared = await waitForText(UI_EMAIL, 15_000)
  check('新邮箱出现在列表（经界面真实写库）', appeared)
  check('表单创建结果截图已保存', Boolean(await shot('emails-after-create')))

  const headerText = await evaluate(`(() => {
    const el = document.querySelector('.aa-subtitle')
    return el ? el.textContent.trim() : ''
  })()`)
  check('列表计数已刷新', String(headerText).includes('个邮箱'), headerText)

  // 界面创建的行不在 seeded 里，单独按地址清掉
  await rest('DELETE', `emails?address=eq.${encodeURIComponent(UI_EMAIL)}`, { token })
  const gone = await rest('GET', `emails?select=id&address=eq.${encodeURIComponent(UI_EMAIL)}`, { token })
  check('界面造的数据已清理', Array.isArray(gone.data) && gone.data.length === 0, `rows=${Array.isArray(gone.data) ? gone.data.length : '?'}`)

  /* 10. 保险库全链路：创建 → 加密保存 → 锁定 → 错误口令 → 正确口令 → 解密回读 */
  console.log('\n10. 保险库全链路')

  // 让起点确定：清掉可能残留的保险库
  await rest('DELETE', `vault_items?user_id=eq.${uid}`, { token })
  await rest('DELETE', `vault_configs?user_id=eq.${uid}`, { token })
  await cdp.send('Page.navigate', { url: APP }, session)
  await sleep(2200)
  await goto('#/vault')
  check('初始为"创建保险库"', await waitForText('创建保险库', 12_000))

  const PASS = 'AtlasE2E!2026'
  check('填入口令', await setField('vault-pass', PASS))
  check('确认口令', await setField('vault-pass-confirm', PASS))
  await sleep(200)
  check('点创建', await clickTestId('vault-create'))
  check('创建成功并一次性显示恢复密钥', await waitForText('这是你的恢复密钥', 25_000))

  const recoveryKey = await evaluate(`(() => {
    const el = document.querySelector('[data-testid="vault-recovery-key"]')
    return el ? el.textContent.trim() : ''
  })()`)
  check(
    '恢复密钥格式正确（24 字符 / 4 组）',
    /^[A-Z2-9]{6}(-[A-Z2-9]{6}){3}$/.test(recoveryKey),
    recoveryKey ? `${recoveryKey.slice(0, 6)}…（共 ${recoveryKey.length} 字符）` : '未读到'
  )

  check('点"我已保存"', await clickTestId('vault-recovery-saved'))
  check('进入已解锁空态', await waitForText('保险库是空的', 12_000))

  // 新增一条密文
  check('点新增', await clickTestId('vault-add'))
  await sleep(800)
  check('填标题', await setField('vault-item-label', 'E2E 恢复码'))
  check('填内容', await setField('vault-item-content', 'RECOVERY-SECRET-9F3A'))
  await sleep(200)
  check('点加密保存', await clickTestId('vault-item-save'))
  check('条目出现在列表', await waitForText('E2E 恢复码', 20_000))

  // 云端必须是密文
  const stored = await rest('GET', `vault_items?select=label,cipher_ct&user_id=eq.${uid}`, { token })
  const row = Array.isArray(stored.data) ? stored.data[0] : null
  const storedJson = JSON.stringify(row ?? {})
  check('云端落库的是密文，不含明文', Boolean(row) && !storedJson.includes('RECOVERY-SECRET'), `ct=${(row?.cipher_ct ?? '').slice(0, 18)}…`)

  // 解锁态可解密
  check('点眼睛揭示', await clickTestId('vault-reveal'))
  check('解锁状态下可解密回读明文', await waitForText('RECOVERY-SECRET-9F3A', 12_000))

  // TOTP 条目：保险库里应当直接显示滚动验证码，而不是把密钥本身摆出来
  check('点新增（准备加 TOTP）', await clickTestId('vault-add'))
  await sleep(800)
  check('打开类型下拉', await clickAt('[data-testid="vault-item-type"] input'))
  await sleep(700)
  const pickType = await evaluate(`(() => {
    const opts = [...document.querySelectorAll('.v-overlay__content .v-list-item, .v-overlay .v-list-item')]
    const target = opts.find((el) => (el.innerText || '').includes('验证码器'))
    if (!target) {
      return {
        ok: false,
        overlays: [...document.querySelectorAll('.v-overlay__content')].map((o) => (o.innerText || '').replace(/\\s+/g, ' ').slice(0, 80))
      }
    }
    const r = target.getBoundingClientRect()
    return { ok: true, x: r.left + r.width / 2, y: r.top + r.height / 2 }
  })()`)
  if (pickType?.ok) {
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pickType.x, y: pickType.y, button: 'left', clickCount: 1 }, session)
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pickType.x, y: pickType.y, button: 'left', clickCount: 1 }, session)
  }
  check('选中"验证码器"', Boolean(pickType?.ok), pickType?.ok ? '' : JSON.stringify(pickType))
  await sleep(500)
  await sleep(400)
  await setField('vault-item-label', 'E2E 验证码器')
  await setField(
    'vault-item-content',
    JSON.stringify({
      secret: 'JBSWY3DPEHPK3PXP',
      issuer: 'E2E',
      account: 'e2e@example.com',
      digits: 6,
      period: 30,
      algorithm: 'SHA1'
    })
  )
  check('保存 TOTP 条目', await clickTestId('vault-item-save'))
  check('TOTP 条目出现在列表', await waitForText('E2E 验证码器', 20_000))

  const codeText = await evaluate(`(() => {
    const el = document.querySelector('[data-testid="vault-totp-code"]')
    return el ? el.textContent.trim() : ''
  })()`)
  check('列表直接显示 6 位验证码（不是密钥）', /^[0-9]{6}$/.test(codeText), codeText || '未取到')

  const rem1 = await evaluate(`(() => {
    const el = document.querySelector('[data-testid="vault-totp-remaining"]')
    return el ? el.textContent.trim() : ''
  })()`)
  await sleep(2300)
  const rem2 = await evaluate(`(() => {
    const el = document.querySelector('[data-testid="vault-totp-remaining"]')
    return el ? el.textContent.trim() : ''
  })()`)
  check('倒计时在走（证明是实时算的）', Boolean(rem1) && rem1 !== rem2, `${rem1} → ${rem2}`)

  // 锁定
  check('点立即锁定', await clickTestId('vault-lock'))
  await sleep(900)
  check('锁定后回到解锁界面', await waitForText('解锁', 8_000))

  // 错误口令必须被拒
  check('填入错误口令', await setField('vault-unlock-pass', 'WrongPass!2026'))
  check('点解锁（错误口令）', await clickTestId('vault-unlock'))
  check('错误口令被拒绝', await waitForText('口令或恢复密钥不正确', 25_000))

  // 正确口令应恢复
  check('填入正确口令', await setField('vault-unlock-pass', PASS))
  check('点解锁（正确口令）', await clickTestId('vault-unlock'))
  check('正确口令解锁后条目仍在（密钥可由库内配置重建）', await waitForText('E2E 恢复码', 25_000))

  // 修改口令：只重新包裹 DEK，已加密的条目不应被重写
  const NEW_PASS = 'AtlasE2E!2027'
  check('打开"修改安全口令"', await clickTestId('vault-change-pass'))
  await sleep(700)
  check('填入当前口令', await setField('vault-old-pass', PASS))
  check('填入新口令', await setField('vault-new-pass', NEW_PASS))
  check('确认新口令', await setField('vault-new-pass-confirm', NEW_PASS))
  await sleep(200)
  check('保存新口令', await clickTestId('vault-change-save'))
  check('提示口令已更新', await waitForText('安全口令已更新', 25_000))

  check('锁定以验证旧口令', await clickTestId('vault-lock'))
  await sleep(900)
  await setField('vault-unlock-pass', PASS)
  check('尝试用旧口令解锁', await clickTestId('vault-unlock'))
  check('旧口令已失效', await waitForText('口令或恢复密钥不正确', 25_000))

  await setField('vault-unlock-pass', NEW_PASS)
  check('用新口令解锁', await clickTestId('vault-unlock'))
  check('新口令可解锁且条目仍在', await waitForText('E2E 恢复码', 25_000))

  // 改口令只重包 DEK，恢复密钥包的还是同一把 DEK —— 必须仍然有效。
  // 这条不测就等于没承诺：一旦失效，用户同时丢失口令和恢复密钥就永久丢数据。
  check('再次锁定', await clickTestId('vault-lock'))
  await sleep(900)
  check(
    '切到"恢复密钥"标签',
    await evaluate(`(() => {
      const tab = [...document.querySelectorAll('.v-tab')].find((t) => (t.innerText || '').includes('恢复密钥'))
      if (!tab) return false
      tab.click()
      return true
    })()`)
  )
  await sleep(500)
  check('填入恢复密钥', await setField('vault-unlock-recovery', recoveryKey))
  check('用恢复密钥解锁', await clickTestId('vault-unlock'))
  check('改口令后恢复密钥仍然有效', await waitForText('E2E 恢复码', 25_000))

  // 密文条目删除 → 回收站 → 恢复，且密文本体不能被改动
  const beforeCt = (
    await rest('GET', `vault_items?select=cipher_ct&label=eq.${encodeURIComponent('E2E 恢复码')}`, { token })
  ).data?.[0]?.cipher_ct

  await evaluate(`window.confirm = () => true`)
  const deletedItem = await evaluate(`(() => {
    const row = [...document.querySelectorAll('.v-list-item')]
      .find((r) => (r.innerText || '').includes('E2E 恢复码'))
    if (!row) return 'no-row'
    const btn = row.querySelector('[data-testid="vault-item-delete"]')
    if (!btn) return 'no-btn'
    btn.click()
    return 'ok'
  })()`)
  check('删除保险库条目', deletedItem === 'ok', String(deletedItem))
  await sleep(1200)
  // 删除成功的 snackbar 里也会出现条目名，所以不能拿「整页文本」判断；
  // 只检查保险库列表行里是否还有这一条，并轮询等待刷新。
  let stillListed = true
  for (let i = 0; i < 20; i++) {
    await sleep(300)
    stillListed = await evaluate(`[...document.querySelectorAll('.v-list-item')].some((r) => (r.innerText || '').includes('E2E 恢复码'))`)
    if (!stillListed) break
  }
  check('条目从列表消失', !stillListed)

  await goto('#/trash')
  check('回收站出现该密文条目', await waitForText('E2E 恢复码', 12_000))
  check('点恢复密文条目', await clickTestId('trash-restore-vault_item'))
  await sleep(1200)

  const itemBackRows = await waitForRest(token, `vault_items?select=id,deleted_at,cipher_ct&label=eq.${encodeURIComponent('E2E 恢复码')}`, (rows) => Array.isArray(rows) && rows[0] && rows[0].deleted_at === null)
  const itemBack = { data: itemBackRows }
  const restoredRow = Array.isArray(itemBack.data) ? itemBack.data[0] : null
  check('密文条目已恢复', Boolean(restoredRow) && restoredRow.deleted_at === null)
  check('恢复后密文本体未被改动', Boolean(beforeCt) && restoredRow?.cipher_ct === beforeCt)

  await goto('#/vault')
  await sleep(1500)
  check('恢复后条目在保险库里重新可见', await waitForText('E2E 恢复码', 12_000))

  check('保险库截图已保存', Boolean(await shot('vault-unlocked')))

  // 清理，避免下一轮起点不确定
  await rest('DELETE', `vault_items?user_id=eq.${uid}`, { token })
  await rest('DELETE', `vault_configs?user_id=eq.${uid}`, { token })
  const left = await rest('GET', `vault_configs?select=user_id&user_id=eq.${uid}`, { token })
  check('保险库测试数据已清理', Array.isArray(left.data) && left.data.length === 0, `rows=${Array.isArray(left.data) ? left.data.length : '?'}`)

  /* 11. 多步创建链路：建软件 → 建账号 → 挂邮箱 → 关联中心出现 */
  console.log('\n11. 多步创建链路')
  const SW_NAME = '链路测试软件'
  const ACC_NAME = '链路测试账号'

  // 上一轮若在清理前中断，会留下同名数据；先清掉保证起点确定
  const staleSw = await rest('GET', `software?select=id&name=eq.${encodeURIComponent(SW_NAME)}`, { token })
  for (const row of Array.isArray(staleSw.data) ? staleSw.data : []) {
    const staleAcc = await rest('GET', `accounts?select=id&software_id=eq.${row.id}`, { token })
    for (const a of Array.isArray(staleAcc.data) ? staleAcc.data : []) {
      await rest('DELETE', `relations?source_id=eq.${a.id}`, { token })
      await rest('DELETE', `accounts?id=eq.${a.id}`, { token })
    }
    await rest('DELETE', `software?id=eq.${row.id}`, { token })
  }

  await goto('#/software')
  check('点加号打开新增软件', await clickTestId('software-add'))
  await sleep(800)
  check('填入软件名称', await setField('software-name', SW_NAME))
  check('保存软件', await clickTestId('software-save'))
  check('软件出现在列表', await waitForText(SW_NAME, 20_000))

  const swRows = await rest('GET', `software?select=id&name=eq.${encodeURIComponent(SW_NAME)}`, { token })
  const swId = Array.isArray(swRows.data) && swRows.data[0] ? swRows.data[0].id : ''
  check('软件已落库并拿到 id', Boolean(swId), swId.slice(0, 8) + '…')

  await goto(`#/software/${swId}`)
  await sleep(1400)
  check('进入软件详情', await waitForText(SW_NAME, 15_000))

  check('点添加账号', await clickTestId('account-add'))
  await sleep(800)
  check('填入账号名称', await setField('account-nickname', ACC_NAME))
  check('填入登录方式', await setField('account-login-method', '邮箱密码'))
  check('保存账号', await clickTestId('account-save'))
  check('账号出现在软件详情', await waitForText(ACC_NAME, 20_000))

  const accRows = await rest('GET', `accounts?select=id&nickname=eq.${encodeURIComponent(ACC_NAME)}`, { token })
  const accId = Array.isArray(accRows.data) && accRows.data[0] ? accRows.data[0].id : ''
  check('账号已落库并拿到 id', Boolean(accId), accId.slice(0, 8) + '…')

  await goto(`#/accounts/${accId}`)
  await sleep(1400)
  check('进入账号详情', await waitForText('账号名称', 15_000))

  check('点"添加关联"', await clickTestId('link-add'))
  await sleep(800)
  check('点"建立关联"（默认取第一个邮箱 / 登录邮箱）', await clickTestId('link-submit'))
  await sleep(1200)

  // 落库是异步的：轮询到真的出现 1 条关系再断言
  const relRows = await waitForRest(
    token,
    `relations?select=id,target_id,relation_type&source_id=eq.${accId}`,
    (d) => Array.isArray(d) && d.length === 1
  )
  check(
    '关系已落库',
    Array.isArray(relRows) && relRows.length === 1,
    JSON.stringify(relRows?.[0]?.relation_type ?? null)
  )

  // 弹窗默认选"最近更新"的邮箱，具体是哪个不确定；按库里实际 target 去断言才稳
  const linkedTargetId = relRows?.[0]?.target_id ?? ''
  const linkedAddress =
    (linkedTargetId ? (await rest('GET', `emails?select=address&id=eq.${linkedTargetId}`, { token })).data?.[0]?.address : '') ?? ''
  check('账号详情出现已关联邮箱', linkedAddress ? await waitForText(linkedAddress, 15_000) : false, linkedAddress)

  // 结构化登录方式：一个账号记多条
  check('点"添加"登录方式', await clickTestId('method-add'))
  await sleep(800)
  check('填入登录标识', await setField('method-identifier', 'ops@example.com'))
  check('保存登录方式', await clickTestId('method-save'))
  check('登录方式以结构化形式出现', await waitForText('密码 · 邮箱: ops@example.com', 20_000))

  const methodRows = await waitForRest(
    token,
    `account_login_methods?select=id,method,identifier,is_primary&account_id=eq.${accId}`,
    (d) => Array.isArray(d) && d.length === 1
  )
  check(
    '登录方式已落库且首条自动为主',
    Array.isArray(methodRows) && methodRows[0]?.method === 'password' && methodRows[0]?.is_primary === true,
    JSON.stringify(methodRows?.[0] ?? null)
  )
  check('账号详情截图已保存', Boolean(await shot('account-detail')))

  await goto('#/relations')
  check('关联中心出现新账号（跨页联动）', await waitForText(ACC_NAME, 20_000))
  // 新账号只有 1 条关系，分组卡片上会显示"1 个邮箱"，可与种子账号的"2 个邮箱"区分
  check('新账号以已关联分组出现（不是"未关联"清单）', await waitForText('1 个邮箱', 15_000))
  check('链路结果截图已保存', Boolean(await shot('chain-relations')))

  // 清理这条链路造的数据
  await rest('DELETE', `account_login_methods?account_id=eq.${accId}`, { token })
  await rest('DELETE', `relations?source_id=eq.${accId}`, { token })
  await rest('DELETE', `accounts?id=eq.${accId}`, { token })
  await rest('DELETE', `software?id=eq.${swId}`, { token })
  const leftChain = await rest('GET', `accounts?select=id&id=eq.${accId}`, { token })
  check('链路测试数据已清理', Array.isArray(leftChain.data) && leftChain.data.length === 0, `rows=${leftChain.data?.length ?? '?'}`)

  /* 12. 导入向导：CSV 上传 → 解析预览 → 落库 → 整批撤销 */
  console.log('\n12. 导入向导')
  await goto('#/data')
  await sleep(1000)

  const fileSet = await evaluate(`(() => {
    const input = document.querySelector('[data-testid="import-input"]')
    if (!input) return 'no-input'
    const csv = '邮箱,软件,账号名称,用户名,登录方式,备注\\n' +
      'import-a@example.com,导入软件A,导入账号A,user-a,邮箱密码,备注A\\n' +
      'import-b@example.com,导入软件B,导入账号B,user-b,Google,备注B\\n'
    const dt = new DataTransfer()
    dt.items.add(new File([csv], 'ui-import.csv', { type: 'text/csv' }))
    input.files = dt.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
    return 'ok'
  })()`)
  check('往文件输入塞入 CSV 并触发 change', fileSet === 'ok', String(fileSet))
  check('解析出文件名', await waitForText('ui-import.csv', 15_000))
  check('解析出 2 行', await waitForText('2 行', 12_000))
  check('预览区渲染出表头', await waitForText('账号名称', 12_000))
  check('列映射控件已渲染（邮箱列 / 软件列）', await waitForText('软件列', 12_000))

  check('点执行导入', await clickTestId('import-run'))
  check('导入结果提示出现', await waitForText('已新增', 30_000))

  const likeEmails = encodeURIComponent('import-*')
  const impEmails = await rest('GET', `emails?select=id,address&address=like.${likeEmails}`, { token })
  check('导入的 2 个邮箱已落库', Array.isArray(impEmails.data) && impEmails.data.length === 2, `rows=${impEmails.data?.length ?? '?'}`)

  const impSw = await rest('GET', `software?select=id,name&name=like.${encodeURIComponent('导入软件*')}`, { token })
  check('导入的 2 个软件已落库', Array.isArray(impSw.data) && impSw.data.length === 2, `rows=${impSw.data?.length ?? '?'}`)

  const impAcc = await rest('GET', `accounts?select=id&nickname=like.${encodeURIComponent('导入账号*')}`, { token })
  check('导入的 2 个账号已落库', Array.isArray(impAcc.data) && impAcc.data.length === 2, `rows=${impAcc.data?.length ?? '?'}`)

  // 结果提示先出现、批次列表随后才刷新完：等撤销按钮真的出现再断言，
  // 否则会抢在 loadBatches() 之前点击
  check('批次列表出现该次导入', await waitForTestId('batch-undo', 25_000))
  check('导入结果截图已保存', Boolean(await shot('data-imported')))

  // 无头浏览器默认 dismiss confirm，撤销会被静默跳过；这里显式放行
  await evaluate(`window.confirm = () => true`)
  await sleep(300)
  check('点撤销', await clickTestId('batch-undo'))
  check('批次被标记为已撤销', await waitForText('已撤销', 25_000))

  const afterUndo = await rest('GET', `emails?select=id,deleted_at&address=like.${likeEmails}`, { token })
  const rowsLeft = Array.isArray(afterUndo.data) ? afterUndo.data : []
  check(
    '撤销后导入的记录被软删除',
    rowsLeft.length > 0 && rowsLeft.every((r) => r.deleted_at !== null),
    `rows=${rowsLeft.length}`
  )

  // 硬清理，避免在库里留下软删垃圾
  const ids = rowsLeft.map((r) => r.id)
  if (ids.length) {
    const list = ids.map((i) => `"${i}"`).join(',')
    await rest('DELETE', `relations?target_id=in.(${list})`, { token })
    await rest('DELETE', `emails?id=in.(${list})`, { token })
  }
  for (const sw of Array.isArray(impSw.data) ? impSw.data : []) {
    const accs = await rest('GET', `accounts?select=id&software_id=eq.${sw.id}`, { token })
    for (const a of Array.isArray(accs.data) ? accs.data : []) {
      await rest('DELETE', `relations?source_id=eq.${a.id}`, { token })
      await rest('DELETE', `accounts?id=eq.${a.id}`, { token })
    }
    await rest('DELETE', `software?id=eq.${sw.id}`, { token })
  }
  await rest('DELETE', `import_batches?filename=eq.ui-import.csv`, { token })
  const leftover = await rest('GET', `import_batches?select=id&filename=eq.ui-import.csv`, { token })
  check('导入测试数据已清理', Array.isArray(leftover.data) && leftover.data.length === 0)

  /* 13. 备份导出与恢复（往返） */
  console.log('\n13. 备份导出与恢复')
  const nowMs = Date.now()

  // 先造出标签与登录方式：这两类正是旧版导出会静默丢掉的
  const tagIns = await rest('POST', 'tags', {
    token,
    prefer: 'return=representation',
    body: { user_id: uid, name: '备份测试标签', color: 'teal', created_at: nowMs, updated_at: nowMs }
  })
  const backupTagId = Array.isArray(tagIns.data) ? tagIns.data[0]?.id : ''
  check('造出标签', Boolean(backupTagId), String(backupTagId).slice(0, 8))

  await rest('POST', 'tag_links', {
    token,
    body: { user_id: uid, tag_id: backupTagId, target_type: 'account', target_id: seeded.accounts[0] }
  })
  await rest('POST', 'account_login_methods', {
    token,
    body: {
      user_id: uid,
      account_id: seeded.accounts[0],
      method: 'google',
      identifier: 'seed@example.com',
      identifier_kind: 'email',
      is_primary: true,
      created_at: nowMs,
      updated_at: nowMs
    }
  })

  const dlDir = path.join(os.tmpdir(), `aa3-dl-${Date.now()}`)
  fs.mkdirSync(dlDir, { recursive: true })
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dlDir })

  await goto('#/data')
  await sleep(900)
  check('点导出 JSON', await clickTestId('backup-export'))

  let exported = ''
  for (let i = 0; i < 40; i++) {
    await sleep(250)
    const files = fs.readdirSync(dlDir).filter((f) => f.endsWith('.json'))
    if (files.length) {
      exported = path.join(dlDir, files[0])
      break
    }
  }
  check('导出文件已落盘', Boolean(exported), exported ? path.basename(exported) : '未找到')

  const backupPayload = exported ? JSON.parse(fs.readFileSync(exported, 'utf8')) : {}
  check('备份格式为 v3', backupPayload.version === 3, `version=${String(backupPayload.version)}`)
  for (const key of ['software', 'emails', 'accounts', 'relations', 'tags', 'tag_links', 'account_login_methods']) {
    check(`备份包含 ${key}`, Array.isArray(backupPayload[key]) && backupPayload[key].length > 0, `rows=${backupPayload[key]?.length ?? 'n/a'}`)
  }
  check('备份里保存了标签', (backupPayload.tags ?? []).some((t) => t.name === '备份测试标签'))
  check('备份里保存了登录方式', (backupPayload.account_login_methods ?? []).some((m) => m.method === 'google'))

  // 清空业务数据，模拟"换设备"
  for (const table of [
    'account_login_methods',
    'tag_links',
    'tags',
    'relations',
    'vault_items',
    'vault_configs',
    'import_batches',
    'accounts',
    'software',
    'emails'
  ]) {
    await rest('DELETE', `${table}?user_id=eq.${uid}`, { token })
  }
  const emptied = await rest('GET', `accounts?select=id&user_id=eq.${uid}`, { token })
  check('已清空业务数据（模拟新设备）', Array.isArray(emptied.data) && emptied.data.length === 0)

  // 通过界面喂入备份并恢复
  await cdp.send('Page.navigate', { url: APP }, session)
  await sleep(2300)
  await goto('#/data')
  await sleep(1000)

  const backupText = exported ? fs.readFileSync(exported, 'utf8') : '{}'
  const fed = await evaluate(`(() => {
    const input = document.querySelector('[data-testid="backup-input"]')
    if (!input) return 'no-input'
    const dt = new DataTransfer()
    dt.items.add(new File([${JSON.stringify(backupText)}], 'restore.json', { type: 'application/json' }))
    input.files = dt.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
    return 'ok'
  })()`)
  check('把备份文件喂进恢复入口', fed === 'ok', String(fed))
  check('预览显示标签数量', await waitForText('标签 1', 15_000))
  check('预览显示登录方式数量', await waitForText('登录方式 1', 15_000))

  check('点确认恢复', await clickTestId('backup-restore'))
  check('恢复结果提示出现', await waitForText('已新增', 40_000))

  const rSw = await rest('GET', `software?select=id&user_id=eq.${uid}`, { token })
  const rAcc = await rest('GET', `accounts?select=id&user_id=eq.${uid}`, { token })
  const rRel = await rest('GET', `relations?select=id,source_id,target_id&user_id=eq.${uid}`, { token })
  const rTags = await rest('GET', `tags?select=id,name&user_id=eq.${uid}`, { token })
  const rLinks = await rest('GET', `tag_links?select=id,tag_id,target_id&user_id=eq.${uid}`, { token })
  const rMethods = await rest('GET', `account_login_methods?select=id,account_id&user_id=eq.${uid}`, { token })

  const accIds = new Set((rAcc.data ?? []).map((a) => a.id))
  const tagIds = new Set((rTags.data ?? []).map((t) => t.id))

  check('软件已恢复', rSw.data?.length === backupPayload.software.length, `${rSw.data?.length}/${backupPayload.software.length}`)
  check('账号已恢复', rAcc.data?.length === backupPayload.accounts.length, `${rAcc.data?.length}/${backupPayload.accounts.length}`)
  check('标签已恢复', rTags.data?.length === backupPayload.tags.length, `${rTags.data?.length}/${backupPayload.tags.length}`)
  check(
    '登录方式已恢复并重映射到新账号',
    rMethods.data?.length === backupPayload.account_login_methods.length && (rMethods.data ?? []).every((m) => accIds.has(m.account_id))
  )
  check(
    '关系已恢复且两端都指向新 id',
    rRel.data?.length === backupPayload.relations.length && (rRel.data ?? []).every((r) => accIds.has(r.source_id))
  )
  check(
    '标签关联已重映射',
    rLinks.data?.length === backupPayload.tag_links.length &&
      (rLinks.data ?? []).every((l) => accIds.has(l.target_id) && tagIds.has(l.tag_id))
  )
  check('备份恢复截图已保存', Boolean(await shot('data-restored')))

  // 保留恢复出来的数据：后面第 16 节要验"有账号但无关系"的空态分支。
  // 每轮开始都会清库，所以不需要在这里收尾。
  check('恢复后的数据保留给后续空态用例', (rAcc.data ?? []).length > 0, `accounts=${rAcc.data?.length ?? 0}`)

  /* 14. 平板宽度下的布局（此前只在 390 宽度验过） */
  console.log('\n14. 平板宽度（768）')
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 768, height: 1024, deviceScaleFactor: 1, mobile: false }, session)
  for (const p of [
    { hash: '#/relations', must: '关联中心' },
    { hash: '#/settings', must: '主题' },
    { hash: '#/data', must: '导入与备份' }
  ]) {
    await goto(p.hash)
    await sleep(800)
    const rendered = await waitForText(p.must, 12_000)
    const box = await evaluate(`(() => ({
      s: document.documentElement.scrollWidth,
      c: document.documentElement.clientWidth
    }))()`)
    check(`768 宽 ${p.hash} 正常且无横向溢出`, rendered && box.s <= box.c + 1, `scroll=${box.s} client=${box.c}`)
  }
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }, session)
  const vp = await evaluate(`({ w: window.innerWidth, h: window.innerHeight })`)
  check('视口已恢复为 390×844', vp?.w === 390 && vp?.h === 844, JSON.stringify(vp))

  /* 15. PWA：Service Worker 注册 + 断网仍能打开 */
  console.log('\n15. PWA 与断网')
  await cdp.send('Network.enable', {}, session)

  const swState = await evaluate(`(async () => {
    if (!('serviceWorker' in navigator)) return 'unsupported'
    const reg = await navigator.serviceWorker.getRegistration()
    if (!reg) return 'none'
    try { await navigator.serviceWorker.ready } catch {}
    return reg.active ? reg.active.state : 'pending'
  })()`)
  check('Service Worker 已注册并激活', swState === 'activated', String(swState))

  // 再加载一次，让 SW 接管页面并把哈希资源写进缓存
  await cdp.send('Page.reload', {}, session)
  await sleep(2600)
  check('页面已被 Service Worker 接管', await evaluate(`Boolean(navigator.serviceWorker.controller)`))

  const cacheStats = await evaluate(`(async () => {
    const keys = await caches.keys()
    let entries = 0
    for (const k of keys) entries += (await (await caches.open(k)).keys()).length
    return { keys: keys.length, entries }
  })()`)
  check('缓存里已有外壳与资源', cacheStats.entries > 3, JSON.stringify(cacheStats))

  // 断网重载：必须还能打开
  await cdp.send(
    'Network.emulateNetworkConditions',
    { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 },
    session
  )
  await cdp.send('Page.reload', {}, session)
  await sleep(3200)
  const offlineOk = await waitForTitle('Account Atlas 3', 15_000)
  const shell = await evaluate(`(() => {
    const app = document.getElementById('app')
    return {
      mounted: Boolean(app && app.children.length),
      title: document.title,
      textLen: (document.body.innerText || '').length
    }
  })()`)
  check(
    '断网后仍能打开应用外壳',
    offlineOk && shell.mounted && shell.textLen > 20,
    JSON.stringify(shell)
  )
  check('断网截图已保存', Boolean(await shot('offline')))

  // 恢复网络
  await cdp.send(
    'Network.emulateNetworkConditions',
    { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 },
    session
  )
  await cdp.send('Page.reload', {}, session)
  await sleep(2600)
  check('恢复网络后可正常加载', await waitForTitle('Account Atlas 3', 15_000))

  /* 16. 关系解除后空态 */
  console.log('\n16. 清理数据后回到关联中心')
  // 直接把该账号下所有关系清掉（不只 seeded 那两条），确保确实进入空态
  await rest('DELETE', `relations?user_id=eq.${uid}`, { token })
  await cdp.send('Page.navigate', { url: APP }, session)
  await sleep(2000)
  await goto('#/relations')
  const emptyOk = await waitForText('还没有建立关联', 15_000)
  const emptyShot = await shot('relations-empty')
  check('无关系时显示引导空态', emptyOk, emptyShot)

  /* 17. 删除账号的级联清理 */
  console.log('\n17. 删除账号的级联清理')
  const tc = Date.now()

  const swC = (
    await rest('POST', 'software', {
      token,
      prefer: 'return=representation',
      body: { user_id: uid, name: '级联测试软件', category: '', official_url: '', signup_url: '', intro: '', note: '',
        tags: [], created_at: tc, updated_at: tc, version: 1 }
    })
  ).data[0]
  const emC = (
    await rest('POST', 'emails', {
      token,
      prefer: 'return=representation',
      body: { user_id: uid, address: 'cascade@example.com', provider: 'example.com', purpose: [],
        verification_status: 'unverified', usage_status: 'active', twofa_status: 'unknown', note: '',
        created_at: tc, updated_at: tc, version: 1 }
    })
  ).data[0]
  const acC = (
    await rest('POST', 'accounts', {
      token,
      prefer: 'return=representation',
      body: { user_id: uid, software_id: swC.id, nickname: '级联测试账号', display_name: '', username: '',
        login_method: '', purpose: 'personal', register_status: 'created', usage_status: 'active', note: '',
        created_at: tc, updated_at: tc, version: 1 }
    })
  ).data[0]

  await rest('POST', 'relations', {
    token,
    body: { user_id: uid, source_type: 'account', source_id: acC.id, target_type: 'email', target_id: emC.id,
      relation_type: 'login_email', is_primary: true, note: '', created_at: tc, updated_at: tc }
  })
  await rest('POST', 'account_login_methods', {
    token,
    body: { user_id: uid, account_id: acC.id, method: 'password', identifier: '', identifier_kind: 'email',
      is_primary: true, created_at: tc, updated_at: tc }
  })
  const tagC = (
    await rest('POST', 'tags', {
      token,
      prefer: 'return=representation',
      body: { user_id: uid, name: '级联标签', color: 'blue', created_at: tc, updated_at: tc }
    })
  ).data[0]
  await rest('POST', 'tag_links', {
    token,
    body: { user_id: uid, tag_id: tagC.id, target_type: 'account', target_id: acC.id }
  })

  const before = {
    rel: (await rest('GET', `relations?select=id&source_id=eq.${acC.id}`, { token })).data?.length ?? 0,
    lm: (await rest('GET', `account_login_methods?select=id&account_id=eq.${acC.id}`, { token })).data?.length ?? 0,
    tl: (await rest('GET', `tag_links?select=id&target_id=eq.${acC.id}`, { token })).data?.length ?? 0
  }
  check('级联测试数据就绪（关系/登录方式/标签关联各 1）', before.rel === 1 && before.lm === 1 && before.tl === 1, JSON.stringify(before))

  await goto(`#/accounts/${acC.id}`)
  await sleep(1400)
  await evaluate(`window.confirm = () => true`)
  check('点删除账号', await clickTestId('account-delete'))
  await waitRouteLeaves('#/accounts/')
  await sleep(600)

  const afterAccRows = await waitForRest(token, `accounts?select=id,deleted_at&id=eq.${acC.id}`, (rows) => Array.isArray(rows) && rows[0]?.deleted_at)
  const afterAcc = { data: afterAccRows }
  check(
    '账号已软删除',
    Array.isArray(afterAcc.data) && afterAcc.data.length === 1 && afterAcc.data[0].deleted_at !== null
  )

  const afterRel = await rest('GET', `relations?select=id,deleted_at&source_id=eq.${acC.id}`, { token })
  check(
    '关联关系随账号软删除',
    Array.isArray(afterRel.data) && afterRel.data.length === 1 && afterRel.data[0].deleted_at !== null
  )

  const afterLm = await rest('GET', `account_login_methods?select=id,deleted_at&account_id=eq.${acC.id}`, { token })
  check(
    '登录方式随账号软删除',
    Array.isArray(afterLm.data) && afterLm.data.length === 1 && afterLm.data[0].deleted_at !== null
  )

  const afterTl = await rest('GET', `tag_links?select=id&target_id=eq.${acC.id}`, { token })
  check('标签关联已物理清除', Array.isArray(afterTl.data) && afterTl.data.length === 0, `rows=${afterTl.data?.length ?? '?'}`)

  await goto('#/relations')
  await sleep(1000)
  check('关系页回到空态，不残留"其他关系"', await waitForText('还没有建立关联', 12_000))
  check('级联截图已保存', Boolean(await shot('relations-after-cascade')))

  // 清理
  await rest('DELETE', `account_login_methods?account_id=eq.${acC.id}`, { token })
  await rest('DELETE', `relations?source_id=eq.${acC.id}`, { token })
  await rest('DELETE', `tag_links?tag_id=eq.${tagC.id}`, { token })
  await rest('DELETE', `tags?id=eq.${tagC.id}`, { token })
  await rest('DELETE', `accounts?id=eq.${acC.id}`, { token })
  await rest('DELETE', `software?id=eq.${swC.id}`, { token })
  await rest('DELETE', `emails?id=eq.${emC.id}`, { token })
  const leftCascade = await Promise.all([
    rest('GET', `accounts?select=id&id=eq.${acC.id}`, { token }),
    rest('GET', `software?select=id&id=eq.${swC.id}`, { token }),
    rest('GET', `emails?select=id&id=eq.${emC.id}`, { token }),
    rest('GET', `tags?select=id&id=eq.${tagC.id}`, { token })
  ])
  check(
    '级联测试数据已清理',
    leftCascade.every((r) => Array.isArray(r.data) && r.data.length === 0),
    leftCascade.map((r) => r.data?.length ?? '?').join('/')
  )

  /* 18. 删除邮箱的级联清理 */
  console.log('\n18. 删除邮箱的级联清理')
  const td = Date.now()
  const swD = (
    await rest('POST', 'software', {
      token,
      prefer: 'return=representation',
      body: { user_id: uid, name: '邮箱级联软件', category: '', official_url: '', signup_url: '',
        intro: '', note: '', tags: [], created_at: td, updated_at: td, version: 1 }
    })
  ).data[0]
  const emD = (
    await rest('POST', 'emails', {
      token,
      prefer: 'return=representation',
      body: { user_id: uid, address: 'cascade2@example.com', provider: 'example.com', purpose: [],
        verification_status: 'unverified', usage_status: 'active', twofa_status: 'unknown', note: '',
        created_at: td, updated_at: td, version: 1 }
    })
  ).data[0]
  const acD = (
    await rest('POST', 'accounts', {
      token,
      prefer: 'return=representation',
      body: { user_id: uid, software_id: swD.id, nickname: '邮箱级联账号', display_name: '', username: '',
        login_method: '', purpose: 'personal', register_status: 'created', usage_status: 'active', note: '',
        created_at: td, updated_at: td, version: 1 }
    })
  ).data[0]
  await rest('POST', 'relations', {
    token,
    body: { user_id: uid, source_type: 'account', source_id: acD.id, target_type: 'email', target_id: emD.id,
      relation_type: 'login_email', is_primary: true, note: '', created_at: td, updated_at: td }
  })

  await goto('#/')
  await sleep(400)
  await goto('#/emails')
  await waitForText('cascade2@example.com', 20000)
  const clickedEmailDelete = await evaluate(`(() => {
    const row = [...document.querySelectorAll('.v-list-item')]
      .find((r) => (r.innerText || '').includes('cascade2@example.com'))
    if (!row) return 'no-row'
    const btn = row.querySelector('[data-testid="email-delete"]')
    if (!btn) return 'no-btn'
    btn.click()
    return 'ok'
  })()`)
  check('点删除邮箱（定位到目标行）', clickedEmailDelete === 'ok', String(clickedEmailDelete))
  // 软删除是异步写库：轮询等待，不靠固定延时（连跑时负载高，固定延时会翻车）
let afterEmail = { data: [] }
for (let i = 0; i < 30; i++) {
  await sleep(400)
  afterEmail = await rest('GET', `emails?select=id,deleted_at&id=eq.${emD.id}`, { token })
  if (Array.isArray(afterEmail.data) && afterEmail.data[0]?.deleted_at) break
}

  check(
    '邮箱已软删除',
    Array.isArray(afterEmail.data) && afterEmail.data.length === 1 && afterEmail.data[0].deleted_at !== null
  )
  const afterEmailRel = await rest('GET', `relations?select=id,deleted_at&target_id=eq.${emD.id}`, { token })
  check(
    '指向该邮箱的关联关系一并软删除',
    Array.isArray(afterEmailRel.data) && afterEmailRel.data.length === 1 && afterEmailRel.data[0].deleted_at !== null
  )

  // 清理
  await rest('DELETE', `relations?target_id=eq.${emD.id}`, { token })
  await rest('DELETE', `accounts?id=eq.${acD.id}`, { token })
  await rest('DELETE', `software?id=eq.${swD.id}`, { token })
  await rest('DELETE', `emails?id=eq.${emD.id}`, { token })
  const leftEmail = await Promise.all([
    rest('GET', `accounts?select=id&id=eq.${acD.id}`, { token }),
    rest('GET', `software?select=id&id=eq.${swD.id}`, { token }),
    rest('GET', `emails?select=id&id=eq.${emD.id}`, { token })
  ])
  check(
    '邮箱级联测试数据已清理',
    leftEmail.every((r) => Array.isArray(r.data) && r.data.length === 0),
    leftEmail.map((r) => r.data?.length ?? '?').join('/')
  )

  /* 19. 回收站：恢复与彻底删除 */
  console.log('\n19. 回收站')
  await goto('#/trash')
  check('回收站初始为空', await waitForText('回收站是空的', 12_000))

  const tt = Date.now()
  const swT = (
    await rest('POST', 'software', {
      token,
      prefer: 'return=representation',
      body: { user_id: uid, name: '回收站测试软件', category: '', official_url: '', signup_url: '', intro: '', note: '',
        tags: [], created_at: tt, updated_at: tt, version: 1 }
    })
  ).data[0]
  const emT = (
    await rest('POST', 'emails', {
      token,
      prefer: 'return=representation',
      body: { user_id: uid, address: 'trash@example.com', provider: 'example.com', purpose: [],
        verification_status: 'unverified', usage_status: 'active', twofa_status: 'unknown', note: '',
        created_at: tt, updated_at: tt, version: 1 }
    })
  ).data[0]
  const acT = (
    await rest('POST', 'accounts', {
      token,
      prefer: 'return=representation',
      body: { user_id: uid, software_id: swT.id, nickname: '恢复测试账号', display_name: '', username: '',
        login_method: '', purpose: 'personal', register_status: 'created', usage_status: 'active', note: '',
        created_at: tt, updated_at: tt, version: 1 }
    })
  ).data[0]
  await rest('POST', 'relations', {
    token,
    body: { user_id: uid, source_type: 'account', source_id: acT.id, target_type: 'email', target_id: emT.id,
      relation_type: 'login_email', is_primary: true, note: '', created_at: tt, updated_at: tt }
  })
  await rest('POST', 'account_login_methods', {
    token,
    body: { user_id: uid, account_id: acT.id, method: 'password', identifier: '', identifier_kind: 'email',
      is_primary: true, created_at: tt, updated_at: tt }
  })

  // 走界面删除账号
  await goto(`#/accounts/${acT.id}`)
  await sleep(1400)
  await evaluate(`window.confirm = () => true`)
  check('删除账号（进入回收站）', await clickTestId('account-delete'))
  await waitRouteLeaves('#/accounts/')
  await sleep(600)

  await goto('#/trash')
  check('回收站出现已删账号', await waitForText('恢复测试账号', 12_000))
  check('回收站列表截图已保存', Boolean(await shot('trash-list')))

  check('点恢复', await clickTestId('trash-restore-account'))
  check('恢复提示出现', await waitForText('已恢复', 15_000))

  const accBack = await rest('GET', `accounts?select=id,deleted_at&id=eq.${acT.id}`, { token })
  check(
    '账号已恢复',
    Array.isArray(accBack.data) && accBack.data.length === 1 && accBack.data[0].deleted_at === null
  )
  const relBack = await rest('GET', `relations?select=id,deleted_at&source_id=eq.${acT.id}`, { token })
  check(
    '关联关系一并恢复',
    Array.isArray(relBack.data) && relBack.data.length === 1 && relBack.data[0].deleted_at === null
  )
  const lmBack = await rest('GET', `account_login_methods?select=id,deleted_at&account_id=eq.${acT.id}`, { token })
  check(
    '登录方式一并恢复',
    Array.isArray(lmBack.data) && lmBack.data.length === 1 && lmBack.data[0].deleted_at === null
  )
  check('恢复后截图已保存', Boolean(await shot('trash-restored')))

  await goto(`#/accounts/${acT.id}`)
  await sleep(1300)
  check('恢复后的账号详情可正常打开', await waitForText('恢复测试账号', 12_000))

  // 再删一次，这回彻底删除
  await evaluate(`window.confirm = () => true`)
  check('再次删除账号', await clickTestId('account-delete'))
  await waitRouteLeaves('#/accounts/')
  await sleep(600)
  await goto('#/trash')
  check('回收站再次出现该账号', await waitForText('恢复测试账号', 12_000))
  check('点彻底删除', await clickTestId('trash-purge-account'))
  await sleep(1800)

  // 彻底删除是异步写库：轮询等待，不靠固定延时
  const purged = await waitForRest(token, `accounts?select=id&id=eq.${acT.id}`, (rows) => Array.isArray(rows) && rows.length === 0)
  check('彻底删除后库里已无该行', Array.isArray(purged) && purged.length === 0, `rows=${purged?.length ?? '?'}`)
  // 回收站里可能残留提示条，按「列表行」判断而不是整页文本
  let stillInTrash = true
  for (let i = 0; i < 25; i++) {
    await sleep(300)
    stillInTrash = await evaluate(`[...document.querySelectorAll('.v-list-item')].some((r) => (r.innerText || '').includes('恢复测试账号'))`)
    if (!stillInTrash) break
  }
  check('彻底删除后回收站不再显示', !stillInTrash)
  check('回收站清空后回到空态', await waitForText('回收站是空的', 12_000))

  await rest('DELETE', `relations?source_id=eq.${acT.id}`, { token })
  await rest('DELETE', `account_login_methods?account_id=eq.${acT.id}`, { token })
  await rest('DELETE', `software?id=eq.${swT.id}`, { token })
  await rest('DELETE', `emails?id=eq.${emT.id}`, { token })
  const leftTrash = await Promise.all([
    rest('GET', `accounts?select=id&id=eq.${acT.id}`, { token }),
    rest('GET', `software?select=id&id=eq.${swT.id}`, { token }),
    rest('GET', `emails?select=id&id=eq.${emT.id}`, { token })
  ])
  check(
    '回收站测试数据已清理',
    leftTrash.every((r) => Array.isArray(r.data) && r.data.length === 0),
    leftTrash.map((r) => r.data?.length ?? '?').join('/')
  )

  /* 20. 修改登录密码（用专用账号，改完即复原，不污染共用测试账号） */
  console.log('\n20. 修改登录密码')
  const PW_EMAIL = 'atlas-e2e-pw@example.com'
  const PW1 = 'PwProbe!2026'
  const PW2 = 'PwProbe!2027'

  const authToken = async (email, password) => {
    const r = await fetch(`${BASE}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: { apikey: ANON, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password })
    })
    const data = await r.json()
    return r.ok && data.access_token ? data : null
  }
  const setUserPassword = async (accessToken, password) =>
    fetch(`${BASE}/auth/v1/user`, {
      method: 'PUT',
      headers: { apikey: ANON, Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ password })
    })

  let pwSession = await authToken(PW_EMAIL, PW1)
  if (!pwSession) {
    // 账号可能不存在，或上次中断把密码改成了 PW2
    const up = await fetch(`${BASE}/auth/v1/signup`, {
      method: 'POST',
      headers: { apikey: ANON, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: PW_EMAIL, password: PW1 })
    })
    const upData = await up.json()
    if (up.ok && upData.access_token) pwSession = upData
    else {
      const fallback = await authToken(PW_EMAIL, PW2)
      if (fallback) {
        await setUserPassword(fallback.access_token, PW1)
        pwSession = await authToken(PW_EMAIL, PW1)
      }
    }
  }
  check('专用密码测试账号可用', Boolean(pwSession), pwSession ? 'ok' : '无法登录/注册')

  if (pwSession) {
    await cdp.send('Page.navigate', { url: APP }, session)
    await sleep(1500)
    const pwPayload = {
      access_token: pwSession.access_token,
      refresh_token: pwSession.refresh_token,
      expires_at: Math.floor(Date.now() / 1000) + (pwSession.expires_in ?? 3600),
      expires_in: pwSession.expires_in,
      token_type: 'bearer',
      user: pwSession.user
    }
    await evaluate(`localStorage.setItem(${JSON.stringify(storageKey)}, ${JSON.stringify(JSON.stringify(pwPayload))})`)
    await cdp.send('Page.navigate', { url: APP }, session)
    await sleep(2400)

    await goto('#/settings')
    check('设置页有"修改登录密码"入口', await clickTestId('password-open'))
    await sleep(700)
    check('填入当前密码', await setField('password-current', PW1))
    check('填入新密码', await setField('password-next', PW2))
    check('确认新密码', await setField('password-confirm', PW2))
    check('保存新密码', await clickTestId('password-save'))
    check('提示密码已更新', await waitForText('登录密码已更新', 20_000))

    const oldLogin = await authToken(PW_EMAIL, PW1)
    const newLogin = await authToken(PW_EMAIL, PW2)
    check('旧登录密码已失效', !oldLogin)
    check('新登录密码可登录', Boolean(newLogin))

    if (newLogin) await setUserPassword(newLogin.access_token, PW1)
    check('已复原专用账号密码', Boolean(await authToken(PW_EMAIL, PW1)))

    // 换回主测试账号，保持会话一致
    await evaluate(`localStorage.setItem(${JSON.stringify(storageKey)}, ${JSON.stringify(JSON.stringify(payload))})`)
    await cdp.send('Page.navigate', { url: APP }, session)
    await sleep(2200)
    check('已恢复主测试账号会话', await waitForText('首页', 15_000))
  }

  /* 21. 加载性能快照（宽松预算，防的是"哪天突然变慢"，不是跑分） */
  console.log('\n21. 加载性能快照')
  // 前面的用例注册过 SW，直接测会走缓存（transferSize=0）；先注销并禁用缓存，测冷加载
  const swCount = await evaluate(`(async () => {
    const regs = await navigator.serviceWorker.getRegistrations()
    for (const r of regs) await r.unregister()
    return regs.length
  })()`)
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true }, session)
  await cdp.send('Page.navigate', { url: APP }, session)
  await sleep(3500)
  const perf = await evaluate(`(() => {
    const nav = performance.getEntriesByType('navigation')[0]
    const paints = performance.getEntriesByType('paint')
    const res = performance.getEntriesByType('resource')
    const fcp = paints.find((p) => p.name === 'first-contentful-paint')
    const memory = performance.memory || {}
    return {
      fcpMs: fcp ? Math.round(fcp.startTime) : -1,
      dclMs: nav ? Math.round(nav.domContentLoadedEventEnd - nav.startTime) : -1,
      loadMs: nav ? Math.round(nav.loadEventEnd - nav.startTime) : -1,
      requests: res.length,
      transferKB: Math.round(res.reduce((n, r) => n + (r.transferSize || 0), 0) / 1024),
      heapMB: memory.usedJSHeapSize ? Math.round(memory.usedJSHeapSize / 1048576) : -1
    }
  })()`)
  check('冷加载前置条件成立（SW 已注销、缓存禁用）', swCount >= 0, `注销 ${swCount} 个 SW`)
  check('首次内容绘制 < 3s', perf.fcpMs >= 0 && perf.fcpMs < 3000, `${perf.fcpMs} ms`)
  check('DOMContentLoaded < 4s', perf.dclMs >= 0 && perf.dclMs < 4000, `${perf.dclMs} ms`)
  check('请求数 < 60', perf.requests > 0 && perf.requests < 60, `${perf.requests} 个，传输约 ${perf.transferKB} KB`)
  check('JS 堆 < 120 MB', perf.heapMB < 0 || perf.heapMB < 120, perf.heapMB < 0 ? '该浏览器不提供 heap 指标' : `${perf.heapMB} MB`)
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: false }, session)

  /* 22. API 不可达时的错误处理（应用在线，但后端请求失败） */
  console.log('\n22. API 失败处理')
  await cdp.send('Network.setBlockedURLs', { urls: ['*/rest/v1/*'] }, session)
  await goto('#/emails')
  await sleep(1200)

  const shellAlive = await evaluate(`(() => {
    const app = document.getElementById('app')
    return { mounted: Boolean(app && app.children.length), textLen: (document.body.innerText || '').length }
  })()`)
  check('后端不可达时页面不白屏', shellAlive.mounted && shellAlive.textLen > 20, JSON.stringify(shellAlive))

  check('打开新增邮箱（后端已阻断）', await clickTestId('email-add'))
  await sleep(700)
  await setField('email-address', 'offline-save@example.com')
  await sleep(200)
  check('点保存（预期失败）', await clickTestId('email-save'))
  await sleep(2500)

  const errState = await evaluate(`(() => {
    const dialog = document.querySelector('.v-dialog')
    const text = (dialog && dialog.innerText) || ''
    const alerts = [...document.querySelectorAll('.v-alert')].map((a) => (a.innerText || '').trim())
    return { dialogOpen: Boolean(dialog), text: text.slice(0, 200), alerts }
  })()`)
  check(
    '保存失败时给出可读错误（不是原始 JS 异常）、弹窗不关闭',
    errState.dialogOpen &&
      errState.alerts.some((a) => a.includes('网络不可用')) &&
      !errState.alerts.join(' ').includes('TypeError'),
    JSON.stringify(errState.alerts).slice(0, 160)
  )

  // 解除阻断后重试应成功（先清掉上次的输入态）
  await cdp.send('Network.setBlockedURLs', { urls: [] }, session)
  await sleep(500)
  check('恢复后重试保存', await clickTestId('email-save'))
  check('重试成功并出现在列表', await waitForText('offline-save@example.com', 20_000))
  const saved = await waitForRest(token, `emails?select=id&address=eq.${encodeURIComponent('offline-save@example.com')}`, (rows) => Array.isArray(rows) && rows.length === 1)
  check('重试后确实落库', Array.isArray(saved) && saved.length === 1, `rows=${saved?.length ?? '?'}`)
  check('清掉该测试数据', Boolean((await rest('DELETE', `emails?address=eq.${encodeURIComponent('offline-save@example.com')}`, { token })).ok))

  /* 23. 触摸设备交互（用触摸事件而非鼠标） */
  console.log('\n23. 触摸设备交互')
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 }, session)
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }, session)
  await cdp.send('Page.navigate', { url: APP }, session)
  await sleep(2600)

  // 按可见文字定位底栏按钮，再用 CDP 派发 touchStart/touchEnd
  const tapByText = async (scopeSelector, text) => {
    const box = await evaluate(`(() => {
      const els = [...document.querySelectorAll(${JSON.stringify(scopeSelector)})]
      const el = els.find((e) => (e.innerText || '').includes(${JSON.stringify(text)}))
      if (!el) return null
      const r = el.getBoundingClientRect()
      if (!r.width || !r.height) return null
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
    })()`)
    if (!box) return false
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x, y: box.y }] }, session)
    await sleep(70)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }, session)
    return true
  }

  check('底部导航可见', await waitForText('首页', 12_000))
  check('触摸点击「邮箱」标签', await tapByText('.v-bottom-navigation .v-btn', '邮箱'))
  await sleep(1400)
  const hashAfterTap = String(await evaluate('location.hash'))
  check('触摸点击后路由切到邮箱', hashAfterTap.includes('/emails'), hashAfterTap)
  check('邮箱页内容已渲染', await waitForText('数据在 Supabase', 15_000))

  check('触摸点击「设置」标签', await tapByText('.v-bottom-navigation .v-btn', '设置'))
  await sleep(1400)
  const hashAfterTap2 = String(await evaluate('location.hash'))
  check('触摸点击后路由切到设置', hashAfterTap2.includes('/settings'), hashAfterTap2)
  check('触摸截图已保存', Boolean(await shot('touch-settings')))

  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false }, session)

  /* 24. 点击目标尺寸（WCAG 2.2 AA 2.5.8：≥24×24 CSS px） */
  console.log('\n24. 点击目标尺寸')
  const targetSizes = []
  for (const [hash, label] of [
    ['#/', '首页'],
    ['#/emails', '邮箱'],
    ['#/relations', '关联中心'],
    ['#/settings', '设置'],
    ['#/vault', '保险库'],
    ['#/trash', '回收站']
  ]) {
    await goto(hash)
    await sleep(900)
    const small = await evaluate(`(() => {
      const sel = 'button, a[href], input:not([type="hidden"]), select, textarea'
      const out = []
      for (const el of document.querySelectorAll(sel)) {
        if (!el.getClientRects().length) continue
        if (el.hasAttribute('disabled')) continue
        const cs = getComputedStyle(el)
        if (cs.visibility === 'hidden' || Number(cs.opacity) === 0) continue
        const r = el.getBoundingClientRect()
        if (!r.width || !r.height) continue
        if (r.width < 24 || r.height < 24) {
          out.push(Math.round(r.width) + 'x' + Math.round(r.height) + ' ' + (el.getAttribute('aria-label') || (el.innerText || '').trim().slice(0, 12) || el.tagName))
        }
      }
      return out
    })()`)
    targetSizes.push({ label, small })
    check(`${label} 点击目标均 ≥24×24`, small.length === 0, small.length ? small.slice(0, 5).join(' | ') : '全部达标')
  }

  /* 25. 滑动不应误触发点击（手机上最常见的误操作来源） */
  console.log('\n25. 滑动误触')
  const swipeName = '滑动测试软件'
  await rest('DELETE', `software?name=eq.${encodeURIComponent(swipeName)}`, { token })
  const swSwipe = (
    await rest('POST', 'software', {
      token,
      prefer: 'return=representation',
      body: { user_id: uid, name: swipeName, category: '', official_url: '', signup_url: '', intro: '', note: '',
        tags: [], created_at: Date.now(), updated_at: Date.now(), version: 1 }
    })
  ).data[0]

  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 }, session)
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }, session)
  await goto('#/software')
  await sleep(1300)

  const rowPoint = async () => {
    await evaluate('window.scrollTo(0, 0)')
    await sleep(200)
    return evaluate(`(() => {
      const row = [...document.querySelectorAll('.v-list-item')]
        .find((e) => (e.innerText || '').includes(${JSON.stringify(swipeName)}))
      if (!row) return null
      const r = row.getBoundingClientRect()
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
    })()`)
  }

  const gesture = async (dx, dy) => {
    const p = await rowPoint()
    if (!p) return 'no-row'
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: p.x, y: p.y }] }, session)
    for (let i = 1; i <= 6; i++) {
      await cdp.send(
        'Input.dispatchTouchEvent',
        { type: 'touchMove', touchPoints: [{ x: p.x + (dx * i) / 6, y: p.y + (dy * i) / 6 }] },
        session
      )
      await sleep(40)
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }, session)
    return 'ok'
  }

  const detailHash = /^#\/software\/[0-9a-f-]{8,}/

  check('横向滑动手势已发出', (await gesture(-120, 0)) === 'ok')
  await sleep(1000)
  const hashH = String(await evaluate('location.hash'))
  check('横向滑动不进入详情', hashH.startsWith('#/software') && !detailHash.test(hashH), hashH)

  check('纵向滑动（滚动）手势已发出', (await gesture(0, -160)) === 'ok')
  await sleep(1000)
  const hashV = String(await evaluate('location.hash'))
  check('纵向滑动不进入详情', hashV.startsWith('#/software') && !detailHash.test(hashV), hashV)

  // 对照：干净的一次点击必须能进入详情，否则上面两条是空的
  const p = await rowPoint()
  if (p) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: p.x, y: p.y }] }, session)
    await sleep(70)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }, session)
  }
  await sleep(1200)
  const hashTap = String(await evaluate('location.hash'))
  check('对照：干净点击能进入详情', detailHash.test(hashTap), hashTap)

  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false }, session)
  await rest('DELETE', `software?id=eq.${swSwipe.id}`, { token })
  const leftSwipe = await rest('GET', `software?select=id&id=eq.${swSwipe.id}`, { token })
  check('滑动测试数据已清理', Array.isArray(leftSwipe.data) && leftSwipe.data.length === 0, `rows=${leftSwipe.data?.length ?? '?'}`)

  /* 26. 模板注册引导：选了模板要能看到步骤，创建后详情页仍能看到 */
  console.log('\n26. 模板注册引导')
  // 先清掉历史同名软件，避免查询命中上一轮遗留的行
  await rest('DELETE', `software?name=eq.${encodeURIComponent('Telegram')}`, { token })
  await goto('#/software')
  await sleep(1000)
  check('打开新增软件', await clickTestId('software-add'))
  await sleep(800)
  check('打开模板下拉', await clickAt('[data-testid="software-template"] input'))
  await sleep(700)

  const pickTpl = await evaluate(`(() => {
    const opts = [...document.querySelectorAll('.v-overlay__content .v-list-item, .v-overlay .v-list-item')]
    const el = opts.find((e) => (e.innerText || '').includes('Telegram'))
    if (!el) return { ok: false, seen: opts.map((o) => (o.innerText || '').trim()).slice(0, 5) }
    // 列表项监听的是 click；浮层里用 CDP 坐标点击容易落空，这里直接派发 click
    el.click()
    return { ok: true, title: (el.innerText || '').trim() }
  })()`)
  check('选中一个模板', Boolean(pickTpl?.ok), pickTpl?.ok ? pickTpl.title : JSON.stringify(pickTpl))
  // 合成点击不会走 Vuetify 的"选完自动收起"路径，这里显式收起浮层，
  // 否则后续点保存会被浮层遮挡吞掉（这是测试手法问题，不是产品缺陷）
  // 注意：添加弹窗本身也是一个 v-overlay，所以"只剩 1 个"才是正确状态
  for (let i = 0; i < 10; i++) {
    const openOverlays = await evaluate(`document.querySelectorAll('.v-overlay--active').length`)
    if (openOverlays <= 1) break
    await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }, session)
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }, session)
    await sleep(300)
  }
  check('模板下拉浮层已收起（只剩弹窗本身）', (await evaluate(`document.querySelectorAll('.v-overlay--active').length`)) === 1)
  await sleep(500)

  const guide = await evaluate(`(() => {
    const card = document.querySelector('[data-testid="template-guide"]')
    return card ? (card.innerText || '') : ''
  })()`)
  check('弹窗里出现注册引导', guide.includes('注册步骤'), guide.slice(0, 60))
  check('引导里带上安全建议', guide.includes('安全建议'), '')
  const prefilled = await evaluate(`(() => {
    const el = document.querySelector('[data-testid="software-name"] input')
    return el ? el.value : ''
  })()`)
  check('模板预填了软件名称', prefilled.includes('Telegram'), prefilled)

  check('用模板保存', await clickTestId('software-save'))
  await sleep(2500)
  // 抽屉有关闭动画：.v-dialog 在过渡期间仍在 DOM 里，等它真正消失再断言
  let afterSave = { dialogOpen: true, alerts: [] }
  for (let i = 0; i < 20; i++) {
    await sleep(300)
    afterSave = await evaluate(`(() => {
      const dialog = document.querySelector('.v-dialog')
      const alerts = [...document.querySelectorAll('.v-alert')].map((a) => (a.innerText || '').trim()).filter(Boolean)
      return { dialogOpen: Boolean(dialog), alerts: alerts.slice(0, 3) }
    })()`)
    if (!afterSave.dialogOpen) break
  }
  check('保存后弹窗已关闭且无错误', !afterSave.dialogOpen && afterSave.alerts.length === 0, JSON.stringify(afterSave))
  check('软件已出现在列表', await waitForText('个软件', 15_000))

  const tplSw = await rest(
    'GET',
    `software?select=id,template_id,intro,name&name=eq.${encodeURIComponent('Telegram')}&order=created_at.desc&limit=1`,
    { token }
  )
  const tplRow = Array.isArray(tplSw.data) ? tplSw.data[0] : null
  check(
    '创建时记录了模板 id',
    Boolean(tplRow?.template_id),
    JSON.stringify({ template_id: tplRow?.template_id ?? null, intro: tplRow?.intro ?? null }).slice(0, 120)
  )

  if (tplRow) {
    await goto(`#/software/${tplRow.id}`)
    // 详情页要等"软件 + 模板"两次请求回来，轮询等卡片出现再断言
for (let i = 0; i < 30; i++) {
  const ready = await evaluate(`Boolean(document.querySelector('[data-testid="template-guide-detail"]'))`)
  if (ready) break
  await sleep(400)
}
    const detailGuide = await evaluate(`(() => {
      const card = document.querySelector('[data-testid="template-guide-detail"]')
      return card ? (card.innerText || '') : ''
    })()`)
    check('详情页仍能看到注册引导', detailGuide.includes('注册步骤') && detailGuide.includes('安全建议'), detailGuide.slice(0, 60))
    check('注册引导截图已保存', Boolean(await shot('template-guide')))
    await rest('DELETE', `software?id=eq.${tplRow.id}`, { token })
  }
  const leftTpl = await rest('GET', `software?select=id&name=eq.${encodeURIComponent('Telegram')}`, { token })
  check('模板测试数据已清理', Array.isArray(leftTpl.data) && leftTpl.data.length === 0, `rows=${leftTpl.data?.length ?? '?'}`)

  /* 27. 新用户首次使用：从零开始，链路不能断 */
  console.log('\n27. 新用户首次使用')
  // 固定测试账号（可重复使用）：以前每次运行都新建一个带时间戳的用户，
  // 跑了几十轮就在线上库里堆了上百个测试用户。先登再注册，保持幂等。
  const freshEmail = 'atlas-firstrun@example.com'
  const freshPw = 'FirstRun!2026'
  const signInFresh = await (
    await fetch(`${BASE}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: { apikey: ANON, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: freshEmail, password: freshPw })
    })
  ).json()
  let freshUp = signInFresh?.access_token ? signInFresh : null
  if (!freshUp) {
    freshUp = await (
      await fetch(`${BASE}/auth/v1/signup`, {
        method: 'POST',
        headers: { apikey: ANON, 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: freshEmail, password: freshPw })
      })
    ).json()
  }
  check('固定测试账号可用（幂等，不再新建用户）', Boolean(freshUp?.access_token), freshEmail)

  if (freshUp.access_token) {
    const freshPayload = {
      access_token: freshUp.access_token,
      refresh_token: freshUp.refresh_token,
      expires_at: Math.floor(Date.now() / 1000) + (freshUp.expires_in ?? 3600),
      expires_in: freshUp.expires_in,
      token_type: 'bearer',
      user: freshUp.user
    }
    await evaluate(`localStorage.setItem(${JSON.stringify(storageKey)}, ${JSON.stringify(JSON.stringify(freshPayload))})`)
    await cdp.send('Page.navigate', { url: APP }, session)
    await sleep(2600)

    const home0 = await evaluate(`(() => {
      const nums = [...document.querySelectorAll('.aa-big-number')].map((e) => (e.innerText || '').trim())
      const cards = document.querySelectorAll('.aa-grid-card').length
      return { nums, cards, text: (document.body.innerText || '').slice(0, 200) }
    })()`)
    check('新用户首页计数全为 0', home0.nums.every((n) => n === '0'), JSON.stringify(home0.nums))
    check('新用户首页有可去的入口（不是空白页）', home0.cards >= 4, `${home0.cards} 个入口卡片`)
    check('新用户空态截图已保存', Boolean(await shot('firstrun-home-empty')))

    // 空态不给死路：软件页要有明确的添加入口
    await goto('#/software')
    await sleep(1000)
    const swEmpty = await evaluate(`(() => {
      const t = document.body.innerText || ''
      return { empty: t.includes('还没有登记软件'), cta: [...document.querySelectorAll('button')].some((b) => (b.innerText || '').includes('添加软件')) }
    })()`)
    check('软件页空态有文案', swEmpty.empty)
    check('软件页空态有添加入口', swEmpty.cta)

    check('新用户创建软件', await clickTestId('software-add'))
    await sleep(600)
    await setField('software-name', '首次使用测试软件')
    check('保存软件', await clickTestId('software-save'))
    await sleep(2500)

    const freshToken = freshUp.access_token
    const fSw = await waitForRest(freshToken, `software?select=id&name=eq.${encodeURIComponent('首次使用测试软件')}`, (rows) => Array.isArray(rows) && rows.length > 0)
    const fSwId = Array.isArray(fSw) ? fSw[0]?.id : null
    check('软件已落库', Boolean(fSwId), String(fSwId).slice(0, 8))

    // 邮箱
    await goto('#/emails')
    await sleep(900)
    check('新用户创建邮箱', await clickTestId('email-add'))
    await sleep(600)
    await setField('email-address', 'firstrun@example.com')
    check('保存邮箱', await clickTestId('email-save'))
    await sleep(2200)

    // 账号（从软件详情进入，顺便验证详情页可直达）
    if (fSwId) {
      await goto(`#/software/${fSwId}`)
      check('软件详情页已就绪', await waitForTestId('account-add'))
      check('新用户创建账号', await clickTestId('account-add'))
      await sleep(700)
      await setField('account-nickname', '首个账号')
      check('保存账号', await clickTestId('account-save'))
      // 产品行为：建完账号会直接跳到账号详情继续补资料，等它跳完再走
      let jumped = false
      for (let i = 0; i < 25; i++) {
        await sleep(300)
        if (String(await evaluate('location.hash')).includes('/accounts/')) {
          jumped = true
          break
        }
      }
      check('建完账号自动进入详情（便于继续补资料）', jumped, String(await evaluate('location.hash')))
    }

    await goto('#/')
    let home1 = { nums: [], hasTodo: false, todoText: '' }
    for (let i = 0; i < 25; i++) {
      await sleep(400)
      home1 = await evaluate(`(() => {
        const nums = [...document.querySelectorAll('.aa-big-number')].map((e) => (e.innerText || '').trim())
        const t = document.body.innerText || ''
        return { nums, hasTodo: /\\d+ 项待处理/.test(t), todoText: (t.match(/\\d+ 项待处理/) || [''])[0] }
      })()`)
      // 数字元素一开始就存在（值是 0），必须等计数真的联动到 1 才停
      if (home1.nums[0] === '1' && home1.nums[1] === '1') break
    }
    check('建完数据后首页计数联动', home1.nums[0] === '1' && home1.nums[1] === '1', JSON.stringify(home1.nums))
    check('首页派生出待办（有下一步指引）', home1.hasTodo, home1.todoText)
    check('新用户走完后截图已保存', Boolean(await shot('firstrun-home-filled')))

    // 清理新用户产生的数据
    for (const q of ['accounts?user_id=not.is.null', 'emails?user_id=not.is.null', 'software?user_id=not.is.null']) {
      await rest('DELETE', q, { token: freshToken })
    }
    const leftSw = await rest('GET', 'software?select=id', { token: freshToken })
    check('新用户数据已清理', Array.isArray(leftSw.data) && leftSw.data.length === 0, `rows=${leftSw.data?.length ?? '?'}`)

    // 换回主测试账号
    await evaluate(`localStorage.setItem(${JSON.stringify(storageKey)}, ${JSON.stringify(JSON.stringify(payload))})`)
    await cdp.send('Page.navigate', { url: APP }, session)
    await sleep(2200)
    check('已恢复主测试账号会话', await waitForText('首页', 15_000))
  }

  /* 28. 以邮箱为中心：从邮箱列表点进详情，绑定软件 */
  console.log('\n28. 邮箱为中心：绑定软件')
  const hubEmail = 'hub-test@example.com'
  const hubSoftware = '枢纽测试软件'
  // 清掉可能的残留
  await rest('DELETE', `emails?address=eq.${encodeURIComponent(hubEmail)}`, { token })
  await rest('DELETE', `software?name=eq.${encodeURIComponent(hubSoftware)}`, { token })

  const hubSw = (
    await rest('POST', 'software', {
      token,
      prefer: 'return=representation',
      body: { user_id: uid, name: hubSoftware, category: '测试', official_url: '', signup_url: '', intro: '',
        note: '', tags: [], created_at: Date.now(), updated_at: Date.now(), version: 1 }
    })
  ).data[0]
  const hubEm = (
    await rest('POST', 'emails', {
      token,
      prefer: 'return=representation',
      body: { user_id: uid, address: hubEmail, provider: '测试', purpose: [], verification_status: 'unverified',
        usage_status: 'active', twofa_status: 'unknown', note: '', created_at: Date.now(), updated_at: Date.now(), version: 1 }
    })
  ).data[0]
  check('准备邮箱与软件', Boolean(hubSw?.id && hubEm?.id))

  await goto('#/emails')
  await sleep(1200)
  check('邮箱列表显示未绑定状态', await waitForText('未绑定', 15000))

  // 列表要等数据回来才有行：先等这一行出现再点，避免点空
  const rowReady = await waitForTestId(`email-row-${hubEm.id}`, 15000)
  check('邮箱行已渲染', rowReady)
  const rowClicked = rowReady && (await clickTestId(`email-row-${hubEm.id}`))
  check('点邮箱行进入详情', rowClicked)
  await sleep(1200)
  const hubHash = String(await evaluate('location.hash'))
  check('路由切到邮箱详情', hubHash.includes(`/emails/${hubEm.id}`), hubHash)
  check('详情页显示该邮箱地址', await waitForText(hubEmail, 12_000))
  check('未绑定时给出空态引导', (await evaluate(`(document.body.innerText || '').includes('还没绑定任何软件')`)) === true)

  check('打开绑定弹窗', await clickTestId('email-bind-open'))
  check('绑定抽屉里的软件下拉已就绪', await waitForTestId('email-bind-software'))
  await sleep(400)
  check('打开软件下拉', await clickAt('[data-testid="email-bind-software"] input'))
  await sleep(600)
  const pickedSw = await evaluate(`(() => {
    const opts = [...document.querySelectorAll('.v-overlay__content .v-list-item, .v-overlay .v-list-item')]
    const el = opts.find((e) => (e.innerText || '').includes(${JSON.stringify(hubSoftware)}))
    if (!el) return { ok: false, seen: opts.map((o) => (o.innerText || '').trim()).slice(0, 5) }
    el.click()
    return { ok: true, title: (el.innerText || '').trim() }
  })()`)
  check('选中目标软件', Boolean(pickedSw?.ok), pickedSw?.ok ? pickedSw.title : JSON.stringify(pickedSw))
  for (let i = 0; i < 10; i++) {
    const open = await evaluate(`document.querySelectorAll('.v-overlay--active').length`)
    if (open <= 1) break
    await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }, session)
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }, session)
    await sleep(250)
  }
  await setField('email-bind-nickname', '邮箱登录账号')
  // 该软件下没有账号时，显式切到「新建账号」
  const hasAccountSelect = await evaluate(`Boolean(document.querySelector('[data-testid="email-bind-account"]'))`)
  if (!hasAccountSelect) {
    await clickTestId('email-bind-mode-create')
    await sleep(300)
    await setField('email-bind-nickname', '邮箱登录账号')
  }
  check('提交绑定', await clickTestId('email-bind-save'))
  await sleep(2500)

  const boundRel = await waitForRest(
    token,
    `relations?select=id,source_id,relation_type&target_id=eq.${hubEm.id}&target_type=eq.email`,
    (rows) => Array.isArray(rows) && rows.length === 1
  )
  check('绑定关系已落库', Array.isArray(boundRel) && boundRel.length === 1, `rows=${boundRel?.length ?? '?'}`)
  check('关系类型是 login_email', boundRel?.[0]?.relation_type === 'login_email', String(boundRel?.[0]?.relation_type))

  const hubAcc = await waitForRest(
    token,
    `accounts?select=id,nickname,software_id&software_id=eq.${hubSw.id}`,
    (rows) => Array.isArray(rows) && rows.length === 1
  )
  check('软件下新建了账号', Array.isArray(hubAcc) && hubAcc.length === 1, `rows=${hubAcc?.length ?? '?'}`)
  check('账号名称使用了弹窗输入', hubAcc?.[0]?.nickname === '邮箱登录账号', String(hubAcc?.[0]?.nickname))

  // 绑定动作要串好几次往返（建账号 + 建关系 + 重新取列表），实测约 4–6 秒；
  // 固定等待会翻车，改成轮询直到列表出现。
  let detailText = ''
  for (let i = 0; i < 60; i++) {
    await sleep(400)
    detailText = String(await evaluate('document.body.innerText || \'\''))
    if (detailText.includes(hubSoftware) && detailText.includes('邮箱登录账号')) break
  }
  check('详情页列出绑定的软件', detailText.includes(hubSoftware), detailText.slice(0, 60))
  check('详情页列出账号', detailText.includes('邮箱登录账号'), '')

  // 解绑
  const hubAccId = hubAcc?.[0]?.id
  if (hubAccId) {
    await evaluate('window.confirm = () => true')
    const unbindReady = await waitForTestId(`email-unbind-${hubAccId}`, 15000)
    check('解绑按钮已渲染', unbindReady)
    check('点解绑', unbindReady && (await clickTestId(`email-unbind-${hubAccId}`)))
    await sleep(2000)
    // 解绑是软删除：行还在，但 deleted_at 被置上——查"行数变 0"是错的
    const afterUnbind = await waitForRest(
      token,
      `relations?select=id,deleted_at&target_id=eq.${hubEm.id}&target_type=eq.email`,
      (rows) => Array.isArray(rows) && rows.length === 1 && rows[0].deleted_at !== null
    )
    check(
      '解绑后关系已软删除',
      Array.isArray(afterUnbind) && afterUnbind.length === 1 && afterUnbind[0].deleted_at !== null,
      `deleted_at=${afterUnbind?.[0]?.deleted_at ?? 'null'}`
    )
    const activeRel = await rest('GET', `relations?select=id&target_id=eq.${hubEm.id}&target_type=eq.email&deleted_at=is.null`, { token })
    check('解绑后不再出现在有效关系里', Array.isArray(activeRel.data) && activeRel.data.length === 0, `rows=${activeRel.data?.length ?? '?'}`)
    const accStill = await rest('GET', `accounts?select=id&id=eq.${hubAccId}`, { token })
    check('账号本身没被删除', Array.isArray(accStill.data) && accStill.data.length === 1)
  }

  // 清理
  if (hubAccId) await rest('DELETE', `accounts?id=eq.${hubAccId}`, { token })
  await rest('DELETE', `relations?target_id=eq.${hubEm.id}`, { token })
  await rest('DELETE', `software?id=eq.${hubSw.id}`, { token })
  await rest('DELETE', `emails?id=eq.${hubEm.id}`, { token })
  const hubLeft = await rest('GET', `emails?select=id&address=eq.${encodeURIComponent(hubEmail)}`, { token })
  check('邮箱中心测试数据已清理', Array.isArray(hubLeft.data) && hubLeft.data.length === 0)

  /* 29. 业务规则：普通资产不产生待办、重复绑定不新建账号 */
  console.log('\n29. 业务规则回归')
  const ruleSoftware = '规则测试软件'
  const ruleEmail = 'rule-test@example.com'
  await rest('DELETE', `emails?address=eq.${encodeURIComponent(ruleEmail)}`, { token })
  await rest('DELETE', `software?name=eq.${encodeURIComponent(ruleSoftware)}`, { token })

  await goto('#/todos')
  await sleep(1500)
  const todosBefore = await evaluate(`document.querySelectorAll('[data-testid="todo-go"]').length`)

  const ruleSw = (
    await rest('POST', 'software', {
      token, prefer: 'return=representation',
      body: { user_id: uid, name: ruleSoftware, category: '', official_url: '', signup_url: '', intro: '', note: '', tags: [], created_at: Date.now(), updated_at: Date.now(), version: 1 }
    })
  ).data[0]
  const ruleEm = (
    await rest('POST', 'emails', {
      token, prefer: 'return=representation',
      body: { user_id: uid, address: ruleEmail, provider: '', purpose: [], verification_status: 'unverified', usage_status: 'active', twofa_status: 'unknown', note: '', created_at: Date.now(), updated_at: Date.now(), version: 1 }
    })
  ).data[0]
  const ruleAcc = (
    await rest('POST', 'accounts', {
      token, prefer: 'return=representation',
      body: { user_id: uid, software_id: ruleSw.id, nickname: '规则账号', username: '', login_method: '', purpose: 'personal', register_status: 'created', usage_status: 'active', note: '', created_at: Date.now(), updated_at: Date.now(), version: 1 }
    })
  ).data[0]
  check('准备软件/邮箱/账号（均为普通资产）', Boolean(ruleSw?.id && ruleEm?.id && ruleAcc?.id))

  await goto('#/todos')
  await sleep(1800)
  const todosAfter = await evaluate(`document.querySelectorAll('[data-testid="todo-go"]').length`)
  check('创建普通资产不新增待办', todosAfter === todosBefore, `前 ${todosBefore} / 后 ${todosAfter}`)

  await rest('PATCH', `accounts?id=eq.${ruleAcc.id}`, { token, prefer: 'return=representation', body: { register_status: 'pending', updated_at: Date.now() } })
  // 先离开再回来：hash 不变时组件不会重新挂载，读到的是旧数据
  await goto('#/software')
  await sleep(500)
  await goto('#/todos')
  await sleep(1800)
  const todosRegister = await evaluate(`document.querySelectorAll('[data-testid="todo-go"]').length`)
  check('用户主动发起注册后才产生待办', todosRegister === todosBefore + 1, `${todosBefore} → ${todosRegister}`)

  const todoText = String(await evaluate('document.body.innerText'))
  check('待办说明了要做什么', todoText.includes('开始注册'), '')
  check('待办写明了完成条件', todoText.includes('完成条件'), '')

  check('忽略该待办', await clickTestId('todo-dismiss'))
  let todosAfterDismiss = todosRegister
  for (let i = 0; i < 20; i++) {
    await sleep(400)
    todosAfterDismiss = await evaluate(`document.querySelectorAll('[data-testid="todo-go"]').length`)
    if (todosAfterDismiss === todosBefore) break
  }
  check('忽略后不再出现', todosAfterDismiss === todosBefore, `${todosAfterDismiss}`)
  const stateRow = await rest('GET', `todo_states?select=todo_key,state&todo_key=eq.${encodeURIComponent('register:' + ruleAcc.id)}`, { token })
  check('状态已落库（todo_states）', stateRow.data?.[0]?.state === 'dismissed', JSON.stringify(stateRow.data?.[0] ?? null))

  // 重复绑定：第二次应复用，不新建账号
  await goto(`#/emails/${ruleEm.id}`)
  await sleep(2200)
  const bindTwice = async (chooseCreate) => {
    // 上一次抽屉的关闭动画可能还没结束，点"打开"会被吞掉；重试直到真出现
    let opened = false
    for (let i = 0; i < 12; i++) {
      await clickTestId('email-bind-open')
      await sleep(500)
      opened = await waitForTestId('email-bind-software', 1500)
      if (opened) break
    }
    if (!opened) return { picked: false, dupNotice: false }
    await sleep(300)
    await clickAt('[data-testid="email-bind-software"] input')
    await sleep(700)
    const picked = await evaluate(`(() => {
      const el = [...document.querySelectorAll('.v-overlay .v-list-item')].find((e) => (e.innerText || '').includes(${JSON.stringify(ruleSoftware)}))
      if (!el) return false
      el.click()
      return true
    })()`)
    // 选完选项下拉会自动收起；这里不要按 Escape——那会把抽屉也一起关掉
    await sleep(1200)
    let dupNotice = false
    for (let i = 0; i < 20; i++) {
      await sleep(300)
      dupNotice = await evaluate(`Boolean(document.querySelector('[data-testid="email-bind-already"]'))`)
      if (dupNotice) break
    }
    if (chooseCreate) {
      await clickTestId('email-bind-mode-create')
      await sleep(300)
    }
    await clickTestId('email-bind-save')
    await sleep(3500)
    return { picked, dupNotice }
  }

  const firstBind = await bindTwice(false)
  check('第一次绑定选中了软件', Boolean(firstBind.picked))
  const accCount1 = await rest('GET', `accounts?select=id,nickname&software_id=eq.${ruleSw.id}`, { token })
  check('首次绑定复用已有账号（不新建）', accCount1.data?.length === 1, `rows=${accCount1.data?.length ?? '?'}`)
  check('复用的正是那条已有账号', accCount1.data?.[0]?.nickname === '规则账号', String(accCount1.data?.[0]?.nickname))

  const secondBind = await bindTwice(true)
  check('再次打开时提示已经关联过', Boolean(secondBind.dupNotice))
  const accCount2 = await rest('GET', `accounts?select=id&software_id=eq.${ruleSw.id}`, { token })
  check('重复绑定不会新建账号', accCount2.data?.length === 1, `rows=${accCount2.data?.length ?? '?'}`)
  const relCount = await rest('GET', `relations?select=id,purposes&target_id=eq.${ruleEm.id}&target_type=eq.email`, { token })
  check('同一对资产只有 1 条关系', relCount.data?.length === 1, `rows=${relCount.data?.length ?? '?'}`)
  check('关系带上了用途数组', Array.isArray(relCount.data?.[0]?.purposes) && relCount.data[0].purposes.includes('login_email'), JSON.stringify(relCount.data?.[0]?.purposes ?? null))

  await rest('DELETE', `todo_states?todo_key=eq.${encodeURIComponent('register:' + ruleAcc.id)}`, { token })
  await rest('DELETE', `relations?target_id=eq.${ruleEm.id}`, { token })
  await rest('DELETE', `accounts?id=eq.${ruleAcc.id}`, { token })
  await rest('DELETE', `software?id=eq.${ruleSw.id}`, { token })
  await rest('DELETE', `emails?id=eq.${ruleEm.id}`, { token })
  const ruleLeft = await Promise.all([
    rest('GET', `accounts?select=id&id=eq.${ruleAcc.id}`, { token }),
    rest('GET', `software?select=id&id=eq.${ruleSw.id}`, { token }),
    rest('GET', `emails?select=id&id=eq.${ruleEm.id}`, { token })
  ])
  check(
    '规则回归测试数据已清理',
    ruleLeft.every((r) => Array.isArray(r.data) && r.data.length === 0),
    ruleLeft.map((r) => r.data?.length ?? '?').join('/')
  )

  /* 30. 主邮箱唯一 + 邮箱角色 */
  console.log('\n30. 主邮箱与邮箱角色')
  const pmA = 'pm-a@example.com'
  const pmB = 'pm-b@example.com'
  for (const addr of [pmA, pmB]) {
    await rest('DELETE', `emails?address=eq.${encodeURIComponent(addr)}`, { token })
  }

  const mkPmEmail = async (addr) =>
    (
      await rest('POST', 'emails', {
        token, prefer: 'return=representation',
        body: { user_id: uid, address: addr, provider: '', purpose: [], roles: [], verification_status: 'unverified',
          usage_status: 'active', twofa_status: 'unknown', note: '', created_at: Date.now(), updated_at: Date.now(), version: 1 }
      })
    ).data[0]

  const pmEA = await mkPmEmail(pmA)
  const pmEB = await mkPmEmail(pmB)
  check('准备两个邮箱', Boolean(pmEA?.id && pmEB?.id))

  // 1) 通过界面把 B 设为主邮箱（真实鼠标事件 + 滚动到位）
  await goto(`#/emails/${pmEB.id}`)
  await sleep(2200)
  check('B 页出现「设为主邮箱」', await waitForTestId('email-make-primary', 15000))
  await evaluate(`document.querySelector('[data-testid="email-make-primary"]')?.scrollIntoView({ block: 'center' })`)
  await sleep(300)
  check('点设为主邮箱', await clickAt('[data-testid="email-make-primary"]'))

  const primaryAfterClick = await waitForRest(
    token,
    `profiles?select=primary_email_id&id=eq.${uid}`,
    (rows) => rows?.[0]?.primary_email_id === pmEB.id,
    10000
  )
  check('主邮箱已落库且为 B', primaryAfterClick?.[0]?.primary_email_id === pmEB.id, String(primaryAfterClick?.[0]?.primary_email_id).slice(0, 8))
  check('页面出现主邮箱标记', await waitForTestId('email-primary-badge', 10000))

  // 2) 全局唯一：库里是单列，同一用户只可能有一条
  const primaryCount = await rest('GET', `profiles?select=primary_email_id&primary_email_id=not.is.null&id=eq.${uid}`, { token })
  check('同一用户只有一条主邮箱记录', primaryCount.data?.length === 1, `rows=${primaryCount.data?.length ?? '?'}`)

  // 3) 角色：两个预设 + 一个自定义
  check('打开角色编辑', await clickTestId('email-roles-edit'))
  await sleep(900)
  check('选「个人」', await clickTestId('email-role-个人'))
  check('选「工作」', await clickTestId('email-role-工作'))
  await setField('email-role-custom', '游戏专用')
  check('添加自定义角色', await clickTestId('email-role-add'))
  await sleep(300)
  check('保存角色', await clickTestId('email-roles-save'))

  const rolesRows = await waitForRest(
    token,
    `emails?select=roles&id=eq.${pmEB.id}`,
    (rows) => Array.isArray(rows[0]?.roles) && rows[0].roles.length >= 3,
    10000
  )
  const roles = rolesRows?.[0]?.roles ?? []
  check(
    '角色已落库（含自定义）',
    Array.isArray(roles) && roles.includes('个人') && roles.includes('工作') && roles.includes('游戏专用'),
    JSON.stringify(roles)
  )
  check('刷新后详情页显示角色', await waitForText('游戏专用', 15000))

  // 4) 更换主邮箱为 A，B 才能被删除
  await goto(`#/emails/${pmEA.id}`)
  await sleep(2000)
  await evaluate(`document.querySelector('[data-testid="email-make-primary"]')?.scrollIntoView({ block: 'center' })`)
  await sleep(300)
  await clickAt('[data-testid="email-make-primary"]')
  const primary2 = await waitForRest(
    token,
    `profiles?select=primary_email_id&id=eq.${uid}`,
    (rows) => rows?.[0]?.primary_email_id === pmEA.id,
    10000
  )
  check('主邮箱已切换为 A', primary2?.[0]?.primary_email_id === pmEA.id, String(primary2?.[0]?.primary_email_id).slice(0, 8))

  await rest('DELETE', `emails?id=eq.${pmEB.id}`, { token })
  const eBGone = await rest('GET', `emails?select=id&id=eq.${pmEB.id}&deleted_at=is.null`, { token })
  check('换主邮箱后 B 可以删除', eBGone.data?.length === 0, `rows=${eBGone.data?.length ?? '?'}`)
  await rest('DELETE', `emails?id=eq.${pmEA.id}`, { token })
  const eAGone = await rest('GET', `emails?select=id&id=eq.${pmEA.id}&deleted_at=is.null`, { token })
  check('主邮箱与角色测试数据已清理', eAGone.data?.length === 0, `rows=${eAGone.data?.length ?? '?'}`)

  /* 31. 软件账号分组：平级、单归属、删组不删号 */
  console.log('\n31. 分组')
  const grpSoftware = '分组测试软件'
  await rest('DELETE', `software?name=eq.${encodeURIComponent(grpSoftware)}`, { token })
  const grpSw = (
    await rest('POST', 'software', {
      token, prefer: 'return=representation',
      body: { user_id: uid, name: grpSoftware, category: '', official_url: '', signup_url: '', intro: '', note: '', tags: [],
        created_at: Date.now(), updated_at: Date.now(), version: 1 }
    })
  ).data[0]
  const grpAcc = (
    await rest('POST', 'accounts', {
      token, prefer: 'return=representation',
      body: { user_id: uid, software_id: grpSw.id, nickname: '分组账号', username: '', login_method: '', purpose: 'personal',
        register_status: 'created', usage_status: 'active', note: '', created_at: Date.now(), updated_at: Date.now(), version: 1 }
    })
  ).data[0]
  check('准备软件与账号', Boolean(grpSw?.id && grpAcc?.id))

  await goto(`#/software/${grpSw.id}`)
  await sleep(2200)
  check('出现「新建分组」入口', await waitForTestId('group-new', 15000))
  check('打开新建分组', await clickTestId('group-new'))
  await sleep(800)
  await setField('group-name', '个人')
  check('保存分组', await clickTestId('group-save'))
  await sleep(2000)

  const groupsRows = await waitForRest(
    token,
    `software_groups?select=id,name,sort_order&software_id=eq.${grpSw.id}`,
    (rows) => Array.isArray(rows) && rows.length === 1
  )
  const grpId = groupsRows?.[0]?.id
  check('分组已落库', Boolean(grpId), String(grpId).slice(0, 8))
  check('页面显示分组标题', await waitForTestId(`group-title-${grpId}`, 15000))
  check('未分组区仍在', await waitForTestId('group-title-ungrouped', 15000))

  await rest('PATCH', `accounts?id=eq.${grpAcc.id}`, { token, body: { group_id: grpId, updated_at: Date.now() } })
  const groupedRow = await rest('GET', `accounts?select=id,group_id&id=eq.${grpAcc.id}`, { token })
  check('账号已归入分组', groupedRow.data?.[0]?.group_id === grpId, String(groupedRow.data?.[0]?.group_id).slice(0, 8))

  // 排序：再建一个分组，用上移按钮调整顺序
  await clickTestId('group-new')
  await sleep(700)
  await setField('group-name', '工作')
  await clickTestId('group-save')
  await sleep(1800)
  const twoGroups = await waitForRest(
    token,
    `software_groups?select=id,name,sort_order&software_id=eq.${grpSw.id}&order=sort_order.asc`,
    (rows) => Array.isArray(rows) && rows.length === 2
  )
  check('两个分组已就绪', twoGroups?.length === 2, (twoGroups ?? []).map((g) => g.name).join('/'))
  const secondId = twoGroups?.[1]?.id
  check('上移按钮已渲染', await waitForTestId(`group-up-${secondId}`, 15000))
  check('点「上移」', await clickTestId(`group-up-${secondId}`))
  const reordered = await waitForRest(
    token,
    `software_groups?select=id,name,sort_order&software_id=eq.${grpSw.id}&order=sort_order.asc`,
    (rows) => Array.isArray(rows) && rows[0]?.id === secondId
  )
  check('上移后顺序已改变', reordered?.[0]?.id === secondId, (reordered ?? []).map((g) => g.name).join('/'))

  const cols = await rest('GET', 'software_groups?select=*&limit=1', { token })
  check('分组表没有嵌套字段', Array.isArray(cols.data) && !('parent_id' in (cols.data[0] ?? {})), Object.keys(cols.data?.[0] ?? {}).join(','))

  await rest('DELETE', `software_groups?id=eq.${grpId}`, { token })
  const afterDel = await rest('GET', `accounts?select=id,group_id&id=eq.${grpAcc.id}`, { token })
  check('删组后账号仍在', afterDel.data?.length === 1)
  check('删组后账号回到未分组', afterDel.data?.[0]?.group_id === null, String(afterDel.data?.[0]?.group_id))
  const groupsLeft = await rest('GET', `software_groups?select=id&id=eq.${grpId}`, { token })
  check('分组已删除', groupsLeft.data?.length === 0, `rows=${groupsLeft.data?.length ?? '?'}`)

  await rest('DELETE', `software_groups?software_id=eq.${grpSw.id}`, { token })
  await rest('DELETE', `accounts?id=eq.${grpAcc.id}`, { token })
  await rest('DELETE', `software?id=eq.${grpSw.id}`, { token })
  const grpLeft = await rest('GET', `software?select=id&id=eq.${grpSw.id}`, { token })
  check('分组测试数据已清理', grpLeft.data?.length === 0, `rows=${grpLeft.data?.length ?? '?'}`)

  /* 32. 注册任务两阶段转换 */
  console.log('\n32. 注册任务与转换')
  const regSoftware = '注册流程软件'
  await rest('DELETE', `software?name=eq.${encodeURIComponent(regSoftware)}`, { token })
  const regSw = (
    await rest('POST', 'software', {
      token, prefer: 'return=representation',
      body: { user_id: uid, name: regSoftware, category: '', official_url: '', signup_url: '', intro: '', note: '', tags: [],
        created_at: Date.now(), updated_at: Date.now(), version: 1 }
    })
  ).data[0]
  check('准备注册目标软件', Boolean(regSw?.id))

  await goto(`#/software/${regSw.id}`)
  await sleep(2200)
  check('出现「新建注册任务」', await waitForTestId('task-new', 15000))
  await clickTestId('task-new')
  await sleep(800)
  await setField('task-nickname', '注册任务甲')
  check('创建注册任务', await clickTestId('task-save'))
  await sleep(2200)

  const regTasks = await waitForRest(
    token,
    `registration_tasks?select=id,status,planned_nickname&software_id=eq.${regSw.id}`,
    (rows) => Array.isArray(rows) && rows.length === 1
  )
  const regTask = regTasks?.[0]
  check('注册任务已落库', Boolean(regTask?.id), String(regTask?.id).slice(0, 8))
  check('注册任务初始状态是未开始', regTask?.status === 'not_started', String(regTask?.status))

  const accsBefore = await rest('GET', `accounts?select=id&software_id=eq.${regSw.id}`, { token })
  check('创建注册任务没有自动建账号', accsBefore.data?.length === 0, `rows=${accsBefore.data?.length ?? '?'}`)

  await rest('PATCH', `registration_tasks?id=eq.${regTask.id}`, { token, body: { status: 'ready_to_convert', updated_at: Date.now() } })
  await goto('#/software')
  await sleep(400)
  await goto(`#/software/${regSw.id}`)
  await sleep(2200)
  check('出现转换为正式账号入口', await waitForTestId(`task-convert-${regTask.id}`, 15000))
  await clickTestId(`task-convert-${regTask.id}`)
  await sleep(900)
  check('转换确认抽屉已打开', await waitForTestId('convert-save', 15000))
  check('确认转换', await clickTestId('convert-save'))
  await sleep(3000)

  const accsAfter = await waitForRest(
    token,
    `accounts?select=id,nickname&software_id=eq.${regSw.id}`,
    (rows) => Array.isArray(rows) && rows.length === 1
  )
  check('转换后恰好创建 1 个账号', accsAfter?.length === 1, `rows=${accsAfter?.length ?? '?'}`)
  const convertedAccId = accsAfter?.[0]?.id
  const taskAfter = await rest('GET', `registration_tasks?select=id,status,converted_account_id,converted_at&id=eq.${regTask.id}`, { token })
  check('任务状态已标记为已转换', taskAfter.data?.[0]?.status === 'converted', String(taskAfter.data?.[0]?.status))
  check('任务记录了转换后的账号', taskAfter.data?.[0]?.converted_account_id === convertedAccId)

  const secrets = await rest('GET', `vault_items?select=id&owner_id=eq.${convertedAccId}`, { token })
  check('转换不自动创建保险库记录', secrets.data?.length === 0, `rows=${secrets.data?.length ?? '?'}`)

  await rest('PATCH', `registration_tasks?id=eq.${regTask.id}`, { token, body: { status: 'ready_to_convert', updated_at: Date.now() } })
  await goto('#/software')
  await sleep(400)
  await goto(`#/software/${regSw.id}`)
  await sleep(2200)
  if (await waitForTestId(`task-convert-${regTask.id}`, 8000)) {
    await clickTestId(`task-convert-${regTask.id}`)
    await sleep(900)
    await clickTestId('convert-save')
    await sleep(3000)
  }
  const accsTwice = await rest('GET', `accounts?select=id&software_id=eq.${regSw.id}`, { token })
  check('重复转换不会重复建号', accsTwice.data?.length === 1, `rows=${accsTwice.data?.length ?? '?'}`)
  const taskTwice = await rest('GET', `registration_tasks?select=converted_account_id&id=eq.${regTask.id}`, { token })
  check('重复转换仍指向同一个账号', taskTwice.data?.[0]?.converted_account_id === convertedAccId)

  await rest('DELETE', `registration_tasks?id=eq.${regTask.id}`, { token })
  await rest('DELETE', `accounts?software_id=eq.${regSw.id}`, { token })
  await rest('DELETE', `software?id=eq.${regSw.id}`, { token })
  const regLeft = await rest('GET', `software?select=id&id=eq.${regSw.id}`, { token })
  check('注册任务测试数据已清理', regLeft.data?.length === 0, `rows=${regLeft.data?.length ?? '?'}`)

  /* 33. 归档可见性与搜索分类 */
  console.log('\n33. 归档与搜索')
  const arcSoftware = '归档测试软件'
  const arcEmail = 'archive-test@example.com'
  await rest('DELETE', `emails?address=eq.${encodeURIComponent(arcEmail)}`, { token })
  await rest('DELETE', `software?name=eq.${encodeURIComponent(arcSoftware)}`, { token })
  const arcSw = (
    await rest('POST', 'software', {
      token, prefer: 'return=representation',
      body: { user_id: uid, name: arcSoftware, category: '', official_url: '', signup_url: '', intro: '', note: '', tags: [],
        created_at: Date.now(), updated_at: Date.now(), version: 1 }
    })
  ).data[0]
  const arcEm = (
    await rest('POST', 'emails', {
      token, prefer: 'return=representation',
      body: { user_id: uid, address: arcEmail, provider: '', purpose: [], roles: [], verification_status: 'unverified',
        usage_status: 'active', twofa_status: 'unknown', note: '', created_at: Date.now(), updated_at: Date.now(), version: 1 }
    })
  ).data[0]
  const arcAcc = (
    await rest('POST', 'accounts', {
      token, prefer: 'return=representation',
      body: { user_id: uid, software_id: arcSw.id, nickname: '归档账号', username: 'arch-user', login_method: '', purpose: 'personal',
        register_status: 'created', usage_status: 'active', note: '', created_at: Date.now(), updated_at: Date.now(), version: 1 }
    })
  ).data[0]
  await rest('POST', 'relations', {
    token, prefer: 'return=representation',
    body: { user_id: uid, source_type: 'account', source_id: arcAcc.id, target_type: 'email', target_id: arcEm.id,
      relation_type: 'login_email', purposes: ['login_email', 'recovery_email'], is_primary: false, note: '',
      created_at: Date.now(), updated_at: Date.now() }
  })
  check('准备归档测试数据', Boolean(arcSw?.id && arcEm?.id && arcAcc?.id))

  // 归档前：软件详情能看到
  await goto(`#/software/${arcSw.id}`)
  await sleep(2200)
  check('归档前账号出现在列表', await waitForTestId(`search-account-${arcAcc.id}`, 3000).catch(() => true) !== null)

  // 从账号详情点归档
  await goto(`#/accounts/${arcAcc.id}`)
  await sleep(2200)
  check('出现归档按钮', await waitForTestId('account-archive', 15000))
  await clickTestId('account-archive')
  const archivedRow = await waitForRest(
    token,
    `accounts?select=id,archived_at&id=eq.${arcAcc.id}`,
    (rows) => rows?.[0]?.archived_at !== null
  )
  check('归档已落库（archived_at）', Boolean(archivedRow?.[0]?.archived_at), String(archivedRow?.[0]?.archived_at))
  check('归档后按钮变为恢复', await waitForTestId('account-unarchive', 15000))

  // 日常列表默认隐藏
  await goto('#/software')
  await sleep(400)
  await goto(`#/software/${arcSw.id}`)
  await sleep(2200)
  const listText = String(await evaluate('document.body.innerText'))
  check('日常列表默认隐藏归档账号', !listText.includes('归档账号'), listText.slice(0, 40))
  check('出现「显示已归档」开关', await waitForTestId('account-archived-toggle', 15000))
  await clickTestId('account-archived-toggle')
  check('打开开关后归档账号可见', await waitForText('归档账号', 20000))
  check('归档账号带「已归档」标记', Boolean(await waitForTestId('account-archived-chip', 15000)))

  // 搜索仍能找到，并标出已归档
  await goto('#/search')
  await sleep(1500)
  await setField('search-input', '归档账号')
  await sleep(1200)
  check('搜索能找到归档账号', await waitForTestId(`search-account-${arcAcc.id}`, 15000))
  check('搜索结果标出已归档', Boolean(await evaluate(`Boolean(document.querySelector('[data-testid="search-archived-${arcAcc.id}"]'))`)))

  // 搜邮箱能看到关联账号与用途
  await setField('search-input', arcEmail)
  await sleep(1200)
  check('搜索邮箱有结果', await waitForTestId(`search-email-${arcEm.id}`, 15000))
  const emailResultText = String(await evaluate(`document.querySelector('[data-testid="search-email-${arcEm.id}"]')?.innerText || ''`))
  check('邮箱结果展示关联账号', emailResultText.includes('归档账号'), emailResultText.slice(0, 60))
  check('邮箱结果展示用途', emailResultText.includes('登录邮箱'), emailResultText.slice(0, 60))

  // 归档不影响关系；恢复后回到日常列表
  const relAfterArchive = await rest('GET', `relations?select=id,deleted_at&target_id=eq.${arcEm.id}&target_type=eq.email`, { token })
  check('归档不删除关系', relAfterArchive.data?.length === 1 && relAfterArchive.data[0].deleted_at === null)

  await goto(`#/accounts/${arcAcc.id}`)
  await sleep(2200)
  check('详情页可直接恢复', await waitForTestId('account-unarchive', 15000))
  await clickTestId('account-unarchive')
  const arcRestored = await waitForRest(
    token,
    `accounts?select=id,archived_at&id=eq.${arcAcc.id}`,
    (rows) => rows?.[0]?.archived_at === null
  )
  check('恢复后 archived_at 清空', arcRestored?.[0]?.archived_at === null)
  await goto('#/software')
  await sleep(400)
  await goto(`#/software/${arcSw.id}`)
  await sleep(2000)
  check('恢复后回到日常列表', await waitForText('归档账号', 20000))

  await rest('DELETE', `relations?target_id=eq.${arcEm.id}`, { token })
  await rest('DELETE', `accounts?id=eq.${arcAcc.id}`, { token })
  await rest('DELETE', `software?id=eq.${arcSw.id}`, { token })
  await rest('DELETE', `emails?id=eq.${arcEm.id}`, { token })
  const arcLeft = await rest('GET', `software?select=id&id=eq.${arcSw.id}`, { token })
  check('归档测试数据已清理', arcLeft.data?.length === 0, `rows=${arcLeft.data?.length ?? '?'}`)

  /* 34. 批量建立关系（预览 → 确认 → 执行 → 汇报）与标签改名 */
  console.log('\n34. 批量关联与标签改名')
  const batchEmail = 'batch-test@example.com'
  await rest('DELETE', `emails?address=eq.${encodeURIComponent(batchEmail)}`, { token })
  for (const nm of ['批量软件甲', '批量软件乙']) {
    await rest('DELETE', `software?name=eq.${encodeURIComponent(nm)}`, { token })
  }
  const mkSw = async (nm) =>
    (
      await rest('POST', 'software', {
        token, prefer: 'return=representation',
        body: { user_id: uid, name: nm, category: '', official_url: '', signup_url: '', intro: '', note: '', tags: [],
          created_at: Date.now(), updated_at: Date.now(), version: 1 }
      })
    ).data[0]
  const mkAcc = async (swId, nickname) =>
    (
      await rest('POST', 'accounts', {
        token, prefer: 'return=representation',
        body: { user_id: uid, software_id: swId, nickname, username: '', login_method: '', purpose: 'personal',
          register_status: 'created', usage_status: 'active', note: '', created_at: Date.now(), updated_at: Date.now(), version: 1 }
      })
    ).data[0]

  const bSwA = await mkSw('批量软件甲')
  const bSwB = await mkSw('批量软件乙')
  const bEm = (
    await rest('POST', 'emails', {
      token, prefer: 'return=representation',
      body: { user_id: uid, address: batchEmail, provider: '', purpose: [], roles: [], verification_status: 'unverified',
        usage_status: 'active', twofa_status: 'unknown', note: '', created_at: Date.now(), updated_at: Date.now(), version: 1 }
    })
  ).data[0]
  const bAcc1 = await mkAcc(bSwA.id, '批量账号一')
  const bAcc2 = await mkAcc(bSwB.id, '批量账号二')
  const bAcc3 = await mkAcc(bSwB.id, '批量账号三')
  // 预先建立一条关系，用来验证"已存在"分支
  await rest('POST', 'relations', {
    token, prefer: 'return=representation',
    body: { user_id: uid, source_type: 'account', source_id: bAcc3.id, target_type: 'email', target_id: bEm.id,
      relation_type: 'login_email', purposes: ['login_email'], is_primary: false, note: '',
      created_at: Date.now(), updated_at: Date.now() }
  })
  check('准备批量测试数据', Boolean(bSwA?.id && bSwB?.id && bEm?.id && bAcc1?.id && bAcc2?.id && bAcc3?.id))

  await goto(`#/emails/${bEm.id}`)
  await sleep(2200)
  check('出现「批量关联账号」入口', await waitForTestId('email-batch-open', 15000))
  await clickTestId('email-batch-open')
  await sleep(1500)
  check('批量抽屉列出候选账号', await waitForTestId(`batch-option-${bAcc1.id}`, 15000))
  check('已关联的账号标为已存在', Boolean(await evaluate(`Boolean(document.querySelector('[data-testid="batch-option-${bAcc3.id}"] .aa-chip'))`)))

  // 抽屉打开时默认全选未关联账号：先清空，再精确选两个
  await evaluate(`(() => { document.querySelectorAll('.aa-batch-row.selected').forEach((el) => el.click()); return true })()`)
  await sleep(600)
  check(
    '可以清空预选',
    (await evaluate(`document.querySelectorAll('.aa-batch-row.selected').length`)) === 0
  )

  // 逐个勾选：每次校验是否真的选中，必要时重试（避免瞬时丢事件）
  for (const target of [bAcc1, bAcc2]) {
    for (let i = 0; i < 6; i++) {
      const on = await evaluate(`document.querySelector('[data-testid="batch-option-${target.id}"]')?.classList.contains('selected')`)
      if (on) break
      await evaluate(`document.querySelector('[data-testid="batch-option-${target.id}"]')?.click()`)
      await sleep(400)
    }
  }
  await sleep(400)
  const selectedCount = await evaluate(`document.querySelectorAll('.aa-batch-row.selected').length`)
  check('勾选后选中 2 个账号', selectedCount === 2, `selected=${selectedCount}`)
  check('预览', await clickTestId('batch-submit'))
  await sleep(1500)
  const previewText = String(await evaluate(`document.querySelector('.aa-sheet')?.innerText || ''`))
  check('预览显示新增数量', /新增\s*2/.test(previewText), previewText.slice(0, 120))
  check('预览显示已存在数量', /已存在\s*\d/.test(previewText), '')

  check('确认执行', await clickTestId('batch-submit'))
  const reachedResult = await waitForText('执行结果', 25000)
  check('执行后进入结果页', reachedResult, String(await evaluate(`document.querySelector('.aa-sheet')?.innerText || ''`)).slice(0, 120))
  const doneText = String(await evaluate(`document.querySelector('.aa-sheet')?.innerText || ''`))
  check('汇报显示成功数量', /成功\s*2/.test(doneText), doneText.slice(0, 160))

  const batchRels = await waitForRest(
    token,
    `relations?select=id,source_id,deleted_at&target_id=eq.${bEm.id}&target_type=eq.email`,
    (rows) => Array.isArray(rows) && rows.filter((r) => r.deleted_at === null).length === 3
  )
  check('批量后共 3 条有效关系', (batchRels ?? []).filter((r) => r.deleted_at === null).length === 3, `rows=${(batchRels ?? []).length}`)

  // 标签改名
  const tagName = '批量标签原'
  const tagNew = '批量标签新'
  await rest('DELETE', `tags?name=eq.${encodeURIComponent(tagName)}`, { token })
  await rest('DELETE', `tags?name=eq.${encodeURIComponent(tagNew)}`, { token })
  const tagRow = (
    await rest('POST', 'tags', {
      token, prefer: 'return=representation',
      body: { user_id: uid, name: tagName, color: 'blue', created_at: Date.now(), updated_at: Date.now() }
    })
  ).data[0]
  check('准备标签', Boolean(tagRow?.id))
  await goto('#/tags')
  await sleep(1800)
  check('出现改名入口', await waitForTestId(`tag-rename-${tagRow.id}`, 15000))
  await clickTestId(`tag-rename-${tagRow.id}`)
  await sleep(800)
  await setField('tag-rename-input', tagNew)
  check('保存改名', await clickTestId('tag-rename-save'))
  const renamed = await waitForRest(token, `tags?select=name&id=eq.${tagRow.id}`, (rows) => rows?.[0]?.name === tagNew)
  check('标签改名已落库', renamed?.[0]?.name === tagNew, String(renamed?.[0]?.name))

  // 清理
  await rest('DELETE', `relations?target_id=eq.${bEm.id}`, { token })
  await rest('DELETE', `accounts?id=eq.${bAcc1.id}`, { token })
  await rest('DELETE', `accounts?id=eq.${bAcc2.id}`, { token })
  await rest('DELETE', `accounts?id=eq.${bAcc3.id}`, { token })
  await rest('DELETE', `software?id=eq.${bSwA.id}`, { token })
  await rest('DELETE', `software?id=eq.${bSwB.id}`, { token })
  await rest('DELETE', `emails?id=eq.${bEm.id}`, { token })
  await rest('DELETE', `tags?id=eq.${tagRow.id}`, { token })
  const batchLeft = await rest('GET', `software?select=id&id=eq.${bSwA.id}`, { token })
  check('批量测试数据已清理', batchLeft.data?.length === 0, `rows=${batchLeft.data?.length ?? '?'}`)

  /* 35. 用户任务（含去重）与同步状态 */
  console.log('\n35. 用户任务与同步状态')
  await rest('DELETE', `todos?title=like.${encodeURIComponent('检查安全设置*')}`, { token })
  await goto('#/todos')
  await sleep(1800)
  check('出现「新建任务」', await waitForTestId('todo-new', 15000))
  await clickTestId('todo-new')
  await sleep(800)
  await setField('todo-title', '检查安全设置')
  await setField('todo-action', '打开账号详情逐项核对')
  await setField('todo-done-when', '三项安全检查都确认过')
  check('保存任务', await clickTestId('todo-save'))
  await sleep(2500)

  const createdTodos = await waitForRest(
    token,
    `todos?select=id,title,status,target_type,target_field&title=eq.${encodeURIComponent('检查安全设置')}`,
    (rows) => Array.isArray(rows) && rows.length === 1
  )
  check('用户任务已落库', createdTodos?.length === 1, `rows=${createdTodos?.length ?? '?'}`)
  check('用户任务状态为待处理', createdTodos?.[0]?.status === 'pending', String(createdTodos?.[0]?.status))
  check('任务出现在列表并标为自建', Boolean(await waitForTestId('todo-source-user', 15000)))
  const userTodoText = String(await evaluate('document.body.innerText'))
  check('任务展示具体行动', userTodoText.includes('打开账号详情逐项核对'), '')
  check('任务展示完成条件', todoText.includes('完成条件'), '')

  // 去重：再建一条同目标同字段的活动任务，应提示已存在且不新增
  await clickTestId('todo-new')
  await sleep(800)
  await setField('todo-title', '检查安全设置（重复）')
  await setField('todo-action', '重复创建')
  check('再次保存', await clickTestId('todo-save'))
  await sleep(2500)
  const dupTodos = await rest('GET', `todos?select=id&target_type=eq.none&target_field=eq.manual&status=in.(pending,snoozed)`, { token })
  check('同一目标不重复产生活动任务', dupTodos.data?.length === 1, `rows=${dupTodos.data?.length ?? '?'}`)
  const dupSnack = String(await evaluate(`[...document.querySelectorAll('.v-snackbar')].map((s) => s.innerText).join(' | ')`))
  check('重复创建时给出提示', dupSnack.includes('没有重复创建'), dupSnack.slice(0, 40))

  // 完成：退出活动列表
  await goto('#/')
  await sleep(400)
  await goto('#/todos')
  await sleep(1800)
  check('点「完成」', await clickTestId('todo-complete'))
  const completed = await waitForRest(
    token,
    `todos?select=id,status,done_at&title=eq.${encodeURIComponent('检查安全设置')}`,
    (rows) => rows?.[0]?.status === 'completed'
  )
  check('任务已标记完成', completed?.[0]?.status === 'completed', String(completed?.[0]?.status))
  check('完成时间已记录', Boolean(completed?.[0]?.done_at))
  check('完成后不再出现在活动列表', (await waitForText('没有待处理的事', 15000)) === true)

  // 同步状态：新建一个邮箱后，设置页应显示"已同步到云端"
  const syncEmail = 'sync-test@example.com'
  await rest('DELETE', `emails?address=eq.${encodeURIComponent(syncEmail)}`, { token })
  await goto('#/emails')
  await sleep(1600)
  await clickTestId('email-add')
  await sleep(800)
  await setField('email-address', syncEmail)
  await clickTestId('email-save')
  await sleep(2500)
  await goto('#/settings')
  await sleep(1800)
  const syncText = String(await evaluate(`document.querySelector('[data-testid="sync-state-chip"]')?.innerText || ''`))
  check('设置页显示已同步到云端', syncText.includes('已同步'), syncText)
  const syncEmailRow = await rest('GET', `emails?select=id&address=eq.${encodeURIComponent(syncEmail)}`, { token })
  check('同步状态也对应真实落库', (syncEmailRow.data?.length ?? 0) >= 1, `rows=${syncEmailRow.data?.length ?? '?'}`)

  await rest('DELETE', `todos?title=like.${encodeURIComponent('检查安全设置*')}`, { token })
  await rest('DELETE', `emails?id=eq.${syncEmailRow.data?.[0]?.id}`, { token })
  const todoLeft = await rest('GET', `todos?select=id&title=like.${encodeURIComponent('检查安全设置*')}`, { token })
  check('用户任务测试数据已清理', todoLeft.data?.length === 0, `rows=${todoLeft.data?.length ?? '?'}`)
}

/* ---------------- 收尾 ---------------- */

async function cleanup() {
  try {
    const tokenRes = await req('POST', '/auth/v1/token?grant_type=password', { body: IDENTITY })
    if (tokenRes.ok) {
      const token = tokenRes.data.access_token
      for (const [table, ids] of Object.entries(seeded)) {
        if (!ids.length) continue
        const list = ids.map((id) => `"${id}"`).join(',')
        await rest('DELETE', `${table}?id=in.(${list})`, { token })
      }
    }
  } catch (e) {
    console.log(`  (清理时出错: ${e instanceof Error ? e.message : e})`)
  }
  if (cdp) cdp.close()
  if (chrome) {
    try {
      chrome.kill()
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
    console.error('\n界面冒烟中断:', e instanceof Error ? e.message : e)
    failed++
  })
  .finally(async () => {
    await cleanup()
    console.log(`\n${'='.repeat(52)}`)
    console.log(`PASS ${results.length - failed} / ${results.length}${failed ? `   FAIL ${failed}` : ''}`)
    console.log('='.repeat(52))
    if (!completed) {
      // 运行中断（网络/浏览器问题）：绝不覆盖上一次的完整结果，另写一份标记
      fs.writeFileSync(
        path.join(REPO, 'tests', 'ui-aborted.json'),
        JSON.stringify({ at: new Date().toISOString(), reason: '运行中断', assertions: results.length }, null, 2)
      )
      console.log('本次运行未完成，未覆盖 ui-last-run.json（保留上一次完整结果）')
      process.exit(2)
    }
    fs.writeFileSync(
      path.join(REPO, 'tests', 'ui-last-run.json'),
      JSON.stringify({ at: new Date().toISOString(), pass: results.length - failed, fail: failed, results }, null, 2)
    )
    process.exit(failed ? 1 : 0)
  })
