// A real unpacked extension, native side panel, temporary profile and fixture pages.
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs/promises')
const os = require('node:os')
async function run() {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'siteagent-context-'))
  const ext = path.join(temp, 'extension')
  let context
  try {
    await fs.cp(path.resolve(__dirname, '../extension'), ext, { recursive: true })
    const manifest = JSON.parse(await fs.readFile(path.join(ext, 'manifest.json')))
    manifest.host_permissions = ['https://docs.example.com/*', 'http://127.0.0.1/*']
    await fs.writeFile(path.join(ext, 'manifest.json'), JSON.stringify(manifest))
    context = await chromium.launchPersistentContext('', {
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
    context.setDefaultTimeout(6500)
    const errors = []
    context.on('weberror', (e) => {
      errors.push(e.error().message)
      console.error(e.error().message)
    })
    const worker = context.serviceWorkers()[0] || (await context.waitForEvent('serviceworker'))
    const options = await context.newPage()
    await options.goto(new URL('options.html', worker.url()).href)
    await options.click('#rules')
    await options.click('[data-rid="docs"] .edit')
    await options.locator('.scope input').first().fill('/docs')
    await options.click('#addPath')
    await options.locator('.extraPaths input[type=text]').fill('/cases')
    await options.click('#addParam')
    await options.selectOption('.kind', 'dom')
    await options.fill('.source', '#case-id')
    await options.fill('.fieldName', 'case_id')
    await options.check('.sessionKey')
    await options.click('.extract summary')
    await options.check('.watchElement')
    await options.fill('.extractPattern', '^Case #([0-9]+)$')
    await options.click('.contextEditor summary')
    await options.selectOption('#contextPreset', 'json')
    await options.fill('#initialPrompt', 'Field {{selection_context.path}} / case {{case_id}}')
    await options.click('#save')
    assert((await options.innerText('#error')).includes('Approve'))
    await options.check('#contextConfirm')
    await options.setViewportSize({ width: 390, height: 790 })
    assert(await options.locator('#modal').evaluate((n) => n.scrollWidth <= n.clientWidth + 1))
    await options.setViewportSize({ width: 1150, height: 890 })
    await options.click('#save')
    assert.equal(await options.innerText('#error'), '')
    await options.click('.pathPreview')
    await options.fill('#simulated input', 'Case #0043')
    await options.locator('#contextExample').evaluate((el) => {
      const node = el.firstChild
      const from = node.data.lastIndexOf('0042')
      getSelection().setBaseAndExtent(node, from, node, from + 4)
      el.dispatchEvent(new MouseEvent('mouseup'))
    })
    await options.click('#inspect')
    const sample = await options.innerText('#payload')
    assert.match(sample, /response\.id/)
    assert.match(sample, /0043/)
    await options.click('#save')
    await options.click('#publishDraft')
    await options.waitForFunction(() => document.getElementById('publishDraft').disabled)
    console.log('PASS context editor, path previews, mobile layout, extraction and offline JSON selection')
    await options.evaluate(() => {
      window.panel = (sel) =>
        chrome.extension
          .getViews()
          .find((w) => w.location.pathname === '/panel.html' && w.document.visibilityState === 'visible')
          ?.document.querySelector(sel)
    })
    const page = await context.newPage()
    await page.route('https://docs.example.com/**', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><meta charset="utf-8"><div id="case-id">Case #0043</div><pre style="font-size:20px">{"request":{"id":"0042"},"response":{"id":"<span>0042</span>"}}</pre><p>Neighbor <b>words</b> nearby</p>',
      }),
    )
    await page.goto('https://docs.example.com/cases')
    await page.locator('pre span').dblclick()
    await page.locator('html > span[style*="2147483647"]').click()
    await options.waitForFunction(() => panel('#quoted')?.textContent === '0042')
    await options.waitForFunction(() => panel('#openingText')?.textContent.includes('response.id'))
    const ask = () =>
      options.evaluate(() => {
        const text = panel('#text')
        text.value = 'Explain'
        text.dispatchEvent(new Event('input'))
        panel('#send').click()
      })
    await options.evaluate(() => {
      const win = panel('#text').ownerDocument.defaultView
      window.calls = []
      win.fetch = async (_, init) => {
        calls.push(JSON.parse(init.body))
        return new win.Response(
          JSON.stringify({ choices: [{ message: { content: 'OK' }, finish_reason: 'stop' }] }),
          { headers: { 'Content-Type': 'application/json' } },
        )
      }
    })
    await ask()
    await options.waitForFunction(() => panel('.answer')?.textContent.includes('OK'))
    const input = await options.evaluate(() => calls[0].messages.at(-1).content)
    const payload = JSON.parse(input.split('\n').at(-1))
    assert.equal(payload.selection_context.path, 'response.id')
    assert.equal(payload.case_id, '0043')
    assert.equal(payload.selection_context.excerpt, undefined)
    assert(!input.includes('docs.example.com'))
    await page.locator('#case-id').evaluate((el) => (el.textContent = 'Case #0044'))
    await options.waitForFunction(
      () => panel('#openingText')?.textContent.includes('0044') && !panel('.answer'),
    )
    await page.locator('#case-id').evaluate((el) => (el.textContent = 'Case #0043'))
    await options.waitForFunction(() => panel('.answer')?.textContent.includes('OK'))
    assert.equal(await options.evaluate(() => calls.length), 1)
    console.log('PASS trusted selection, native panel, mock payload and same-URL record switching')
    const { recordContext } = await import('../extension/context-recorder.mjs')
    await page.evaluate(() => {
      const original = Element.prototype.attachShadow
      Element.prototype.attachShadow = function () {
        return original.call(this, { mode: 'open' })
      }
    })
    const recording = page.evaluate('(' + recordContext.toString() + ')(location.href,"en",true)')
    await page.getByText('JSON properties', { exact: true }).click()
    await page.locator('pre span').click()
    await page.getByText('Open in rule editor', { exact: true }).click()
    const template = await recording
    assert.deepEqual(template.modes, ['json'])
    assert(!JSON.stringify(template).includes('0042'))
    await options.bringToFront()
    await worker.evaluate(
      (template) => chrome.storage.session.set({ recordedTemplate: { template, host: 'docs.example.com' } }),
      template,
    )
    await options.waitForSelector('#contextJSON')
    assert.equal(await options.inputValue('#ruleHost'), 'docs.example.com')
    assert(!(await options.isChecked('#contextConfirm')))
    assert(!(await options.locator('#fields > .switches input').first().isChecked()))
    assert.equal(JSON.parse(await options.inputValue('#contextJSON')).json, 'pre')
    assert.deepEqual(errors, [])
    console.log('PASS recorder handoff, selector-only draft, disabled and unapproved by default')
  } finally {
    await context?.close()
    await fs.rm(temp, { recursive: true, force: true })
  }
}
run().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
