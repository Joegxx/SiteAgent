import { readSources, sourcesChanged } from './sources.mjs'
import { tr, initPage } from './i18n.mjs'
import { openingText, scrub, composeTurn, hasSecret } from './routes.mjs'
import { platform } from './platform.mjs'
import { choiceLabel, sourceLabel, sameData } from './labels.mjs'
import { bindingKey, hostAccess } from './connections.mjs'
import { scopeFor, threadKey, compact } from './threads.mjs'
import { prefs, applyTheme, shouldSend, icon } from './prefs.mjs'
import { markdown } from './markdown.mjs'

await initPage(undefined, platform.defaultLanguage)
if (platform.title) document.title = platform.title
const $ = (id) => document.getElementById(id)
const show = (el, text) => {
  el.textContent = text
  el.hidden = !text
}
const el = (tag, cls, text) => {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text) n.textContent = text
  return n
}
const runtime = (message) => chrome.runtime.sendMessage(message)
const historyCall = (message) => runtime({ kind: 'history', ...message })
const drafts = new Map(),
  jobs = new Map(),
  selected = new Map()
const owner = new URLSearchParams(location.search).get('tab')
const activeTab = owner && /^\d+$/.test(owner) ? Number(owner) : null
let current = null,
  winId,
  settings = prefs(),
  generation = 0,
  queue = Promise.resolve(),
  ready = false
for (const [id, glyph] of Object.entries({
  fresh: 'plus',
  chevron: 'down',
  unquote: 'close',
  toggle: 'down',
}))
  $(id).append(icon(glyph))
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
function bottom(force = true) {
  const stream = $('stream')
  if (force || stream.scrollHeight - stream.clientHeight - stream.scrollTop < 85)
    stream.scrollTop = stream.scrollHeight
}
function firstTurn(d) {
  return (
    d.agent.ui?.multiTurn === false ||
    !(d.started ?? d.turns.some((turn) => !turn.pending && !turn.error && turn.answer))
  )
}
function previewOpening(d, prompt) {
  const opening = d && firstTurn(d) && d.rule.initialPrompt && !jobs.has(d.key)
  $('opening').hidden = !opening
  if (!opening) return ($('openingText').textContent = '')
  $('openingText').textContent = hasSecret(prompt)
    ? tr('输入中疑似含有凭据，请删除后再试。')
    : openingText(d.rule, d.page.values, prompt, d.quote)
}
function controls() {
  const job = current && jobs.get(current.key),
    busy = !!job
  const prompt = $('text').value.trim()
  previewOpening(current, prompt)
  if (current && current.quote !== $('quoted').textContent) renderParams(current, false)
  $('text').disabled = !current || busy
  $('send').disabled = busy ? !!job.stopping : !current || (!prompt && !current.quote && $('opening').hidden)
  $('send').dataset.stop = String(busy)
  $('send').title = busy ? tr('停止生成') : tr('发送')
  $('send').setAttribute('aria-label', $('send').title)
  $('send').replaceChildren(icon(busy ? 'stop' : 'send'))
  $('fresh').disabled = busy || !current
  $('agent').disabled = busy
  $('quote').hidden = !current?.quote
  $('quoted').textContent = current?.quote || ''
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
      ? tr('⌘ / Ctrl + Enter 发送')
      : tr('Enter 发送 · Shift + Enter 换行')
  for (const button of $('questions').children) button.disabled = busy
}
function empty(title, detail = '') {
  current = null
  $('retry').hidden = true
  $('target').textContent = ''
  $('name').textContent = tr('本站专家')
  $('avatar').replaceChildren(icon('chat'))
  $('emptyTitle').textContent = title
  $('emptyText').textContent = detail
  $('empty').hidden = false
  $('picker').hidden = true
  $('agent').replaceChildren()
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
    const dt = el('dt', null, p.name)
    dt.title = p.source || tr('选文')
    const value = p.kind === 'selection' ? d.quote : d.page.values[p.name]
    $('pageFields').append(dt, el('dd', null, value || (p.required ? tr('必填') : tr('未提供'))))
  }
  $('count').textContent =
    fields.filter((p) => (p.kind === 'selection' ? d.quote : d.page.values[p.name])).length + tr(' 项已关联')
}
function copyButton(turn) {
  const b = el('button', 'copy icon')
  b.title = tr('复制回答')
  b.setAttribute('aria-label', b.title)
  b.append(icon('copy'))
  b.onclick = async () => {
    try {
      await navigator.clipboard.writeText(turn.answer)
      b.replaceChildren(icon('check'))
      setTimeout(() => b.replaceChildren(icon('copy')), 1500)
    } catch {
      status(tr('复制失败，请选中回答后手动复制。'))
    }
  }
  return b
}
function renderTurn(d, t) {
  const row = el('article', 'turn'),
    bubble = el('div', 'bubble')
  if (t.opening) {
    const details = el('details', 'sentOpening')
    details.open = !t.quote && !t.question
    details.append(el('summary', null, tr('首轮提示词')), el('div', null, t.opening))
    bubble.append(details)
  }
  if (t.quote) bubble.append(el('blockquote', null, t.quote))
  if (t.question) bubble.append(el('div', null, t.question))
  const who = el('div', 'assistant'),
    badge = el('span', 'avatar')
  badge.append(icon(d.agent.ui?.icon))
  who.append(badge, d.agent.name)
  const body = el('div', 'answer')
  row.append(bubble, who, body)
  if (t.pending) {
    body.classList.add('live')
    body.textContent = t.answer
  } else if (t.answer) {
    markdown(body, t.answer)
    row.append(copyButton(t))
  }
  if (t.error) row.append(el('div', 'notice', t.error))
  return row
}
function conversation(d) {
  $('welcome').hidden = d.turns.length > 0
  $('messages').replaceChildren(...d.turns.map((t) => renderTurn(d, t)))
  bottom()
}
function draw(d, choices, changed) {
  const u = d.agent.ui || {}
  $('empty').hidden = true
  $('composer').hidden = false
  $('picker').hidden = choices.length <= 1
  $('agent').replaceChildren(...choices.map((a) => new Option(choiceLabel(a), a.id)))
  $('agent').value = d.agent.id
  $('name').textContent = d.agent.name
  $('target').textContent = sourceLabel(d.agent) + ' · ' + new URL(d.c.url).host
  $('target').title = d.c.url
  $('avatar').replaceChildren(icon(u.icon))
  $('hero').replaceChildren(icon(u.icon))
  $('headline').textContent = d.agent.name
  $('intro').textContent = u.summary || ''
  $('greeting').textContent = u.greeting || ''
  $('questions').replaceChildren()
  for (const q of u.questions || []) {
    const btn = el('button', null, q)
    btn.append(icon('arrow'))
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
  conversation(d)
}
function remember() {
  if (!current) return
  const draft = $('text').value
  current.draft = draft
  if (!hasSecret(draft) && draft) drafts.set(current.key, { tabId: current.tabId, text: draft })
  else drafts.delete(current.key)
  if (drafts.size > 30) drafts.delete(drafts.keys().next().value)
}
function write(d, action = 'save') {
  return historyCall({
    action,
    tabId: d.tabId,
    key: d.key,
    scope: d.scope,
    agentId: d.agent.id,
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
function dismiss() {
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
  return { config, page, rule, choices }
}
async function reconcilePage(stamp, askFor, navigation, from) {
  const tab = await chrome.tabs.get(activeTab).catch(() => null)
  if (stamp !== generation || !tab || (!tab.active && !navigation)) return
  const info = await inspect(tab, navigation, askFor)
  if (stamp !== generation) return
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
  if (page.issues.length) {
    empty(tr('请先补全页面参数'), page.issues.join('、') + tr('。请打开完整的业务详情，再向专家提问。'))
    if (new Set(choices.map((a) => a.source)).size > 1) {
      $('picker').hidden = false
      $('agent').replaceChildren(...choices.map((a) => new Option(choiceLabel(a), a.id)))
      $('agent').value = rule.agents.includes(askFor) ? askFor : rule.agents[0]
    }
    $('retry').hidden = false
    return
  }
  if (!choices.length)
    return empty(tr('当前页面没有可用的专家'), entry?.warning || tr('请切换到已授权的业务页面。'))
  const scope = scopeFor(tabId, page, rule)
  const previous = current
  const saved = await historyCall({ action: 'load', tabId, scope })
  if (stamp !== generation) return
  const preferred = askFor || selected.get(scope) || saved.row?.agentId
  const agent =
      choices.find((a) => a.id === preferred && a.source === page.source) ||
      choices.find((a) => a.source === page.source),
    c = agent.connection
  const binding = bindingKey(page.source, agent)
  const nonce = (await chrome.storage.session.get(binding))[binding]?.nonce
  const key = threadKey(scope, agent, c, nonce)
  // Check access before drawing so the first permission request stays inside the send gesture.
  const hostGranted = await chrome.permissions.contains(hostAccess(c.url))
  const restored = saved.row?.key === key ? saved : await historyCall({ action: 'load', tabId, key })
  if (stamp !== generation) return
  const changed = previous?.key !== key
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
  }
  if (navigation && !entry && !hasChat(d)) return dismiss()
  if (!existing)
    for (const t of d.turns)
      if (t.pending) {
        t.pending = false
        t.error = tr('上一轮接收已中断，请核对结果。')
      }
  const sameMessage = d.page && sameData(page.values, d.page.values) && d.page.raw === page.raw
  if (!sameMessage) d.quote = ''
  // Switching experts keeps only the current unsent quote, never the other expert's history.
  if (
    from?.scope === scope &&
    from.page.raw === page.raw &&
    sameData(from.page.values, page.values) &&
    !jobs.has(key)
  )
    d.quote = from.quote
  // An explicit user switch may carry the unsent selection across centers,
  // but only after checking the old rule again. Parameters always come from the new rule.
  if (from?.quote && from.page.source !== page.source && from.href === tab.url && !jobs.has(key)) {
    const before = await inspect(tab, false, from.agent.id)
    if (stamp !== generation) return
    if (before && sameData(before.page, from.page)) d.quote = from.quote
  }
  d.href = tab.url
  d.rule = rule
  d.page = page
  d.hostGranted = hostGranted
  if (!changed) d.draft = $('text').value
  current = d
  selected.set(scope, agent.id)
  if (selected.size > 60) selected.delete(selected.keys().next().value)
  const valid =
    entry?.source === page.source &&
    entry.raw === page.raw &&
    entry.revision === page.revision &&
    entry.ruleId === page.ruleId &&
    sameData(entry.values, page.values)
  if (valid && entry.text && !jobs.has(key)) d.quote = entry.text
  draw(d, choices, changed)
  if (valid && entry.warning) status(entry.warning)
  else if (entry?.text && jobs.has(key)) status(tr('当前仍在回复，请稍后再引用。'))
  else if (entry?.text && !valid) status(tr('网页已变化，请重新选择文字。'))
  if (valid && !jobs.has(key)) $('text').focus()
}
function refresh(reset = false, askFor, navigation = false) {
  if (!ready) return
  const from = askFor ? current : null
  if (reset) {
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
async function verify(d) {
  const tab = await chrome.tabs.get(d.tabId)
  const info = await inspect(tab, false, d.agent.id)
  if (
    !info ||
    !info.page.ids.includes(d.agent.id) ||
    info.page.revision !== d.page.revision ||
    info.page.ruleId !== d.page.ruleId ||
    info.page.raw !== d.page.raw ||
    !sameData(info.page.values, d.page.values) ||
    current !== d ||
    info.page.source !== d.page.source ||
    !sameData(
      info.choices.find((a) => a.id === d.agent.id),
      d.agent,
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
  if (!d || jobs.has(d.key)) return
  const question = $('text').value.trim(),
    quote = d.quote
  const first = firstTurn(d)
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
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(360000)])
  const multi = d.agent.ui?.multiTurn !== false
  const sessionId = multi && d.sessionId ? d.sessionId : undefined
  const stateAtStart = structuredClone(d.page)
  let turn
  jobs.set(d.key, j)
  status('')
  controls()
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
    const values = await verify(d)
    signal.throwIfAborted()
    if (!sameData(d.page, stateAtStart)) throw Error(tr('页面参数已更新，请确认后重新提问。'))
    const { input, opening } = composeTurn(d.agent, question, d.rule, values, quote, first)
    const history = multi ? platform.history(d.turns, c) : []
    turn = {
      question,
      quote,
      ...(opening ? { opening } : {}),
      answer: '',
      messageId: crypto.randomUUID(),
      pending: true,
    }
    d.turns.push(turn)
    d.quote = ''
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
      emit: (value, replace) => {
        turn.answer = (replace ? '' : turn.answer) + value
        if (d !== current) return
        const live = $('messages').querySelector('.live')
        const stream = $('stream'),
          follow = stream.scrollHeight - stream.scrollTop - stream.clientHeight < 85
        if (live) {
          if (replace) live.textContent = value
          else live.append(value)
        }
        if (follow) bottom()
      },
      stop: (fn) => {
        j.cancel = fn
      },
    })
    if (!j.stopping) d.started = true
  } catch (e) {
    const msg = j.stopping ? tr('已停止接收本轮回复。') : problem(e)
    if (turn) turn.error = msg
    else notice(d, msg)
    await platform.onFailure?.(e, c, sessionId)
  } finally {
    if (turn) {
      turn.pending = false
      const kept = await write(d)
      if (kept === 0) notice(d, tr('本轮内容超过保留上限，仅在当前窗口显示。'))
      d.turns = d.turns.slice(-Math.max(1, kept ?? 20))
    }
    if (jobs.get(d.key) === j) jobs.delete(d.key)
    if (current === d) {
      if (turn) {
        const stream = $('stream'),
          follow = stream.scrollHeight - stream.scrollTop - stream.clientHeight < 90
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
  controls()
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
    current.quote = ''
    controls()
    $('text').focus()
  }
}
$('agent').onchange = () => refresh(true, $('agent').value)
$('retry').onclick = () => refresh(true)
$('fresh').onclick = async () => {
  const d = current
  if (!d || jobs.has(d.key)) return
  drafts.delete(d.key)
  d.turns = []
  d.started = false
  $('opening').open = true
  d.sessionId = null
  d.draft = ''
  d.quote = ''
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
  else if (!hasChat(current)) dismiss()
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
chrome.tabs.onUpdated.addListener((id, change) => {
  if (id === activeTab && (change.status === 'loading' || change.url)) refresh(true, undefined, true)
})
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'session' && changes.threads && current && !jobs.has(current.key)) {
    // A tighter limit or another tab can evict this thread. Respect deletion without
    // interrupting a draft or reloading the currently selected page.
    const row = changes.threads.newValue?.find((row) => row.key === current.key)
    if (current.turns.length > (row?.dialog.turns.length || 0) || (!row && current.sessionId)) {
      current.turns = row?.dialog.turns || []
      current.started = row?.dialog.started
      current.sessionId = row?.dialog.sessionId || null
      conversation(current)
      controls()
      if (document.hidden && !hasChat(current)) dismiss()
    }
  }
  if (area === 'local' && changes.uiLanguage && !jobs.size && !$('text').value && !current?.quote)
    return location.reload()
  if (area === 'local' && changes.preferences) {
    settings = prefs(changes.preferences.newValue)
    applyTheme(settings)
    controls()
    resize()
  }
  if (area === 'session' && changes.historyEpoch) {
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
  if (area === 'local' && sourcesChanged(changes)) {
    for (const job of jobs.values()) job.controller.abort()
    refresh(true)
  }
})
window.addEventListener('pagehide', () => {
  for (const job of jobs.values()) job.controller.abort()
})
$('options').onclick = () => chrome.runtime.openOptionsPage()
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
