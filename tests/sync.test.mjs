import { test } from 'node:test'
import assert from 'node:assert/strict'
import { initialConfig, maxBytes } from '../extension/catalog.mjs'
import {
  activeConfig,
  download,
  profileView,
  registerCenter,
  schedule,
  saveLocal,
  updateSource,
  synchronize,
  alarm,
  intervalMinutes,
} from '../extension/sync.mjs'

import { bindingKey } from '../extension/connections.mjs'
import { pageContext } from '../extension/endpoints.mjs'
import { resolve, validate } from '../extension/routes.mjs'
import { scopeFor } from '../extension/threads.mjs'

const other = 'https://other.example.org/'
const bearer = { type: 'bearer', secret: 'fixture-reader' }
const url = 'https://center.example.com/'
const config = (revision, name = '团队助手') => {
  const data = initialConfig()
  data.revision = revision
  data.agents[0].name = name
  return data
}
function setup(t) {
  const local = {},
    session = {},
    alarms = new Map()
  const storage = (obj) => ({
    async get(keys) {
      const entries = Object.entries(obj).filter(([k]) => keys === null || [keys].flat().includes(k))
      return structuredClone(Object.fromEntries(entries))
    },
    async remove(keys) {
      for (const key of [keys].flat()) delete obj[key]
    },
    async set(data) {
      Object.assign(obj, structuredClone(data))
    },
  })
  const before = globalThis.fetch
  t.after(() => {
    globalThis.fetch = before
    delete globalThis.chrome
  })
  globalThis.chrome = {
    storage: { local: storage(local), session: storage(session) },
    permissions: { contains: async () => true },
    alarms: {
      get: async (k) => alarms.get(k),
      create: async (k, v) => alarms.set(k, v),
      clear: async (k) => alarms.delete(k),
    },
  }
  const requests = []
  globalThis.fetch = async (url, init) => {
    requests.push({ url, init })
    return Response.json(config(1))
  }
  return { local, session, alarms, requests }
}
test('Reject oversized documents and untrusted center URLs', async () => {
  await assert.rejects(
    download(url, '', async () => Response.json('a'.repeat(maxBytes))),
    /过大/,
  )
  for (const u of [
    'http://remote.example.org',
    'https://example.org/?key=x',
    'https://name@host.example.org/',
    'javascript:alert(1)',
  ])
    await assert.rejects(
      download(u, '', () => assert.fail('unexpected IO')),
      /HTTPS/,
    )
})
test('Fresh local has zero network I/O. Save stays independent of enabled centers and rejects stale writes', async (t) => {
  const { local, requests, alarms } = setup(t)
  assert.deepEqual(profileView().local, initialConfig())
  assert.equal(activeConfig().agents[0].source, 'local')
  await schedule()
  await synchronize({ force: true })
  await saveLocal(config(2, 'Local'))
  await assert.rejects(saveLocal(config(2)), /刷新/)
  assert.equal(requests.length, 0)
  assert.equal(alarms.size, 0)
  const { id } = await registerCenter({ url }, bearer)
  assert.equal(alarms.get(alarm).periodInMinutes, intervalMinutes)
  assert.equal(activeConfig(local.profile).agents[0].name, 'Local')
  await saveLocal(config(3, 'Local edit'))
  await synchronize()
  assert.equal(requests.length, 1)
  await updateSource(id, { enabled: false })
  await synchronize({ force: true })
  assert.equal(requests.length, 1)
  assert.equal(alarms.size, 0)
  assert.equal(local.profile.local.agents[0].name, 'Local edit')
  await updateSource(id, { enabled: true })
  assert(alarms.has(alarm))
})
test('Higher weight, local tie, then insertion order per ID. Changing sources restores losing records', async (t) => {
  const { local } = setup(t)
  const first = await registerCenter({ url, name: 'A' })
  const second = await registerCenter({ url: other, name: 'B' })
  const winner = () => activeConfig(local.profile).agents[0].source
  assert.equal(activeConfig(local.profile).duplicateCount, 2)
  assert.equal(winner(), 'local')
  await updateSource('local', { weight: 99 })
  assert.equal(winner(), first.id)
  await updateSource(second.id, { weight: 110 })
  assert.equal(winner(), second.id)
  await updateSource('local', { weight: 110 })
  assert.equal(winner(), 'local')
  await updateSource(first.id, { weight: 120 })
  await updateSource(second.id, { weight: 120 })
  assert.equal(winner(), first.id)
  await updateSource(first.id, { enabled: false })
  assert.equal(winner(), second.id)
  await updateSource(second.id, { remove: true })
  assert.equal(winner(), 'local')
  assert.equal(activeConfig(local.profile).sourceCount, 0)
  assert.equal(local.profile.centers[0].snapshot.agents.length, 1)
  for (const weight of [-1, 1000, 0.5, '50', null])
    await assert.rejects(updateSource('local', { weight }), /权重/)
})
test('Same names with distinct IDs coexist. Matching and parameters stay with each winning source', () => {
  const raw = profileView(),
    foreign = structuredClone(raw.local)
  const local = raw.local
  local.rules[1].params = [{ name: 'case_no', source: 'caseId', format: 'digits', required: true }]
  foreign.agents[0].id = 'team'
  foreign.rules[1].agents = foreign.rules[2].agents = ['team']
  foreign.rules[1].params = [{ kind: 'fixed', name: 'dept', source: 'service', format: 'id', required: true }]
  foreign.rules[1].initialPrompt = '{{dept}}'
  foreign.retention.chats = 3
  raw.centers.push({ id: 'other', name: 'Other', weight: 100, enabled: true, snapshot: foreign })
  const merged = activeConfig(raw)
  const href = 'https://docs.example.com/?caseId=001'
  const a = pageContext(merged, href),
    b = pageContext(merged, href, 'local', {}, 'team')
  assert.deepEqual(a.ids, ['assistant', 'team'])
  assert.equal(a.ruleId, 'docs')
  assert.equal(b.ruleId, 'other:docs')
  assert.deepEqual({ ...a.values }, { case_no: '001' })
  assert.deepEqual({ ...b.values }, { dept: 'service' })
  assert.equal(b.source, 'other')
  assert.equal(merged.retention.chats, 3)
  assert.notEqual(scopeFor(8, a, merged.rules[1]), scopeFor(8, b, merged.rules[4]))
  assert.deepEqual(pageContext(merged, 'https://docs.example.com').ids, [])
  assert.deepEqual(pageContext(merged, 'https://docs.example.com', 'local', {}, 'team').ids, a.ids)
  assert.equal(resolve(merged, href, 'team').rule.initialPrompt, '{{dept}}')
  assert.throws(() => validate(merged))
  assert.deepEqual(foreign.rules[1].agents, ['team'])
})
test('A lost ID neither becomes a ban nor leaks a rule to another source. Real bans override all weights', () => {
  const raw = profileView(),
    foreign = config(1)
  foreign.rules[1].params = [{ name: 'record', source: 'sensitiveId', format: 'digits', required: true }]
  raw.centers.push({ id: 'team', name: 'A', weight: 40, enabled: true, snapshot: foreign })
  const href = 'https://docs.example.com/?sensitiveId=765'
  const page = pageContext(activeConfig(raw), href)
  assert.deepEqual(page.ids, ['assistant'])
  assert.equal(page.values.record, undefined)
  raw.local.rules = raw.local.rules.slice(0, 1)
  assert.equal(pageContext(activeConfig(raw), href).enabled, false)
  raw.local = initialConfig()
  foreign.rules[1].agents = []
  delete foreign.rules[1].params
  const blocked = pageContext(activeConfig(raw), href)
  assert.equal(blocked.enabled, false)
  assert.equal(blocked.source, 'team')
  assert.equal(blocked.ruleId, 'team:docs')
})
test('Pre-merge profiles migrate once, keeping local, previous active status and scoped session credentials', async (t) => {
  const { local, session, requests } = setup(t)
  local.profile = { mode: 'server', local: config(5, 'Browser'), server: { url, snapshot: config(1) } }
  local.syncState = { ok: true, checked: Date.now() }
  session.reader = { url, token: bearer.secret }
  assert.equal(profileView({ ...local.profile, mode: 'local' }).centers[0].enabled, false)
  await schedule()
  await schedule()
  assert.equal(local.profile.version, 2)
  assert.equal(local.profile.centers.length, 1)
  assert.equal(local.profile.local.revision, 5)
  assert.equal(local.profile.centers[0].enabled, true)
  assert.equal(local.syncStates.legacy.ok, true)
  assert(!session.reader && !local.syncState)
  assert(!JSON.stringify(local).includes(bearer.secret))
  await synchronize({ force: true })
  assert.equal(requests[0].init.headers.Authorization, 'Bearer ' + bearer.secret)
  assert.equal(activeConfig(local.profile).agents[0].source, 'local')
})
test('Bad, missing or conflicting responses never replace a good snapshot or persist remote error bodies', async (t) => {
  const { local, session } = setup(t)
  const { id } = await registerCenter({ url }, bearer)
  globalThis.fetch = async () => Response.json(config(3))
  await synchronize({ force: true })
  for (const [reply, pattern] of [
    [() => Response.json(config(2)), /旧版本/],
    [() => Response.json(config(3, 'conflict')), /冲突/],
    [() => new Response('not json', { headers: { 'Content-Type': 'application/json' } }), /JSON/],
    [() => new Response('private-failure', { status: 401 }), /令牌/],
    [
      () => {
        throw new TypeError('private-failure')
      },
      /网络/,
    ],
    [() => Response.json({}), /配置/],
  ]) {
    globalThis.fetch = async () => reply()
    const result = await synchronize({ force: true, id })
    assert.equal(result.ok, false)
    assert.match(result.message, pattern)
    assert.deepEqual(local.profile.centers[0].snapshot, config(3))
    assert(!JSON.stringify(local).includes('private-failure'))
  }
  await assert.rejects(registerCenter({ url }, { type: 'bearer', secret: 'replacement' }, id))
  assert(JSON.stringify(session).includes(bearer.secret))
  assert(!JSON.stringify(session).includes('replacement'))
})
test('Coalesces polls, pins credentials to a document, refuses silent downgrade, deletes only matching keys', async (t) => {
  const { local, session, requests } = setup(t)
  const a = await registerCenter({ url: url + 'nested' }, bearer)
  const b = await registerCenter({ url: other }, { headers: [{ name: 'X-Read', value: 'another-value' }] })
  assert.equal(requests[0].url, url + 'nested/api/config')
  assert.equal(requests[0].init.headers.Authorization, 'Bearer ' + bearer.secret)
  assert.equal(requests[1].init.headers.Authorization, undefined)
  assert.equal(requests[1].init.headers['X-Read'], 'another-value')
  assert(!JSON.stringify(local).includes('another-value'))
  const sync = () => synchronize({ force: true, id: a.id })
  await Promise.all([sync(), sync()])
  assert.equal(requests.length, 3)
  const key = Object.keys(session).find((k) => k.startsWith('registry:' + a.id))
  session[key].destination = other
  assert.equal((await sync()).ok, false)
  delete session[key]
  assert.match((await sync()).message, /重新认证/)
  await assert.rejects(registerCenter({ url: other }, bearer, a.id), /刷新/)
  await assert.rejects(registerCenter({ url: other }), /已添加/)
  assert.equal(requests.length, 3)
  const ga = bindingKey(a.id, config(1).agents[0]),
    gb = bindingKey(b.id, config(1).agents[0])
  session[ga] = { nonce: 'A' }
  session[gb] = { nonce: 'B' }
  await registerCenter({ url: url + 'nested' }, bearer, a.id)
  assert.equal((await sync()).ok, true)
  await updateSource(a.id, { remove: true })
  assert(!session[ga] && session[gb])
  assert(!JSON.stringify(session).includes(bearer.secret))
  assert(JSON.stringify(session).includes('another-value'))
  assert(!local.syncStates[a.id])
})
test('Concurrent polls and local edits commit independently even if a center stops responding', async (t) => {
  const { local } = setup(t)
  const { id } = await registerCenter({ url })
  await registerCenter({ url: other })
  const stuck = Promise.withResolvers(),
    started = Promise.withResolvers()
  globalThis.fetch = async (target) => {
    if (target.startsWith(url)) {
      started.resolve()
      return stuck.promise
    }
    return Response.json(config(2))
  }
  const sync = synchronize({ force: true })
  await started.promise
  await saveLocal(config(2, 'My edit'))
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(local.profile.centers[1].snapshot.revision, 2)
  stuck.resolve(new Response(null, { status: 503 }))
  const result = await sync
  assert.equal(result.count, 1)
  assert.equal(result.failed, 1)
  assert.equal(local.syncStates[id].ok, false)
  assert.equal(local.profile.local.agents[0].name, 'My edit')
  assert.equal(local.profile.centers[0].snapshot.revision, 1)
})
for (const action of ['disable', 'remove', 'reauthenticate'])
  test('Stale response cannot undo ' + action, async (t) => {
    const { local } = setup(t)
    const { id } = await registerCenter({ url })
    const flight = Promise.withResolvers(),
      started = Promise.withResolvers()
    globalThis.fetch = async () => {
      started.resolve()
      return flight.promise
    }
    const sync = synchronize({ force: true })
    await started.promise
    if (action === 'reauthenticate') {
      globalThis.fetch = async () => Response.json(config(2))
      await registerCenter({ url }, bearer, id)
    } else await updateSource(id, action === 'disable' ? { enabled: false } : { remove: true })
    flight.resolve(Response.json(config(10)))
    assert.equal((await sync).results[0].skipped, true)
    if (action === 'remove') assert.equal(local.profile.centers.length, 0)
    else assert.equal(local.profile.centers[0].snapshot.revision, action === 'disable' ? 1 : 2)
  })
test('A browser-wide fallback cannot expand a listed site, bypass its condition or override a blocked page', () => {
  const p = profileView()
  p.local.rules = p.local.rules.filter((rule) => rule.host === '*')
  const shared = config(1, 'Team')
  shared.agents[0].id = 'specialist'
  const site = shared.rules[1]
  shared.rules = [site]
  site.agents = ['specialist']
  site.params = [{ source: 'request', name: 'caseId', format: 'digits', required: true }]
  site.when = { source: 'scope', equals: 'case' }
  p.centers.push({ id: 'r', name: 'Shared', weight: 10, enabled: true, snapshot: shared })
  const active = activeConfig(p)
  assert.deepEqual(pageContext(active, 'https://example.org/').ids, ['assistant'])
  assert.deepEqual(
    pageContext(active, 'https://docs.example.com/?scope=case&request=001', 'local', {}, 'assistant').ids,
    ['specialist'],
  )
  const blocked = pageContext(active, 'https://docs.example.com/?scope=other&request=001')
  assert.deepEqual(blocked.available, ['specialist'])
  assert.deepEqual(blocked.ids, [])
  assert.equal(active.agents.length, 2)
})
test('Two registrations for the same document cannot both commit and reauth does not enable a disabled source', async (t) => {
  const { local, session, alarms } = setup(t)
  const results = await Promise.allSettled([registerCenter({ url }, bearer), registerCenter({ url }, bearer)])
  assert.equal(results.filter((x) => x.status === 'fulfilled').length, 1)
  assert.equal(local.profile.centers.length, 1)
  const { id } = local.profile.centers[0]
  await updateSource(id, { enabled: false })
  await registerCenter({ url }, { type: 'bearer', secret: 'replacement' }, id)
  assert(!JSON.stringify(session).includes(bearer.secret))
  assert(JSON.stringify(session).includes('replacement'))
  assert.equal(alarms.size, 0)
  assert.equal(activeConfig(local.profile).sourceCount, 0)
})
test('Permission removal keeps the snapshot without making further requests', async (t) => {
  const { local, requests } = setup(t)
  const { id } = await registerCenter({ url }, bearer)
  chrome.permissions.contains = async () => false
  assert.equal((await synchronize({ force: true, id })).ok, false)
  await assert.rejects(registerCenter({ url: other }, bearer), /授权/)
  assert.equal(requests.length, 1)
  assert.equal(local.profile.centers[0].snapshot.revision, 1)
})
