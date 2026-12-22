// Runs in Chrome's isolated world on granted hosts. No selected text leaves this frame before a trusted click.
;(() => {
  globalThis.__siteAgentHelper?.()
  if (window.top !== window) return
  const controller = new AbortController(),
    opts = { capture: true, signal: controller.signal }
  let host,
    timer,
    seq = 0,
    drag = false
  function hide() {
    seq++
    clearTimeout(timer)
    host?.remove()
    host = null
  }
  function dispose() {
    hide()
    controller.abort()
    delete globalThis.__siteAgentHelper
  }
  globalThis.__siteAgentHelper = dispose
  const blocked =
    'textarea,input,select,[contenteditable]:not([contenteditable="false"]),[role="textbox"],[role="searchbox"]'
  function selection() {
    if (document.activeElement?.closest(blocked) || document.activeElement?.isContentEditable) return
    const s = window.getSelection()
    if (!s?.rangeCount || s.isCollapsed || !s.toString().trim()) return
    const r = s.getRangeAt(0)
    for (const n of [r.startContainer, r.endContainer]) {
      if ((n.nodeType === 1 ? n : n.parentElement)?.closest(blocked)) return
    }
    return s
  }
  function icon() {
    const ns = 'http://www.w3.org/2000/svg'
    const svg = document.createElementNS(ns, 'svg')
    svg.setAttribute('viewBox', '0 0 64 64')
    svg.setAttribute('width', '32')
    svg.setAttribute('height', '32')
    svg.setAttribute('aria-hidden', 'true')
    const mark = document.createElementNS(ns, 'path')
    mark.setAttribute('fill', 'white')
    mark.setAttribute('fill-rule', 'evenodd')
    mark.setAttribute(
      'd',
      'M26 13h12a16 16 0 0 1 16 16v2a16 16 0 0 1-16 16h-8l-11 7q-2 1-2-1.5v-8A16 16 0 0 1 10 31v-2a16 16 0 0 1 16-16Zm6 4c-1.8 8.6-4.4 11.2-13 13 8.6 1.8 11.2 4.4 13 13 1.8-8.6 4.4-11.2 13-13-8.6-1.8-11.2-4.4-13-13Z',
    )
    svg.append(mark)
    return svg
  }
  async function display(point) {
    const ticket = seq,
      s = selection()
    if (!s || host || drag) return
    const path = location.pathname,
      href = location.href
    let allowed
    try {
      allowed = await chrome.runtime.sendMessage({ kind: 'float-check', path })
    } catch {
      dispose()
      return
    }
    if (ticket !== seq || !allowed || href !== location.href || drag || !selection() || !document.hasFocus())
      return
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
    host = document.createElement('span')
    host.style.cssText =
      'all:initial!important;position:fixed!important;display:block!important;z-index:2147483647!important;width:36px!important;height:36px!important;left:' +
      x +
      'px!important;top:' +
      y +
      'px!important'
    const shadow = host.attachShadow({ mode: 'closed' })
    const button = document.createElement('button')
    button.type = 'button'
    button.title = allowed
    button.setAttribute('aria-label', button.title)
    button.style.cssText =
      'all:initial;cursor:pointer;display:grid;place-items:center;box-sizing:border-box;width:36px;height:36px;background:linear-gradient(140deg,#388bff 0%,#2262f6 54%,#3045df 100%);border-radius:12px;border:2px solid white;box-shadow:0 2px 5px #0e2c752e,0 6px 15px #295def38;transition:transform .13s ease'
    button.append(icon())
    button.onmouseenter = () => (button.style.transform = 'translateY(-2px) scale(1.06)')
    button.onmouseleave = () => (button.style.transform = '')
    button.onmousedown = (e) => e.preventDefault()
    button.onclick = (e) => {
      if (!e.isTrusted) return
      const text = selection()?.toString().trim()
      if (text && href === location.href)
        chrome.runtime.sendMessage({ kind: 'float', text: text.slice(0, 6001) }).catch(dispose)
      hide()
    }
    shadow.append(button)
    document.documentElement.append(host)
  }
  function schedule(point) {
    hide()
    if (!drag && selection()) timer = setTimeout(() => display(point), 75)
  }
  const inside = (e) => host && e.composedPath().includes(host)
  document.addEventListener(
    'pointerdown',
    (e) => {
      if (!inside(e)) {
        drag = true
        hide()
      }
    },
    opts,
  )
  document.addEventListener(
    'pointerup',
    (e) => {
      drag = false
      if (e.isTrusted && e.button === 0 && !inside(e)) schedule({ x: e.clientX, y: e.clientY })
    },
    opts,
  )
  document.addEventListener(
    'pointercancel',
    () => {
      drag = false
      hide()
    },
    opts,
  )
  document.addEventListener(
    'selectionchange',
    () => {
      if (!drag) schedule()
    },
    opts,
  )
  document.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape') hide()
    },
    opts,
  )
  document.addEventListener('scroll', hide, opts)
  window.addEventListener('resize', hide, opts)
  window.addEventListener('pagehide', hide, opts)
  window.addEventListener('popstate', hide, opts)
  window.navigation?.addEventListener('currententrychange', hide, opts)
})()
