/* Account Atlas 3 · Service Worker
 *
 * 目的只有两个：让 App 可以"添加到主屏幕"，以及断网时至少能打开外壳。
 * 刻意保守，避免出现"发版后还跑旧 bundle"这类最难查的问题：
 *
 *   - 导航请求：网络优先；失败才回落到缓存的 index.html
 *   - /assets/*（文件名带内容哈希，天然不可变）：缓存优先
 *   - 其他同源 GET：网络优先，成功顺手缓存
 *   - 跨域请求（Supabase、字体 CDN）：一律不拦
 *
 * 缓存版本变了会清掉旧缓存。index.html 永远以网络为准，所以发版不会卡住。
 */

const SHELL_CACHE = 'atlas-shell-v1'
const ASSET_CACHE = 'atlas-assets-v1'
const SHELL_URL = new URL('./', self.registration.scope).href

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      try {
        const cache = await caches.open(SHELL_CACHE)
        await cache.add(new Request(SHELL_URL, { cache: 'reload' }))
      } catch {
        // 离线安装时拿不到外壳不算致命，下次联网再补
      }
      await self.skipWaiting()
    })()
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keep = new Set([SHELL_CACHE, ASSET_CACHE])
      const keys = await caches.keys()
      await Promise.all(keys.filter((k) => !keep.has(k)).map((k) => caches.delete(k)))
      await self.clients.claim()
    })()
  )
})

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return

  let url
  try {
    url = new URL(req.url)
  } catch {
    return
  }
  if (url.origin !== self.location.origin) return

  if (req.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const res = await fetch(req)
          const copy = res.clone()
          caches.open(SHELL_CACHE).then((c) => c.put(SHELL_URL, copy)).catch(() => {})
          return res
        } catch {
          const hit = await caches.match(SHELL_URL)
          return hit || Response.error()
        }
      })()
    )
    return
  }

  if (url.pathname.includes('/assets/')) {
    event.respondWith(
      (async () => {
        const hit = await caches.match(req)
        if (hit) return hit
        const res = await fetch(req)
        const copy = res.clone()
        caches.open(ASSET_CACHE).then((c) => c.put(req, copy)).catch(() => {})
        return res
      })()
    )
    return
  }

  event.respondWith(
    (async () => {
      try {
        const res = await fetch(req)
        if (res.ok) {
          const copy = res.clone()
          caches.open(ASSET_CACHE).then((c) => c.put(req, copy)).catch(() => {})
        }
        return res
      } catch {
        const hit = await caches.match(req)
        return hit || Response.error()
      }
    })()
  )
})
