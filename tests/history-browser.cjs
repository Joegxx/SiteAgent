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
    await options.waitForSelector('#keepHistory')
    assert(!(await options.isChecked('#keepHistory')))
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
      const input = panel('#text')
      input.value = 'First question'
      input.dispatchEvent(new Event('input'))
      panel('#send').click()
    })
    await options.waitForFunction(() => panel('.answer')?.textContent.includes('Initial answer'))
    await options.waitForFunction(async () => {
      const [row] = (await chrome.storage.local.get('threads')).threads
      return row?.dialog.turns[0].answer && !row.dialog.turns[0].pending
    })
    const request = await options.evaluate(() => panel('#text').ownerDocument.defaultView.calls[0])
    assert.match(request.body.messages.at(-1).content, /0123/)
    assert.doesNotMatch(JSON.stringify(request), /unrelated|docs\.example\.com/)
    await options.evaluate(() => panel('#recentHistory').click())
    await options.waitForFunction(() =>
      panel('#historyMenu [data-chat]')?.textContent.includes('First question'),
    )
    await business.close()
    const [row] = await options.evaluate(async () => (await chrome.storage.local.get('threads')).threads)
    assert.deepEqual(row.context.values, { case_id: '0123' })
    assert.doesNotMatch(JSON.stringify(row), /unrelated|recordId=|#other/)
    await context.close()
    assert.equal(await launch(), base)
    console.log('PASS guarded field sent by the side panel, recent chats and browser restart')
    const viewer = await context.newPage()
    await viewer.goto(base + 'history.html')
    await viewer.waitForSelector('#transcript .answer')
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
    await viewer.waitForFunction(async () => {
      const [row] = (await chrome.storage.local.get('threads')).threads
      return row.dialog.turns.length === 2 && !row.dialog.turns[1].pending
    })
    console.log('PASS history search, original request scope, follow-up and narrow layout')
    const prefs = await context.newPage()
    prefs.on('dialog', (d) => d.accept())
    await prefs.goto(base + 'options.html#preferences')
    await prefs.waitForSelector('#openHistory')
    await prefs.uncheck('#keepHistory')
    await prefs.waitForFunction(async () => {
      const { keepHistory, threads } = await chrome.storage.local.get(['keepHistory', 'threads'])
      return keepHistory === false && !threads.length
    })
    await viewer.waitForFunction(() =>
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
