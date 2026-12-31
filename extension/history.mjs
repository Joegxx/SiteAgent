import { loadLanguage, language } from './i18n.mjs'
import { markdown } from './markdown.mjs'
import { icon, prefs, applyTheme, shouldSend } from './prefs.mjs'
import { hasSecret, scrub } from './routes.mjs'
import { sourcesChanged } from './sources.mjs'
import { disabledReason, follow, restore } from './history-chat.mjs'
import {
  element as create,
  msg,
  titleOf,
  stamp,
  matchesChat,
  observeHistory,
  historyUnavailable,
} from './history-menu.mjs'
import { platform } from './platform.mjs'

const { localHistory, accountKey } = platform
let account = await localHistory.currentAccount()
const $ = (id) => document.getElementById(id)
await loadLanguage(platform.defaultLanguage)
document.documentElement.lang = language
if (language === 'en') {
  document.title = 'History · SiteAgent'
  for (const [id, label] of Object.entries({
    title: 'History',
    settings: 'History & privacy',
    clearAll: 'Clear all',
    back: 'Back',
    deleteChat: 'Delete chat',
  }))
    $(id).textContent = label
  $('search').placeholder = 'Search questions, answers or session ID'
  for (const [id, label] of Object.entries({
    search: 'Search history',
    expert: 'Filter by agent',
    historyList: 'Chat history',
  }))
    $(id).setAttribute('aria-label', label)
}
const privacy = msg(
  '仅本机可见 · 回看历史不会向专家发送请求',
  'Saved on this device · Viewing history sends no request to the agent',
)
const accountView = platform.setupHistory?.({ msg, create, tip })
$('settings').onclick = () => chrome.tabs.create({ url: chrome.runtime.getURL('options.html#preferences') })
let rows = [],
  active = null,
  settings = prefs(),
  timer
const jobs = new Map(),
  drafts = new Map()
const question = $('question')
question.placeholder = msg('继续追问…', 'Ask a follow-up…')
question.setAttribute('aria-label', msg('继续追问', 'Ask a follow-up'))
$('original').querySelector('summary').textContent = msg('原始参数', 'Original parameters')
function controls() {
  const job = jobs.get(active?.id)
  const reason = active && disabledReason(active)
  $('composer').hidden = !active || (!job && !!reason)
  $('deleteChat').disabled = !!job || !!active?.dialog.turns.at(-1)?.pending
  question.disabled = !active || !!job || !!reason
  const send = $('send')
  send.disabled = job ? !!job.stopping : question.disabled || !question.value.trim()
  send.title = job ? msg('停止生成', 'Stop') : msg('发送追问', 'Send follow-up')
  send.setAttribute('aria-label', send.title)
  send.dataset.stop = String(!!job)
  send.replaceChildren(icon(job ? 'stop' : 'send'))
  $('privacy').textContent = !active
    ? privacy
    : job
      ? job.status || (job.sent ? msg('正在回复…', 'Replying…') : msg('正在连接原专家…', 'Connecting…'))
      : reason ||
        accountView?.hint(active, account) ||
        msg('仅使用这条历史会话的上下文', 'Only this chat’s original context will be used')
}
function composer(changed) {
  if (changed) {
    question.value = drafts.get(active?.id) || ''
    $('original').open = false
  }
  const entries = Object.entries(active?.context?.values || {})
  $('original').hidden = !entries.length
  $('savedFields').replaceChildren(...entries.map(([k, v]) => create('div', k + ' = ' + v)))
  controls()
  const row = active
  if (row && !jobs.has(row.id) && !disabledReason(row)) {
    restore(row).catch((e) => {
      if (active !== row || jobs.has(row.id)) return
      $('composer').hidden = true
      $('privacy').textContent = e.message
    })
  }
}
question.oninput = () => {
  if (!active) return
  if (!location.hash) history.replaceState(null, '', '#' + active.id)
  if (question.value && !hasSecret(question.value)) drafts.set(active.id, question.value)
  else drafts.delete(active.id)
  $('send').disabled = !question.value.trim()
}
async function send() {
  const row = active,
    text = question.value.trim()
  if (!row || !text || question.disabled || jobs.has(row.id) || $('composer').hidden) return
  if (hasSecret(text)) return tip(msg('疑似含有凭据，请移除后再发送。', 'Remove possible credentials first.'))
  if (scrub(text) !== text) {
    question.value = scrub(text)
    question.oninput()
    return tip(msg('已脱敏，请核对后再次发送。', 'Sensitive data masked. Review and send again.'))
  }
  const job = { controller: new AbortController(), row }
  const current = () => active?.id === row.id
  jobs.set(row.id, job)
  controls()
  const notify = (status) => {
    job.status = status
    if (job.sent) drafts.delete(row.id)
    if (!current()) return
    if (job.sent) {
      question.value = ''
      $('transcript').scrollTop = $('transcript').scrollHeight
    }
    controls()
  }
  const live = (answer) => {
    job.answer = answer
    if (!current()) return
    const content = $('transcript'),
      node = content.querySelector('.live')
    if (!node) return
    const bottom = content.scrollHeight - content.scrollTop - content.clientHeight < 85
    node.textContent = answer
    if (bottom) content.scrollTop = content.scrollHeight
  }
  try {
    await localHistory.exclusive(row.id, () => follow(row, text, job, notify, live), tip)
  } catch (e) {
    tip(e.message)
  } finally {
    jobs.delete(row.id)
    if (current()) {
      composer(false)
      if (!question.disabled) question.focus({ preventScroll: true })
    }
  }
}
$('send').onclick = () => {
  const job = jobs.get(active?.id)
  if (!job) return send()
  job.stopping = true
  job.controller.abort()
  job.cancel?.().catch(() => tip(msg('远端取消未确认。', 'Remote cancellation was not confirmed.')))
  controls()
}
question.onkeydown = (e) => {
  if (shouldSend(e, settings.shortcut)) {
    e.preventDefault()
    send()
  }
}
window.addEventListener('pagehide', () => {
  for (const job of jobs.values()) job.controller.abort()
})
function tip(message) {
  $('feedback').textContent = message
  $('feedback').hidden = false
  clearTimeout(timer)
  timer = setTimeout(() => ($('feedback').hidden = true), 3000)
}
const identity = (row) => JSON.stringify([row.source, row.agentId])
const count = (n) => msg(n + ' 轮', n + (n === 1 ? ' turn' : ' turns'))
function filters() {
  const selected = $('expert').value
  const experts = new Map()
  for (const row of rows) if (!experts.has(identity(row))) experts.set(identity(row), row.agentName)
  $('expert').replaceChildren(new Option(msg('全部专家', 'All agents'), ''))
  for (const [id, name] of experts) $('expert').add(new Option(name, id))
  if (experts.has(selected)) $('expert').value = selected
}
function matches(row) {
  if ($('expert').value && identity(row) !== $('expert').value) return false
  return matchesChat(row, $('search').value.trim().toLowerCase())
}
function openRow(row) {
  document.body.classList.add('reading')
  if (location.hash.slice(1) === row.id) render()
  else location.hash = row.id
}
function render() {
  const shown = rows.filter(matches),
    id = location.hash.slice(1)
  const before = active
  active = shown.find((row) => row.id === id) || (!id ? shown[0] : null)
  if (!active) document.body.classList.remove('reading')
  $('total').textContent = msg(
    '共 ' + shown.length + ' 个会话',
    shown.length + (shown.length === 1 ? ' chat' : ' chats'),
  )
  $('clearAll').disabled = !rows.length
  $('historyList').replaceChildren()
  if (!shown.length)
    $('historyList').append(
      create(
        'p',
        rows.length ? msg('没有匹配的会话', 'No matching chats') : msg('暂无历史会话', 'No chats yet'),
        'blank',
      ),
    )
  for (const row of shown) {
    const button = create('button', null, 'historyRow')
    button.dataset.chat = row.id
    button.setAttribute('aria-current', String(row === active))
    const line = create('div', null, 'historyLine')
    line.append(create('span', row.agentName), create('time', stamp(row.updatedAt)))
    const info = [row.business ? 'ID ' + row.business : row.title, count(row.dialog.turns.length)]
    if (row.dialog.turns.at(-1).pending) info.push(msg('未完成', 'Incomplete'))
    button.append(line, create('strong', titleOf(row)), create('small', info.filter(Boolean).join(' · ')))
    button.onclick = () => openRow(row)
    $('historyList').append(button)
  }
  if (before?.id !== active?.id)
    $('historyList').querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' })
  const content = $('transcript')
  const scroll = before?.id === active?.id ? content.scrollTop : 0
  const atEnd =
    before?.id !== active?.id || content.scrollHeight - content.scrollTop - content.clientHeight < 85
  composer(before?.id !== active?.id)
  $('deleteChat').hidden = !active
  $('subject').textContent = active?.agentName || msg('会话详情', 'Chat details')
  $('metadata').textContent = ''
  content.replaceChildren()
  if (!active) {
    const text = id
      ? msg('当前账号无法查看该会话，或记录已被清理。', 'Chat unavailable for this account or removed.')
      : rows.length
        ? msg('请更换筛选条件。', 'Try a different filter.')
        : msg('向专家提问后，可在这里回看对话。', 'Your conversations will appear here.')
    content.append(create('p', text, 'blank'))
    return
  }
  $('metadata').textContent = [
    active.title,
    active.business ? msg('会话 ID ', 'Session ID ') + active.business : '',
    stamp(active.updatedAt, true),
    count(active.dialog.turns.length),
  ]
    .filter(Boolean)
    .join(' · ')
  for (const t of active.dialog.turns) {
    const turn = create('article', null, 'turn')
    const bubble = create('div', null, 'bubble')
    if (t.opening) {
      const detail = create('details', null, 'sentOpening')
      detail.append(create('summary', msg('首轮提示词', 'Initial prompt')), create('div', t.opening))
      detail.open = !t.question && !t.quote
      bubble.append(detail)
    }
    if (t.quote) bubble.append(create('blockquote', t.quote))
    if (t.question) bubble.append(create('div', t.question))
    const label = create('div', null, 'assistant')
    label.append(icon('pulse'), create('strong', active.agentName), create('small', stamp(t.at)))
    turn.append(bubble, label)
    if (t.pending) {
      turn.append(create('div', jobs.get(active.id)?.answer || t.answer, 'answer live'))
    } else if (t.answer) {
      const answer = create('div', null, 'answer')
      markdown(answer, t.answer)
      const copy = create('button', null, 'copyAnswer')
      copy.append(icon('copy'), msg('复制回答', 'Copy answer'))
      copy.onclick = async () => {
        try {
          await navigator.clipboard.writeText(t.answer)
          tip(msg('已复制回答', 'Copied'))
        } catch {
          tip(msg('复制失败，请手动复制。', 'Please copy the answer manually.'))
        }
      }
      turn.append(answer, copy)
    }
    if (t.pending || t.error) turn.append(create('p', t.error || msg('正在回复…', 'Replying…'), 'notice'))
    content.append(turn)
  }
  content.scrollTop = atEnd ? content.scrollHeight : scroll
}
function resetSelection() {
  history.replaceState(null, '', location.pathname)
  document.body.classList.remove('reading')
  render()
}
$('search').oninput = $('expert').onchange = resetSelection
$('back').onclick = resetSelection
window.addEventListener('hashchange', () => {
  document.body.classList.toggle('reading', !!location.hash)
  if (location.hash && !rows.filter(matches).some((row) => row.id === location.hash.slice(1))) {
    $('search').value = ''
    $('expert').value = ''
  }
  render()
})
async function remove(all) {
  const id = active?.id
  if (!all && !id) return
  if (
    !confirm(
      all
        ? msg(
            '清空当前可见的历史会话？此操作无法撤销。',
            'Delete all visible conversations? This cannot be undone.',
          )
        : msg(
            '删除这条历史会话？当前侧栏中的对应记录也会清除。',
            'Delete this chat from history and the side panel?',
          ),
    )
  )
    return
  const result = await chrome.runtime
    .sendMessage({ kind: 'history', action: all ? 'clear' : 'delete', id })
    .catch(() => null)
  if (!result?.ok)
    return tip(
      result?.busy
        ? msg(
            '请等待回复完成，或先在侧栏停止生成。',
            'Wait for the reply or stop generation in the side panel.',
          )
        : msg('未能删除，请刷新后重试。', 'Could not delete. Refresh and try again.'),
    )
  resetSelection()
  tip(all ? msg('已清空可见会话。', 'Visible chats cleared.') : msg('已删除会话。', 'Chat deleted.'))
}
$('deleteChat').onclick = () => remove(false)
$('clearAll').onclick = () => remove(true)
function update(threads = []) {
  rows = threads.filter(
    (row) => localHistory.visibleThread(row, account) && row.id && row.dialog.turns.length,
  )
  accountView?.update(threads, account)
  for (const [id, job] of jobs) if (!rows.some((r) => r.id === id)) job.controller.abort()
  for (const id of drafts.keys()) if (!rows.some((r) => r.id === id)) drafts.delete(id)
  filters()
  render()
}
const storage = platform.historyStorage || chrome.storage.local
function showHistory(threads, locked) {
  update(threads)
  if (locked) {
    $('historyList').querySelector('.blank').textContent = historyUnavailable()
    tip(historyUnavailable())
  }
}
observeHistory(platform.historyStorage, (changes, area) => {
  if (
    (area === 'session' && (changes.blocked || Object.keys(changes).some((k) => k.startsWith('agent:')))) ||
    (area === 'local' && sourcesChanged(changes))
  ) {
    for (const job of jobs.values()) restore(job.row).catch(() => job.controller.abort())
    composer(false)
  }
  if (area === 'session' && accountKey && changes[accountKey]) {
    account = changes[accountKey].newValue
    if (changes[accountKey].oldValue?.owner !== account?.owner) {
      update([])
      storage.get('threads').then(({ threads, historyLocked }) => showHistory(threads, historyLocked))
    }
  }
  if (area !== 'local') return
  if (localHistory.optional && changes.keepHistory) return location.reload()
  if (changes.preferences) applyTheme((settings = prefs(changes.preferences.newValue)))
  if (changes.threads) showHistory(changes.threads.newValue, changes.threads.historyLocked)
  if (changes.uiLanguage && !jobs.size && !drafts.size) location.reload()
})
await chrome.runtime.sendMessage({ kind: 'history', action: 'sweep' }).catch(() => {})
const state = await storage.get(['preferences', 'threads', 'keepHistory'])
applyTheme((settings = prefs(state.preferences)))
if (location.hash) document.body.classList.add('reading')
if (localHistory.optional && state.keepHistory !== true) {
  update([])
  $('historyList').querySelector('.blank').textContent = msg('本机历史尚未开启', 'Local history is off')
  $('transcript').querySelector('.blank').textContent = msg(
    '在“历史与隐私”中开启本机历史后，新对话会保存在当前浏览器中。',
    'Enable local history in History & privacy to keep new chats on this device.',
  )
} else showHistory(state.threads, state.historyLocked)
