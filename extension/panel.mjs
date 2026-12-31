import { readSources, sourcesChanged } from './sources.mjs'
import { tr, initPage } from './i18n.mjs'
import {
  openingText,
  scrub,
  composeTurn,
  isFirstTurn,
  hasSecret,
  resolve,
  contextForQuote,
  quoteValues,
} from './routes.mjs'
import { taskContext as compareTask } from './task-context.mjs'
import { readSelectionContext } from './selection-context.mjs'
import { watchTurn, timeoutMessage } from './turn-timeout.mjs'
import { quotePreview, sentQuote } from './quote-preview.mjs'
import { platform } from './platform.mjs'
import { choiceLabel, sourceLabel, sameData } from './labels.mjs'
import { bindingKey, hostAccess } from './connections.mjs'
import { scopeFor, threadKey, compact, usesLocalHistory } from './threads.mjs'
import { prefs, applyTheme, shouldSend, sendChord, icon } from './prefs.mjs'
import { msg, popup, element as el, historyUnavailable, observeHistory } from './history-menu.mjs'
import { markdown } from './markdown.mjs'

await initPage(undefined, platform.defaultLanguage)
if (platform.title) document.title = platform.title
const $ = (id) => document.getElementById(id)
const show = (el, text) => {
  el.textContent = text
  el.hidden = !text
}
const runtime = (message) => chrome.runtime.sendMessage(message)
const persistent = (await usesLocalHistory()) ? platform.localHistory : null
const historyCall = (message) => runtime({ kind: 'history', persistent: !!persistent, ...message })
// Replacing unpacked files without reloading can leave a previous worker running.
const historyBlocked = (result) =>
  result?.historyLocked || (persistent && platform.historyStorage && !result?.encrypted)
const archiveKey = persistent?.key || ((key) => key)
const archiveArea = persistent ? 'local' : 'session'
const drafts = new Map(),
  jobs = new Map(),
  selected = new Map()
const owner = new URLSearchParams(location.search).get('tab')
const activeTab = owner && /^\d+$/.test(owner) ? Number(owner) : null
let account = await platform.currentAccount?.()
let current = null,
  winId,
  settings = prefs(),
  generation = 0,
  queue = Promise.resolve(),
  ready = false
for (const [id, glyph] of Object.entries({
  fresh: 'write',
  options: 'sliders',
  expand: 'down',
  fold: 'down',
  file: 'file',
  latest: 'down',
  chevron: 'down',
  unquote: 'close',
  toggle: 'down',
}))
  $(id).append(icon(glyph))

$('target').before(icon('shield'))
$('brand').append(platform.panelName?.() || chrome.runtime.getManifest().name)
const roster = $('roster')
const choose = $('choose')
let experts = []
function avatar(agent, node = el('span', null, 'avatar')) {
  node.dataset.icon = agent?.ui?.icon || 'chat'
  node.replaceChildren(icon(node.dataset.icon))
  return node
}
function pick() {
  agentMenu.hidePopover()
  if ($('agent').disabled || current?.agent.id === this.value) {
    $('agent').value = current?.agent.id || ''
    return
  }
  const id = this.value
  refresh(true, id)?.then(() => {
    if (current?.agent.id === id) $('text').focus({ preventScroll: true })
  })
}
function expertButton(agent) {
  const b = el('button')
  b.value = agent.id
  b.title = choiceLabel(agent)
  b.onclick = pick
  b.append(avatar(agent))
  if (agent.id === $('agent').value) b.setAttribute('aria-current', 'true')
  return b
}
const agentMenu = popup(choose, 'agentMenu', tr('本站专家'), (caption) => {
  const sources = new Set(experts.map(sourceLabel))
  caption.textContent = sources.size === 1 ? sourceLabel(experts[0]) : ''
  const rows = el('div', null, 'rows')
  for (const a of experts) {
    const item = expertButton(a)
    const description = el('span')
    const active = a.id === $('agent').value
    const draft = active
      ? $('text').value
      : [...drafts.values()].find((d) => d.scope === current?.scope && d.agentId === a.id)?.text
    const summary = [draft && msg('有草稿', 'Draft'), sources.size > 1 && sourceLabel(a), a.ui?.summary]
    description.append(el('strong', a.name), el('small', summary.filter(Boolean).join(' · ')))
    item.append(description)
    if (active) item.append(icon('check'))
    rows.append(item)
  }
  agentMenu.querySelector('.rows')?.remove()
  agentMenu.append(rows)
})
function fitRoster() {
  let dual = roster.childElementCount === 2 && innerHeight >= 520
  if (dual) {
    roster.hidden = false
    dual = [...roster.children].every((b) => b.scrollWidth <= b.clientWidth)
  }
  if (dual) agentMenu.hidePopover()
  roster.hidden = $('brand').hidden = !dual
  choose.hidden = dual
}
window.addEventListener('resize', fitRoster)
function setExperts(choices, id) {
  agentMenu.hidePopover()
  experts = choices
  const a = choices.find((a) => a.id === id)
  $('picker').hidden = choose.disabled = choices.length < 2
  $('agent').replaceChildren(...choices.map((a) => new Option(choiceLabel(a), a.id)))
  $('agent').value = id || ''
  $('name').textContent = a?.name || tr('本站专家')
  choose.title = a ? choiceLabel(a) : tr('本站专家')
  avatar(a, $('avatar'))
  roster.replaceChildren()
  if (choices.length === 2 && choices[0].name !== choices[1].name) {
    for (const agent of choices) {
      const b = expertButton(agent)
      b.append(agent.name)
      roster.append(b)
    }
  }
  fitRoster()
}

const preferences = popup($('options'), 'preferences', tr('偏好设置'), paintSettings)
let saving = Promise.resolve()
function paintSettings() {
  for (const group of preferences.querySelectorAll('.segments')) {
    for (const b of group.children)
      b.setAttribute('aria-pressed', String(b.value === String(settings[group.dataset.key])))
  }
}
for (const [key, label, values, labels] of [
  ['theme', msg('主题', 'Theme'), ['light', 'dark', 'auto'], [tr('浅色'), tr('深色'), msg('系统', 'System')]],
  ['size', msg('字号', 'Size'), [13, 14, 16, 18]],
  ['shortcut', tr('发送'), ['enter', 'mod'], ['Enter', sendChord()]],
  [
    'recent',
    msg('首页', 'Home'),
    [true, false],
    [msg('显示最近', 'Show recent'), msg('隐藏最近', 'Hide recent')],
  ],
]) {
  if (key === 'recent' && !persistent) continue
  const row = el('div', label, 'setting')
  const group = el('div', null, 'segments')
  group.dataset.key = key
  group.setAttribute('role', 'group')
  group.setAttribute('aria-label', label)
  values.forEach((value, i) => {
    const b = el('button', labels?.[i] || value)
    b.value = value
    b.onclick = () => {
      saving = saving
        .then(async () => {
          const { preferences } = await chrome.storage.local.get('preferences')
          await chrome.storage.local.set({ preferences: { ...preferences, [key]: value } })
        })
        .catch(() => status(msg('偏好设置保存失败。', 'Could not save preferences.')))
    }
    group.append(b)
  })
  row.append(group)
  preferences.append(row)
}
const fullOptions = el('button', tr('插件选项'), 'more')
fullOptions.append(icon('external'))
fullOptions.onclick = () => {
  preferences.hidePopover()
  chrome.runtime.openOptionsPage()
}
preferences.append(fullOptions)
const syncHistory = platform.setupPanel?.(() => current)

const preview = quotePreview(
  $('quote'),
  () => current?.reference,
  () => previewOpening(current, $('text').value.trim()),
)
function setQuote(d, text = '', reference = null) {
  d.quote = text
  d.reference = reference
  preview.collapse()
}
function status(text) {
  show($('status'), text)
}
function notice(d, text) {
  if (d === current) status(text)
}
function resize() {
  $('text').style.height = 'auto'
  $('text').style.height = $('text').scrollHeight + 'px'
}
const stream = $('stream')
function reading() {
  return stream.scrollHeight - stream.clientHeight - stream.scrollTop >= 85
}
function showLatest() {
  $('latest').hidden = !current?.turns.length || !reading()
}
function bottom() {
  stream.scrollTop = stream.scrollHeight
  $('latest').hidden = true
}
$('latest').onclick = bottom
stream.onscroll = showLatest
const observeSize = new ResizeObserver(showLatest)
observeSize.observe(stream)
observeSize.observe($('messages'))
function previewOpening(d, prompt) {
  const opening = d && isFirstTurn(d.agent, d) && d.rule.initialPrompt && !jobs.has(d.key)
  $('opening').hidden = !opening
  if (!opening) return ($('openingText').textContent = '')
  $('openingText').textContent = hasSecret(prompt)
    ? tr('输入中疑似含有凭据，请删除后再试。')
    : openingText(
        d.rule,
        { ...d.page.values, ...quoteValues(d.reference) },
        prompt,
        d.quote,
        platform.previewIdentity?.(d.agent, account),
      )
}
function controls(typing = false) {
  const job = current && jobs.get(current.key),
    busy = !!job
  const prompt = $('text').value.trim()
  previewOpening(current, prompt)
  $('send').disabled = busy
    ? !!job.stopping
    : !current || current.following || (!prompt && !current.quote && $('opening').hidden)
  if (typing) return
  platform.drawIdentity?.(current, account)
  if (current && current.quote !== $('quoted').textContent) renderParams(current, false)
  $('text').disabled = !current || busy || !!current.following
  if ($('send').dataset.stop !== String(busy)) {
    $('send').dataset.stop = String(busy)
    $('send').replaceChildren(icon(busy ? 'stop' : 'send'))
  }
  $('send').title = busy ? tr('停止生成') : tr('发送')
  $('send').setAttribute('aria-label', $('send').title)
  $('fresh').disabled = busy || !current || !!current.following
  $('agent').disabled = busy
  choose.disabled = busy || experts.length < 2
  for (const b of roster.children) b.disabled = busy
  if (busy) agentMenu.hidePopover()
  syncHistory?.(
    !!(current && settings.recent && !current.turns.length && !current.quote && $('opening').hidden),
    !!persistent,
    !!current && (!platform.usesAccount?.(current.agent) || !!account?.owner),
  )
  $('quote').hidden = !current?.quote
  $('quoted').textContent = current?.quote || ''
  preview.draw(current?.reference, busy || !!current?.following)
  $('unquote').disabled = busy
  $('text').placeholder = current?.quote
    ? tr('补充问题，或直接发送选文')
    : current?.turns.length
      ? tr('继续提问…')
      : !$('opening').hidden
        ? tr('补充问题，或直接发送首轮提示词')
        : tr('有什么想问的？')
  $('hotkey').textContent = busy
    ? job.stopping
      ? tr('正在停止…')
      : job.sent
        ? tr('正在回复…')
        : tr('正在连接…')
    : settings.shortcut === 'mod'
      ? tr('⌘ / Ctrl + Enter 发送').replace('⌘ / Ctrl + Enter', sendChord())
      : tr('Enter 发送 · Shift + Enter 换行')
  for (const button of $('questions').children) button.disabled = busy
}
function empty(title, detail = '') {
  current = null
  $('retry').hidden = true
  $('target').textContent = ''
  $('source').textContent = ''
  $('destination').hidden = $('latest').hidden = true
  setExperts([])
  $('emptyTitle').textContent = title
  $('emptyText').textContent = detail
  $('empty').hidden = false
  $('welcome').hidden = true
  $('questions').replaceChildren()
  $('messages').replaceChildren()
  $('text').value = ''
  $('pageData').hidden = $('composer').hidden = true
  $('pageFields').replaceChildren()
  $('count').textContent = ''
  status('')
  controls()
}
function renderParams(d, changed) {
  const fields = d.rule.params || []
  $('pageData').hidden = !fields.length
  if (changed) $('pageData').open = d.agent.ui?.collapsed === false
  $('pageFields').replaceChildren()
  for (const p of fields) {
    const dt = el('dt', p.name)
    dt.title = p.source || tr('选文')
    const value = p.kind === 'selection' ? d.quote : d.page.values[p.name]
    $('pageFields').append(dt, el('dd', value || (p.required ? tr('必填') : tr('未提供'))))
  }
  $('count').textContent =
    platform.pageSummary?.(d.rule, d.page) ||
    fields.filter((p) => (p.kind === 'selection' ? d.quote : d.page.values[p.name])).length + tr(' 项已关联')
}
function copyButton(turn) {
  const b = el('button', null, 'copy')
  b.title = tr('复制回答')
  b.setAttribute('aria-live', 'polite')
  b.append(icon('copy'), b.title)
  b.onclick = async () => {
    try {
      await navigator.clipboard.writeText(turn.answer)
      b.replaceChildren(icon('check'), msg('已复制', 'Copied'))
      setTimeout(() => b.replaceChildren(icon('copy'), b.title), 1500)
    } catch {
      status(tr('复制失败，请选中回答后手动复制。'))
    }
  }
  return b
}
function renderTurn(d, t) {
  const row = el('article', null, 'turn'),
    bubble = el('div', null, 'bubble')
  if (t.opening) {
    const details = el('details', null, 'sentOpening')
    details.open = !t.quote && !t.question
    details.append(el('summary', tr('首轮提示词')), el('div', t.opening))
    bubble.append(details)
  }
  if (t.quote) bubble.append(el('blockquote', t.quote))
  if (t.question) bubble.append(el('div', t.question))
  const who = el('div', null, 'assistant')
  who.append(avatar(d.agent), d.agent.name)
  const body = el('div', null, 'answer')
  row.append(bubble, who, body)
  if (t.pending) {
    body.classList.add('live')
    body.textContent = t.answer
  } else if (t.answer) {
    markdown(body, t.answer)
    row.append(copyButton(t))
  }
  if (t.error) row.append(el('div', t.error, 'notice'))
  return row
}
function conversation(d, position) {
  $('welcome').hidden = d.turns.length > 0
  $('messages').replaceChildren(...d.turns.map((t) => renderTurn(d, t)))
  stream.scrollTop = d.turns.length ? (position ?? stream.scrollHeight) : 0
  showLatest()
}
function draw(d, choices, changed) {
  const u = d.agent.ui || {}
  $('empty').hidden = true
  $('composer').hidden = false
  setExperts(choices, d.agent.id)
  const destination = new URL(d.c.url)
  $('destination').hidden = false
  if (changed) $('destination').open = false
  const label = d.agent.shortSource || platform.destinationLabel?.(d.c) || sourceLabel(d.agent)
  $('target').textContent = label + ' · ' + destination.host
  $('target').title = d.c.url
  $('source').textContent = choiceLabel(d.agent) + ' · ' + destination.origin + destination.pathname
  $('headline').textContent = u.greeting || msg('今天想了解什么？', 'What can I help with?')
  $('intro').textContent = u.summary || ''
  $('questions').replaceChildren()
  for (const [i, q] of (u.questions || []).entries()) {
    const btn = el('button')
    btn.append(icon(['text', 'book', 'list'][i] || 'dialog'), el('span', q), icon('insert'))
    btn.onclick = () => {
      if (current !== d) return
      $('text').value = q
      resize()
      controls()
      $('text').focus()
    }
    $('questions').append(btn)
  }
  if (changed) $('opening').open = true
  renderParams(d, changed)
  $('text').value = d.draft || ''
  status('')
  controls()
  resize()
  conversation(d, changed ? drafts.get(d.key)?.position : reading() ? stream.scrollTop : null)
}
function remember() {
  if (!current) return
  const draft = $('text').value
  current.draft = draft
  const position = current.turns.length && reading() ? stream.scrollTop : null
  if (!hasSecret(draft) && (draft || position != null))
    drafts.set(current.key, {
      tabId: current.tabId,
      text: draft,
      scope: current.scope,
      agentId: current.agent.id,
      position,
    })
  else drafts.delete(current.key)
  if (drafts.size > 30) drafts.delete(drafts.keys().next().value)
}
function write(d, action = 'save') {
  return historyCall({
    action,
    owner: d.owner,
    tabId: d.tabId,
    key: d.key,
    scope: d.scope,
    agentId: d.agent.id,
    ...(persistent ? { meta: d.historyMeta, recordId: d.recordId } : {}),
    epoch: d.epoch,
    dialog: action === 'save' ? compact(d) : undefined,
  })
    .then((result) => {
      if (!result?.ok) notice(d, tr('本次对话未能保存在浏览器会话中。'))
      return result?.kept
    })
    .catch(() => notice(d, tr('浏览器会话存储暂不可用。')))
}
function hasChat(d) {
  return !!(d && (d.turns.length || d.sessionId || jobs.has(d.key)))
}
// Remember which top-level URL owns the header even during a refresh, when
// the old observer has disconnected and there is no current dialog yet.
let stopWatching, watchedHref
function unwatch() {
  stopWatching?.()
  stopWatching = undefined
}
function dismiss() {
  unwatch()
  watchedHref = undefined
  generation++
  chrome.sidePanel.setOptions({ tabId: activeTab, enabled: false }).catch(() => {})
}
async function inspect(tab, includeInactive = false, askFor) {
  if (!tab || (!tab.active && !includeInactive) || !tab.url || !/^https?:\/\//.test(tab.url)) return null
  const { profile } = await readSources()
  const config = platform.activeConfig(profile)
  const page = await platform.inspectPage(config, tab.url, 'local', tab.id, askFor)
  const rule = config.rules.find((x) => x.id === page.ruleId)
  const choices = page.available.map((id) => config.agents.find((x) => x.id === id))
  return { config, page, rule, choices, profile }
}
async function reconcilePage(stamp, askFor, navigation, from) {
  const tab = await chrome.tabs.get(activeTab).catch(() => null)
  if (stamp !== generation || !tab || (!tab.active && !navigation)) return
  const info = await inspect(tab, navigation, askFor)
  if (stamp !== generation) return
  unwatch()
  if (!info || tab.url !== watchedHref) watchedHref = undefined
  if (!info && navigation) return dismiss()
  if (!info) return empty(tr('请打开业务网页'), tr('在网页中点击扩展图标，或选中文字后点击蓝色图标。'))
  const { rule, page, choices } = info,
    tabId = tab.id
  const entry = await runtime({ kind: 'claim', tabId }).catch(() => null)
  if (stamp !== generation) return
  if (askFor && rule?.agents.includes(askFor)) {
    await chrome.storage.session.set({
      ['choice:' + tabId]: { id: askFor, source: page.source, ruleId: page.ruleId },
    })
    if (stamp !== generation) return
  }
  if (navigation && !entry && (page.issues.length || !choices.length)) return dismiss()
  if (tab.active && choices.length && platform.watchPage) {
    stopWatching = platform.watchPage({ ...info, tab }, () => {
      if (stamp === generation) refresh(true)
    })
  }
  watchedHref = stopWatching ? tab.url : undefined
  if (page.issues.length) {
    remember()
    empty(tr('请先补全页面参数'), page.issues.join('、') + tr('。请打开完整的业务详情，再向专家提问。'))
    if (new Set(choices.map((a) => a.source)).size > 1) {
      setExperts(choices, rule.agents.includes(askFor) ? askFor : rule.agents[0])
    }
    $('retry').hidden = false
    return
  }
  if (!choices.length)
    return empty(tr('当前页面没有可用的专家'), entry?.warning || tr('请切换到已授权的业务页面。'))
  const scope = await archiveKey(scopeFor(tabId, page, rule))
  const previous = current
  const saved = await historyCall({ action: 'load', tabId, scope })
  if (stamp !== generation) return
  if (historyBlocked(saved)) return empty(msg('本机历史不可用', 'History unavailable'), historyUnavailable())
  const preferred = askFor || selected.get(scope) || saved.row?.agentId
  const agent =
      choices.find((a) => a.id === preferred && a.source === page.source) ||
      choices.find((a) => a.source === page.source),
    c = agent.connection
  const binding = bindingKey(page.source, agent)
  const nonce = (await chrome.storage.session.get(binding))[binding]?.nonce
  const key = await archiveKey(threadKey(scope, agent, c, nonce))
  // Check access before drawing so the first permission request stays inside the send gesture.
  const hostGranted = await chrome.permissions.contains(hostAccess(c.url))
  const restored = saved.row?.key === key ? saved : await historyCall({ action: 'load', tabId, key })
  if (historyBlocked(restored)) return empty(msg('本机历史不可用', 'History unavailable'), historyUnavailable())
  if (restored.row && platform.visibleThread && !platform.visibleThread(restored.row, account))
    delete restored.row
  // Legacy archives can still identify a changed message on the first
  // follow-up. Use only the original approved fields, never the active page.
  const archived = restored.row
  if (
    persistent &&
    archived?.context?.values &&
    !archived.dialog.taskContext &&
    !isFirstTurn(agent, archived.dialog)
  ) {
    const { values, selection = '' } = archived.context
    archived.dialog.taskContext = (await persistent.taskContext(null, rule, values, selection, null)).next
  }
  if (stamp !== generation) return
  const changed = previous?.key !== key
  if (changed) remember()
  const existing = jobs.get(key)?.dialog || (!changed ? previous : null)
  const d = existing || {
    key,
    scope,
    tabId,
    agent,
    c,
    nonce,
    epoch: restored.epoch,
    sessionId: null,
    turns: [],
    draft: drafts.get(key)?.text || '',
    quote: '',
    ...restored.row?.dialog,
    recordId: restored.row?.id,
    owner: restored.row?.owner,
    following: restored.row?.viewerTab != null,
  }
  if (navigation && !entry && !hasChat(d)) return dismiss()
  let interrupted = false
  if (!existing && !d.following)
    for (const t of d.turns)
      if (t.pending) {
        interrupted = true
        t.pending = false
        t.error = tr('上一轮接收已中断，请核对结果。')
      }
  const sameMessage = d.page && sameData(page.values, d.page.values) && d.page.raw === page.raw
  if (!sameMessage || !sameData(d.rule?.context, rule.context)) setQuote(d)
  // Switching experts keeps only the current unsent quote, never the other expert's history.
  if (
    from?.scope === scope &&
    sameData(from.rule.context, rule.context) &&
    from.page.raw === page.raw &&
    sameData(from.page.values, page.values) &&
    !jobs.has(key)
  )
    setQuote(d, from.quote, from.reference && { ...from.reference, include: false })
  // An explicit user switch may carry the unsent selection across centers,
  // but only after checking the old rule again. Parameters always come from the new rule.
  if (from?.quote && from.page.source !== page.source && from.href === tab.url && !jobs.has(key)) {
    const before = await inspect(tab, false, from.agent.id)
    if (stamp !== generation) return
    if (before && sameData(before.page, from.page)) setQuote(d, from.quote)
  }
  d.href = tab.url
  d.agent = agent
  d.rule = rule
  d.page = page
  d.hostGranted = hostGranted
  if (!changed) d.draft = $('text').value
  current = d
  if (interrupted && persistent) write(d)
  selected.set(scope, agent.id)
  if (selected.size > 60) selected.delete(selected.keys().next().value)
  const valid =
    entry?.source === page.source &&
    entry.raw === page.raw &&
    entry.revision === page.revision &&
    entry.ruleId === page.ruleId &&
    sameData(entry.values, page.values)
  if (valid && (entry.text || entry.warning) && !jobs.has(key)) setQuote(d, entry.text, entry.context)
  d.reference = contextForQuote(agent, rule, d.quote, d.reference)
  draw(d, choices, changed)
  platform.welcome?.(info.profile, d)
  if (valid && entry.warning) status(entry.warning)
  else if (entry?.text && jobs.has(key)) status(tr('当前仍在回复，请稍后再引用。'))
  else if (entry?.text && !valid) status(tr('网页已变化，请重新选择文字。'))
  if (valid && !jobs.has(key)) $('text').focus()
}
function refresh(reset = false, askFor, navigation = false) {
  if (!ready) return
  const from = askFor ? current : null
  if (reset) {
    unwatch()
    generation++
    remember()
    empty(tr('正在匹配本站专家…'))
  }
  const stamp = generation
  queue = queue
    .then(() => reconcilePage(stamp, askFor, navigation, from))
    .catch(() => {
      if (stamp === generation && navigation) return dismiss()
      if (stamp === generation) empty(tr('无法读取当前页面'), tr('请在普通网页点击扩展图标重试。'))
    })
  return queue
}
// Updating an unrelated rule or retention limit must not interrupt a stream.
// Changes to the selected route, payload contract or destination still fail closed.
function sameRoute(d, rule, agent) {
  if (!agent || !rule) return false
  const route = (r) => [
    r.source,
    r.id,
    r.host,
    r.path,
    r.additionalPaths,
    r.isolatePaths,
    r.params,
    r.when,
    r.sessionKeys,
    r.initialPrompt,
    r.context,
  ]
  const target = (a) => [
    a.source,
    a.id,
    a.task,
    a.taskMode,
    a.ui?.multiTurn !== false,
    a.connection,
    ...platform.threadIdentity(a, a.connection),
  ]
  return sameData(route(d.rule), route(rule)) && sameData(target(d.agent), target(agent))
}
async function updateSources() {
  let config
  try {
    config = platform.activeConfig((await readSources()).profile)
  } catch {}
  function allowed(d) {
    if (!config || !d) return false
    try {
      const { rule, choices } = resolve(config, d.href, d.agent.id)
      return sameRoute(
        d,
        rule,
        choices.find((a) => a.id === d.agent.id),
      )
    } catch {
      return false
    }
  }
  for (const job of jobs.values()) if (!allowed(job.dialog)) job.controller.abort()
  refresh(!allowed(current))
}
async function verify(d) {
  const tab = await chrome.tabs.get(d.tabId)
  const info = await inspect(tab, false, d.agent.id)
  if (
    !info ||
    !info.page.ids.includes(d.agent.id) ||
    info.page.ruleId !== d.page.ruleId ||
    info.page.raw !== d.page.raw ||
    !sameData(info.page.values, d.page.values) ||
    current !== d ||
    info.page.source !== d.page.source ||
    !sameRoute(
      d,
      info.rule,
      info.choices.find((a) => a.id === d.agent.id),
    )
  ) {
    const message = tr('页面上下文已变更，请重新提问。')
    if (current === d) {
      await refresh(true)
      if (current && current !== d) status(message)
    }
    throw Error(message)
  }
  return info.page.values
}
function problem(e) {
  if (e instanceof TypeError || e instanceof SyntaxError) return tr('连接异常，请核对本轮状态。')
  if (e.name === 'TimeoutError') return tr('等待超时，请核对本轮状态。')
  return platform.describeError?.(e) || e.message
}
async function send() {
  const d = current
  if (!d || jobs.has(d.key) || d.following) return
  if (!persistent) return sendCurrent(d)
  const id = (d.recordId ||= crypto.randomUUID())
  return persistent.exclusive(
    id,
    () => {
      if (d === current && d.recordId === id && !jobs.has(d.key) && !d.following) return sendCurrent(d)
    },
    (message) => notice(d, message),
  )
}
async function sendCurrent(d) {
  const question = $('text').value.trim(),
    quote = d.quote,
    reference = d.reference && { ...d.reference }
  const first = isFirstTurn(d.agent, d)
  if (!question && !quote && !(first && d.rule.initialPrompt?.trim())) return
  if (!quote && d.rule.params?.some((p) => p.kind === 'selection' && p.required))
    return status(tr('请先在页面中选中文字并引用。'))
  if (hasSecret(question) || hasSecret(quote)) return status(tr('输入中疑似含有凭据，请删除后再试。'))
  if (scrub(question) !== question) {
    $('text').value = scrub(question)
    resize()
    return status(tr('已做基础脱敏，请核对后再次发送。'))
  }
  const c = d.c,
    controller = new AbortController()
  const j = { controller, dialog: d, sent: false, stopping: false }
  const multi = d.agent.ui?.multiTurn !== false
  const sessionId = multi && d.sessionId ? d.sessionId : undefined
  const stateAtStart = structuredClone(d.page)
  let turn, partialSave
  jobs.set(d.key, j)
  status('')
  controls()
  const timeout = watchTurn(controller)
  const { signal } = timeout
  try {
    if (!d.hostGranted && !(await chrome.permissions.request(hostAccess(c.url))))
      throw Error(tr('请允许访问当前 Agent。'))
    d.hostGranted = true
    const token = await platform.authorize({
      agent: d.agent,
      source: d.page.source,
      nonce: d.nonce,
      signal,
      verify: () => verify(d),
      notify: (message) => notice(d, message),
    })
    if (platform.checkAccount && platform.usesAccount(d.agent)) {
      await platform.checkAccount(c, token, d.owner)
      if (!d.owner) {
        const { row } = await historyCall({ action: 'load', tabId: d.tabId, key: d.key })
        if (row?.owner === token.owner) {
          jobs.delete(d.key)
          await refresh(true, d.agent.id)
          return status(tr('已恢复该账号的对话，请确认后重新发送。'))
        }
      }
      d.owner = token.owner
    }
    const taskContext = multi
      ? await compareTask(d.taskContext, d.rule, stateAtStart.values, quote, reference)
      : null
    const values = await verify(d)
    signal.throwIfAborted()
    if (!sameData(d.page.values, stateAtStart.values) || d.page.raw !== stateAtStart.raw)
      throw Error(tr('页面参数已更新，请确认后重新提问。'))
    if (reference?.anchor || reference?.menu || reference?.path) {
      const latest =
        reference.anchor &&
        (await readSelectionContext(d.tabId, d.href, d.page, quote, d.rule, reference.anchor).catch(
          () => null,
        ))
      signal.throwIfAborted()
      const checked =
        latest &&
        contextForQuote(d.agent, d.rule, quote, { ...latest, selected: quote, include: reference.include })
      if (current !== d || !sameData(reference, checked))
        throw Error(tr('页面节点或选区已变化，请重新划词。已保留问题。'))
    }
    const { input, opening } = composeTurn(
      d.agent,
      question,
      d.rule,
      values,
      quote,
      first,
      platform.promptIdentity?.(token),
      reference,
      taskContext?.changed || platform.needsTask?.(d.agent, sessionId),
    )
    if (persistent) {
      const nonce = persistent.proof ? await persistent.proof(d.recordId, token) : d.nonce
      signal.throwIfAborted()
      d.historyMeta = persistent.describe({ ...d, quote, nonce })
    }
    const history = multi ? platform.history(d.turns, c) : []
    turn = {
      question,
      quote: persistent ? sentQuote(quote, reference) : quote,
      ...(opening ? { opening } : {}),
      answer: '',
      messageId: crypto.randomUUID(),
      ...(persistent ? { at: Date.now() } : {}),
      pending: true,
    }
    d.turns.push(turn)
    setQuote(d)
    d.draft = ''
    drafts.delete(d.key)
    j.sent = true
    if (d === current) {
      $('text').value = ''
      status('')
      resize()
      controls()
      conversation(d)
    }
    write(d)
    await platform.execute({
      connection: c,
      token,
      input,
      history,
      messageId: turn.messageId,
      sessionId,
      signal,
      checkpoint: ({ contextId, answerId }) => {
        if (answerId) turn.answerId = answerId
        if (multi && contextId) {
          d.sessionId = contextId
          write(d)
        }
      },
      emit: timeout.receive((value, replace) => {
        const firstChunk = !turn.answer
        turn.answer = (replace ? '' : turn.answer) + value
        if (persistent && !signal.aborted) {
          if (firstChunk) write(d)
          else if (!partialSave)
            partialSave = setTimeout(() => {
              partialSave = undefined
              if (!signal.aborted && turn.pending) write(d)
            }, 600)
        }
        if (d !== current) return
        const live = $('messages').querySelector('.live')
        const follow = !reading()
        if (live) {
          if (replace) live.textContent = value
          else live.append(value)
        }
        if (follow) bottom()
      }),
      stop: (fn) => {
        j.cancel = fn
      },
    })
    signal.throwIfAborted()
    if (!j.stopping) {
      d.started = true
      d.taskContext = taskContext?.next
    }
  } catch (e) {
    const msg = j.stopping
      ? tr('已停止接收本轮回复。')
      : signal.reason?.name === 'TimeoutError'
        ? timeoutMessage(turn)
        : problem(e)
    if (turn) turn.error = msg
    else notice(d, msg)
    await platform.onFailure?.(e, c, sessionId)
  } finally {
    timeout.close()
    clearTimeout(partialSave)
    if (turn) {
      turn.pending = false
      const kept = await write(d)
      if (kept === 0) notice(d, tr('本轮内容超过保留上限，仅在当前窗口显示。'))
      d.turns = d.turns.slice(-Math.max(1, kept ?? 20))
    }
    if (jobs.get(d.key) === j) jobs.delete(d.key)
    if (current === d) {
      if (turn) {
        const follow = !reading()
        while ($('messages').childElementCount > d.turns.length) $('messages').firstElementChild.remove()
        $('messages').lastElementChild?.replaceWith(renderTurn(d, turn))
        if (follow) bottom()
      }
      controls()
      $('text').focus({ preventScroll: true })
    }
  }
}
$('send').onclick = () => {
  const j = current && jobs.get(current.key)
  if (!j) return send()
  j.stopping = true
  j.controller.abort()
  controls()
  if (j.cancel) j.cancel().catch(() => notice(j.dialog, tr('已断开连接，远端取消未确认。')))
}
$('text').oninput = () => {
  status('')
  controls(true)
  resize()
}
$('text').onkeydown = (e) => {
  if (shouldSend(e, settings.shortcut)) {
    e.preventDefault()
    send()
  }
}
$('unquote').onclick = () => {
  if (current) {
    setQuote(current)
    controls()
    $('text').focus()
  }
}
$('agent').onchange = pick
$('retry').onclick = () => refresh(true)
$('fresh').onclick = async () => {
  const d = current
  if (!d || jobs.has(d.key)) return
  drafts.delete(d.key)
  d.turns = []
  d.recordId = d.historyMeta = undefined
  d.following = false
  d.started = false
  d.taskContext = undefined
  $('opening').open = true
  d.sessionId = null
  d.draft = ''
  setQuote(d)
  $('text').value = ''
  $('pageData').open = d.agent.ui?.collapsed === false
  conversation(d)
  controls()
  status('')
  resize()
  $('text').focus()
  await write(d, 'new')
}
chrome.runtime.onMessage.addListener((m) => {
  if (m.kind === 'offered' && m.tabId === activeTab) refresh()
})
chrome.tabs.onActivated.addListener((info) => {
  if (!ready || info.windowId !== winId) return
  if (info.tabId === activeTab) refresh()
  else {
    unwatch()
    if (!hasChat(current)) dismiss()
  }
})
chrome.permissions.onRemoved.addListener((removed) => {
  if (current && removed.origins?.length) current.hostGranted = false
})
chrome.tabs.onAttached.addListener((id, info) => {
  if (id === activeTab) winId = info.newWindowId
})
chrome.tabs.onRemoved.addListener((id) => {
  for (const [key, draft] of drafts) if (draft.tabId === id) drafts.delete(key)
  for (const job of jobs.values()) if (job.dialog.tabId === id) job.controller.abort()
  if (current?.tabId === id) {
    current = null
    refresh(true)
  }
})
chrome.tabs.onUpdated.addListener((id, change, tab) => {
  if (id !== activeTab) return
  // A reader iframe can trigger a tab loading cycle without navigating the
  // watched page. Keep observing the header and reattach on a same-URL reload.
  if (!change.url && tab.active && watchedHref && tab.url === watchedHref && !tab.pendingUrl) {
    if (change.status === 'complete') refresh()
    return
  }
  if (change.status === 'loading' || change.url) refresh(true, undefined, true)
})
const historyVisible = () => persistent && current && !jobs.has(current.key)
observeHistory(platform.historyStorage, (changes, area) => {
  if (area === 'local' && platform.localHistory?.optional && changes.keepHistory) return location.reload()
  if (area === 'session' && platform.accountKey && changes[platform.accountKey]) {
    const last = account
    account = changes[platform.accountKey].newValue
    const newGrant =
      account &&
      platform.isNewGrant(last, account) &&
      current &&
      !current.owner &&
      !current.sessionId &&
      !current.turns.length &&
      jobs.has(current.key)
    if (last?.owner !== account?.owner && last && !newGrant) {
      for (const job of jobs.values()) job.controller.abort()
      jobs.clear()
      drafts.clear()
      selected.clear()
      current = null
      refresh(true)?.then(() => status(platform.accountChangedMessage()))
    } else if (!last && !jobs.size) refresh(true)
    controls()
  }
  if (area === archiveArea && changes.threads && current && !jobs.has(current.key)) {
    if (changes.threads.historyLocked) return status(historyUnavailable())
    // A tighter limit or another tab can evict this thread. Respect deletion without
    // interrupting a draft or reloading the currently selected page.
    const row = changes.threads.newValue?.find(
      (row) =>
        row.key === current.key &&
        row.owner === current.owner &&
        (!platform.visibleThread || platform.visibleThread(row, account)),
    )
    if (
      (persistent &&
        row &&
        (!sameData(current.turns, row.dialog.turns) ||
          !sameData(current.sessionId, row.dialog.sessionId) ||
          current.following !== (row.viewerTab != null))) ||
      current.turns.length > (row?.dialog.turns.length || 0) ||
      (!row && current.sessionId)
    ) {
      current.recordId = row?.id
      current.following = row?.viewerTab != null
      current.turns = row?.dialog.turns || []
      current.started = row?.dialog.started
      current.taskContext = row?.dialog.taskContext
      current.sessionId = row?.dialog.sessionId || null
      conversation(current, reading() ? stream.scrollTop : null)
      controls()
      if (document.hidden && !hasChat(current)) dismiss()
    }
  }
  if (area === 'local' && changes.uiLanguage && !jobs.size && !$('text').value && !current?.quote)
    return location.reload()
  if (area === 'local' && changes.preferences) {
    settings = prefs(changes.preferences.newValue)
    paintSettings()
    applyTheme(settings)
    fitRoster()
    controls()
    resize()
  }
  if (area === archiveArea && changes.historyEpoch) {
    for (const job of jobs.values()) job.controller.abort()
    jobs.clear()
    selected.clear()
    drafts.clear()
    current = null
    if (ready && document.hidden) dismiss()
    else refresh(true)
  }
  if (area === 'session' && current && changes[bindingKey(current.page.source, current.agent)]) {
    jobs.get(current.key)?.controller.abort()
    refresh(true)
  }
  if (platform.availabilityChanged?.(changes, area)) refresh(true)
  if (area === 'local' && sourcesChanged(changes)) updateSources()
}, historyVisible)
window.addEventListener('pagehide', () => {
  unwatch()
  for (const job of jobs.values()) job.controller.abort()
})
settings = prefs((await chrome.storage.local.get('preferences')).preferences)
applyTheme(settings)
controls()
winId = (await chrome.windows.getCurrent()).id
if (activeTab === null || (await chrome.tabs.getCurrent())) {
  empty(platform.toolbarHint || tr('请从工具栏打开 SiteAgent'))
} else {
  ready = true
  await refresh(true)
  runtime({ kind: 'seen', tabId: activeTab }).catch(() => {})
}
