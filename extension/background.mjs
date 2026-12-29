import { recordContext } from './context-recorder.mjs'
import { sourcesChanged } from './sources.mjs'
import { tr, language, loadLanguage, setLanguage } from './i18n.mjs'
import { pickElement } from './dom.mjs'
import { stateFor, reconcile } from './floating.mjs'
import { schedule, alarm, synchronize } from './sync.mjs'
import { platform } from './platform.mjs'
import { archive } from './threads.mjs'
import { hasSecret, scrub, cleanSelectionContext, credentialSelection } from './routes.mjs'
import { readSelectionContext } from './selection-context.mjs'
import { recordTemplate } from './context-schema.mjs'
const loaded = loadLanguage(platform.defaultLanguage)
platform.initialize?.()
const offers = new Map()
const ttl = 20000
chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })
chrome.storage.session.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })
// An unpacked extension can start without a browser startup event. Discard
// resumable bindings for tabs that no longer exist, including after a crash.
if (platform.localHistory) archive({ action: 'sweep' })
schedule()
platform.schedule?.()
function refreshScripts() {
  reconcile().catch(() => console.warn(tr('未能更新划词图标，请检查站点权限。')))
}
function startup() {
  refreshScripts()
  synchronize()
  platform.syncExtra?.()
}
chrome.permissions.onAdded.addListener(refreshScripts)
chrome.permissions.onRemoved.addListener(refreshScripts)
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.uiLanguage) {
    setLanguage(changes.uiLanguage.newValue || platform.defaultLanguage)
    menus()
  }
  if (area === 'local' && (sourcesChanged(changes) || changes.historyLimits)) archive({ action: 'prune' })
  if (area === 'local' && (sourcesChanged(changes) || changes.floatPrefs || changes.preferences)) {
    offers.clear()
    refreshScripts()
  }
})
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === alarm) platform.onAlarm()
  else platform.extraAlarm?.(a.name)
})
chrome.runtime.onStartup.addListener(() => {
  if (platform.localHistory) archive({ action: 'restart' })
  startup()
})
chrome.runtime.onInstalled.addListener(() => {
  if (platform.localHistory) archive({ action: 'recover' })
  platform.onInstall?.()
  startup()
  loaded.then(menus)
})
function menus() {
  chrome.contextMenus.removeAll(() => {
    if (platform.picker)
      chrome.contextMenus.create({
        id: 'pick',
        title: tr('SiteAgent · 选取并复制页面元素选择器'),
        contexts: ['page', 'link', 'selection'],
        documentUrlPatterns: ['https://*/*'],
      })
    if (platform.picker)
      chrome.contextMenus.create({
        id: 'record-context',
        title: tr('SiteAgent · 录制上下文提取规则'),
        contexts: ['page', 'link', 'selection'],
        documentUrlPatterns: ['https://*/*'],
      })
    chrome.contextMenus.create({
      id: 'ask',
      title: platform.menuTitle?.() || tr('用 SiteAgent 提问'),
      contexts: ['selection'],
      documentUrlPatterns: ['https://*/*', 'http://*/*'],
    })
  })
}
function show(tab) {
  // Send both operations in the same user gesture. Never open a window-wide panel.
  const tabId = tab.id
  Promise.all([
    chrome.sidePanel.setOptions({ tabId, path: 'panel.html?tab=' + tabId, enabled: true }),
    chrome.sidePanel.open({ tabId }),
  ]).catch(() => {
    chrome.action.setBadgeText({ tabId: tab.id, text: '!' }).catch(() => {})
  })
}
async function offer(tab, raw, text, warning = '', source = 'menu', frame, pick) {
  await loaded
  const entry = { expires: Date.now() + ttl, raw: '', text: '', warning }
  offers.set(tab.id, entry)
  try {
    const url = new URL(raw)
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password)
      throw new Error(tr('仅支持普通 HTTP(S) 网页'))
    if (source === 'float') {
      const live = await chrome.tabs.get(tab.id)
      if (!live.active || !live.url || new URL(live.url).origin !== url.origin) throw Error()
      if (frame !== undefined && live.url !== raw) throw Error()
      raw = live.url
    }
    const { page, floating, rule } = await stateFor(raw, tab.id, frame)
    if (source === 'float' && !floating) throw Error()
    if (offers.get(tab.id) !== entry) return
    Object.assign(entry, page)
    if (page.issues.length)
      entry.warning = page.issues.join('、') + tr('。请打开含完整参数的页面后重新划词。')
    else if (!page.ids.length) entry.warning = tr('此页面没有可用的专家，未读取选文到侧栏。')
    else if (hasSecret(text)) entry.warning = tr('选文可能包含凭据，请移除后再试。')
    else if (text.length > 6000) entry.warning = tr('选文超过 6000 个字符，请缩小选区。')
    else if (!warning) {
      const selected = text.trim()
      const context = await readSelectionContext(tab.id, raw, page, selected, rule, '', frame, pick).catch(
        () => null,
      )
      if (credentialSelection({ ...context, selected })) {
        entry.warning = tr('选文来自凭据字段，已阻止引用。')
      } else {
        entry.text = scrub(selected)
        if (context)
          entry.context = cleanSelectionContext(
            entry.text,
            { ...context, selected, include: false },
            rule?.context?.template,
          )
      }
    }
  } catch {
    entry.warning = tr('此页面不支持安全读取，请在普通网页选中文字。')
  }
  if (offers.get(tab.id) !== entry) return
  entry.ready = true
  setTimeout(() => {
    if (offers.get(tab.id) === entry) offers.delete(tab.id)
  }, ttl)
  chrome.runtime.sendMessage({ kind: 'offered', tabId: tab.id }).catch(() => {})
}
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (platform.picker && info.menuItemId === 'record-context' && tab?.id && !info.frameId) {
    chrome.scripting
      .executeScript({
        target: { tabId: tab.id },
        func: recordContext,
        args: [info.pageUrl, language, platform.recordToEditor],
      })
      .then(async ([entry]) => {
        if (!entry?.result || !platform.recordToEditor) return
        const u = new URL(info.pageUrl)
        if (u.protocol !== 'https:' || u.port || u.username || u.password) return
        await chrome.storage.session.set({ recordedTemplate: { host: u.hostname, template: entry.result } })
        await chrome.runtime.openOptionsPage()
      })
      .catch(() => {})
    return
  }
  if (platform.picker && info.menuItemId === 'pick' && tab?.id && !info.frameId) {
    pickElement(tab.id, info.pageUrl, true).catch(() => {})
    return
  }
  if (info.menuItemId !== 'ask' || !tab?.id) return
  show(tab)
  const restricted = info.editable || info.frameId > 0 || (info.frameUrl && info.frameUrl !== info.pageUrl)
  offer(
    tab,
    info.pageUrl,
    restricted ? '' : info.selectionText || '',
    restricted ? tr('为保护输入内容，请在网页正文中划词。') : '',
  )
})
chrome.action.onClicked.addListener((tab) => {
  if (!tab?.id) return
  show(tab)
  chrome.action.setBadgeText({ tabId: tab.id, text: '' }).catch(() => {})
  chrome.scripting
    .executeScript({
      target: { tabId: tab.id },
      func: () => {
        const el = document.activeElement
        const blocked = el?.isContentEditable || el?.matches('textarea,input,iframe,[role="textbox"]')
        return {
          raw: location.href,
          text: blocked ? '' : String(window.getSelection() || ''),
          blocked: !!blocked,
        }
      },
    })
    .then(([{ result }]) => {
      offer(tab, result.raw, result.text, result.blocked ? tr('请在顶层页面的正文中选择文字。') : '')
    })
    .catch(() => offer(tab, '', '', tr('页面不允许读取选区。')))
})
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id) return
  const panel =
    Number.isInteger(message.tabId) &&
    message.tabId >= 0 &&
    sender.url === chrome.runtime.getURL('panel.html?tab=' + message.tabId) &&
    !(sender.tab?.id >= 0)
  const options = sender.url?.split('#')[0] === chrome.runtime.getURL('options.html')
  const work = platform.control(message, sender, options)
  if (work) {
    work.then(reply, (e) =>
      reply({ ok: false, message: e instanceof TypeError ? tr('连接失败，请检查地址和网络。') : e.message }),
    )
    return true
  }
  const viewer =
    platform.localHistory &&
    sender.frameId === 0 &&
    Number.isInteger(sender.tab?.id) &&
    sender.url?.split('#')[0] === chrome.runtime.getURL('history.html')
  if (
    message.kind === 'history' &&
    ((panel && ['load', 'save', 'new'].includes(message.action)) ||
      (options && ['clear', 'prune', 'setHistory'].includes(message.action)) ||
      (viewer && ['delete', 'clear', 'sweep', 'follow', 'recover-owner'].includes(message.action)))
  ) {
    if (message.action === 'clear' || message.action === 'setHistory') offers.clear()
    archive(viewer ? { ...message, viewerTab: sender.tab.id } : message).then(reply, () =>
      reply({ ok: false }),
    )
    return true
  }
  if (message.kind === 'seen' && (panel || options)) {
    platform.syncExtra?.()
    synchronize().then(reply, () => reply({ ok: false }))
    return true
  }
  if (message.kind === 'float-check' && sender.tab?.active && sender.frameId === 0) {
    chrome.tabs
      .get(sender.tab.id)
      .then(async (tab) => {
        if (
          !tab.active ||
          !tab.url ||
          new URL(tab.url).origin !== new URL(sender.url).origin ||
          new URL(tab.url).pathname !== message.path
        )
          return false
        await loaded
        const { floating, rule } = await stateFor(tab.url, undefined, message.frame)
        if (!floating) return false
        const title = platform.menuTitle?.() || tr('用 SiteAgent 提问')
        const template = rule.context?.template
        return recordTemplate(template) ? { title, region: template.region } : title
      })
      .then(reply, () => reply(false))
    return true
  }
  if (message.kind === 'claim' && panel) {
    // A duplicate panel.html opened as a tab must never consume a side panel's pending selection.
    if (sender.tab?.id >= 0) {
      reply(null)
      return
    }
    // Chromium may omit documentId on messages from a native side panel.
    const filter = { contextTypes: ['SIDE_PANEL'] }
    if (sender.documentId) filter.documentIds = [sender.documentId]
    chrome.runtime
      .getContexts(filter)
      .then((views) => {
        if (!views.length) {
          reply(null)
          return
        }
        const item = offers.get(message.tabId)
        if (item?.ready) offers.delete(message.tabId)
        reply(item?.ready && item.expires > Date.now() ? item : null)
      })
      .catch(() => reply(null))
    return true
  } else if (
    message.kind === 'float' &&
    sender.tab?.active &&
    sender.frameId === 0 &&
    typeof message.text === 'string'
  ) {
    // sender.url can predate pushState. Pin embedded quotes to the top tab at click time.
    let raw = sender.url
    if (message.frame !== undefined) {
      if (!sender.tab.url || !sender.url) return
      const live = new URL(sender.tab.url)
      if (live.origin !== new URL(sender.url).origin || live.pathname !== message.path) return
      raw = sender.tab.url
    }
    show(sender.tab)
    offer(sender.tab, raw, message.text, '', 'float', message.frame, message.pick)
  }
})
chrome.tabs.onRemoved.addListener((id) => {
  offers.delete(id)
  chrome.storage.session.remove('choice:' + id)
  archive({ action: 'close', tabId: id })
})
chrome.tabs.onUpdated.addListener((id, change) => {
  if (change.status === 'loading' || change.url) offers.delete(id)
})
