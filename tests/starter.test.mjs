import assert from 'node:assert/strict'
import { test } from 'node:test'
import { platform } from '../extension/platform.mjs'
import { plan } from '../extension/starter.mjs'
import { approval, presets, preset, suggestRegion, validKey } from '../extension/free-models.mjs'
import { profileView } from '../extension/sync.mjs'
import { bindingKey } from '../extension/connections.mjs'

const endpoint = 'https://openrouter.ai/api/v1/chat/completions'
const agent = {
  id: 'flint-1-1',
  name: 'Flint 1.1',
  task: 'Explain code.',
  connection: {
    kind: 'openai-chat',
    url: endpoint,
    model: 'recursive/flint-v1.1:free',
    auth: 'bearer',
    stream: true,
  },
}

test('An opt-in adds one alternative, without changing defaults, blocks or other sites', () => {
  const profile = profileView()
  const before = structuredClone(profile)
  const local = plan(profile, agent, 'docs')
  assert.deepEqual(profile, before)
  assert.deepEqual(
    local.rules.map((r) => r.agents),
    [[], ['assistant', agent.id], ['assistant']],
  )
  assert.equal(local.revision, before.local.revision + 1)
  assert.equal(plan({ ...profile, local }, agent, 'docs'), null)
  const second = plan({ ...profile, local }, agent, 'any')
  assert.equal(second.agents.length, 2)
  assert.deepEqual(second.rules[2].agents, ['assistant', agent.id])
  const changed = { ...agent, connection: { ...agent.connection, model: 'different' } }
  assert.throws(() => plan({ ...profile, local }, changed, 'any'))
  assert.notEqual(bindingKey('local', agent), bindingKey('local', changed))
  assert.throws(() => plan({ ...profile, centers: [{ snapshot: local }] }, agent, 'any'))
})

test('Starter refuses blocked, disabled, parameterized and unknown rules', () => {
  const profile = profileView()
  for (const id of ['private', 'absent']) assert.throws(() => plan(profile, agent, id))
  for (const patch of [{ enabled: false }, { params: [{}] }, { context: {} }, { initialPrompt: 'context' }]) {
    const p = profileView()
    Object.assign(p.local.rules[1], patch)
    assert.throws(() => plan(p, agent, 'docs'))
    assert.deepEqual(p.local.agents, profile.local.agents)
  }
})

for (const [model, provider] of [
  ['z-ai/glm-5.3:free', 'decart'],
  ['recursive/flint-v1.1:free', 'recursive'],
  ['prime-intellect/intellect-4:free', 'primeintellect'],
]) {
  test(model + ' uses a single free route, no retry after a quota error', async () => {
    const calls = []
    const execute = (url) =>
      platform.execute({
        connection: { ...agent.connection, url, model },
        input: 'Explain a loop',
        token: 'fixture',
        emit: () => assert.fail(),
        transport: async (target, init) => {
          assert.equal(target, url)
          assert.equal(init.credentials, 'omit')
          assert.equal(init.referrerPolicy, 'no-referrer')
          assert.equal(init.redirect, 'error')
          calls.push(JSON.parse(init.body))
          return new Response('', { status: 429 })
        },
      })
    await assert.rejects(execute(endpoint), /429/)
    assert.deepEqual(calls, [
      {
        model,
        stream: true,
        messages: [{ role: 'user', content: 'Explain a loop' }],
        provider: {
          only: [provider],
          data_collection: 'deny',
          ...(provider === 'decart' ? { zdr: true } : {}),
          allow_fallbacks: false,
          max_price: { prompt: 0, completion: 0, request: 0 },
        },
      },
    ])
    await assert.rejects(execute('https://example.org/chat'), /429/)
    assert(!Object.hasOwn(calls[1], 'provider'))
  })
}

test('Region suggestions are local hints and never alter the requested endpoint', () => {
  for (const zone of ['Asia/Shanghai', 'Asia/Urumqi', 'PRC']) assert.equal(suggestRegion(zone, 'en-US'), 'CN')
  for (const zone of ['Asia/Hong_Kong', 'Asia/Taipei', 'Europe/Paris', 'America/Chicago'])
    assert.equal(suggestRegion(zone, 'zh-CN'), 'other')
  assert.equal(suggestRegion('UTC', 'zh-Hans-CN'), 'CN')
  assert.equal(suggestRegion('UTC', 'zh-HK'), 'other')
  assert.equal(suggestRegion(null, 'bad_locale'), 'other')
  const cn = presets.find((p) => p.region === 'CN')
  assert(!preset({ ...agent.connection, url: cn.url }))
  assert(!validKey(cn, 'sk-or-fixture'))
  assert(validKey(cn, 'sk-fixture'))
  assert(
    !validKey(
      presets.find((p) => p.provider === 'recursive'),
      'sk-fixture',
    ),
  )
})

test('Mainland request stays at SiliconFlow, with no router parameters, retry, or fallback', async () => {
  const connection = {
    ...agent.connection,
    url: 'https://api.siliconflow.cn/v1/chat/completions',
    model: 'THUDM/GLM-Z1-9B-0414',
  }
  assert.equal(preset(connection).region, 'CN')
  let count = 0
  await assert.rejects(
    platform.execute({
      connection,
      token: 'sk-fixture',
      input: 'Public question',
      emit: () => assert.fail(),
      transport: async (url, init) => {
        count++
        assert.equal(url, connection.url)
        assert.equal(init.redirect, 'error')
        assert.equal(init.credentials, 'omit')
        assert.deepEqual(JSON.parse(init.body), {
          stream: true,
          model: connection.model,
          messages: [{ role: 'user', content: 'Public question' }],
        })
        return new Response('', { status: 429 })
      },
    }),
    /429/,
  )
  assert.equal(count, 1)
})

test('A legacy key, another provider’s consent or revoked session cannot authorize a free preset', async (t) => {
  const prior = globalThis.chrome
  t.after(() => {
    if (prior) globalThis.chrome = prior
    else delete globalThis.chrome
  })
  const binding = { nonce: 'new', token: 'sk-or-fixture' }
  globalThis.chrome = { storage: { session: { get: async (key) => ({ [key]: binding }) } } }
  const req = { agent, source: 'local', nonce: binding.nonce }
  await assert.rejects(platform.authorize(req))
  binding.consent = approval(presets.find((p) => p.region === 'CN'))
  await assert.rejects(platform.authorize(req))
  binding.consent = approval(preset(agent.connection))
  assert.equal(await platform.authorize(req), binding.token)
  await assert.rejects(platform.authorize({ ...req, nonce: 'old' }))
  globalThis.chrome.storage.session.get = async () => ({})
  await assert.rejects(platform.authorize(req))
  const unprotected = { ...agent, connection: { ...agent.connection, auth: 'none' } }
  await assert.rejects(platform.authorize({ agent: unprotected, source: 'local' }))
})
