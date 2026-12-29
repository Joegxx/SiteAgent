import { inspectPage } from './endpoints.mjs'
import { elementPolicy } from './agent-schema.mjs'
import { pageParams } from './routes.mjs'
import { sameData } from './labels.mjs'

// Runs in the isolated world of one document. The port is owned by the
// visible side panel. Only invalidations cross it, never page text or HTML.
function listenForElements(href, selectors, channel) {
  if (top !== self || location.href !== href || location.protocol !== 'https:') return false
  const expire = setTimeout(unregister, 5000)
  function unregister() {
    clearTimeout(expire)
    chrome.runtime.onConnect.removeListener(onConnect)
  }
  function onConnect(port) {
    if (port.name !== channel || port.sender?.id !== chrome.runtime.id) return
    unregister()
    let timer,
      nodes = []
    function notify() {
      timer = undefined
      if (location.href !== href || document.hidden) return
      try {
        port.postMessage(true)
      } catch {
        dispose()
      }
    }
    function schedule() {
      if (!timer) timer = setTimeout(notify, 60)
    }
    const matches = () => selectors.flatMap((s) => [...document.querySelectorAll(s)])
    const observer = new MutationObserver((records) => {
      if (location.href !== href || document.hidden) return
      // Handle text edits, mounting, replacement, visibility and ambiguous matches.
      // Mutations elsewhere in a long chat must not restart the conversation.
      // Recheck selector membership for structural edits. Unrelated style changes
      // (e.g. scrolling through a long virtual list) need no document search.
      if (
        records.some(
          (r) =>
            r.type === 'childList' ||
            r.attributeName === 'class' ||
            r.attributeName === 'id' ||
            r.attributeName?.startsWith('data-'),
        )
      ) {
        const next = matches()
        if (next.length !== nodes.length || next.some((n, i) => n !== nodes[i])) schedule()
        nodes = next
      }
      if (
        records.some((r) =>
          nodes.some((n) => n.contains(r.target) || (r.type === 'attributes' && r.target.contains(n))),
        )
      )
        schedule()
    })
    function afterAnimation(e) {
      if (nodes.some((n) => e.target.contains(n))) schedule()
    }
    function dispose() {
      clearTimeout(timer)
      observer.disconnect()
      document.removeEventListener('transitionend', afterAnimation, true)
      document.removeEventListener('animationend', afterAnimation, true)
      document.removeEventListener('visibilitychange', schedule)
    }
    port.onDisconnect.addListener(dispose)
    nodes = matches()
    observer.observe(document, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: [
        'class',
        'id',
        'data-testid',
        'data-test',
        'data-qa',
        'style',
        'hidden',
        'inert',
        'aria-hidden',
        'contenteditable',
        'role',
      ],
    })
    document.addEventListener('transitionend', afterAnimation, true)
    document.addEventListener('animationend', afterAnimation, true)
    document.addEventListener('visibilitychange', schedule)
    // Close the gap between the initial inspection and observation.
    notify()
  }
  chrome.runtime.onConnect.addListener(onConnect)
  return true
}

export function watchPage({ tab, config, page, rule }, changed) {
  if (!rule || !page.enabled || pageParams(rule, tab.url, { deferDOM: true }).issues.length) return
  const selectors = rule.params
    ?.filter((p) => p.kind === 'dom' && elementPolicy.watch(rule, p))
    .map((p) => p.source)
  if (!selectors?.length || !tab.url.startsWith('https://' + rule.host + '/')) return
  const channel = 'page-elements-' + crypto.randomUUID()
  let port,
    stopped = false,
    busy = false,
    dirty = false
  async function recheck() {
    if (stopped) return
    dirty = true
    if (busy) return
    busy = true
    try {
      while (dirty && !stopped) {
        dirty = false
        const live = await chrome.tabs.get(tab.id)
        if (stopped || !live.active || live.url !== tab.url) return
        const next = await inspectPage(config, tab.url, 'local', tab.id)
        if (stopped) return
        if (!sameData(page, next)) {
          changed()
          return
        }
      }
    } catch {
      // A tab close or a navigation can invalidate an in-flight read.
    } finally {
      busy = false
    }
  }
  async function connect() {
    const [reply] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: listenForElements,
      args: [tab.url, selectors, channel],
    })
    if (stopped || !reply?.result) return
    port = chrome.tabs.connect(tab.id, { documentId: reply.documentId, name: channel })
    port.onMessage.addListener(recheck)
    port.onDisconnect.addListener(() => {
      void chrome.runtime.lastError
    })
  }
  connect().catch(() => {}) // The send path always revalidates the active document.
  return () => {
    stopped = true
    port?.disconnect()
  }
}
