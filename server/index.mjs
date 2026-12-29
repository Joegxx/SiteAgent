import { setLanguage, tr } from '../extension/i18n.mjs'
import { createServer } from 'node:http'
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID, timingSafeEqual } from 'node:crypto'
import { initialConfig, checkCatalog, maxBytes } from '../extension/catalog.mjs'
import { validToken } from '../extension/connections.mjs'

const assets = new Map([
  ['/', '../extension/options.html'],
  ['/options.css', '../extension/options.css'],
  ['/bridge.svg', '../extension/bridge.svg'],
  ['/options.mjs', './center.mjs'],
  ...[
    'dom',
    'templates',
    'i18n',
    'en',
    'common-en',
    'editor',
    'extraction',
    'context-schema',
    'context-engine',
    'standard-context',
    'task-mode',
    'context-editor',

    'connections',
    'agent-schema',
    'standard-agent-schema',
    'labels',
    'routes',
    'catalog',
    'http',
  ].map((name) => ['/' + name + '.mjs', '../extension/' + name + '.mjs']),
])
const types = { html: 'text/html', css: 'text/css', mjs: 'text/javascript', svg: 'image/svg+xml' }

function authorized(req, token) {
  if (!token) return false
  const actual = Buffer.from(req.headers.authorization || '')
  const expected = Buffer.from('Bearer ' + token)
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}
function json(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(data))
}
async function body(req) {
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) throw Error(tr('仅接受 JSON'))
  const parts = []
  let bytes = 0
  for await (const chunk of req) {
    bytes += chunk.length
    if (bytes > maxBytes) throw Error(tr('配置过大'))
    parts.push(chunk)
  }
  let snapshot
  try {
    snapshot = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(parts)))
  } catch {
    throw Error(tr('无效 JSON'))
  }
  return checkCatalog(snapshot)
}

export async function createCenter({ directory, adminToken, readerToken, publicRead = false }) {
  if (!validToken(adminToken) || adminToken.length < 24)
    throw Error(tr('请设置至少 24 位的 SITEAGENT_ADMIN_TOKEN'))
  if (!publicRead && (!validToken(readerToken) || readerToken.length < 24 || readerToken === adminToken))
    throw Error(tr('请用独立的至少 24 位令牌设置 SITEAGENT_READ_TOKEN'))
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const file = join(directory, 'config.json')
  async function persist(config) {
    const tmp = join(directory, '.snapshot-' + randomUUID())
    try {
      await writeFile(tmp, JSON.stringify(config), { flag: 'wx', mode: 0o600, flush: true })
      await rename(tmp, file)
    } finally {
      await unlink(tmp).catch(() => {})
    }
  }
  let live
  try {
    live = checkCatalog(JSON.parse(await readFile(file, 'utf8')))
  } catch (e) {
    if (e.code !== 'ENOENT') throw Error(tr('无法加载 config.json，请检查内容与访问权限。'))
    live = initialConfig()
    await persist(live)
  }
  // One process owns a data directory. Serialize compare-and-swap with the disk write.
  let writing = Promise.resolve()
  async function handle(req, res) {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'",
    )
    const path = req.url
    if (req.method === 'GET' && assets.has(path)) {
      const name = assets.get(path)
      const bytes = await readFile(new URL(name, import.meta.url))
      res.writeHead(200, { 'Content-Type': types[name.split('.').at(-1)] + '; charset=utf-8' })
      return res.end(bytes)
    }
    if (path !== '/api/config' && path !== '/api/admin') return json(res, 404, { error: '未知地址' })
    const read = req.method === 'GET' && path === '/api/config'
    if (!(read ? publicRead || authorized(req, readerToken) : authorized(req, adminToken)))
      return json(res, 401, { error: '令牌无效或缺少权限' })
    if (req.method === 'GET') {
      res.setHeader('ETag', '"' + live.revision + '"')
      return json(res, 200, live)
    }
    if (path !== '/api/config' || req.method !== 'PUT') return json(res, 405, { error: '不支持的操作' })
    let snapshot
    try {
      snapshot = await body(req)
    } catch (e) {
      return json(res, 400, { error: e.message })
    }
    const update = writing.then(async () => {
      if (req.headers['if-match'] !== '"' + live.revision + '"' || snapshot.revision !== live.revision + 1)
        return json(res, 409, { error: '版本冲突。请刷新页面并基于最新版本重新编辑。' })
      await persist(snapshot)
      live = snapshot
      return json(res, 200, live)
    })
    writing = update.catch(() => {})
    return update
  }
  const server = createServer({ requestTimeout: 15000, headersTimeout: 10000 }, (req, res) => {
    handle(req, res).catch(() => {
      if (res.headersSent) return res.destroy()
      json(res, 500, { error: '配置中心暂不可用，请检查存储状态' })
    })
  })
  return server
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const env = process.env
  const locale = env.SITEAGENT_LANGUAGE || Intl.DateTimeFormat().resolvedOptions().locale
  setLanguage(locale.startsWith('zh') ? 'zh-CN' : 'en')
  const center = await createCenter({
    directory: resolve((env.SITEAGENT_DATA ?? env.AGENT_BRIDGE_DATA) || 'data'),
    adminToken: env.SITEAGENT_ADMIN_TOKEN ?? env.AGENT_BRIDGE_ADMIN_TOKEN,
    readerToken: env.SITEAGENT_READ_TOKEN ?? env.AGENT_BRIDGE_READ_TOKEN,
    publicRead: (env.SITEAGENT_PUBLIC_READ ?? env.AGENT_BRIDGE_PUBLIC_READ) === '1',
  })
  const host = env.HOST || '127.0.0.1'
  center.listen(Number(env.PORT || 8787), host, () =>
    console.log('SiteAgent · http://' + host + ':' + center.address().port + '/'),
  )
}
