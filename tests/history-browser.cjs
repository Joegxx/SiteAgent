// Real browser restart, side panel, config editor and history tab.
// The form and transcript use synthetic data. Neither request leaves Chromium.
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs/promises')
const os = require('node:os')

function mockReply(win, text) {
  win.calls = []
  win.fetch = async (url, init) => {
    win.calls.push({ url, body: JSON.parse(init.body) })
    return new win.Response(
      JSON.stringify({ choices: [{ message: { content: text }, finish_reason: 'stop' }] }),
      { headers: { 'Content-Type': 'application/json' } },
    )
  }
}
async function run() {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'siteagent-history-'))
  const ext = path.join(temp, 'extension')
  const profile = path.join(temp, 'profile')
  let context
  const errors = []
  async function enableReader(page) {
    await page.evaluate(async () => {
      const { historyStorage } = await import(chrome.runtime.getURL('vault.mjs'))
      window.readHistory = async () => (await historyStorage.get('threads')).threads
    })
  }
  async function waitForStorage(page, check) {
    const deadline = Date.now() + 9000
    while (!(await page.evaluate(check))) {
      if (Date.now() > deadline) assert.fail('History write did not finish')
      await new Promise((resolve) => setTimeout(resolve, 35))
    }
  }
  async function assertSealed(page) {
    const raw = await page.evaluate(async () => (await chrome.storage.local.get('threads')).threads)
    assert.deepEqual(Object.keys(raw).sort(), ['data', 'iv', 'version'])
    assert.equal(raw.version, 1)
    assert.doesNotMatch(
      JSON.stringify(raw),
      /First question|Initial answer|Follow up|Resumed answer|case_id|docs\.example|Example|messageId/,
    )
    assert.equal(Buffer.from(raw.iv, 'base64').length, 12)
    return raw
  }
  async function launch() {
    context = await chromium.launchPersistentContext(profile, {
      channel: 'chromium',
      locale: 'en',
      headless: true,
      args: [
        '--disable-extensions-except=' + ext,
        '--load-extension=' + ext,
        '--disable-background-networking',
        '--disable-sync',
      ],
    })
    context.setDefaultTimeout(9000)
    context.on('weberror', (e) => errors.push(e.error().message))
    const worker = context.serviceWorkers()[0] || (await context.waitForEvent('serviceworker'))
    return new URL('/', worker.url()).href
  }
  try {
    await fs.cp(path.resolve(__dirname, '../extension'), ext, { recursive: true })
    const manifest = JSON.parse(await fs.readFile(path.join(ext, 'manifest.json')))
    manifest.host_permissions = ['https://docs.example.com/*', 'http://127.0.0.1/*']
    await fs.writeFile(path.join(ext, 'manifest.json'), JSON.stringify(manifest))
    const base = await launch()
    const options = await context.newPage()
    options.on('dialog', (d) => d.accept())
    await options.goto(base + 'options.html#preferences')
    await enableReader(options)
    await options.waitForSelector('#keepHistory')
    assert(!(await options.isChecked('#keepHistory')))
    assert.equal(
      await options.locator('a[href*="SiteAgent/privacy.html"]').getAttribute('href'),
      'https://joegxx.github.io/SiteAgent/privacy.html#en',
    )
    await options.check('#keepHistory')
    await options.waitForSelector('#openHistory')
    await options.click('[data-page="catalog"]')
    await options.click('#rules')
    await options.click('[data-rid="docs"] .edit')
    await options.locator('.scope input').first().fill('/cases')
    await options.click('#addParam')
    await options.selectOption('.kind', 'dom')
    await options.fill('.source', '#current')
    await options.fill('.fieldName', 'case_id')
    await options.selectOption('.mapping select:not(.kind)', 'digits')
    await options.check('.sessionKey')
    await options.click('.extract summary')
    await options.check('.useFallback')
    await options.locator('.extract [placeholder="recordId"]').fill('recordId')
    await options.locator('.extract [placeholder="type"]').fill('type')
    await options.locator('.extract [placeholder="record"]').fill('record')
    await options.click('#save')
    assert.equal(await options.inputValue('#contextPreset'), 'fields')
    assert(!(await options.isChecked('#contextConfirm')))
    await options.check('#contextConfirm')
    await options.click('#save')
    assert.equal(await options.innerText('#error'), '')
    await options.click('#publishDraft')
    await options.waitForFunction(() => document.querySelector('#publishDraft').disabled)
    console.log('PASS opt-in and approval of an exact path, conditions and recipients')
    const business = await context.newPage()
    await business.route('https://docs.example.com/**', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><p><span>Example</span> note</p>',
      }),
    )
    await business.goto('https://docs.example.com/cases?type=record&recordId=0123&ignored=unrelated#other')
    await business.locator('p span').dblclick()
    await business.locator('html > span[style*="2147483647"]').click()
    await options.evaluate(() => {
      window.panel = (sel) =>
        chrome.extension
          .getViews()
          .find((w) => w.location.pathname === '/panel.html' && w.document.visibilityState === 'visible')
          ?.document.querySelector(sel)
    })
    await options.waitForFunction(() => panel('#quoted')?.textContent === 'Example')
    await options.evaluate(
      '(' + mockReply.toString() + ')(panel("#text").ownerDocument.defaultView,"Initial answer")',
    )
    await options.evaluate(() => {
      panel('#questions button').click()
      panel('#options').click()
      panel('#preferences [data-key=theme] [value=dark]').click()
      panel('#preferences [data-key=size] [value="16"]').click()
    })
    await options.waitForFunction(() => {
      const root = panel('body').ownerDocument.documentElement
      return root.dataset.theme === 'dark' && root.style.getPropertyValue('--chat-size') === '16px'
    })
    assert(
      await options.evaluate(() => {
        const win = panel('body').ownerDocument.defaultView
        return (
          !win.calls.length &&
          panel('#text').value &&
          panel('#choose').disabled &&
          panel('#roster').hidden &&
          panel('#last').hidden &&
          panel('#preferences').matches(':popover-open')
        )
      }),
    )
    await options.evaluate(() => {
      panel('#preferences .menuHead button').click()
      const input = panel('#text')
      input.value = 'First question'
      input.dispatchEvent(new Event('input'))
      panel('#send').click()
    })
    await options.waitForFunction(() => panel('.answer')?.textContent.includes('Initial answer'))
    await waitForStorage(options, async () => {
      const [row] = await readHistory()
      return row?.dialog.turns[0].answer && !row.dialog.turns[0].pending
    })
    const request = await options.evaluate(() => panel('#text').ownerDocument.defaultView.calls[0])
    assert.match(request.body.messages.at(-1).content, /0123/)
    assert.doesNotMatch(JSON.stringify(request), /unrelated|docs\.example\.com/)
    await options.evaluate(() => panel('#recentHistory').click())
    await options.waitForFunction(() =>
      panel('#historyMenu [data-chat]')?.textContent.includes('First question'),
    )
    assert(
      await options.evaluate(() => {
        const input = panel('#historyMenu input')
        const search = (value) => {
          input.value = value
          input.dispatchEvent(new Event('input'))
          return panel('#historyMenu [data-chat]')
        }
        return !search('not present') && search('INITIAL ANSWER')?.getAttribute('aria-current') === 'true'
      }),
    )
    await options.evaluate(() => {
      panel('#historyMenu .menuHead button').click()
      panel('#fresh').click()
    })
    await options.waitForFunction(() => panel('#last > button')?.textContent.includes('First question'))
    await options.evaluate(() => {
      panel('#options').click()
      panel('#preferences [data-key=recent] [value=false]').click()
    })
    await options.waitForFunction(() => panel('#last').hidden && !panel('#last').childElementCount)
    const saved = await options.evaluate(
      async () => (await chrome.storage.local.get('preferences')).preferences,
    )
    assert.equal(saved.theme, 'dark')
    assert.equal(saved.size, 16)
    assert.equal(saved.recent, false)
    assert.equal(await options.evaluate(() => panel('#text').ownerDocument.defaultView.calls.length), 1)
    console.log('PASS single agent, prompt insertion, preferences, recent search and title privacy')
    await business.close()
    const [row] = await options.evaluate(() => readHistory())
    await assertSealed(options)
    assert.deepEqual(row.context.values, { case_id: '0123' })
    assert.doesNotMatch(JSON.stringify(row), /unrelated|recordId=|#other/)
    await context.close()
    assert.equal(await launch(), base)
    console.log('PASS guarded field sent by the side panel, recent chats and browser restart')
    const viewer = await context.newPage()
    await viewer.goto(base + 'history.html')
    await enableReader(viewer)
    await viewer.waitForSelector('#transcript .answer')
    assert.equal((await viewer.evaluate(() => readHistory()))[0].id, row.id)
    await assertSealed(viewer)
    await viewer.fill('#search', 'absent')
    await viewer.waitForSelector('#historyList .blank')
    await viewer.fill('#search', '0123')
    await viewer.click('#historyList [data-chat]')
    await viewer.waitForSelector('#composer')
    await viewer.setViewportSize({ width: 390, height: 740 })
    assert(await viewer.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
    await viewer.evaluate('(' + mockReply.toString() + ')(window,"Resumed answer")')
    await viewer.fill('#question', 'Follow up')
    await viewer.click('#send')
    await viewer.waitForFunction(() =>
      document.querySelector('#transcript').textContent.includes('Resumed answer'),
    )
    const [next] = await viewer.evaluate(() => window.calls)
    assert.equal(next.url, request.url)
    assert.match(next.body.messages.at(-1).content, /0123/)
    assert.match(JSON.stringify(next.body.messages), /Initial answer/)
    await waitForStorage(viewer, async () => {
      const [row] = await readHistory()
      return row.dialog.turns.length === 2 && !row.dialog.turns[1].pending
    })
    await assertSealed(viewer)
    console.log('PASS encrypted history search, original request scope, follow-up and narrow layout')
    // Simulate an existing install with the pre-encryption array and no key.
    const legacy = await viewer.evaluate(() => readHistory())
    await viewer.evaluate(async (threads) => {
      await new Promise((resolve, reject) => {
        const op = indexedDB.deleteDatabase('siteagent-history')
        op.onsuccess = resolve
        op.onerror = () => reject(op.error)
      })
      await chrome.storage.local.set({ threads })
    }, legacy)
    await context.close()
    assert.equal(await launch(), base)
    const migrated = await context.newPage()
    await migrated.goto(base + 'history.html')
    await migrated.waitForSelector('#transcript .answer')
    await enableReader(migrated)
    await assertSealed(migrated)
    assert.deepEqual(await migrated.evaluate(() => readHistory()), legacy)
    const key = await migrated.evaluate(async () => {
      const { historyStorage } = await import(chrome.runtime.getURL('vault.mjs'))
      const k = await historyStorage.keyFor(false)
      return [k.type, k.algorithm.name, k.algorithm.length, k.extractable]
    })
    assert.deepEqual(key, ['secret', 'AES-GCM', 256, false])
    await context.close()
    assert.equal(await launch(), base)
    const resumed = await context.newPage()
    await resumed.goto(base + 'history.html')
    await resumed.waitForSelector('#transcript .answer')
    await enableReader(resumed)
    await resumed.evaluate('(' + mockReply.toString() + ')(window,"After migration")')
    await resumed.fill('#question', 'Continue after restart')
    await resumed.click('#send')
    await waitForStorage(resumed, async () => {
      const [saved] = await readHistory()
      return saved.dialog.turns[2]?.answer === 'After migration' && !saved.dialog.turns[2].pending
    })
    const [follow] = await resumed.evaluate(() => window.calls)
    assert.equal(follow.url, request.url)
    assert.match(JSON.stringify(follow.body.messages), /Resumed answer/)
    const encrypted = await assertSealed(resumed)
    console.log('PASS legacy migration, non-extractable profile key and another restart with follow-up')
    await resumed.evaluate(async () => {
      await new Promise((resolve, reject) => {
        const op = indexedDB.deleteDatabase('siteagent-history')
        op.onsuccess = resolve
        op.onerror = () => reject(op.error)
      })
    })
    await resumed.reload()
    await resumed.waitForFunction(() =>
      document.querySelector('#historyList')?.textContent.includes('Local history unavailable'),
    )
    assert.deepEqual(await assertSealed(resumed), encrypted)
    console.log('PASS missing key preserves encrypted data and reports recovery guidance')
    const prefs = await context.newPage()
    prefs.on('dialog', (d) => d.accept())
    await prefs.goto(base + 'options.html#preferences')
    await prefs.waitForSelector('#openHistory')
    await prefs.uncheck('#keepHistory')
    await waitForStorage(prefs, async () => {
      const { keepHistory, threads } = await chrome.storage.local.get(['keepHistory', 'threads'])
      return keepHistory === false && !threads.length
    })
    await resumed.waitForFunction(() =>
      document.querySelector('#historyList')?.textContent.includes('Local history is off'),
    )
    assert.deepEqual(errors, [])
    console.log('PASS turning off history deletes the archive in all views')
  } finally {
    await context?.close()
    await fs.rm(temp, { recursive: true, force: true })
  }
}
run().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
