import { platform } from '../extension/standard-platform.mjs'
import { hasSecret } from '../extension/routes.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { initialConfig, checkCatalog } from '../extension/catalog.mjs'
import { resolve, pageParams, composeTurn, includeTask, credentialSelection } from '../extension/routes.mjs'
import { scopeFor } from '../extension/threads.mjs'
import { taskContext } from '../extension/task-context.mjs'
import { watchTurn } from '../extension/turn-timeout.mjs'
import { compileExtraction } from '../extension/extraction.mjs'

function example() {
  const config = initialConfig(),
    rule = config.rules[1],
    agent = config.agents[0]
  Object.assign(rule, {
    path: '/old',
    additionalPaths: ['/new/cases'],
    params: [
      {
        name: 'case_id',
        kind: 'dom',
        source: '#case-id',
        format: 'digits',
        required: true,
        watch: true,
        extract: { pattern: '^Case #([0-9]+)$', group: 1 },
      },
    ],
    sessionKeys: ['case_id'],
  })
  return { config, rule, agent }
}
test('Multiple path precedence, isolation and strict DOM capture', () => {
  const { config, rule } = example()
  const url = 'https://docs.example.com/new/cases/1'
  const competitor = { ...rule, id: 'compete', path: '/new', priority: 990 }
  delete competitor.additionalPaths
  config.rules.unshift(competitor)
  assert.equal(resolve(config, url).rule.id, rule.id)
  assert.equal(resolve(config, url.replace('cases', 'casesXYZ')).rule.id, 'compete')
  const read = (values) => pageParams(rule, url, { dom: { case_id: values } })
  assert.deepEqual(read(['Case #000127']).values, { case_id: '000127' })
  for (const invalid of [[], ['Case #1', 'Case #2'], ['Case #1?'], [null]])
    assert(read(invalid).issues.length)
  const scope = (path) => scopeFor(3, { raw: path, values: { case_id: '000127' } }, rule)
  const old = 'https://docs.example.com/old'
  assert.equal(scope(url), scope(old))
  rule.isolatePaths = true
  assert.notEqual(scope(url), scope(old))
  config.rules.unshift({ ...initialConfig().rules[0], id: 'deny', host: rule.host, path: '/new' })
  assert.equal(resolve(config, url).choices.length, 0)
  for (const bad of [['/old'], ['/bad?secret'], ['/../'], [{}], []]) {
    rule.additionalPaths = bad
    assert.throws(() => checkCatalog(config))
  }
  for (const pattern of ['(a+)+', '(.*)', '((a))', '(a|b)'])
    assert.throws(() => compileExtraction({ pattern, group: 1 }))
})
test('Task changes and quote opt-in are independent of first-turn prompts', async () => {
  const { rule, agent } = example()
  const values = { case_id: '1' }
  assert(includeTask(agent, false))
  assert(!includeTask({ ...agent, connection: { kind: 'dify' } }, false))
  const first = await taskContext(null, rule, values, 'excerpt')
  assert(!(await taskContext(first.next, rule, values, '')).changed)
  assert((await taskContext(first.next, rule, { case_id: '2' }, '')).changed)
  const send = (include) =>
    composeTurn({ ...agent, taskMode: 'first' }, 'why', rule, values, 'excerpt', false, null, {
      source: 'paragraph',
      selected: 'excerpt',
      include,
      excerpt: 'a 【excerpt】 b',
    }).input
  assert(!send(false).includes('paragraph'))
  assert(send(true).includes('a 【excerpt】 b'))
  assert(!send(true).includes(agent.task))
  assert(credentialSelection({ selected: JSON.stringify({ nested: { refreshToken: 'example' } }) }))
  assert(!credentialSelection({ selected: '{"prompt_tokens":42}' }))
})
test('Remote defaults require a reusable context. Explicit timing remains authoritative', () => {
  for (const kind of ['dify', 'a2a', 'a2a-0.3']) {
    const agent = { connection: { kind } }
    assert(!includeTask(agent, false))
    assert(platform.needsTask(agent, undefined))
    assert(!platform.needsTask(agent, 'context'))
    assert(!platform.needsTask({ ...agent, taskMode: 'first' }, undefined))
  }
  assert(hasSecret('refresh_token = sample'))
  assert(hasSecret('privateKey: sample'))
  assert(!hasSecret('total_tokens: 4321'))
})
test('The idle timer resets only on text, then rejects late replies', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const controller = new AbortController(),
    turn = watchTurn(controller),
    chunks = []
  const emit = turn.receive((x) => chunks.push(x))
  t.mock.timers.tick(330000)
  emit('text')
  t.mock.timers.tick(330000)
  assert(!turn.signal.aborted)
  emit('')
  t.mock.timers.tick(30001)
  assert.equal(turn.signal.reason.name, 'TimeoutError')
  emit('late')
  assert.deepEqual(chunks, ['text', ''])
  turn.close()
})

import { starterTemplates } from '../extension/context-editor.mjs'
import { bindContext } from '../extension/standard-context.mjs'
import { combineSources, contextForQuote } from '../extension/routes.mjs'
import { checkTemplate, contextURL, recordTemplate } from '../extension/context-schema.mjs'
import { exportRule, importRule } from '../extension/templates.mjs'
import { embeddedQuoteAllowed } from '../extension/floating.mjs'

test('Every preset validates. Only the narrow record format accepts a frame', () => {
  const { config, rule } = example()
  const origin = 'https://docs.example.com'
  for (const t of starterTemplates()) {
    checkTemplate(t)
    rule.context = bindContext(rule, config.agents, t)
    checkCatalog(config)
    assert.equal(embeddedQuoteAllowed(config, rule, origin + '/old', origin + '/reader'), recordTemplate(t))
    assert(!embeddedQuoteAllowed(config, rule, origin + '/old', 'https://other.example.com/reader'))
    assert(!contextURL(rule, new URL(origin + '/old/sub')))
    assert(contextURL(rule, new URL(origin + '/new/cases')))
  }
})
test('Bindings pin HTTPS scope, DOM and destination, reject code and credentials, and export no connection', () => {
  const { config, agent, rule } = example()
  rule.context = bindContext(rule, config.agents, starterTemplates()[0])
  const exported = exportRule(rule)
  assert(!JSON.stringify(exported).includes(agent.connection.url))
  assert(!JSON.stringify(exported).includes(agent.id))
  const next = importRule(exported, { ...agent, id: 'reader' })
  assert.equal(next.context.agents[0].id, 'reader')
  for (const change of [
    (r) => (r.host = 'other.example.com'),
    (r) => r.additionalPaths.push('/more'),
    (r) => (r.params[0].source = '#changed'),
    (r) => (r.context.template.json = 'textarea'),
    (r) => (r.context.template.script = 'example'),
    (r) => r.context.template.outputs.push({ name: 'case_id', format: 'id', from: 'value', required: true }),
    (r) =>
      r.context.template.outputs.push({ name: 'refreshToken', format: 'id', from: 'value', required: true }),
    (r, a) => (a.connection.model = 'different'),
    (r) => (r.context.agents[0].connection.token = 'example'),
    (r) => r.context.agents.push(r.context.agents[0]),
  ]) {
    const c = structuredClone(config)
    change(c.rules[1], c.agents[0])
    assert.throws(() => checkCatalog(c))
  }
})
test('An omitted column stays out of prompts, selected payloads and alternate destinations', () => {
  const { config, rule, agent } = example()
  const second = { ...agent, id: 'other' }
  config.agents.push(second)
  rule.agents.push(second.id)
  rule.initialPrompt = '{{record_id}} {{selection_context.path}}'
  const t = starterTemplates().find((t) => t.id === 'table')
  rule.context = bindContext(rule, config.agents, t, false, [
    { id: agent.id },
    { id: second.id, omit: ['record_id'] },
  ])
  const view = combineSources([{ id: 'remote', weight: 10, snapshot: config }])
  const {
    rule: active,
    choices: [a, b],
  } = resolve(view, 'https://docs.example.com/old')
  const ref = {
    source: 'table',
    selected: 'pending',
    kind: 'value',
    path: ['Status'],
    columns: { record_id: '000127' },
  }
  const send = (to, context) =>
    composeTurn(to, 'why', active, { case_id: '004' }, 'pending', true, null, context)
  assert(send(a, ref).input.includes('000127'))
  assert(!send(b, ref).input.includes('000127'))
  assert(!contextForQuote({ ...a, source: 'local' }, active, 'pending', ref))
  assert(!contextForQuote({ ...a, connection: { ...a.connection, model: 'other' } }, active, 'pending', ref))
  t.outputs[0].required = true
  assert.throws(() => checkCatalog(config))
  rule.context.agents[1].omit = []
  checkCatalog(config)
  assert.throws(() => send(a, null))
  assert.doesNotThrow(() => composeTurn(a, 'why', active, { case_id: '004' }, '', false))
})
