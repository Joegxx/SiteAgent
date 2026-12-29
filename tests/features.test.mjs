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
