/* Helix 통합과학 오프라인 지원
 * - 설치할 때 첫 화면·교재 목록·교재 31개를 미리 받아 둠(처음 연 날부터 오프라인 가능)
 * - 화면(index.html)·교재 JSON: 인터넷 먼저, 안 되면 저장본 → 새로 올린 내용이 바로 반영
 * - assets(파일 이름에 버전이 붙음): 저장본 먼저. 새 화면이 더는 쓰지 않는 옛 파일은 지움
 * - 그림: 저장본을 바로 보여 주고 뒤에서 새로 받아 둠
 * - 다른 주소(서버 기록 저장 등)는 건드리지 않음
 */
const CACHE = 'jungtong-v104'
// 브라우저가 10분쯤 들고 있는 옛 파일을 건너뛰고 서버 것과 대조해서 받는다(안 그러면 새로 올려도 옛 화면이 또 열림)
const fresh = u => new Request(u, { cache: 'no-cache' })
const M = { ignoreVary: true }   // 서버가 'Vary: Origin'을 붙여도 저장본을 찾도록

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE)
    try {
      await c.addAll([fresh('./'), fresh('./content/index.json')])
      await c.add(fresh('./content/pre.json')).catch(() => {})
      await c.add(fresh('./content/exam.json')).catch(() => {})
      // 화면이 쓰는 프로그램 파일(js·css)도 미리
      const html = await (await c.match('./', M)).clone().text()
      const assets = [...new Set(html.match(/\.?\/?assets\/[\w.-]+/g) || [])].map(a => './' + a.replace(/^\.?\//, ''))
      await Promise.all(assets.map(a => c.add(a).catch(() => {})))
      const idx = await (await c.match('./content/index.json', M)).clone().json()
      await Promise.all(idx.map(i => c.add(fresh(`./content/lessons/${i.id}.json`)).catch(() => {})))
    } catch { /* 인터넷이 안 되면 다음에 다시 */ }
    await self.skipWaiting()
  })())
})
self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    const keys = await caches.keys()
    await Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))
    await self.clients.claim()
  })())
})

/** 새 index.html이 쓰는 assets만 남기고 옛 버전 파일은 지운다(저장 공간이 계속 늘지 않게) */
async function pruneAssets(html) {
  const keep = new Set((html.match(/assets\/[\w.-]+/g) || []).map(s => s.split('/').pop()))
  if (!keep.size) return
  const c = await caches.open(CACHE)
  for (const req of await c.keys()) {
    const u = new URL(req.url)
    // 화면에서 바로 불러오는 파일 + 나중에 불러오는 조각(이름에 버전이 같이 붙음)은 남기고, 목록에 없는 옛 js/css만 지움
    if (u.pathname.includes('/assets/') && /\.(js|css)$/.test(u.pathname) && !keep.has(u.pathname.split('/').pop())) {
      const age = Date.now() - (Number((await c.match(req, M))?.headers.get('x-jt-at')) || 0)
      if (age > 7 * 86400000) await c.delete(req)
    }
  }
}

async function put(c, req, res) {
  // 저장 시각을 적어 둔다(옛 파일 정리용)
  const body = await res.clone().blob()
  const h = new Headers(res.headers); h.set('x-jt-at', String(Date.now()))
  await c.put(req, new Response(body, { status: res.status, statusText: res.statusText, headers: h }))
}

async function networkFirst(req, isPage) {
  const c = await caches.open(CACHE)
  try {
    const res = await fetch(req.url, { cache: 'no-cache' })
    if (res.ok) {
      await put(c, isPage ? './' : req, res)
      if (isPage) res.clone().text().then(pruneAssets).catch(() => {})
    }
    return res
  } catch {
    const hit = isPage ? (await c.match('./', M)) : await c.match(req, { ignoreSearch: true, ignoreVary: true })
    if (hit) return hit
    throw new Error('offline')
  }
}
async function cacheFirst(req) {
  const c = await caches.open(CACHE)
  const hit = await c.match(req, M)
  if (hit) return hit
  const res = await fetch(req)
  if (res.ok) await put(c, req, res)
  return res
}
function staleWhileRevalidate(e) {
  const req = e.request
  const net = caches.open(CACHE).then(c => fetch(req).then(async res => { if (res.ok) await put(c, req, res); return res }))
  e.waitUntil(net.catch(() => {}))
  return caches.match(req, M).then(hit => hit || net)
}

self.addEventListener('fetch', e => {
  const req = e.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin) return
  if (req.mode === 'navigate' || url.pathname.endsWith('/index.html')) { e.respondWith(networkFirst(req, true)); return }
  if (url.pathname.includes('/assets/')) { e.respondWith(cacheFirst(req)); return }
  if (url.pathname.includes('/content/') && url.pathname.endsWith('.json')) { e.respondWith(networkFirst(req, false)); return }
  if (url.pathname.includes('/content/')) { e.respondWith(staleWhileRevalidate(e)); return }
})
