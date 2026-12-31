const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const { tmpdir } = require('node:os')
const path = require('node:path')
const fs = require('node:fs/promises')
const http = require('node:http')
const { randomUUID, createHmac } = require('node:crypto')
const { once } = require('node:events')
const root = path.resolve(__dirname, '..')
const adminToken = randomUUID(),
  readerToken = randomUUID(),
  personalToken = randomUUID()
const errors = [],
  calls = []
async function start(server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return 'http://127.0.0.1:' + server.address().port + '/'
}
async function run() {
  const { createCenter } = await import('../server/index.mjs')
  const temp = await fs.mkdtemp(path.join(tmpdir(), 'bridge-'))
  const center = await createCenter({ directory: path.join(temp, 'data'), adminToken, readerToken })
  let rejectOnce = false,
    otherCatalog,
    received
  const registryToken = randomUUID()
  const registryKeys = { nacos: randomUUID(), apollo: randomUUID(), consul: randomUUID() }
  const endpoints = {
    '/nacos/v3/client/cs/config?dataId=extension.json&groupName=DEFAULT_GROUP': 'nacos',
    '/configs/web/default/application': 'apollo',
    '/v1/kv/internal/agents?raw': 'consul',
  }
  const reads = []
  const agent = http.createServer(async (req, res) => {
    if (req.method === 'GET' && req.url !== '/catalog.json') {
      const type = endpoints[req.url]
      const h = req.headers
      const signed =
        type === 'apollo' &&
        h.authorization ===
          'Apollo web:' +
            createHmac('sha1', registryKeys.apollo)
              .update(h.timestamp + '\n' + req.url)
              .digest('base64')
      const valid =
        type === 'nacos'
          ? h.accesstoken === registryKeys.nacos && !h.authorization
          : type === 'consul'
            ? h['x-consul-token'] === registryKeys.consul && !h.authorization
            : signed
      if (!valid || h['x-registry-key'] || h.cookie) {
        res.writeHead(403)
        return res.end()
      }
      reads.push(type)
      const catalog = structuredClone(otherCatalog)
      catalog.agents[0].id = type
      for (const rule of catalog.rules) if (rule.agents.length) rule.agents = [type]
      const value = JSON.stringify(catalog)
      res.setHeader('Content-Type', type === 'consul' ? 'text/plain' : 'application/json')
      return res.end(
        type === 'consul'
          ? value
          : JSON.stringify(
              type === 'nacos'
                ? { code: 0, data: { content: value } }
                : { configurations: { siteagent: value } },
            ),
      )
    }
    if (req.url === '/catalog.json') {
      received = req.headers
      res.writeHead(received['x-registry-key'] === registryToken ? 200 : 403, {
        'Content-Type': 'application/json',
      })
      return res.end(JSON.stringify(otherCatalog))
    }
    assert.equal(req.headers['x-registry-key'], undefined)
    let body = ''
    for await (const part of req) body += part
    const data = JSON.parse(body)
    calls.push({ data, url: req.url, auth: req.headers.authorization })
    if (rejectOnce) {
      rejectOnce = false
      res.writeHead(400)
      res.end()
      return
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    const chunk = { choices: [{ delta: { content: '**模拟回复** ' + calls.length }, finish_reason: null }] }
    res.end('data: ' + JSON.stringify(chunk) + '\n\ndata: [DONE]\n\n')
  })
  let context
  try {
    const serverURL = await start(center),
      endpoint = (await start(agent)) + 'chat'
    // Grant just the two fixture hosts to the test copy. No OS permission dialogs, real network requests.
    const ext = path.join(temp, 'extension')
    await fs.cp(path.join(root, 'extension'), ext, { recursive: true })
    const manifest = JSON.parse(await fs.readFile(path.join(ext, 'manifest.json'), 'utf8'))
    assert(!manifest.host_permissions)
    manifest.host_permissions = ['http://127.0.0.1/*', 'https://docs.example.com/*']
    await fs.writeFile(path.join(ext, 'manifest.json'), JSON.stringify(manifest))
    context = await chromium.launchPersistentContext('', {
      channel: 'chromium',
      locale: 'zh-CN',
      headless: true,
      args: [
        '--disable-extensions-except=' + ext,
        '--load-extension=' + ext,
        '--no-first-run',
        '--disable-background-networking',
        '--disable-sync',
        '--disable-component-update',
      ],
    })
    context.on('weberror', (e) => {
      errors.push(e.error())
      console.log(e.error())
    })
    context.setDefaultTimeout(8000)
    await context.route('https://docs.example.com/**', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><meta charset="utf-8"><p id="pick">这里是一段文档节选</p><span id="case-status">Open</span><div id="private-form"><input type="password" value="private">Do not read</div><div id="hidden" hidden>Hidden</div><i>one</i><i>two</i>',
      }),
    )
    const worker = context.serviceWorkers()[0] || (await context.waitForEvent('serviceworker'))
    // Only the isolated fixture may approve the mock permission request.
    const starter = await context.newPage()
    let external = 0
    await context.route(/^https:\/\/(?:openrouter\.ai|api\.siliconflow\.cn)\//, (r) => {
      external++
      return r.abort()
    })
    await starter.goto(new URL('options.html#starter-docs', worker.url()).href)
    await starter.waitForSelector('#starter[open]')
    assert.equal(await starter.locator('#starter select').last().inputValue(), 'docs')
    const key = 'sk-or-' + randomUUID()
    const region = starter.locator('#freeRegion')
    const freeModel = starter.locator('#freeModel')
    const password = starter.locator('#starter input[type=password]')
    const agree = starter.locator('#starter input[type=checkbox]')
    await region.selectOption('CN')
    assert.equal(await freeModel.inputValue(), 'glm-z1-9b')
    assert.match(await starter.innerText('#starter .check'), /隐私政策/)
    assert(await starter.isVisible('#starter a[href$="/privacy-policy"]'))
    assert(!(await starter.locator('#starter a[href*="openrouter.ai"]').count()))
    await password.fill('sk-' + randomUUID())
    await agree.check()
    await region.selectOption('other')
    assert.equal(await password.inputValue(), '')
    assert(!(await agree.isChecked()))
    assert.equal(await freeModel.inputValue(), 'glm-5-3')
    assert(await starter.isVisible('#starter a[href="https://openrouter.ai/privacy"]'))
    assert(await starter.isVisible('#starter a[href="https://cogito.decart.ai/legal/privacy"]'))
    await password.fill(key)
    assert(await starter.isDisabled('#starter .dark'))
    await starter.check('#starter input[type=checkbox]')
    await freeModel.selectOption('flint-1-1')
    assert.equal(await password.inputValue(), '')
    await password.fill(key)
    assert(!(await starter.isChecked('#starter input[type=checkbox]')))
    await starter.check('#starter input[type=checkbox]')
    await starter.evaluate(() => {
      chrome.permissions.request = async (access) => {
        window.requested = access
        return false
      }
    })
    await starter.click('#starter .dark')
    await starter.waitForSelector('#starter [role=alert]:not(:empty)')
    assert.deepEqual(await starter.evaluate(() => window.requested), { origins: ['https://openrouter.ai/*'] })
    assert(!(await worker.evaluate(async () => (await chrome.storage.local.get('profile')).profile)))
    await starter.evaluate(() => {
      chrome.permissions.request = async () => true
    })
    await starter.click('#starter .dark')
    await starter.waitForSelector('#starter > button')
    const storedLocal = await worker.evaluate(() => chrome.storage.local.get(null))
    assert(!JSON.stringify(storedLocal).includes(key))
    assert.deepEqual(
      storedLocal.profile.local.rules.map((r) => r.agents),
      [[], ['assistant', 'flint-1-1'], ['assistant']],
    )
    assert.equal(storedLocal.profile.local.agents.at(-1).connection.model, 'recursive/flint-v1.1:free')
    assert(
      await worker.evaluate(
        async (value) => Object.values(await chrome.storage.session.get(null)).some((b) => b.token === value),
        key,
      ),
    )
    await starter.click('#starter > button')
    await starter.click('[data-page=connections]')
    const binding = '#bindings [data-agent-id=flint-1-1]'
    assert.equal(await starter.locator(binding + ' input').count(), 0)
    await starter.click(binding + ' button.dark')
    await starter.waitForSelector('#starter[open]')
    assert(!(await agree.isChecked()))
    assert.equal(await password.inputValue(), '')
    assert.equal(await region.count(), 0)
    assert(await starter.isVisible('#starter a[href="https://recursive.com/legal/privacy-policy"]'))
    await password.fill(key)
    assert(await starter.isDisabled('#starter .dark'))
    await starter.keyboard.press('Escape')
    await starter.click(binding + ' button:not(.dark)')
    await starter.waitForSelector(binding + ' button:not(.dark)', { state: 'detached' })
    await starter.click('[data-page=catalog]')
    await starter.click('#tryFree')
    await region.selectOption('CN')
    await starter.selectOption('#freeScope', 'any')
    await password.fill(key)
    await agree.check()
    await starter.click('#starter .dark')
    await starter.waitForSelector('#starter [role=alert]:not(:empty)')
    await password.fill('sk-' + randomUUID())
    await starter.evaluate(() => {
      chrome.permissions.request = async (access) => {
        window.requested = access
        return true
      }
    })
    await starter.click('#starter .dark')
    await starter.waitForSelector('#starter > button')
    assert.deepEqual(await starter.evaluate(() => window.requested), {
      origins: ['https://api.siliconflow.cn/*'],
    })
    const localCN = await worker.evaluate(() => chrome.storage.local.get(null))
    assert.equal(localCN.profile.local.agents.at(-1).connection.model, 'THUDM/GLM-Z1-9B-0414')
    assert.deepEqual(
      localCN.profile.local.rules.map((r) => r.agents),
      [[], ['assistant', 'flint-1-1'], ['assistant', 'glm-z1-9b']],
    )
    assert(!JSON.stringify(localCN).includes('sk-'))
    assert.equal(external, 0)
    console.log('PASS Region selection, provider policies, key isolation, consent reset and reauthorization')
    await starter.close()
    await worker.evaluate(async () => {
      await chrome.storage.local.remove('profile')
      await chrome.storage.session.clear()
    })
    console.log(
      'PASS Free model opt-in, denied permission, per-site alternative, session-only key and no startup request',
    )
    const options = await context.newPage()
    await options.goto(new URL('options.html', worker.url()).href)
    await options.waitForSelector('#list .edit')
    assert.equal(await options.innerText('#modeName'), '本地')
    await options.click('#list .edit')
    await options.fill('#endpoint', endpoint)
    await options.fill('#model', 'personal-model')
    await options.click('#save')
    await options.click('#publishDraft')
    await options.waitForFunction(() => document.getElementById('syncInfo').textContent === '当前 v2')
    await options.reload()
    await options.waitForSelector('#list .edit')
    assert((await options.innerText('#list')).includes(endpoint))
    for (const kind of ['openai-responses', 'anthropic', 'a2a', 'a2a-0.3', 'ag-ui', 'dify', 'text']) {
      await options.click('#list .edit')
      await options.selectOption('#protocol', kind)
      await options.fill('#endpoint', 'https://agent.example.com/call')
      if (await options.isVisible('#model')) await options.fill('#model', 'demo')
      await options.click('#save')
      await options.locator('#modal').waitFor({ state: 'hidden' })
      assert((await options.innerText('#list')).includes('agent.example.com/call'))
    }
    await options.click('#restore')
    await options.click('#save')
    const [exported] = await Promise.all([options.waitForEvent('download'), options.click('#export')])
    const download = await exported.path()
    const backup = JSON.parse(await fs.readFile(download, 'utf8'))
    assert.equal(backup.agents[0].connection.model, 'personal-model')
    await options.setInputFiles('#file', download)
    await options.waitForSelector('#modal[open]')
    await options.click('#save')
    await options.click('#restore')
    await options.click('#save')
    await options.click('#rules')
    await options.click('[data-rid="private"] .key')
    assert((await options.innerText('#route')).includes('禁止调用'))
    await options.click('[data-rid="docs"] .key')
    await options.click('#inspect')
    await options.waitForSelector('#payload')
    assert(!(await options.innerText('#payload')).includes('docs.example.com'))
    await options.click('#save')
    assert.equal(calls.length, 0)
    console.log('PASS Local edit, reload, protocol forms, export and import, deny rules, offline preview')
    const setupPanel = () =>
      options.evaluate(() => {
        window.panel = (sel) =>
          chrome.extension
            .getViews()
            .find((w) => w.location.pathname === '/panel.html' && w.document.visibilityState === 'visible')
            ?.document.querySelector(sel)
      })
    await setupPanel()
    async function ask(question) {
      await options.evaluate((text) => {
        const input = panel('#text')
        input.value = text
        input.dispatchEvent(new Event('input'))
        panel('#send').click()
      }, question)
    }
    const invoke = async () => {
      const web = await context.newPage()
      await web.goto('https://docs.example.com/guide?caseId=000456&private=never-send')
      await web.bringToFront()
      const rect = await web.locator('#pick').boundingBox()
      await web.mouse.click(rect.x + 5, rect.y + 9, { clickCount: 3 })
      await web.waitForFunction(() =>
        [...document.documentElement.children].some((el) => el.style.position === 'fixed'),
      )
      const bubble = await web.evaluate(() => {
        const r = [...document.documentElement.children]
          .find((el) => el.style.position === 'fixed')
          .getBoundingClientRect()
        return [r.x + 15, r.y + 15]
      })
      await web.mouse.click(...bubble)
      await options.waitForFunction(() => window.panel('#quoted')?.textContent.includes('文档节选'))
      return web
    }
    await options.waitForFunction(async () =>
      (await chrome.scripting.getRegisteredContentScripts()).some((s) => s.id === 'float-bridge'),
    )
    const first = await invoke()
    await ask('概括')
    await options.waitForFunction(() => panel('.answer strong')?.textContent === '模拟回复')
    await ask('再说一次')
    await options.waitForFunction(() => panel('#messages')?.querySelectorAll('.answer strong').length === 2)
    assert.equal(calls[0].data.model, 'personal-model')
    assert.equal(calls[0].auth, undefined)
    assert(calls[0].data.messages[0].content.includes('文档节选'))
    assert(!JSON.stringify(calls).includes('never-send'))
    assert.deepEqual(
      calls[1].data.messages.map((m) => m.role),
      ['user', 'assistant', 'user'],
    )
    await first.close()
    console.log('PASS Real selection, native side panel, streamed Markdown, follow-up')
    const portal = await context.newPage()
    await portal.goto(serverURL)
    await portal.fill('#adminToken', adminToken)
    await portal.click('#enter')
    await portal.waitForSelector('#list .edit')
    async function publish(model, revision) {
      await portal.click('#list .edit')
      await portal.fill('#endpoint', endpoint)
      await portal.fill('#model', model)
      await portal.selectOption('#auth', 'bearer')
      await portal.click('#save')
      await portal.click('#publishDraft')
      await portal.waitForSelector('.revision-list')
      await portal.click('#save')
      await portal.waitForFunction(
        (rev) => document.getElementById('syncInfo').textContent === '已发布 v' + rev,
        revision,
      )
    }
    await portal.click('#rules')
    await portal.click('[data-rid="docs"] .edit')
    await portal.click('#addParam')
    await portal.selectOption('.kind', 'dom')
    await portal.fill('.source', '#case-status')
    await portal.fill('.fieldName', 'state')
    await portal.fill('#initialPrompt', 'Team: {{state}}')
    await portal.click('#save')
    await portal.click('#agents')
    await publish('team-model', 2)
    await options.bringToFront()
    await options.click('[data-page=connections]')
    const remote = '.centerRow[data-id^="r_"]'
    await options.click('#addCenter')
    await options.fill('#centerName', 'Team')
    await options.fill('#center', serverURL)
    await options.selectOption('#readerAuth', 'bearer')
    await options.fill('#reader', readerToken)
    await options.click('#link')
    await options.waitForSelector(remote)
    assert((await options.innerText('#bindings')).includes('personal-model'))
    assert.equal(await options.locator('.binding').count(), 1)
    await options.fill(remote + ' .sourceWeight', '110')
    await options.click(remote + ' .saveWeight')
    await options.waitForFunction(() =>
      document.getElementById('bindings').textContent.includes('team-model'),
    )
    await options.click('[data-page=catalog]')
    await options.click('#agents')
    await options.waitForSelector('#list .viewRemote')
    assert((await options.innerText('#list')).includes('远程 · Team'))
    assert(!(await options.isVisible('#list .edit')))
    assert(await options.isVisible('#publishDraft'))
    await options.check('#localOnly')
    await options.waitForSelector('#list .edit')
    await options.uncheck('#localOnly')
    const second = await invoke()
    await ask('尚未授权')
    await options.waitForFunction(() => panel('#status')?.textContent.includes('连接与凭据'))
    assert.equal(calls.length, 2)
    await second.close()
    await options.bringToFront()
    await options.click('[data-page=connections]')
    await options.fill('#bindings input', personalToken)
    await options.click('#bindings button.dark')
    await options.waitForSelector('#bindings button:not(.dark)')
    const third = await invoke()
    await ask('使用团队配置')
    await options.waitForFunction(() => panel('.answer strong')?.textContent === '模拟回复')
    assert.equal(calls.at(-1).auth, 'Bearer ' + personalToken)
    assert.equal(calls.at(-1).data.model, 'team-model')
    assert.equal(calls.at(-1).data.messages.length, 1)
    assert(calls.at(-1).data.messages[0].content.includes('Team: "Open"'))
    await third.close()
    console.log('PASS Admin review and publish, Server subscription, user consent, private credential')
    await portal.bringToFront()
    await publish('changed-model', 3)
    await options.bringToFront()
    await options.click('#refresh')
    await options.waitForFunction(() =>
      document.querySelector('.centerRow[data-id^=r_] .sourceTitle').textContent.includes('v3'),
    )
    await options.waitForFunction(() =>
      document.getElementById('bindings').textContent.includes('changed-model'),
    )
    assert(!(await options.isVisible('#bindings button:not(.dark)')))
    otherCatalog = structuredClone(backup)
    otherCatalog.agents[0].id = 'knowledge'
    otherCatalog.agents[0].name = 'Library'
    otherCatalog.agents[0].connection.model = 'knowledge-model'
    for (const rule of otherCatalog.rules) {
      if (rule.agents.length) rule.agents = ['knowledge']
      if (rule.id === 'docs') {
        rule.params = [{ kind: 'fixed', source: 'demo', name: 'group', format: 'id', required: true }]
        rule.initialPrompt = 'Library {{group}}'
      }
    }
    await options.click('#addCenter')
    await options.selectOption('#registryParams [data-key=format]', 'json')
    await options.fill('#centerName', 'Library')
    await options.fill('#center', new URL('/catalog.json', endpoint).href)
    await options.click('#addHeader')
    await options.locator('.headerRow input').first().fill('X-Registry-Key')
    await options.locator('.headerRow input').last().fill(registryToken)
    await options.click('#link')
    await options.locator(remote).nth(1).waitFor()
    assert.equal(received['x-registry-key'], registryToken)
    assert.equal(received.authorization, undefined)
    const library = '#bindings [data-agent-id=knowledge]'
    await options.click(library + ' button.dark')
    await options.waitForSelector(library + ' button:not(.dark)')
    const fourth = await invoke()
    await options.evaluate(() => {
      const selector = panel('#agent')
      selector.value = 'knowledge'
      selector.dispatchEvent(new Event('change'))
    })
    await options.waitForFunction(
      () =>
        panel('#openingText')?.textContent.includes('Library "demo"') &&
        panel('#target')?.textContent.includes('远程 · Library'),
    )
    await ask('从另一个中心回答')
    await options.waitForFunction(() => panel('.answer strong')?.textContent === '模拟回复')
    assert.equal(calls.at(-1).auth, undefined)
    assert.equal(calls.at(-1).data.model, 'knowledge-model')
    assert(!JSON.stringify(calls.at(-1)).includes('Team:'))
    assert(calls.at(-1).data.messages[0].content.includes('Library "demo"'))
    await fourth.close()
    await options.bringToFront()
    const storage = await worker.evaluate(() => chrome.storage.local.get(null))
    const persisted = await fs.readFile(path.join(temp, 'data/config.json'), 'utf8')
    for (const secret of [personalToken, readerToken, adminToken, registryToken]) {
      assert(!persisted.includes(secret))
      assert(!JSON.stringify(storage).includes(secret))
    }
    await options.setViewportSize({ width: 390, height: 800 })
    assert(await options.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await options.setViewportSize({ width: 1320, height: 950 })
    options.once('dialog', (d) => d.accept())
    await options
      .locator(remote + ' .removeCenter')
      .last()
      .click()
    await options.locator(remote).nth(1).waitFor({ state: 'detached' })
    assert(
      !JSON.stringify(await worker.evaluate(() => chrome.storage.session.get(null))).includes(registryToken),
    )
    console.log(
      'PASS Two centers, local tie, duplicate IDs, header isolation, per-source prompts and agent switching',
    )
    await options.click(remote + ' .toggleCenter')
    await options.waitForFunction(() => document.getElementById('modeName').textContent === '本地')
    await options.waitForFunction(() =>
      document.getElementById('bindings').textContent.includes('personal-model'),
    )
    assert.equal(await options.innerText('#syncInfo'), '当前 v2')
    assert.equal((await worker.evaluate(() => chrome.alarms.getAll())).length, 0)
    for (const [kind, field, value] of [
      ['nacos', 'dataId', 'extension.json'],
      ['apollo', 'app', 'web'],
      ['consul', 'key', 'internal/agents'],
    ]) {
      await options.click('#addCenter')
      await options.selectOption('#centerKind', kind)
      await options.fill('#centerName', kind)
      await options.fill('#center', new URL(endpoint).origin)
      await options.fill('#registryParams [data-key=' + field + ']', value)
      assert(
        (await options.innerText('#resolvedUrl')).endsWith(
          Object.keys(endpoints).find((k) => endpoints[k] === kind),
        ),
      )
      await options.selectOption('#readerAuth', kind)
      if (kind === 'nacos') {
        await options.fill('#reader', 'wrong-key')
        await options.click('#link')
        await options.waitForSelector('#registryError')
        assert.equal(await options.locator(remote).count(), 1)
      }
      await options.fill('#reader', registryKeys[kind])
      await options.click('#link')
      await options.waitForSelector('#bindings [data-agent-id=' + kind + ']')
      await options.waitForSelector('#connect', { state: 'hidden' })
    }
    assert.deepEqual(reads, ['nacos', 'apollo', 'consul'])
    await options.click('#refresh')
    await options.waitForFunction(() => !document.getElementById('refresh').disabled)
    await options.waitForFunction(
      async () => Object.keys((await chrome.storage.local.get('syncStates')).syncStates).length === 4,
    )
    assert.deepEqual(reads.slice(3).sort(), ['apollo', 'consul', 'nacos'])
    const stored = JSON.stringify(await worker.evaluate(() => chrome.storage.local.get(null)))
    for (const key of Object.values(registryKeys)) assert(!stored.includes(key))
    await options.click('[data-page=catalog]')
    assert.equal(await options.locator('#list .origin.remote').count(), 3)
    assert.equal(await options.locator('#list .edit').count(), 1)
    await options.click('#list .edit')
    await options.fill('#agentId', 'personal-helper')
    await options.click('#save')
    await options.waitForSelector('#list [data-item-id=personal-helper]')
    await options.click('[data-page=connections]')
    const nacosRow = options.locator(remote).nth(1)
    const nacosId = await nacosRow.getAttribute('data-id')
    await worker.evaluate(async (id) => {
      const all = await chrome.storage.session.get(null)
      await chrome.storage.session.remove(
        Object.keys(all).filter((k) => k.startsWith('registry:' + id + ':')),
      )
    }, nacosId)
    await nacosRow.locator('.syncOne').click()
    await nacosRow.locator('.centerStatus.invalid').waitFor()
    assert.equal(await options.locator('#bindings [data-agent-id=nacos]').count(), 1)
    await nacosRow.locator('.reauth').click()
    assert(await options.isDisabled('#center'))
    assert.equal(await options.inputValue('#reader'), '')
    await options.fill('#reader', registryKeys.nacos)
    await options.click('#link')
    await options.waitForSelector('#connect', { state: 'hidden' })
    assert.equal(await nacosRow.locator('.centerStatus.invalid').count(), 0)
    for (let n = 3; n > 0; n--) {
      options.once('dialog', (d) => d.accept())
      await options
        .locator(remote + ' .removeCenter')
        .last()
        .click()
      await options.locator(remote).nth(n).waitFor({ state: 'detached' })
    }
    await options.click('[data-page=catalog]')
    assert.equal(await options.locator('#list [data-item-id=personal-helper]').count(), 1)
    await options.click('#restore')
    await options.click('#save')
    assert.equal((await worker.evaluate(() => chrome.alarms.getAll())).length, 0)
    console.log(
      'PASS Nacos, Apollo signature, Consul ACL, failed credentials, reauthentication and local draft isolation',
    )
    await options.setViewportSize({ width: 390, height: 800 })
    assert(await options.evaluate(() => document.documentElement.scrollWidth <= innerWidth))

    console.log(
      'PASS Resync, changed model requires reauthorization, no keys persisted, Local restore, mobile width',
    )
    await options.setViewportSize({ width: 1320, height: 950 })
    const switchLanguage = async (page, selector, lang) => {
      await Promise.all([page.waitForEvent('load'), page.selectOption(selector, lang)])
      await page.waitForFunction((lang) => document.documentElement.lang === lang, lang)
    }
    await switchLanguage(portal, 'header .language', 'en')
    assert.equal(await portal.innerText('#enter'), 'Sign in')
    await portal.fill('#adminToken', adminToken)
    await portal.click('#enter')
    await portal.waitForSelector('#templates')
    assert.equal(await portal.innerText('#templates'), 'Templates')
    await portal.click('#templates')
    await portal.locator('.template').first().click()
    assert.equal(await portal.innerText('.pick:not([hidden])'), 'Paste selector')
    await portal.click('#cancel')
    await options.bringToFront()
    const target = await context.newPage()
    await target.goto('https://docs.example.com/guide')
    await options.bringToFront()
    await switchLanguage(options, 'header .language', 'en')
    await options.waitForSelector('#templates')
    assert.equal(await options.innerText('#templates'), 'Templates')
    assert.equal(await options.innerText('#publishDraft'), 'Save locally')
    assert((await options.innerText('#list')).includes('本地助手'))
    await options.click('#templates')
    assert.equal(await options.locator('.template').count(), 4)
    await options.locator('.template').first().click()
    assert.equal(await options.inputValue('#ruleHost'), 'support.example.com')
    await options.fill('#ruleHost', 'docs.example.com')
    await options.locator('#fields .scope input').first().fill('/guide')
    await options.click('#addParam')
    await options.locator('.kind').last().selectOption('selection')
    await options.locator('.fieldName').last().fill('excerpt')
    await options.locator('.rowActions').last().locator('input').first().uncheck()
    await options.fill('#initialPrompt', 'Check {{case_id}} with {{status}} for {{team}}. Excerpt ')
    await options.locator('.chips button', { hasText: '{{excerpt}}' }).click()
    assert((await options.inputValue('#initialPrompt')).endsWith('{{excerpt}}'))
    await options.locator('.source').nth(1).fill('')
    const overlay = () =>
      target.waitForFunction(() =>
        [...document.documentElement.children].some((el) => el.style.position === 'fixed'),
      )
    await options.click('.pick:not([hidden])')
    await overlay()
    await target.keyboard.press('Escape')
    await options.waitForFunction(
      () => document.visibilityState === 'visible' && !document.querySelector('.pick:not([hidden])').disabled,
    )
    assert.equal(await options.locator('.source').nth(1).inputValue(), '')
    await options.click('.pick:not([hidden])')
    await overlay()
    await target.click('#case-status')
    await options.waitForFunction(() => document.querySelectorAll('.source')[1].value === '#case-status')
    await options.click('#save')
    await options.locator('#modal').waitFor({ state: 'hidden' })
    const fields = await options.evaluate(async () => {
      const { readDOM } = await import('./dom.mjs')
      const [t] = await chrome.tabs.query({ url: 'https://docs.example.com/*' })
      return readDOM(t.id, t.url, {
        params: ['#case-status', '#private-form', '#hidden', 'i', '#missing'].map((source, i) => ({
          kind: 'dom',
          name: 'field' + i,
          source,
        })),
      })
    })
    assert.deepEqual(fields, {
      field0: ['Open'],
      field1: [null],
      field2: [null],
      field3: ['', ''],
      field4: [],
    })
    await target.close()
    await options.locator('#list .key').last().click()
    assert.equal(await options.locator('#simulated input').count(), 1)
    await options.fill('#simulated input', 'Waiting')
    await options.fill('#sample', 'Example')
    await options.click('#inspect')
    assert.match(
      await options.innerText('#payload'),
      /Check "DEMO_1" with "Waiting" for "support". Excerpt "Example"/,
    )
    await options.click('#save')
    await options.check('#followup')
    await options.click('#inspect')
    assert(!(await options.innerText('#payload')).includes('Check "'))
    await options.click('#save')
    await options.click('#publishDraft')
    await options.waitForFunction(() => document.getElementById('syncInfo').textContent === 'Current v3')
    await options.click('#templates')
    await options.locator('#fields select').selectOption({ index: 3 })
    const [file] = await Promise.all([
      options.waitForEvent('download'),
      options.getByText('Export site template', { exact: true }).click(),
    ])
    const pathToFile = await file.path()
    assert(!(await fs.readFile(pathToFile, 'utf8')).includes(endpoint))
    await options.setInputFiles('#fields input[type=file]', pathToFile)
    await options.waitForSelector('#ruleHost')
    assert.equal(await options.inputValue('#ruleHost'), 'docs.example.com')
    await options.click('#cancel')
    await options.setViewportSize({ width: 390, height: 800 })
    assert(await options.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    assert(
      await options.evaluate(
        () =>
          document.querySelector('#templates').getBoundingClientRect().bottom <=
          document.querySelector('nav').getBoundingClientRect().bottom,
      ),
    )
    await options.setViewportSize({ width: 1320, height: 950 })
    console.log(
      'PASS English and Chinese UI, visual picker and Esc, templates, field chips, portable import and offline follow-up',
    )
    await setupPanel()
    const before = calls.length
    const page = await invoke()
    const opening = () => options.evaluate(() => panel('#openingText').textContent)
    assert.match(await opening(), /Check "000456" with "Open" for "support". Excerpt "这里是一段文档节选"/)
    assert.equal(calls.length, before)
    await ask('Next steps?')
    const waitTurns = async (n) =>
      options.waitForFunction(
        (n) =>
          panel('#messages')?.querySelectorAll('.answer strong').length === n && !panel('#text').disabled,
        n,
      )
    await waitTurns(1)
    assert.match(calls.at(-1).data.messages.at(-1).content, /Check "000456" with "Open"/)
    assert.equal(await opening(), '')
    await options.evaluate(() => {
      const doc = panel('#text').ownerDocument
      doc.documentElement.dataset.reloading = '1'
      doc.defaultView.location.reload()
    })
    await options.waitForFunction(() => panel('html') && !panel('html').dataset.reloading)
    await waitTurns(1)
    assert.equal(await opening(), '')
    await ask('Why?')
    await waitTurns(2)
    const subsequent = calls.at(-1).data.messages
    assert(!JSON.stringify(subsequent).includes('Check "'))
    assert.equal(JSON.parse(subsequent.at(-1).content.split('\n').at(-1)).status, 'Open')
    await options.evaluate(() => panel('#fresh').click())
    await options.waitForFunction(() => panel('#openingText')?.textContent.includes('Check "000456"'))
    await ask('')
    await waitTurns(1)
    assert.match(calls.at(-1).data.messages.at(-1).content, /Check "000456" with "Open"/)
    await page.evaluate(() => (document.querySelector('#case-status').textContent = 'Closed'))
    await ask('A stale question')
    await options.waitForFunction(() => panel('#pageFields')?.textContent.includes('Closed'))
    assert.equal(calls.length, before + 3)
    await options.evaluate(() => panel('#fresh').click())
    await options.waitForFunction(() => panel('#openingText')?.textContent.includes('Closed'))
    rejectOnce = true
    await ask('Try again')
    await options.waitForFunction(() => panel('#messages .notice') && !panel('#text').disabled)
    assert((await opening()).includes('Check "000456"'))
    await ask('Retry')
    await waitTurns(1)
    assert(calls.at(-1).data.messages.at(-1).content.includes('Check "000456"'))
    await page.close()
    console.log(
      'PASS Hidden and form elements blocked, duplicate selectors, chat restore and failed first-turn retry',
    )
    console.log(
      'PASS All four field sources, first turn, prompt-only send, follow-up, reset and stale DOM rejection',
    )

    assert.deepEqual(errors, [])
  } finally {
    await context?.close()
    center.close()
    agent.close()
    await fs.rm(temp, { recursive: true, force: true })
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
