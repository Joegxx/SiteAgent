import test from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { initialConfig, maxBytes } from '../extension/catalog.mjs'
import {
  registries,
  normalizeCenter,
  normalizeAuth,
  registryRequest,
  fetchCatalog,
  destination,
} from '../extension/registry.mjs'

const url = 'https://catalog.example.org/bridge/'
const doc = initialConfig()
const payload = JSON.stringify(doc)
const bearer = { type: 'bearer', secret: 'reader' }
const api = (kind, params = {}) => ({ url, kind, params })
async function check(center, auth, body, expected, verify) {
  let called = 0
  const catalog = await fetchCatalog(center, auth, async (target, init) => {
    called++
    assert.equal(target, url + expected)
    assert.equal(init.method, 'GET')
    assert.equal(init.credentials, 'omit')
    assert.equal(init.redirect, 'error')
    assert.equal(init.referrerPolicy, 'no-referrer')
    assert.equal(init.cache, 'no-store')
    assert.equal(init.body, undefined)
    assert(init.signal)
    verify(init.headers)
    return typeof body === 'string' ? new Response(body) : Response.json(body)
  })
  assert.equal(called, 1)
  assert.deepEqual(catalog, doc)
}
test('Native and direct HTTP share one source family. Equivalent destinations cannot be registered twice', async () => {
  assert.deepEqual(Object.keys(registries), ['siteagent', 'nacos', 'apollo', 'consul'])
  await check({ url }, bearer, doc, 'api/config', (h) => assert.equal(h.Authorization, 'Bearer reader'))
  const direct = { url: url + 'config.json', kind: 'siteagent', params: { format: 'json' } }
  await check(direct, { type: 'basic', secret: 'test:demo:pass' }, payload, 'config.json', (h) => {
    assert.equal(h.Authorization, 'Basic ' + Buffer.from('test:demo:pass').toString('base64'))
  })
  assert.equal(destination({ url }), destination({ ...direct, url: url + 'api/config' }))
  assert.notEqual(destination(direct), destination({ url }))
})
test('Nacos v3 understands data.content, namespaceId and accessToken without a duplicate /nacos or URL token', async () => {
  const center = {
    ...api('nacos', { group: 'SUPPORT', dataId: 'agents.json', namespace: 'demo one' }),
    url: url + 'nacos',
  }
  await check(
    center,
    { type: 'nacos', secret: 'key-abc', headers: [{ name: 'X-Region', value: 'east' }] },
    { code: 0, data: { success: true, content: payload } },
    'nacos/v3/client/cs/config?dataId=agents.json&groupName=SUPPORT&namespaceId=demo+one',
    (h) => {
      assert.equal(h.accessToken, 'key-abc')
      assert.equal(h['X-Region'], 'east')
      assert.equal(h.Authorization, undefined)
    },
  )
  assert.equal(destination(api('nacos')), destination({ ...api('nacos'), url: url + 'nacos/' }))
})
test('Nacos v2 envelope and v1 raw response use different keys for the namespace', async () => {
  const params = { group: 'one', namespace: 'env' }
  await check(
    api('nacos', { ...params, version: '2' }),
    bearer,
    { code: 0, data: payload },
    'nacos/v2/cs/config?dataId=siteagent.json&group=one&namespaceId=env',
    (h) => assert.equal(h.Authorization, 'Bearer reader'),
  )
  await check(
    api('nacos', { ...params, version: '1' }),
    {},
    payload,
    'nacos/v1/cs/configs?dataId=siteagent.json&group=one&tenant=env',
    (h) => assert(!h.Authorization),
  )
})
test('Apollo reads the requested key and signs the actual encoded request path', async () => {
  const path = 'configs/shop/east/application'
  await check(
    api('apollo', { app: 'shop', cluster: 'east', property: 'bot.catalog' }),
    { type: 'apollo', secret: 'demo-secret' },
    { configurations: { 'bot.catalog': payload, siteagent: 'not this' } },
    path,
    (h) => {
      assert.match(h.Timestamp, /^\d{13}$/)
      const signature = createHmac('sha1', 'demo-secret')
        .update(h.Timestamp + '\n/bridge/' + path)
        .digest('base64')
      assert.equal(h.Authorization, 'Apollo shop:' + signature)
    },
  )
  assert.notEqual(
    destination(api('apollo', { property: 'one' })),
    destination(api('apollo', { property: 'two' })),
  )
  await check(
    api('apollo', { namespace: 'agents.json' }),
    {},
    { configurations: { content: payload } },
    'configs/siteagent/default/agents.json',
    (h) => assert(!h.Timestamp),
  )
})
test('Consul requests a raw value with escaped segments and optional datacenter and ACL token', async () => {
  await check(
    api('consul', { key: 'teams/field ops/site.json', dc: 'east' }),
    { type: 'consul', secret: 'acl-read' },
    payload,
    'v1/kv/teams/field%20ops/site.json?dc=east&raw',
    (h) => {
      assert.equal(h['X-Consul-Token'], 'acl-read')
      assert.equal(h.Authorization, undefined)
    },
  )
  assert.equal(registryRequest(api('consul')).url, url + 'v1/kv/siteagent/config?raw')
})
test('Rejects unexpected fields from remote catalogs, invalid envelopes, oversized replies and redirect errors', async () => {
  for (const [center, body] of [
    [api('apollo'), { configurations: { wrong: payload } }],
    [api('apollo', { namespace: 'site.json', property: 'other' }), { configurations: { content: payload } }],
    [api('nacos'), { code: 403, data: { content: payload } }],
    [api('nacos'), { code: 0, data: { success: false, content: payload } }],
    [
      api('nacos'),
      { code: 0, data: { content: JSON.stringify({ ...doc, headers: [{ name: 'X-Test', value: 'abc' }] }) } },
    ],
    [api('consul'), { ...doc, weight: 999 }],
    [api('nacos', { version: '2' }), { code: 0, data: 'x'.repeat(maxBytes * 4) }],
  ])
    await assert.rejects(fetchCatalog(center, {}, async () => Response.json(body)))
  for (const code of [301, 401, 403, 404, 503])
    await assert.rejects(fetchCatalog(api('consul'), {}, async () => new Response(payload, { status: code })))
})
test('Credentials cannot be stored in location fields and a reader cannot override browser or protocol headers', async () => {
  for (const params of [
    api('__proto__'),
    api('other'),
    api('consul', { key: '../foo' }),
    api('consul', { key: '/foo' }),
    api('nacos', { group: 'test&accessToken=secret' }),
    api('apollo', { app: 'invalid app' }),
    api('nacos', { version: '5' }),
    { ...api('nacos'), name: 'Bearer secret' },
  ])
    assert.throws(() => normalizeCenter(params))
  for (const name of [
    'Host',
    'Cookie',
    'Origin',
    'Referer',
    'Proxy-Authorization',
    'Sec-Fetch-Site',
    'authorization',
    'Content-Type',
    'X-Bad:Name',
    'X-HTTP-Method-Override',
  ]) {
    await assert.rejects(
      fetchCatalog(api('apollo'), { ...bearer, headers: [{ name, value: 'bad' }] }, () =>
        assert.fail('unexpected request'),
      ),
      /请求头/,
    )
  }
  for (const auth of [
    { type: 'basic', secret: 'userOnly' },
    { type: 'unknown' },
    { type: ['bearer'], secret: 'test' },
    { type: 'nacos', secret: 'foreign' },
    { type: 'bearer', secret: 'secret\nleak' },
    { type: 'apollo', secret: 'test', headers: [{ name: 'TIMESTAMP', value: 'x' }] },
    {
      headers: [
        { name: 'X-Org', value: 'a' },
        { name: 'x-org', value: 'b' },
      ],
    },
    { headers: [{ name: 'X-Org', value: 'foo\r\nX-Other: injected' }] },
    { headers: Array.from({ length: 13 }, (_, i) => ({ name: 'X-Org-' + i, value: 'example' })) },
  ])
    assert.throws(() => normalizeAuth(auth, 'apollo'))
  const clean = normalizeCenter({
    ...api('nacos', { token: 'unknown' }),
    headers: [{ name: 'X-Store', value: 'unknown' }],
    protected: true,
  })
  assert(!JSON.stringify(clean).includes('unknown'))
  assert.deepEqual(
    normalizeAuth({ headers: [{ name: 'Authorization', value: 'Token manual' }] }, 'consul').headers,
    [{ name: 'Authorization', value: 'Token manual' }],
  )
})
test('The portable example resolves its first prompt through all supported third-party adapters', async () => {
  const { readFile } = await import('node:fs/promises')
  const { resolve, pageParams, openingText } = await import('../extension/routes.mjs')
  const text = await readFile(new URL('../docs/catalog.example.json', import.meta.url), 'utf8')
  for (const [kind, body] of [
    ['nacos', { code: 0, data: { content: text } }],
    ['apollo', { configurations: { siteagent: text } }],
    ['consul', text],
  ]) {
    const loaded = await fetchCatalog(api(kind), {}, async () =>
      typeof body === 'string' ? new Response(body) : Response.json(body),
    )
    const href = 'https://docs.example.com/?doc=042'
    const { rule, choices } = resolve(loaded, href)
    assert.equal(choices[0].id, 'docs_guide')
    const { values, issues } = pageParams(rule, href)
    assert.deepEqual(issues, [])
    assert.equal(values.doc_id, '042')
    assert.match(openingText(rule, values, 'summary', ''), /"042".*"summary"/)
  }
})
