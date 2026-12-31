import { language } from './i18n.mjs'
import { icon } from './prefs.mjs'

export const msg = (zh, en) => (language === 'en' ? en : zh)
export function element(tag, text, cls) {
  const el = document.createElement(tag)
  if (text) el.textContent = text
  if (cls) el.className = cls
  return el
}
export function titleOf(row) {
  const t = row.dialog.turns[0]
  return (t?.question || t?.quote || t?.opening || row.title || row.agentName)
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 150)
}
export function matchesChat(row, q) {
  const hit = (text) => typeof text === 'string' && text.toLowerCase().includes(q)
  return (
    !q ||
    [
      row.id,
      row.title,
      row.agentName,
      row.business,
      row.dialog.sessionId,
      ...Object.values(row.context?.values || {}),
    ].some(hit) ||
    row.dialog.turns.some((turn) => [turn.question, turn.quote, turn.answer, turn.opening].some(hit))
  )
}
export function stamp(time, full = false) {
  if (!time) return ''
  const date = new Date(time)
  const clock = date.toLocaleTimeString(language, { hour: '2-digit', minute: '2-digit', hour12: false })
  if (!full && date.toDateString() === new Date().toDateString()) return clock
  return (
    date.toLocaleDateString(language, {
      ...(full ? { year: 'numeric' } : {}),
      month: 'short',
      day: 'numeric',
    }) +
    ' ' +
    clock
  )
}
export function openHistory(id) {
  return chrome.tabs.create({
    url: chrome.runtime.getURL('history.html') + (id ? '#' + encodeURIComponent(id) : ''),
  })
}
export function popup(button, id, title, prepare) {
  const menu = element('section', null, 'popup')
  const heading = element('div', null, 'menuHead')
  const caption = element('small')
  const close = element('button', null, 'icon')
  close.setAttribute('aria-label', msg('关闭', 'Close'))
  close.append(icon('close'))
  menu.id = id
  menu.popover = 'auto'
  menu.setAttribute('aria-label', title)
  button.popoverTargetElement = close.popoverTargetElement = menu
  button.setAttribute('aria-controls', id)
  button.setAttribute('aria-expanded', 'false')
  heading.append(element('strong', title), caption, close)
  menu.append(heading)
  document.body.append(menu)
  menu.onbeforetoggle = (event) => {
    const open = event.newState === 'open'
    button.setAttribute('aria-expanded', String(open))
    if (open) prepare(caption)
  }
  menu.ontoggle = () => {
    if (menu.matches(':popover-open'))
      (
        menu.querySelector('input:not(:disabled), [aria-current]') ||
        menu.querySelector('.rows button, .segments button') ||
        close
      ).focus()
  }
  menu.onkeydown = (event) => {
    if (event.isComposing || event.keyCode === 229) return
    if (event.key === 'Escape') {
      event.preventDefault()
      menu.hidePopover()
      return button.focus()
    }
    const items = [...menu.querySelectorAll('.rows button, .segments button')]
    if (event.key === 'Enter' && event.target.tagName === 'INPUT') return items[0]?.click()
    if (!['ArrowDown', 'ArrowUp'].includes(event.key) || !items.length) return
    event.preventDefault()
    const i = items.indexOf(event.target)
    items[i < 0 ? 0 : (i + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus()
  }
  return menu
}

export const historyUnavailable = () =>
  msg(
    '无法安全读写本机历史。原记录已保留。请检查存储空间并重新加载扩展，切勿卸载或清除数据。',
    'Local history unavailable. Your records were kept. Check free space and reload the extension. Avoid uninstalling or clearing data.',
  )

// Keep non-history notifications synchronous. A slow decryption must never
// bring back an earlier conversation after another change or a clear.
export function observeHistory(storage, listener, visible = () => true) {
  if (!storage) return chrome.storage.onChanged.addListener(listener)
  let revision = 0
  chrome.storage.onChanged.addListener(async (changes, area) => {
    if (area !== 'local' || !changes.threads) return listener(changes, area)
    const stamp = ++revision
    const { threads, ...rest } = changes
    if (Object.keys(rest).length) listener(rest, area)
    if (!visible()) return
    let next
    try {
      next = { newValue: await storage.decode(threads.newValue) }
    } catch {
      next = { historyLocked: true }
    }
    if (stamp === revision) listener({ threads: next }, area)
  })
}

export function setupHistoryMenu(current, history, accountKey, storage) {
  document.addEventListener('visibilitychange', () => document.querySelector(':popover-open')?.hidePopover())
  const last = document.getElementById('last')
  const title = msg('最近会话', 'Recent chats')
  const button = element('button')
  button.id = 'recentHistory'
  button.title = msg('历史会话', 'History')
  button.setAttribute('aria-label', button.title)
  button.append(icon('recent'), element('span', msg('历史', 'History')))
  document.getElementById('options').before(button)
  const menu = popup(button, 'historyMenu', title, (caption) => {
    caption.textContent = current()?.agent.name || ''
    search.value = ''
    load()
  })
  const search = element('input')
  search.type = 'search'
  search.placeholder = msg('搜索最近会话', 'Search recent chats')
  search.setAttribute('aria-label', search.placeholder)
  search.oninput = render
  const field = element('label', null, 'search')
  field.append(icon('search'), search)
  const list = element('div', null, 'rows')
  const all = element('button', msg('查看全部历史', 'View all history'), 'more')
  all.id = 'allHistory'
  all.append(icon('external'))
  all.onclick = () => go()
  menu.append(field, list, all)
  function go(id) {
    menu.hidePopover()
    openHistory(id)
  }
  let key,
    home,
    enabled,
    rows = [],
    generation = 0
  function discard() {
    rows = []
    list.replaceChildren()
  }
  menu.addEventListener('toggle', (event) => {
    if (event.newState === 'closed') discard()
  })
  function render() {
    const query = search.value.trim().toLowerCase()
    list.replaceChildren()
    for (const row of rows) {
      if (!matchesChat(row, query)) continue
      const item = element('button', null, 'recentRow')
      item.dataset.chat = row.id
      const label = element('strong', titleOf(row))
      if (row.key === key) {
        item.setAttribute('aria-current', 'true')
        label.prepend(element('span', msg('当前', 'Current')))
      }
      const answer = (row.dialog.turns.at(-1).answer || '')
        .slice(0, 150)
        .replace(/\s+/g, ' ')
        .replaceAll('**', '')
      const detail = [row.business && 'ID ' + row.business, answer || row.title || row.agentName]
        .filter(Boolean)
        .join(' · ')
      item.append(label, element('small', stamp(row.updatedAt)), element('small', detail))
      item.onclick = () => go(row.id)
      list.append(item)
    }
    if (!list.childElementCount)
      list.append(
        element('p', query ? msg('未找到匹配会话', 'No matches') : msg('暂无历史会话', 'No chats yet')),
      )
  }
  function showHome(items = []) {
    last.hidden = !home || !items.length
    last.replaceChildren()
    if (last.hidden) return
    const heading = element('div', title)
    const more = element('button', msg('查看全部', 'View all'))
    more.append(icon('external'))
    more.onclick = all.onclick
    heading.append(more)
    last.append(heading)
    for (const row of items.slice(0, 3)) {
      const link = element('button')
      link.append(icon('dialog'), element('span', titleOf(row)), element('small', stamp(row.updatedAt)))
      link.onclick = go.bind(null, row.id)
      last.append(link)
    }
  }
  async function load(threads) {
    const token = ++generation
    const d = current()
    field.hidden = search.disabled = !key || !enabled
    all.hidden = !enabled
    if (!enabled) {
      const setup = element('button', msg('设置本机历史', 'Set up local history'))
      setup.onclick = () => {
        menu.hidePopover()
        chrome.tabs.create({ url: chrome.runtime.getURL('options.html#preferences') })
      }
      list.replaceChildren(element('p', msg('当前仅保留临时对话', 'Temporary chats only')), setup)
      return
    }
    const visible = []
    if (key) {
      const account = await history.currentAccount()
      if (token !== generation) return
      if (!threads) {
        const state = await (storage || chrome.storage.local).get('threads')
        if (token !== generation) return
        if (state.historyLocked) return list.replaceChildren(element('p', historyUnavailable()))
        threads = state.threads || []
      }
      if (token !== generation) return
      for (const r of threads) {
        if (
          r.source === d.page.source &&
          r.agentId === d.agent.id &&
          history.visibleThread(r, account) &&
          r.dialog.turns.length
        )
          visible.push(r)
        if (visible.length === 8) break
      }
    }
    if (home) showHome(visible)
    if (!key || menu.matches(':popover-open')) {
      rows = visible
      render()
    }
  }
  function invalidate(threads) {
    generation++
    discard()
    showHome()
    if (home || menu.matches(':popover-open')) load(threads)
  }
  chrome.storage.onChanged.addListener((changes, area) => {
    if (
      (area === 'session' && accountKey && changes[accountKey]) ||
      (area === 'local' && changes.keepHistory)
    ) {
      menu.hidePopover()
      key = null
      home = false
      invalidate()
    } else if (area === 'local' && changes.threads) invalidate(storage ? undefined : changes.threads.newValue)
  })
  return (preview, persistent, allowed) => {
    const next = allowed && persistent ? current()?.key : null
    const visible = !!next && preview
    if (key === next && home === visible && enabled === persistent) return
    if (key !== next) menu.hidePopover()
    key = next
    home = visible
    enabled = persistent
    invalidate()
  }
}

// This preference is local to this browser profile and cannot be set by a catalog.
export function historyPreference(usage, tip, encrypted) {
  const label = element('label', null, 'check')
  const toggle = element('input')
  toggle.type = 'checkbox'
  toggle.id = 'keepHistory'
  label.append(toggle, msg('在此浏览器保留历史会话', 'Keep chat history in this browser'))
  const open = element('button', msg('查看历史会话', 'Open history'))
  open.id = 'openHistory'
  open.onclick = () => openHistory()
  const info = usage.parentElement.querySelector('p:last-child')
  const temporary = info.textContent
  const details = element(
    'p',
    msg(
      '开启后，问答、引用、原会话标识和获准的页面参数会保存在本机。同一浏览器个人资料的使用者可查看记录，追问时仍需原授权。',
      'Saves messages, quotes, conversation IDs and approved page fields locally. Anyone using this browser profile can view chats. Follow-ups require the original authorization.',
    ),
  )
  if (encrypted)
    details.textContent = msg(
      '问答、引用、会话标识和获准的页面字段会在本机加密。重启后可在此 Chrome 个人资料中查看，追问仍需原授权。共用此资料的人也能查看记录。',
      'Messages, quotes, chat IDs and approved fields are encrypted on this device. Anyone using this Chrome profile can read them after a restart. Follow-ups still require the original authorization.',
    )
  usage.before(label, details, open)
  function render(enabled) {
    toggle.checked = enabled
    open.hidden = !enabled
    info.textContent = enabled
      ? msg(
          '关闭标签页后仍可回看。降低上限会清理较早的记录。删除本机历史不会删除服务端的记录。',
          'History survives closing tabs. Lower limits remove older chats. Deleting local history does not delete server records.',
        )
      : temporary
  }
  toggle.onchange = async () => {
    const enabled = toggle.checked
    const text = enabled
      ? msg(
          '开启后将清空当前临时对话，仅保存之后的新对话。继续吗？',
          'Clear current temporary chats and save only new chats to this browser?',
        )
      : msg(
          '关闭并删除所有本机历史会话？此操作无法撤销。',
          'Turn off and delete all local chat history? This cannot be undone.',
        )
    if (!confirm(text)) return render(!enabled)
    toggle.disabled = true
    try {
      const result = await chrome.runtime.sendMessage({ kind: 'history', action: 'setHistory', enabled })
      if (result?.historyLocked) return tip(historyUnavailable())
      if (!result?.ok) throw Error()
    } catch {
      tip(msg('切换失败。请等回复结束后重试。', 'Could not switch. Wait for replies to finish and retry.'))
    } finally {
      toggle.disabled = false
      render((await chrome.storage.local.get('keepHistory')).keepHistory === true)
    }
  }
  return render
}
