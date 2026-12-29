import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { initialConfig, checkCatalog } from '../extension/catalog.mjs'
import { safeSelector, pageParams, buildInput, openingText } from '../extension/routes.mjs'
import { inspectPage } from '../extension/endpoints.mjs'
import { scopeFor, compact, prune } from '../extension/threads.mjs'
import { templates, importRule, exportRule } from '../extension/templates.mjs'
import { setLanguage, tr } from '../extension/i18n.mjs'
import english from '../extension/en.mjs'

const href = 'https://support.example.com/cases/3?caseId=00001234567890123456&private=hidden'
function fixture() {
  const c = initialConfig(),
    agent = c.agents[0]
  const rule = { ...templates(agent.id)[0], id: 'support' }
  rule.params.push({ kind: 'selection', source: '', name: 'excerpt', required: false, format: 'content' })
  rule.initialPrompt =
    'Case {{case_id}} / {{status}} / {{team}}\nExcerpt {{excerpt}} / {{selection}} / {{ question }}'
  c.rules.unshift(rule)
  checkCatalog(c)
  return { c, agent, rule }
}
test('All four sources are allowlisted. Selection is explicit, constants cannot be spoofed', () => {
  const { rule, agent } = fixture()
  const { values, issues } = pageParams(rule, href, {
    dom: { status: 'Open', unexpected: 'hidden' },
    selection: 'hello',
  })
  assert.deepEqual(issues, [])
  assert.deepEqual(values, {
    case_id: '00001234567890123456',
    status: 'Open',
    team: 'support',
    excerpt: 'hello',
  })
  const input = buildInput(agent, 'go', rule, { ...values, team: 'spoofed', excerpt: 'spoofed' }, 'hello')
  assert(input.includes('Case "00001234567890123456" / "Open" / "support"\nExcerpt "hello" / "hello" / "go"'))
  assert(!/hidden|spoofed|example\.com/.test(input))
  assert.deepEqual(JSON.parse(input.split('\n').at(-1)), { selection: 'go', quote: 'hello', ...values })
  const next = buildInput(agent, 'more', rule, values, '', false)
  assert(!next.includes('Case "'))
  assert(!next.includes('hello'))
  assert(next.includes('"status":"Open"'))
  assert(buildInput(agent, '', rule, values).includes('Excerpt null / null / null'))
  assert.throws(() => buildInput(agent, '', rule, values, '', false))
})
test('No expression execution, recursive expansion or raw multiline insertion', () => {
  const { rule, c } = fixture()
  const result = openingText(rule, { case_id: '003', status: 'x"\n{{case_id}}' }, 'A', 'test@example.com')
  assert(result.includes('"x\\"\\n{{case_id}}" / "support"'))
  assert(!result.includes('test@example.com'))
  for (const prompt of [
    '{{toString}}',
    '{{missing}}',
    '{{team',
    '{{x.y}}',
    '{{1 + 1}}',
    '{{}}',
    'password=example123',
    'x'.repeat(2001),
    42,
  ]) {
    rule.initialPrompt = prompt
    assert.throws(() => checkCatalog(c))
  }
})
test('Missing, duplicate, inaccessible, secret and oversized values block requests', () => {
  const { agent, rule } = fixture()
  for (const value of [undefined, '', null, [null], ['x', 'x'], 'api_key=should-not-leak', 'a'.repeat(161)]) {
    const page = pageParams(rule, href, { dom: { status: value } })
    assert(page.issues.length)
    assert.throws(() => buildInput(agent, 'ask', rule, page.values))
  }
  rule.params.at(-1).required = true
  const page = pageParams(rule, href, { dom: { status: 'Open' } })
  assert.equal(page.issues.length, 0)
  assert(pageParams(rule, href, { dom: { status: 'Open' }, selection: '' }).issues.length)
  assert.throws(() => buildInput(agent, 'ask', rule, page.values))
  assert.throws(() => buildInput(agent, 'ask', rule, page.values, 'a'.repeat(2001)))
  assert.throws(() => buildInput(agent, 'ask', rule, page.values, 'password=123456'))
  assert(buildInput(agent, 'ask', rule, page.values, 'hi\nthere').includes('hi\\nthere'))
})
test('The standard schema disallows distribution-specific element transforms', () => {
  const { c, rule } = fixture()
  const field = rule.params.find(p => p.kind === 'dom')
  field.extract = { pattern: '(.*)', group: 1 }
  assert.throws(() => checkCatalog(c))
  delete field.extract
  field.fallback = { source: 'otherId' }
  assert.throws(() => checkCatalog(c))
})
test('Selector subset excludes sensitive fields, expressions, broad or ambiguous selectors', () => {
  for (const valid of [
    '#case-id',
    'article > div:nth-of-type(2) > .state',
    '[data-testid="case_id"]',
    'main h1',
    'span.label.state',
  ])
    assert(safeSelector(valid), valid)
  for (const bad of [
    '',
    '.',
    '*',
    'html',
    'body',
    'input',
    'textarea',
    'script',
    'form',
    'input[type="password"]',
    '#accessToken',
    '[value]',
    'span,div',
    'div:has(a)',
    'a[href]',
    'div ~ p',
    '#a\\,p',
    'a'.repeat(321),
  ])
    assert(!safeSelector(bad), bad)
})
test('An exact HTTPS match and guard must pass before DOM access. Passive checks do not inject.', async () => {
  const { rule, c } = fixture()
  rule.when = { source: 'type', equals: 'record' }
  let count = 0
  globalThis.chrome = {
    scripting: {
      async executeScript({ args, target }) {
        count++
        assert.equal(target.tabId, 8)
        assert.deepEqual(args[1], [{ name: 'status', source: '#case-status' }])
        return [{ result: { status: ['Open'] } }]
      },
    },
  }
  try {
    for (const url of [
      href,
      href + '&type=wrong',
      href.replace('https:', 'http:') + '&type=record',
      href.replace('caseId', 'other') + '&type=record',
    ])
      assert((await inspectPage(c, url, 'local', 8)).issues.length)
    const url = href + '&type=record'
    assert((await inspectPage(c, url, 'local')).enabled)
    assert.equal(count, 0)
    assert.equal((await inspectPage(c, url, 'local', 8)).values.status, 'Open')
    assert.equal(count, 1)
    c.rules.push({ ...rule, id: 'deny', agents: [] })
    assert(!(await inspectPage(c, url, 'local', 8)).enabled)
    assert.equal(count, 1)
  } finally {
    delete globalThis.chrome
  }
})
test('Session scope ignores selected text. New business ID or prompt starts a fresh thread', () => {
  const { rule } = fixture()
  const scope = (values) => scopeFor(3, { source: 'local', raw: href.split('?')[0], values }, rule)
  assert.equal(scope({ case_id: '1', excerpt: 'one' }), scope({ case_id: '1', excerpt: 'two' }))
  assert.notEqual(scope({ case_id: '1' }), scope({ case_id: '2' }))
  delete rule.sessionKeys
  assert.equal(scope({ case_id: '1', excerpt: 'one' }), scope({ case_id: '1', excerpt: 'two' }))
  const old = scope({ case_id: '1' })
  rule.initialPrompt = 'new'
  assert.notEqual(old, scope({ case_id: '1' }))
  const dialog = compact({ started: true, turns: [{ answer: 'A'.repeat(70000) }] })
  const [row] = prune([{ dialog }], { chats: 1, turns: 1, kb: 64 })
  assert(row.dialog.started)
  assert.equal(row.dialog.turns.length, 0)
})
test('Rule import rejects unknown types, credentials, wildcard DOM, misconfigured session keys', () => {
  const mutations = [
    (r) => (r.params[1].kind = 'script'),
    (r) => (r.params[2].source = 'Bearer danger'),
    (r) => (r.params[1].source = 'body'),
    (r) => (r.host = '*.example.com'),
    (r) => (r.params[2].name = 'status'),
    (r) => (r.params[1].extra = true),
    (r) => (r.sessionKeys = ['team']),
    (r) => (r.params[3].source = '#a'),
    (r) => (r.params[1].format = 'html'),
  ]
  for (const mutate of mutations) {
    const { rule, c } = fixture()
    mutate(rule)
    assert.throws(() => checkCatalog(c))
  }
})
test('Site templates are portable, localized, validated and never contain agent connection data', () => {
  for (const lang of ['en', 'zh-CN']) {
    setLanguage(lang)
    const c = initialConfig(),
      agent = c.agents[0]
    for (const row of templates('external')) {
      const data = exportRule(row)
      assert(!JSON.stringify(data).includes('external'))
      assert(!JSON.stringify(data).includes(agent.connection.url))
      assert.deepEqual(importRule(data, agent).agents, [agent.id])
      assert.equal(/[\u4e00-\u9fff]/.test(row.title), lang === 'zh-CN')
      data.site.connection = agent.connection
      assert.throws(() => importRule(data, agent))
    }
    assert.deepEqual(importRule(exportRule(c.rules[0]), agent).agents, [])
  }
})
test('Both UIs have English strings, including placeholders in localized templates', async () => {
  setLanguage('en')
  try {
    const root = new URL('../extension/', import.meta.url)
    for (const file of [
      ...(await readdir(root)).filter((x) => x.endsWith('.mjs') && x !== 'marked.mjs'),
      '../server/center.mjs',
    ]) {
      const s = await readFile(new URL(file, root), 'utf8')
      for (const [, key] of s.matchAll(/tr\(\s*'([^']+)'/g))
        if (/[\u4e00-\u9fff]/.test(key))
          assert(Object.hasOwn(english, key.replaceAll('\\n', '\n')), file + ' ' + key)
    }
    for (const [key, v] of Object.entries(english)) {
      assert(!/[\u4e00-\u9fff]/.test(v), v)
      const tokens = (s) => s.match(/\{\{\w+\}\}/g)?.sort()
      assert.deepEqual(tokens(key), tokens(v))
      assert.equal(tr(key), v)
    }
    assert.equal(tr('custom agent'), 'custom agent')
  } finally {
    setLanguage('zh-CN')
  }
})
