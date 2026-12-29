import { tr } from './i18n.mjs'
import { safeSelector, parts } from './routes.mjs'

// Serialized into the extension's isolated world. No remote JS or page HTML leaves the tab.
export function pageTool(href, fields, messages) {
  if (top !== self || location.href !== href || location.protocol !== 'https:') return null
  const blocked =
    'input,select,textarea,option,iframe,object,embed,[contenteditable],[role="textbox"],[role="searchbox"],[hidden],[inert],[aria-hidden="true"],script,style,noscript,template'
  function readable(e) {
    if (
      !(e instanceof HTMLElement) ||
      !document.body?.contains(e) ||
      e === document.body ||
      e.closest(blocked) ||
      e.querySelector(blocked) ||
      e.isContentEditable ||
      e.matches('form')
    )
      return false
    const rect = e.getBoundingClientRect()
    if (!rect.width || !rect.height) return false
    for (let node = e; node; node = node.parentElement) {
      const style = getComputedStyle(node)
      if (style.visibility !== 'visible' || style.opacity === '0' || style.contentVisibility === 'hidden')
        return false
    }
    return true
  }
  if (fields) {
    const output = {}
    for (const { name, source } of fields) {
      const nodes = document.querySelectorAll(source)
      if (nodes.length > 1) output[name] = ['', '']
      else if (!nodes.length) output[name] = []
      else if (!readable(nodes[0])) output[name] = [null]
      else {
        const value = nodes[0].innerText.trim().replace(/\r\n?/g, '\n')
        output[name] = [value.length <= 2000 ? value : null]
      }
    }
    return output
  }
  const safe = (s) =>
    /^[a-zA-Z_][\w-]{0,60}$/.test(s) &&
    !/passw|secret|token|cookie|ticket|credential|auth|api.?key|csrf|signature|principal|sk-|ghp_|xox[baprs]-/i.test(
      s,
    )
  function pathFor(element) {
    let tail = ''
    for (let e = element, depth = 0; e && e !== document.body && depth < 12; e = e.parentElement, depth++) {
      const tag = e.localName
      if (!safe(tag)) return ''
      const candidates = []
      for (const attr of ['data-testid', 'data-qa', 'data-test']) {
        const value = e.getAttribute(attr)
        if (value && safe(value)) candidates.push('[' + attr + '="' + value + '"]')
      }
      if (safe(e.id)) candidates.push('#' + e.id)
      for (const c of [...e.classList].slice(0, 6)) if (safe(c)) candidates.push(tag + '.' + c)
      if (depth || /^(h[1-6]|main|article|time|summary)$/.test(tag)) candidates.push(tag)
      for (const prefix of candidates) {
        const selector = prefix + tail
        if (selector.length <= 320 && document.querySelectorAll(selector).length === 1) return selector
      }
      const peers = [...e.parentElement.children].filter((x) => x.localName === tag)
      const step = tag + (peers.length > 1 ? ':nth-of-type(' + (peers.indexOf(e) + 1) + ')' : '')
      const path = step + tail
      if ((depth || peers.length > 1) && path.length <= 320 && document.querySelectorAll(path).length === 1)
        return path
      tail = ' > ' + path
    }
    return tail.length > 3 && tail.length <= 323 && document.querySelectorAll(tail.slice(3)).length === 1
      ? tail.slice(3)
      : ''
  }
  globalThis.__siteAgentCancelPick?.()
  return new Promise((resolve) => {
    const host = document.createElement('div')
    host.style.cssText =
      'all:initial!important;position:fixed!important;inset:0!important;pointer-events:none!important;z-index:2147483647!important'
    const root = host.attachShadow({ mode: 'closed' })
    const box = document.createElement('div'),
      help = document.createElement('div')
    box.style.cssText = 'position:fixed;outline:2px solid #2464ed;background:#2464ed19;border-radius:3px'
    help.style.cssText =
      'position:fixed;bottom:22px;left:50%;transform:translateX(-50%);color:white;background:#162547;border-radius:12px;padding:12px 18px;font:14px/1.5 system-ui;max-width:85vw;overflow-wrap:anywhere;box-shadow:0 6px 24px #0003'
    help.textContent = messages.help
    root.append(box, help)
    document.documentElement.append(host)
    const controller = new AbortController()
    const timer = setTimeout(() => finish(''), 90000)
    function finish(result) {
      clearTimeout(timer)
      controller.abort()
      host.remove()
      delete globalThis.__siteAgentCancelPick
      resolve(result)
    }
    globalThis.__siteAgentCancelPick = () => finish('')
    function track(event) {
      if (!event.isTrusted) return
      const target = event.target
      const path = readable(target) ? pathFor(target) : ''
      box.hidden = !path
      if (path) {
        const r = target.getBoundingClientRect()
        for (const key of ['top', 'left', 'width', 'height']) box.style[key] = r[key] + 'px'
      }
      help.textContent = path ? messages.help + '  ·  ' + path : messages.blocked
      return path
    }
    const listen = (kind, fn) =>
      window.addEventListener(kind, fn, { capture: true, signal: controller.signal })
    listen('pointermove', track)
    listen('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopImmediatePropagation()
        finish('')
      }
    })
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'auxclick']) {
      listen(type, (e) => {
        if (!e.isTrusted) return
        e.preventDefault()
        e.stopImmediatePropagation()
        if (type !== 'click' || location.href !== href) return
        const path = track(e)
        if (!path) return
        if (!messages.copy) return finish(path)
        controller.abort()
        box.hidden = true
        const manual = () => {
          help.style.pointerEvents = 'auto'
          help.textContent = messages.manual
          const input = document.createElement('input')
          input.value = path
          input.readOnly = true
          input.style.cssText = 'display:block;width: min(420px,70vw);margin-top:6px;padding:6px'
          help.append(input)
          input.select()
          input.onkeydown = (event) => {
            if (event.key === 'Escape') finish('')
          }
          input.onblur = () => finish('')
        }
        if (!navigator.clipboard) return manual()
        navigator.clipboard.writeText(path).then(() => {
          help.textContent = messages.copied + '  ·  ' + path
          setTimeout(() => finish(''), 2000)
        }, manual)
      })
    }
  })
}
async function inject(tabId, href, fields, messages = null) {
  const [{ result } = {}] = await chrome.scripting.executeScript({
    target: { tabId },
    func: pageTool,
    args: [href, fields, messages],
  })
  if (result == null) throw Error(tr('页面已变化，请重新打开。'))
  return result
}
export async function readDOM(tabId, href, rule) {
  const fields = rule.params.filter((p) => p.kind === 'dom').map(({ name, source }) => ({ name, source }))
  return inject(tabId, href, fields)
}
export async function pickElement(tabId, href, copy = false) {
  const selector = await inject(tabId, href, null, {
    copy,
    help: tr('SiteAgent · 点击选取可见文字，Esc 退出'),
    blocked: tr('请选取单个可见文本元素，按 Esc 取消'),
    copied: tr('已复制选择器，可粘贴到站点规则'),
    manual: tr('请复制此选择器，按 Esc 关闭'),
  })
  if (selector && !safeSelector(selector)) throw Error(tr('此元素无法安全定位，请选择其他元素。'))
  return selector
}
export async function pickForRule(host, path) {
  if (!/^[a-z0-9][a-z0-9.-]*$/.test(host)) throw Error(tr('请先填写完整域名'))
  const url = 'https://' + host + '/*'
  if (!(await chrome.permissions.request({ origins: [url] }))) throw Error(tr('需要获得该站点的访问权限。'))
  const [editor] = await chrome.tabs.query({ active: true, currentWindow: true })
  const tabs = await chrome.tabs.query({ url, currentWindow: true })
  const target = tabs
    .filter((tab) => {
      if (tab.discarded || !tab.url || tab.id === editor.id) return false
      try {
        const u = parts(tab.url)
        return (
          u.host === host &&
          [path].flat().some((p) => p === '/' || u.path === p || u.path.startsWith(p + '/'))
        )
      } catch {
        return false
      }
    })
    .sort((a, b) => b.lastAccessed - a.lastAccessed)[0]
  if (!target) throw Error(tr('请在当前窗口打开与规则匹配的 HTTPS 页面后重试。'))
  await chrome.tabs.update(target.id, { active: true })
  try {
    return await pickElement(target.id, target.url)
  } finally {
    const [current] = await chrome.tabs.query({ active: true, currentWindow: true })
    if (current?.id === target.id) await chrome.tabs.update(editor.id, { active: true })
  }
}
