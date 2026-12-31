// Only the top frame talks to the extension. No selected text is sent before a trusted click.
;(() => {
  globalThis.__siteAgentHelper?.()
  if (window.top !== window) return
  const controller = new AbortController(),
    opts = { capture: true, signal: controller.signal }
  const watched = new WeakSet()
  let host,
    timer,
    seq = 0
  function hide() {
    seq++
    clearTimeout(timer)
    host?.remove()
    host = null
  }
  function dispose() {
    hide()
    controller.abort()
    globalThis.__siteAgentPick?.stop()
    delete globalThis.__siteAgentPick
    delete globalThis.__siteAgentHelper
  }
  globalThis.__siteAgentHelper = dispose
  const blocked =
    'textarea,input,select,[contenteditable]:not([contenteditable="false"]),[role="textbox"],[role="searchbox"]'
  function childDocument(frame) {
    if (location.protocol !== 'https:' || frame?.localName !== 'iframe') return
    if (
      !frame.isConnected ||
      frame.ownerDocument !== document ||
      frame.hasAttribute('sandbox') ||
      frame.hasAttribute('srcdoc')
    )
      return
    // contentDocument is null across origins. Check the loaded URL too (redirects,
    // about:blank, blob documents and documents replaced after selection).
    const doc = frame.contentDocument
    if (doc?.location?.protocol !== 'https:' || doc.location.origin !== location.origin) return
    const url = new URL(doc.location.href)
    if (!url.username && !url.password) return doc
  }
  function selection(doc) {
    if (doc !== document) {
      const frame = doc.defaultView?.frameElement
      if (frame !== document.activeElement || childDocument(frame) !== doc) return
      if (frame.closest(blocked + ',[hidden],[inert],[aria-hidden="true"]')) return
      if (!frame.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return
    }
    if (doc.activeElement?.closest(blocked) || doc.activeElement?.isContentEditable) return
    const s = doc.getSelection()
    if (!s?.rangeCount || s.isCollapsed || !s.toString().trim()) return
    const r = s.getRangeAt(0)
    for (const n of [r.startContainer, r.endContainer]) {
      if ((n.nodeType === 1 ? n : n.parentElement)?.closest(blocked)) return
    }
    return s
  }
  function icon(doc) {
    const ns = 'http://www.w3.org/2000/svg'
    const svg = doc.createElementNS(ns, 'svg')
    svg.setAttribute('viewBox', '0 0 32 32')
    svg.setAttribute('width', '32')
    svg.setAttribute('height', '32')
    svg.setAttribute('aria-hidden', 'true')
    const mark = doc.createElementNS(ns, 'path')
    mark.setAttribute('fill', 'white')
    mark.setAttribute('fill-rule', 'evenodd')
    mark.setAttribute(
      'd',
      'M13 5.5h6a8.5 8.5 0 0 1 8.5 8.5v1.5A8.5 8.5 0 0 1 19 24h-3.3q-.7 0-1.3.35l-4.6 2.7Q8 28.1 8 26v-2.5q0-.9-.65-1.65A8.5 8.5 0 0 1 4.5 15.5V14A8.5 8.5 0 0 1 13 5.5ZM9.2 13.65a1.8 1.8 0 0 1 3.6 0v2.2a1.8 1.8 0 0 1-3.6 0ZM19.59 10.2Q20 8.94 20.41 10.2C21.14 12.78 21.97 13.61 24.55 14.34Q25.81 14.75 24.55 15.16C21.97 15.89 21.14 16.72 20.41 19.3Q20 20.56 19.59 19.3C18.86 16.72 18.03 15.89 15.45 15.16Q14.19 14.75 15.45 14.34C18.03 13.61 18.86 12.78 19.59 10.2Z',
    )
    svg.append(mark)
    return svg
  }
  async function display(doc, point) {
    const ticket = seq,
      s = selection(doc)
    if (!s || host) return
    const path = location.pathname,
      href = location.href,
      source = doc.location.href,
      frame = doc === document ? undefined : location.origin + doc.location.pathname
    const current = () =>
      ticket === seq &&
      href === location.href &&
      doc.hasFocus() &&
      doc.location?.href === source &&
      selection(doc)
    let allowed
    try {
      allowed = await chrome.runtime.sendMessage({ kind: 'float-check', path, frame })
    } catch {
      dispose()
      return
    }
    if (!allowed || !current()) return
    const { innerWidth, innerHeight } = doc.defaultView
    const r = s.getRangeAt(0)
    const rects = Array.from(r.getClientRects()).filter(
      (b) =>
        b.width > 0 &&
        b.height > 0 &&
        b.right > 0 &&
        b.bottom > 0 &&
        b.left < innerWidth &&
        b.top < innerHeight,
    )
    if (!rects.length) return
    const rect = point
      ? rects.reduce((best, a) => (Math.abs(a.bottom - point.y) < Math.abs(best.bottom - point.y) ? a : best))
      : rects.at(-1)
    const anchor = point ? Math.min(rect.right, Math.max(rect.left, point.x)) : rect.right
    const x = Math.max(5, Math.min(innerWidth - 42, anchor + 6))
    const y = Math.max(5, Math.min(innerHeight - 42, rect.top > 49 ? rect.top - 44 : rect.bottom + 7))
    host = doc.createElement('span')
    host.style.cssText =
      'all:initial!important;position:fixed!important;display:block!important;z-index:2147483647!important;width:36px!important;height:36px!important;left:' +
      x +
      'px!important;top:' +
      y +
      'px!important'
    const shadow = host.attachShadow({ mode: 'closed' })
    const button = doc.createElement('button')
    button.type = 'button'
    button.title = allowed.title || allowed
    button.setAttribute('aria-label', button.title)
    button.style.cssText =
      'all:initial;cursor:pointer;display:grid;place-items:center;box-sizing:border-box;width:36px;height:36px;background:linear-gradient(135deg,#2787ff 0%,#1865fa 57%,#2849e8 100%);border-radius:12px;border:2px solid white;box-shadow:0 2px 5px #0e2c752e,0 6px 15px #295def38;transition:transform .13s ease'
    button.append(icon(doc))
    button.onmouseenter = () => (button.style.transform = 'translateY(-2px) scale(1.06)')
    button.onmouseleave = () => (button.style.transform = '')
    button.onmousedown = (e) => e.preventDefault()
    button.onclick = (e) => {
      if (!e.isTrusted) return
      const live = current()
      const text = live && live.toString().trim()
      if (text) {
        // Keep an exact range in the top isolated world while opening the panel
        // moves focus. No DOM path, reader query string, or surrounding text
        // crosses the message channel. Only the authorized extractor consumes it.
        let pick
        if (allowed.region && location.protocol === 'https:' && live.rangeCount === 1) {
          const range = live.getRangeAt(0)
          pick = crypto.randomUUID()
          const row = range.startContainer.parentElement?.closest(allowed.region)
          globalThis.__siteAgentPick?.stop()
          const saved = {
            pick,
            href,
            source,
            expires: Date.now() + 5000,
            start: new WeakRef(range.startContainer),
            end: new WeakRef(range.endContainer),
            from: range.startOffset,
            to: range.endOffset,
            row: row && new WeakRef(row),
          }
          // A recycled row can keep the same text but acquire a different number
          // while the worker is waking up. Discard that pick.
          const observer = new MutationObserver(() => {
            saved.changed = true
          })
          if (row) observer.observe(row, { subtree: true, characterData: true, childList: true })
          const timer = setTimeout(() => {
            observer.disconnect()
            if (globalThis.__siteAgentPick?.pick === pick) delete globalThis.__siteAgentPick
          }, 5000)
          saved.stop = () => {
            clearTimeout(timer)
            observer.disconnect()
          }
          globalThis.__siteAgentPick = saved
        }
        chrome.runtime
          .sendMessage({ kind: 'float', path, frame, pick, text: text.slice(0, 6001) })
          .catch(dispose)
      }
      hide()
    }
    shadow.append(button)
    doc.documentElement.append(host)
  }
  const inside = (e) => host && e.composedPath().includes(host)
  function watch(doc) {
    if (!doc || watched.has(doc)) return
    watched.add(doc)
    let drag = false
    function schedule(point) {
      hide()
      if (!drag && selection(doc)) timer = setTimeout(() => display(doc, point), 75)
    }
    doc.addEventListener(
      'pointerdown',
      (e) => {
        if (!inside(e)) {
          drag = true
          hide()
        }
      },
      opts,
    )
    doc.addEventListener(
      'pointerup',
      (e) => {
        drag = false
        if (e.isTrusted && e.button === 0 && !inside(e)) schedule({ x: e.clientX, y: e.clientY })
      },
      opts,
    )
    doc.addEventListener(
      'pointercancel',
      () => {
        drag = false
        hide()
      },
      opts,
    )
    doc.addEventListener(
      'selectionchange',
      () => {
        if (!drag && doc.hasFocus() && !doc.activeElement?.matches('iframe')) schedule()
      },
      opts,
    )
    doc.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Escape') hide()
      },
      opts,
    )
    doc.addEventListener('scroll', hide, opts)
    const view = doc.defaultView
    view.addEventListener('resize', hide, opts)
    view.addEventListener('pagehide', hide, opts)
    view.addEventListener('popstate', hide, opts)
    view.navigation?.addEventListener('currententrychange', hide, opts)
  }
  watch(document)
  // Capture load on the frame element for late-mounted drawers and navigations.
  // Do not register allFrames, inject scripts into frames or use postMessage.
  document.addEventListener('load', (e) => watch(childDocument(e.target)), opts)
  for (const frame of document.querySelectorAll('iframe')) watch(childDocument(frame))
})()
