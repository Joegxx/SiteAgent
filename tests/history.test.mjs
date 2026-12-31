import { test } from 'node:test'
import assert from 'node:assert/strict'
import { initialConfig, checkCatalog } from '../extension/catalog.mjs'
import { bindingKey } from '../extension/connections.mjs'
import { starterTemplates } from '../extension/context-editor.mjs'
import { restore, disabledReason } from '../extension/history-chat.mjs'
import { platform } from '../extension/platform.mjs'
import { pageParams, resolve } from '../extension/routes.mjs'
import { bindContext } from '../extension/standard-context.mjs'
import { archive, usesLocalHistory } from '../extension/threads.mjs'

const url = 'https://docs.example.com/cases?type=record&recordId=0021&ignored=unrelated#other'
const history = platform.localHistory
function sample() {
  const config = initialConfig()
  const rule = config.rules[1]
  rule.path = '/cases'
  rule.sessionKeys = ['record_id']
  rule.params = [
    {
      kind: 'dom',
      source: '#current',
      name: 'record_id',
      required: true,
      format: 'digits',
      extract: { pattern: '^Case #([0-9]+)$', group: 1 },
      fallback: { source: 'recordId', when: { source: 'type', equals: 'record' } },
    },
  ]
  const template = starterTemplates().find((t) => t.id === 'fields')
  rule.context = bindContext(rule, config.agents, template)
  return { config, rule }
}

test('Only a successful read with zero matches may use the guarded alternate URL field', () => {
  const { config, rule } = sample()
  checkCatalog(config)
  const read = (list, href = url) => pageParams(rule, href, { dom: { record_id: list } })
  assert.deepEqual(read([]), { values: { record_id: '0021' }, issues: [] })
  assert.deepEqual(read(['Case #09']).values, { record_id: '09' })
  assert.deepEqual(read(['Case #09'], url.replace('record&', 'other&')).values, { record_id: '09' })
  for (const bad of [null, undefined, [null], [''], ['09'], ['Case #1', 'Case #2']]) {
    assert.deepEqual(read(bad).values, {})
    assert(read(bad).issues.length)
  }
  for (const href of [
    url.replace('https:', 'http:'),
    url.replace('/cases', '/cases/more'),
    url.replace('record&', 'other&'),
    url.replace('type=', 'type=record&type='),
    url.replace('recordId=', 'record%49d=123&recordId='),
    url.replace('0021', 'invalid'),
    url.replace('type=record&', ''),
    url.replace('recordId=0021', 'unknown=2'),
  ])
    assert(read([], href).issues.length)
  assert(pageParams(rule, url).issues.length)
  assert.deepEqual(pageParams(rule, url, { deferDOM: true }).values, {})
})

test('A fallback is pinned to the approved DOM field, exact path and each destination', () => {
  for (const change of [
    (r) => delete r.context,
    (r) => (r.context.prefix = true),
    (r) => (r.path = '/other'),
    (r) => (r.params[0].fallback.source = 'other'),
    (r, a) => (a.connection.model = 'other'),
    (r, a, c) => {
      c.agents.push({ ...a, id: 'new' })
      r.agents.push('new')
    },
  ]) {
    const { config, rule } = sample()
    change(rule, config.agents[0], config)
    assert.throws(() => checkCatalog(config))
  }
  for (const change of [
    (p) => (p.fallback = null),
    (p) => (p.fallback.extra = true),
    (p) => (p.fallback.source = 'access_token'),
    (p) => (p.fallback.when.source = 'cookie'),
    (p) => (p.fallback.when.source = 'recordid'),
    (p) => (p.fallback.when.equals = 'record.*'),
    (p) => (p.required = false),
    (p) => (p.format = 'content'),
    (p) => (p.kind = 'url'),
  ]) {
    const { config, rule } = sample()
    change(rule.params[0])
    rule.context.dom = structuredClone(rule.params)
    assert.throws(() => checkCatalog(config))
  }
})

function install(t) {
  const local = { profile: { local: initialConfig() } },
    session = {}
  const store = (state) => ({
    get: async () => structuredClone(state),
    set: async (patch) => Object.assign(state, structuredClone(patch)),
  })
  const key = crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
  t.mock.method(platform.historyStorage, 'keyFor', async () => key)
  globalThis.chrome = {
    storage: { local: store(local), session: store(session) },
    tabs: { get: async (id) => ({ id }), query: async () => [] },
  }
  t.after(() => {
    delete globalThis.chrome
  })
  return { local, session }
}
const mode = (enabled) => archive({ action: 'setHistory', enabled })
const turn = { question: 'Why?', quote: 'Approved', answer: 'Answer', messageId: 'first' }
const save = (epoch, extra) =>
  archive({
    action: 'save',
    tabId: 4,
    key: 'digest',
    scope: 'hash',
    agentId: 'assistant',
    dialog: { turns: [turn], sessionId: 'conversation-1' },
    epoch,
    ...extra,
  })

test('Persistence requires opt-in, never moves previous messages and fences late writes in both directions', async (t) => {
  const { local, session } = install(t)
  assert.equal(await usesLocalHistory(), false)
  assert((await save(0)).ok)
  assert.equal(local.threads, undefined)
  assert.equal(session.threads.length, 1)
  assert(!(await archive({ action: 'clear', viewerTab: 8 })).ok)
  assert.equal(session.threads.length, 1)
  assert((await mode(true)).ok)
  assert.deepEqual(local.threads, [])
  assert.deepEqual(session.threads, [])
  assert(!(await save(0)).ok)
  assert(!(await save(local.historyEpoch, { persistent: false })).ok)
  const epoch = local.historyEpoch
  assert((await save(epoch)).ok)
  assert.equal(local.threads.version, 1)
  assert.doesNotMatch(JSON.stringify(local.threads), /conversation-1|Why|Approved|digest|assistant/)
  assert.equal((await platform.historyStorage.decode(local.threads)).length, 1)
  assert((await mode(false)).ok)
  assert.deepEqual(local.threads, [])
  assert(!(await save(epoch)).ok)
  assert((await mode(true)).ok)
  assert(!(await save(epoch)).ok)
  assert.deepEqual(local.threads, [])
})

test('An interrupted chat is recovered before changing storage, then clearing invalidates late replies', async (t) => {
  const { local } = install(t)
  await mode(true)
  const epoch = local.historyEpoch
  await save(epoch, { dialog: { turns: [{ ...turn, pending: true }] } })
  assert.equal((await mode(false)).busy, true)
  await archive({ action: 'restart' })
  const [row] = await platform.historyStorage.decode(local.threads)
  assert(row.dialog.turns[0].error)
  assert.equal(row.tabId, undefined)
  await archive({ action: 'clear' })
  assert(!(await save(epoch)).ok)
  assert.deepEqual(local.threads, [])
})

test('After restart restore only the original rule, destination and credential, without persisting secrets', async (t) => {
  const { local, session } = install(t)
  const config = local.profile.local
  config.agents[0].connection.auth = 'bearer'
  config.rules[1].params = [{ name: 'record', source: 'recordId', format: 'digits', required: true }]
  await mode(true)
  const {
    rule,
    choices: [agent],
  } = resolve(platform.activeConfig(local.profile), url)
  const recordId = crypto.randomUUID()
  const secret = crypto.randomUUID()
  const page = { raw: url, source: rule.source, values: { record: '0021', extra: 'unrelated' } }
  const meta = history.describe({
    agent,
    rule,
    page,
    quote: '',
    nonce: await history.proof(recordId, secret),
  })
  const dialog = {
    turns: [{ ...turn, quote: '{"token":"do-not-save"}', answer: 'password=do-not-save' }],
    sessionId: 'conversation-1',
  }
  await save(local.historyEpoch, { recordId, meta, dialog })
  await archive({ action: 'close', tabId: 4 })
  const [saved] = await platform.historyStorage.decode(local.threads)
  assert(!JSON.stringify(local).includes(secret))
  assert.doesNotMatch(JSON.stringify(saved), /do-not-save|unrelated|#other|recordId=|127\.0\.0\.1/)
  assert.deepEqual(saved.context.values, { record: '0021' })
  assert.equal(saved.dialog.sessionId, 'conversation-1')
  assert.equal(saved.key, undefined)
  assert(!JSON.stringify(saved).includes(await history.proof(recordId, secret)))
  // A pre-encryption chat must still be bound to its original API credential after migration.
  local.threads = [structuredClone(saved)]
  await archive({ action: 'restart' })
  assert.deepEqual(await platform.historyStorage.decode(local.threads), [saved])
  await assert.rejects(restore(saved, true))
  const binding = bindingKey(agent.source, agent)
  session[binding] = { token: crypto.randomUUID(), nonce: 'other' }
  await assert.rejects(restore(saved, true))
  session[binding] = { token: secret, nonce: 'new' }
  assert.equal((await restore(saved, true)).nonce, 'new')
  config.rules[1].params[0].source = 'new'
  await assert.rejects(restore(saved, true))
  config.rules[1].params[0].source = 'recordId'
  config.agents[0].connection.model = 'different'
  await assert.rejects(restore(saved, true))
  config.agents[0].connection.model = agent.connection.model
  assert(disabledReason({ ...saved, single: true }))
  const next = {
    action: 'follow',
    id: recordId,
    viewerTab: 8,
    previous: 'first',
    turn: { ...turn, messageId: 'second', pending: true },
    sessionId: 'conversation-1',
  }
  assert(!(await archive({ ...next, previous: 'wrong' })).ok)
  assert((await archive(next)).ok)
  assert(!(await archive(next)).ok)
  assert.equal((await archive({ action: 'delete', id: recordId })).busy, true)
  const finish = { ...next, previous: undefined, turn: { ...next.turn, pending: false } }
  assert(!(await archive({ ...finish, viewerTab: 9 })).ok)
  assert((await archive(finish)).ok)
  assert.equal((await platform.historyStorage.decode(local.threads))[0].dialog.turns.length, 2)
  assert((await archive({ action: 'delete', id: recordId })).ok)
  assert(!(await archive(finish)).ok)
  await assert.rejects(restore(saved, true))
})

test('Legacy upgrade verifies all fields, retries failed writes and never stores a second plain copy', async (t) => {
  const { local } = install(t)
  const legacy = [
    {
      id: 'original',
      agentName: 'Legacy',
      context: { values: { case_id: '0007', text: '中文 🍊' } },
      dialog: { sessionId: 'old-session', turns: [{ ...turn, answer: '旧回复'.repeat(40960) }] },
    },
  ]
  Object.assign(local, { keepHistory: true, historyEpoch: 37, threads: structuredClone(legacy) })
  assert((await platform.historyStorage.get('threads')).historyLocked)
  const area = chrome.storage.local
  const set = area.set
  area.set = async () => {
    throw Error('quota')
  }
  assert((await archive({ action: 'sweep' })).historyLocked)
  assert.deepEqual(local.threads, legacy)
  area.set = set
  await archive({ action: 'sweep' })
  assert.deepEqual(await platform.historyStorage.decode(local.threads), legacy)
  assert.equal(local.historyEpoch, 37)
  assert.equal((await archive({ action: 'load', tabId: 4, key: 'digest' })).encrypted, true)
  const before = local.threads.iv
  await archive({ action: 'prune' })
  assert.notEqual(local.threads.iv, before)
  assert.doesNotMatch(JSON.stringify(local), /old-session|旧回复|中文/)
})

test('Unreadable, unknown or invalid archives block mutation and can only be reset in settings', async (t) => {
  const { local } = install(t)
  await mode(true)
  const epoch = local.historyEpoch
  await save(epoch)
  const original = structuredClone(local.threads)
  const altered = (original.data[0] === 'A' ? 'B' : 'A') + original.data.slice(1)
  for (const invalid of [
    { ...original, data: altered },
    { ...original, version: 2 },
    [{ dialog: {} }],
    null,
  ]) {
    local.threads = structuredClone(invalid)
    for (const action of [
      'load',
      'sweep',
      'restart',
      'recover',
      'prune',
      'follow',
      'delete',
      'close',
      'new',
    ]) {
      assert((await archive({ action, epoch })).historyLocked)
    }
    assert((await save(epoch)).historyLocked)
    assert((await archive({ action: 'clear', viewerTab: 3 })).historyLocked)
    assert.deepEqual(local.threads, invalid)
  }
  local.threads = original
  assert((await archive({ action: 'load', tabId: 4, key: 'digest' })).row)
  local.threads = { ...original, version: 2 }
  assert((await archive({ action: 'clear' })).ok)
  assert.deepEqual(local.threads, [])
  assert(!(await save(epoch)).ok)
})

test('An inaccessible key store does not erase a temporary chat or enable unencrypted persistence', async (t) => {
  const { local, session } = install(t)
  assert((await save(0)).ok)
  platform.historyStorage.keyFor.mock.mockImplementation(async () => {
    throw Error('Storage denied')
  })
  assert((await mode(true)).historyLocked)
  assert.equal(await usesLocalHistory(), false)
  assert.equal(local.threads, undefined)
  assert.equal(session.threads[0].dialog.turns[0].question, turn.question)
})
