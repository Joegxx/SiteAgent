import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createCenter } from '../server/index.mjs'
import { download } from '../extension/sync.mjs'
import { initialConfig, maxBytes } from '../extension/catalog.mjs'

async function fixture(t, options = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'siteagent-'))
  const adminToken = randomUUID(),
    readerToken = randomUUID()
  const settings = { directory, adminToken, readerToken, ...options }
  const server = await createCenter(settings)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    server.close()
    await rm(directory, { recursive: true, force: true })
  })
  const url = 'http://127.0.0.1:' + server.address().port + '/'
  const get = (path, token) =>
    fetch(url + path, { headers: token ? { Authorization: 'Bearer ' + token } : {} })
  const put = (data, version = 1, token = adminToken) =>
    fetch(url + 'api/config', {
      method: 'PUT',
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
        'If-Match': '"' + version + '"',
      },
      body: typeof data === 'string' ? data : JSON.stringify(data),
    })
  return { settings, url, get, put, server, readerToken, adminToken, directory }
}
test('Private reads, separate admin permission, static allowlist', async (t) => {
  const { get, put, readerToken, adminToken, url } = await fixture(t)
  assert.equal((await get('api/config')).status, 401)
  assert.equal((await get('api/admin', readerToken)).status, 401)
  assert.equal((await get('api/admin', adminToken)).status, 200)
  assert.equal((await put({ ...initialConfig(), revision: 2 }, 1, readerToken)).status, 401)
  assert.deepEqual(await download(url, readerToken), initialConfig())
  for (const path of [
    'data/config.json',
    'server/index.mjs',
    'manifest.json',
    '.env',
    'panel.mjs',
    '../team.json',
  ])
    assert.equal((await get(path)).status, 404)
  const html = await get('')
  assert.match(html.headers.get('content-security-policy'), /frame-ancestors 'none'/)
  assert(!(await html.text()).includes(adminToken))
})
test('Concurrent publish has one winner, stored revision survives restart', async (t) => {
  const { settings, server, put, get, adminToken, directory } = await fixture(t)
  const a = { ...initialConfig(), revision: 2 },
    b = structuredClone(a)
  b.agents[0].name = '另一版本'
  const results = await Promise.all([put(a), put(b)])
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409])
  const stored = results[0].ok ? a : b
  assert.deepEqual(await (await get('api/admin', adminToken)).json(), stored)
  assert.deepEqual(JSON.parse(await readFile(join(directory, 'config.json'), 'utf8')), stored)
  assert.equal((await put({ ...a, revision: 4 }, 2)).status, 409)
  assert.equal((await put({ ...a, revision: 3 }, 1)).status, 409)
  await new Promise((resolve) => server.close(resolve))
  const next = await createCenter(settings)
  next.listen(0, '127.0.0.1')
  await once(next, 'listening')
  t.after(() => next.close())
  assert.deepEqual(await download('http://127.0.0.1:' + next.address().port, settings.readerToken), stored)
})
test('Reject malformed or oversized payloads, secrets and unexpected configuration keys', async (t) => {
  const { put, get, readerToken } = await fixture(t)
  const config = { ...initialConfig(), revision: 2 }
  config.agents[0].connection.token = 'example'
  assert.equal((await put(config)).status, 400)
  delete config.agents[0].connection.token
  config.agents[0].task = 'password=example'
  assert.equal((await put(config)).status, 400)
  for (const body of ['{', '[]', 'x'.repeat(maxBytes + 1)]) assert.equal((await put(body)).status, 400)
  assert.equal((await (await get('api/config', readerToken)).json()).revision, 1)
})
test('No implicit anonymous access or weak/equal credentials', async (t) => {
  await assert.rejects(createCenter({ adminToken: 'weak' }), /ADMIN_TOKEN/)
  const same = randomUUID()
  await assert.rejects(createCenter({ adminToken: same, readerToken: same }), /READ_TOKEN/)
  const { get, put } = await fixture(t, { publicRead: true })
  assert.equal((await get('api/config')).status, 200)
  assert.equal((await put({ ...initialConfig(), revision: 2 }, 1, 'wrong')).status, 401)
})
test('Never reset unreadable stored configuration on boot', async (t) => {
  const { settings, directory } = await fixture(t)
  const file = join(directory, 'config.json')
  await writeFile(file, 'invalid')
  await assert.rejects(createCenter(settings), /无法加载/)
  assert.equal(await readFile(file, 'utf8'), 'invalid')
})
