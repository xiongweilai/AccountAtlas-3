/**
 * 可部署性检查：把 dist 放到**子路径**下跑起来，验证产物真的可移植。
 *
 * 为什么需要它：`vite build` 成功不代表产物能部署。子路径（如 /atlas/）、
 * 缺失资源的 404 行为、index.html 里相对路径是否解析正确，只有真跑一次才知道。
 *
 * 检查项：
 *   1. 子路径根 / 返回 index.html
 *   2. index.html 里的 JS/CSS 在子路径下可取到且 MIME 正确
 *   3. 不存在的资源返回 404（不被 index.html 掩盖）
 *   4. 前缀之外的路径返回 404
 *   5. 无头浏览器从子路径打开后能渲染出登录页（证明资源都加载成功）
 *
 * 用法：npm run test:deploy
 */

import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const PORT = 5181
const BASE = '/atlas'
const ORIGIN = `http://127.0.0.1:${PORT}`
const CHROME = process.env.AA_CHROME || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'

const results = []
let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  results.push({ name, pass: Boolean(ok), detail })
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${name}${detail ? '  — ' + detail : ''}`)
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function main() {
  console.log('Account Atlas 3 · 可部署性检查')
  console.log(`模拟部署在 ${BASE}/（端口 ${PORT}）\n`)

  if (!fs.existsSync(path.join(REPO, 'dist', 'index.html'))) {
    throw new Error('dist 不存在，先跑 npm run build')
  }

  const server = spawn(process.execPath, [path.join(REPO, 'scripts', 'serve.mjs')], {
    cwd: REPO,
    env: { ...process.env, PORT: String(PORT), BASE },
    stdio: 'ignore'
  })

  try {
    // 等服务起来
    let up = false
    for (let i = 0; i < 40; i++) {
      await sleep(200)
      try {
        const r = await fetch(`${ORIGIN}${BASE}/`)
        if (r.ok) {
          up = true
          break
        }
      } catch {
        /* 还没起来 */
      }
    }
    if (!up) throw new Error('本地静态服务未能启动')
    check('子路径服务已启动', true, `${ORIGIN}${BASE}/`)

    console.log('\n1. 静态资源可移植性')
    const index = await fetch(`${ORIGIN}${BASE}/`)
    const html = await index.text()
    check('子路径根返回 200', index.status === 200, `HTTP ${index.status}`)
    check('返回的是 index.html', html.includes('<div id="app">'))
    check('资源路径为相对路径（可移植的前提）', html.includes('src="./assets/'), '需 Vite base 为 "./"')

    const jsPath = /src="\.\/(assets\/[^"]+\.js)"/.exec(html)?.[1]
    const cssPath = /href="\.\/(assets\/[^"]+\.css)"/.exec(html)?.[1]
    check('index.html 引用了入口 JS', Boolean(jsPath), jsPath || '未找到')
    check('index.html 引用了入口 CSS', Boolean(cssPath), cssPath || '未找到')

    if (jsPath) {
      const jsRes = await fetch(`${ORIGIN}${BASE}/${jsPath}`)
      const body = await jsRes.text()
      check('子路径下 JS 可取到', jsRes.ok && body.length > 1000, `HTTP ${jsRes.status} len=${body.length}`)
      check('JS 的 MIME 正确', String(jsRes.headers.get('content-type')).includes('javascript'), jsRes.headers.get('content-type') || '')
    }
    if (cssPath) {
      const cssRes = await fetch(`${ORIGIN}${BASE}/${cssPath}`)
      check('子路径下 CSS 可取到', cssRes.ok, `HTTP ${cssRes.status}`)
    }

    console.log('\n2. PWA 资源')
    const manifestRes = await fetch(`${ORIGIN}${BASE}/manifest.webmanifest`)
    const manifestText = await manifestRes.text()
    let manifest = null
    try {
      manifest = JSON.parse(manifestText)
    } catch {
      /* 留空，后面断言会失败 */
    }
    check('manifest 可访问且是合法 JSON', manifestRes.ok && Boolean(manifest), `HTTP ${manifestRes.status}`)
    check('manifest MIME 正确', String(manifestRes.headers.get('content-type')).includes('manifest'), manifestRes.headers.get('content-type') || '')
    check('manifest 声明 standalone', manifest?.display === 'standalone', String(manifest?.display))
    check('manifest 有 name 与 start_url', Boolean(manifest?.name && manifest?.start_url), `${manifest?.name} / ${manifest?.start_url}`)

    const sizes = (manifest?.icons ?? []).map((i) => i.sizes)
    check('manifest 含 192 与 512 图标', sizes.includes('192x192') && sizes.includes('512x512'), sizes.join(','))
    check('manifest 含 maskable 图标', (manifest?.icons ?? []).some((i) => String(i.purpose).includes('maskable')), '')

    for (const icon of manifest?.icons ?? []) {
      const rel = String(icon.src).replace(/^\.\//, '')
      const res = await fetch(`${ORIGIN}${BASE}/${rel}`)
      const buf = Buffer.from(await res.arrayBuffer())
      // PNG 魔数 + 尺寸落在 IHDR 里
      const isPng = buf.length > 24 && buf[0] === 0x89 && buf.toString('latin1', 1, 4) === 'PNG'
      const w = isPng ? buf.readUInt32BE(16) : 0
      const h = isPng ? buf.readUInt32BE(20) : 0
      check(`图标 ${icon.sizes} 存在且尺寸正确`, res.ok && isPng && `${w}x${h}` === icon.sizes, `HTTP ${res.status} ${w}x${h}`)
    }

    const swRes = await fetch(`${ORIGIN}${BASE}/sw.js`)
    const swBody = await swRes.text()
    check('sw.js 可访问', swRes.ok, `HTTP ${swRes.status}`)
    check('sw.js MIME 正确', String(swRes.headers.get('content-type')).includes('javascript'), swRes.headers.get('content-type') || '')
    check('sw.js 注册了 fetch 处理器', swBody.includes("addEventListener('fetch'"), '')

    console.log('\n3. 404 行为')
    const missing = await fetch(`${ORIGIN}${BASE}/assets/definitely-missing.js`)
    check('缺失资源返回 404 而不是 index.html', missing.status === 404, `HTTP ${missing.status}`)
    const outside = await fetch(`${ORIGIN}/somewhere-else`)
    check('前缀之外的路径返回 404', outside.status === 404, `HTTP ${outside.status}`)
    const noSlash = await fetch(`${ORIGIN}${BASE}`)
    check('不带尾斜杠的前缀也可访问', noSlash.status === 200, `HTTP ${noSlash.status}`)

    console.log('\n4. 子路径下的真实渲染')
    const profile = path.join(os.tmpdir(), `aa3-deploy-${Date.now()}`)
    const domFile = path.join(os.tmpdir(), `aa3-dom-${Date.now()}.html`)
    const chrome = spawn(
      CHROME,
      [
        '--headless=new',
        '--disable-gpu',
        '--no-sandbox',
        '--disable-dev-shm-usage',
        `--user-data-dir=${profile}`,
        '--virtual-time-budget=9000',
        '--dump-dom',
        `${ORIGIN}${BASE}/`
      ],
      { stdio: ['ignore', fs.openSync(domFile, 'w'), 'ignore'] }
    )
    const exitCode = await new Promise((resolve) => chrome.on('exit', resolve))
    check('无头浏览器退出码为 0', exitCode === 0, `exit=${exitCode}`)

    const dom = fs.existsSync(domFile) ? fs.readFileSync(domFile, 'utf8') : ''
    check('子路径下 Vue 已挂载', dom.includes('v-application'), `domBytes=${dom.length}`)
    check('渲染出登录页文案', dom.includes('个人数字身份'), '')
    check('标题被路由改写', dom.includes('<title>登录 · Account Atlas 3</title>'), '')

    fs.rmSync(domFile, { force: true })
    fs.rmSync(profile, { recursive: true, force: true })
  } finally {
    server.kill()
  }
}

main()
  .catch((e) => {
    console.error('\n可部署性检查中断:', e instanceof Error ? e.message : e)
    failed++
  })
  .finally(() => {
    console.log(`\n${'='.repeat(52)}`)
    console.log(`PASS ${results.length - failed} / ${results.length}${failed ? `   FAIL ${failed}` : ''}`)
    console.log('='.repeat(52))
    fs.writeFileSync(
      path.join(REPO, 'tests', 'deploy-last-run.json'),
      JSON.stringify({ at: new Date().toISOString(), pass: results.length - failed, fail: failed, results }, null, 2)
    )
    process.exit(failed ? 1 : 0)
  })
