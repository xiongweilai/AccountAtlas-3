import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * 固定端口的静态服务：默认 5180，禁用缓存，重建后刷新即可看到新版。
 *
 * 环境变量：
 *   PORT  端口（默认 5180）
 *   BASE  部署在子路径时使用，例如 BASE=/atlas  → 访问 http://127.0.0.1:5180/atlas/
 *
 * 说明：App 用 hash 路由且 Vite base 为 './'，所以同一个 dist 放在根路径或子路径都能跑。
 * 这里刻意把"对外前缀"和"磁盘目录"分开，用来在本地复现子路径部署。
 */
const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist')
const port = Number(process.env.PORT || 5180)
const base = (process.env.BASE || '/').replace(/\/+$/, '') // '' 或 '/atlas'

const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8'
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, { 'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0', ...headers })
  res.end(body)
}

http
  .createServer((req, res) => {
    let url = decodeURIComponent((req.url || '/').split('?')[0])

    // 子路径部署：/atlas/assets/x.js → /assets/x.js
    if (base) {
      if (url === base) url = '/'
      else if (url.startsWith(`${base}/`)) url = url.slice(base.length)
      else return send(res, 404, 'Not Found', { 'Content-Type': 'text/plain; charset=utf-8' })
    }

    let file = path.join(dist, url)
    if (!file.startsWith(dist)) return send(res, 403, 'Forbidden')

    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      // 带扩展名却不存在 = 真的缺资源，别用 index.html 掩盖
      if (path.extname(url)) return send(res, 404, 'Not Found', { 'Content-Type': 'text/plain; charset=utf-8' })
      file = path.join(dist, 'index.html')
    }

    const ext = path.extname(file).toLowerCase()
    res.writeHead(200, {
      'Content-Type': types[ext] || 'application/octet-stream',
      'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
      Pragma: 'no-cache',
      Expires: '0'
    })
    fs.createReadStream(file).pipe(res)
  })
  .listen(port, '127.0.0.1', () => {
    console.log(`Account Atlas 3 → http://127.0.0.1:${port}${base}/`)
  })
