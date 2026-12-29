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
export function setupHistoryMenu(current, history, accountKey) {
  const style = element('link')
  style.rel = 'stylesheet'
  style.href = 'history.css'
  document.head.append(style)
  const wrap = element('div', null, 'historyNav'),
    button = element('button', msg('历史会话', 'History'))
  const menu = element('section'),
    list = element('div'),
    all = element('button', msg('查看全部历史', 'View all history'))
  const heading = element('div', null, 'recentHeading')
  button.id = 'recentHistory'
  button.append(icon('down'))
  button.setAttribute('aria-controls', 'historyMenu')
  menu.id = 'historyMenu'
  menu.setAttribute('aria-label', msg('最近会话', 'Recent chats'))
  all.id = 'allHistory'
  all.append(icon('arrow'))
  menu.append(heading, list, all)
  wrap.append(button, menu)
  document.getElementById('options').before(wrap)
  let generation = 0
  function close() {
    generation++
    button.setAttribute('aria-expanded', 'false')
    menu.hidden = true
    list.replaceChildren()
  }
  close()
  function go(id) {
    close()
    openHistory(id)
  }
  all.onclick = () => go()
  async function show() {
    const d = current(),
      token = ++generation
    button.setAttribute('aria-expanded', 'true')
    menu.hidden = false
    heading.textContent = d?.agent.name || msg('最近会话', 'Recent chats')
    list.textContent = ''
    const { threads = [], keepHistory } = await chrome.storage.local.get(['threads', 'keepHistory'])
    const account = await history.currentAccount()
    if (token !== generation || current() !== d) return
    if (history.optional && keepHistory !== true) {
      heading.textContent = msg('当前仅保留临时对话', 'Temporary chats only')
      const enable = element('button', msg('设置本机历史', 'Set up local history'), 'recentRow')
      enable.onclick = () => {
        close()
        chrome.tabs.create({ url: chrome.runtime.getURL('options.html#preferences') })
      }
      list.append(enable)
      all.hidden = true
      return
    }
    all.hidden = false
    const rows = threads.filter(
      (r) =>
        history.visibleThread(r, account) &&
        r.dialog.turns.length &&
        (!d || (r.source === d.page.source && r.agentId === d.agent.id)),
    )
    for (const row of rows.slice(0, 8)) {
      const item = element('button', null, 'recentRow')
      item.dataset.chat = row.id
      const title = element('strong', titleOf(row))
      const label = row.business ? 'ID ' + row.business : row.title || row.agentName
      item.append(title, element('small', label + ' · ' + stamp(row.updatedAt)))
      if (d && row.key === d.key) {
        item.setAttribute('aria-current', 'true')
        title.prepend(element('span', msg('当前', 'Current')))
      }
      item.onclick = () => go(row.id)
      list.append(item)
    }
    if (!rows.length) list.append(element('p', msg('暂无历史会话', 'No chats yet')))
  }
  button.onclick = () => (menu.hidden ? show() : close())
  document.addEventListener('pointerdown', (e) => {
    if (!wrap.contains(e.target)) close()
  })
  document.addEventListener('focusin', (e) => {
    if (!wrap.contains(e.target) && !menu.hidden) close()
  })
  document.addEventListener('keydown', (e) => {
    if (menu.hidden) return
    if (e.key === 'Escape') {
      close()
      button.focus()
      return
    }
    if (!['ArrowDown', 'ArrowUp'].includes(e.key)) return
    e.preventDefault()
    const items = Array.from(menu.querySelectorAll('button')),
      n = items.indexOf(document.activeElement)
    items[n < 0 ? 0 : (n + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus()
  })
  new MutationObserver(close).observe(document.getElementById('name'), { childList: true })
  document.addEventListener('visibilitychange', close)
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'session' && accountKey && changes[accountKey]) close()
    if (area === 'local' && (changes.threads || changes.keepHistory) && !menu.hidden) show()
  })
}

// This preference is local to this browser profile and cannot be set by a catalog.
export function historyPreference(usage, tip) {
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
