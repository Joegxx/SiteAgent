import { test } from 'node:test'
import { sharedRuntime, adapterVersion, checkPackageFile } from '../scripts/shared-runtime.mjs'
import { platform } from '../extension/platform.mjs'
import assert from 'node:assert/strict'
import { initialConfig, checkCatalog } from '../extension/catalog.mjs'
import { endpoint, bindingKey, hostAccess, protocols } from '../extension/connections.mjs'
import { resolve, buildInput, hasSecret } from '../extension/routes.mjs'
import { pageContext } from '../extension/endpoints.mjs'
import { scopeFor, threadKey } from '../extension/threads.mjs'
import { injectionPatterns, floatingAllowed } from '../extension/floating.mjs'
import { readFile } from 'node:fs/promises'

function fixture() {
  const data = initialConfig()
  const rule = data.rules[1]
  rule.path = '/doc'
  rule.params = [
    { name: 'document_id', source: 'docId', required: true, format: 'digits' },
    { name: 'paragraph', source: 'part', required: true, format: 'id' },
  ]
  rule.sessionKeys = ['document_id']
  rule.when = { source: 'type', equals: 'document' }
  return data
}
const href = 'https://docs.example.com/doc/view?docId=000123456789123456789&part=a&type=document'

test('Extension has no built-in identity, host grants, remote code, or static injection', async () => {
  const m = JSON.parse(await readFile(new URL('../extension/manifest.json', import.meta.url), 'utf8'))
  for (const key of ['host_permissions', 'content_scripts', 'key', 'externally_connectable'])
    assert(!(key in m))
  for (const key of ['nativeMessaging', 'identity', 'cookies', 'tabs']) assert(!m.permissions.includes(key))
  assert.equal(m.options_page, 'options.html')
  assert.equal(m.manifest_version, 3)
})
test('Every selectable connection round-trips without private headers or credentials', () => {
  for (const [kind, spec] of Object.entries(protocols)) {
    const data = initialConfig()
    data.agents[0].connection = {
      url: 'https://api.example.org' + spec.path,
      model: spec.model ? 'm' : '',
      kind,
      stream: !!spec.stream,
      auth: 'none',
    }
    assert.deepEqual(checkCatalog(JSON.parse(JSON.stringify(data))), data)
  }
})
test('Only normalized https endpoints or exact loopback HTTP hosts, never query credentials', () => {
  for (const url of [
    'http://localhost:1234/agent',
    'http://127.0.0.1:8800/v1',
    'https://api.example.org/v1/chat/completions',
  ])
    assert.equal(endpoint(url), url)
  for (const bad of [
    'file:///etc/passwd',
    'javascript:x',
    'http://localhost.example.com/run',
    'http://0.0.0.0/run',
    'https://user:pass@example.org/a',
    'https://example.org?q=1',
    'https://example.org/#x',
    'http://127.1',
    'https://api.example.org/a/../b',
    'https://*.example.org/',
    'https://example.org/%2Fsecret',
  ])
    assert.throws(() => endpoint(bad))
  assert.deepEqual(hostAccess('http://localhost:8080/agent'), { origins: ['http://localhost/*'] })
})
test('Session authorization pins the source, agent, exact URL, model, auth type and protocol', () => {
  const a = initialConfig().agents[0],
    key = bindingKey('local', a)
  for (const patch of [
    { url: a.connection.url + '/next' },
    { kind: 'anthropic' },
    { auth: 'bearer' },
    { model: 'other' },
  ])
    assert.notEqual(bindingKey('local', { ...a, connection: { ...a.connection, ...patch } }), key)
  assert.notEqual(bindingKey('https://center.example.com/', a), key)
  assert.notEqual(bindingKey('local', { ...a, id: 'another' }), key)
})
test('Unknown fields, invalid protocol state, inline secrets, forged rule references are rejected', () => {
  for (const patch of [
    { token: 'bad' },
    { headers: {} },
    { kind: 'custom' },
    { kind: 'a2a' },
    { kind: '__proto__' },
    { auth: 'custom' },
    { model: 'sk-example-secret' },
    { url: 'https://example.com/sk-abcdefghijklmn' },
    { stream: 1 },
  ]) {
    const data = initialConfig()
    Object.assign(data.agents[0].connection, patch)
    assert.throws(() => checkCatalog(data))
  }
  for (const patch of [
    { host: '*' },
    { host: '*.example.com' },
    { agents: ['missing'] },
    { sessionKeys: ['missing'] },
    { sessionKeys: ['paragraph', 'paragraph'] },
    { path: '/a/../b' },
  ]) {
    const data = fixture()
    Object.assign(data.rules[1], patch)
    assert.throws(() => checkCatalog(data))
  }
  for (const source of [
    'cookie',
    'password',
    'token',
    'apiKey',
    'constructor',
    'selection',
    'quote',
    'access_token',
  ]) {
    const data = fixture()
    data.rules[1].params[0].source = source
    assert.throws(() => checkCatalog(data))
  }
})
test('Deny takes precedence over exact host, and path prefixes respect segment boundaries', () => {
  const data = fixture()
  assert.equal(resolve(data, 'https://docs.example.com/document').rule.id, 'any')
  assert.equal(resolve(data, href).rule.id, 'docs')
  data.rules[0].host = '*.example.com'
  assert.deepEqual(resolve(data, href).choices, [])
  assert.equal(resolve(data, 'https://example.com').rule.id, 'any')
  assert.throws(() => resolve(data, 'https://docs.example.com/doc%2Ftest'))
})
test('HTTPS parameters retain leading zeros, query guard and unrelated values never enter the prompt', () => {
  const data = fixture(),
    rule = data.rules[1]
  const page = pageContext(data, href + '&token=private')
  assert.deepEqual(page.issues, [])
  const input = buildInput(data.agents[0], '总结', rule, page.values, 'a@example.com')
  assert.deepEqual(JSON.parse(input.split('\n').at(-1)), {
    document_id: '000123456789123456789',
    paragraph: 'a',
    selection: '总结',
    quote: '[邮箱]',
  })
  assert(!input.includes('docs.example.com') && !input.includes('private'))
  assert(hasSecret('Bearer example-token'))
  assert.throws(() => buildInput(data.agents[0], 'password=abcdef', rule, page.values))
  for (const link of [
    href + '&docId=123',
    href.replace('https:', 'http:'),
    href + '&type=document',
    href.replace('type=document', 'type=unknown'),
    href.replace('part=a', 'part='),
    href.replace('000', 'NaN'),
  ]) {
    const context = pageContext(data, link)
    assert(context.issues.length)
    assert.deepEqual(context.ids, [])
  }
})
test('Session scope is stable across paragraphs, isolated across documents, sources and credentials', () => {
  const data = fixture(),
    rule = data.rules[1],
    agent = data.agents[0]
  const scope = (link, tab = 1, source = 'local') => scopeFor(tab, pageContext(data, link, source), rule)
  assert.equal(scope(href), scope(href.replace('part=a', 'part=b')))
  assert.notEqual(scope(href), scope(href.replace('000', '123')))
  assert.notEqual(scope(href), scope(href, 2))
  assert.notEqual(scope(href), scope(href, 1, 'https://center.example.com/'))
  assert.notEqual(
    threadKey(scope(href), agent, agent.connection, 'one'),
    threadKey(scope(href), agent, agent.connection, 'two'),
  )
})
test('Only granted sites with matching float policy are injected', () => {
  const data = initialConfig()
  const sites = ['https://docs.example.com/*', 'https://pay.example.com/*', 'https://other.example.com/*']
  assert.deepEqual(injectionPatterns(data, {}, sites), [sites[0]])
  assert.deepEqual(injectionPatterns(data, { 'https://docs.example.com': false }, sites), [])
  assert.equal(
    floatingAllowed(data.rules[0], 'https://pay.example.com', { 'https://pay.example.com': true }),
    false,
  )
})

test('shared modules use static entry points, with the local and multi-center adapter as default', async () => {
  assert.equal(adapterVersion, 6)
  for (const file of ['history-store.mjs', 'history.html', 'history.mjs', 'history-chat.mjs'])
    assert(sharedRuntime.includes(file))
  assert.equal(platform.storageKey, 'profile')
  assert.equal(platform.picker, true)
  assert(Object.isFrozen(platform))
  assert.equal(new Set(sharedRuntime).size, sharedRuntime.length)
  const entries = ['platform.mjs', 'agent-schema.mjs', 'endpoints.mjs']
  for (const name of entries) assert(!sharedRuntime.includes(name))
  for (const name of sharedRuntime) {
    assert(/^[a-z0-9_.-]+$/i.test(name))
    if (!name.endsWith('.mjs')) continue
    const module = await readFile(new URL('../extension/' + name, import.meta.url), 'utf8')
    for (const [, dep] of module.matchAll(/(?:from|import)\s*['"]\.\/([^'"]+)['"]/g)) {
      assert(
        sharedRuntime.includes(dep) || entries.includes(dep),
        name + ' requires an undeclared dependency ' + dep,
      )
    }
  }
})

test('Release checks reject secrets in both runtime and source without logging their values', () => {
  const secret = crypto.randomUUID()
  for (const value of ['Bearer ' + secret, JSON.stringify({ access: secret }), 'sk-' + secret]) {
    assert.throws(
      () => checkPackageFile('fixture.mjs', Buffer.from(value)),
      (e) => e.message.includes('fixture.mjs') && !e.message.includes(secret),
    )
  }
})
