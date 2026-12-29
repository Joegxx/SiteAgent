import { key, taskContext } from './task-context.mjs'
import { hasSecret, scrub, credentialSelection } from './routes.mjs'
import { ordered, sameData } from './labels.mjs'
import { language } from './i18n.mjs'

const msg = (zh, en) => (language === 'en' ? en : zh)
const clean = (text) =>
  typeof text !== 'string'
    ? ''
    : hasSecret(text) ||
        credentialSelection({ selected: text }) ||
        /\btoken["']?\s*[:=]\s*["']?\S{4,}/i.test(text)
      ? msg('已省略疑似凭据。', 'Possible credential omitted.')
      : scrub(text)
const interrupted = () =>
  msg('上一轮接收已中断，请核对结果。', 'The previous reply was interrupted. Check the result.')

// Only one extension view may advance a remote conversation at a time.
function exclusive(id, run, busy) {
  return navigator.locks.request('chat:' + id, { ifAvailable: true }, (lock) =>
    lock ? run() : busy(msg('其他窗口正在处理该会话。', 'Another window is working on this chat.')),
  )
}
// Optional hooks supply the account boundary and compatibility rules of a distribution.
// A catalog cannot introduce a policy, storage preference, or credential handler.
export function createHistory(policy = {}) {
  const currentAccount = policy.currentAccount || (async () => null)
  const visibleThread = policy.visibleThread || ((row) => !row.owner)
  function signature(agent, rule, nonce, context) {
    return JSON.stringify(
      ordered([
        agent.source,
        agent.id,
        agent.task,
        ...(policy.targetFields?.(agent) || []),
        agent.connection,
        agent.ui?.multiTurn !== false,
        nonce,
        rule.id,
        rule.host,
        rule.path,
        rule.params,
        rule.when,
        rule.sessionKeys,
        rule.initialPrompt,
        ...(policy.scopeFields?.(rule, agent) || []),
        context,
      ]),
    )
  }
  // Capture only fields approved for this particular send. The tab can navigate
  // before the first response or checkpoint. Never read it again when saving.
  function describe({ agent, rule, page, quote, nonce, owner }) {
    const business = policy.business?.(page, rule)
    const meta = {
      source: page.source,
      ...(owner ? { owner, ...policy.accountFields?.(agent) } : {}),
      agentName: agent.name,
      title: rule.title,
      ...(business && /^\d{1,64}$/.test(business) ? { business } : {}),
    }
    if (agent.ui?.multiTurn === false) return { ...meta, single: true }
    const values = {}
    let selection = ''
    for (const p of rule.params || []) {
      if (p.kind === 'selection') {
        selection = clean(quote)
        if (selection !== quote) return meta
      } else if (p.kind !== 'fixed' && Object.hasOwn(page.values, p.name)) {
        const v = page.values[p.name]
        if (hasSecret(v) || (p.format !== 'digits' && clean(v) !== v)) return meta
        values[p.name] = v
      }
    }
    const url = new URL(page.raw)
    const context = { ruleId: rule.id, values }
    if (selection) context.selection = selection
    // Most sites need only the rule ID. Keep an exact match for subpaths and
    // wildcard hosts, without query, fragment, credentials or unrelated fields.
    if (url.origin + url.pathname !== 'https://' + rule.host + rule.path) {
      if (url.pathname.length > 512) return meta
      try {
        const decoded = decodeURIComponent(url.pathname)
        if (clean(decoded) !== decoded) return meta
      } catch {
        return meta
      }
      context.location = { origin: url.origin, path: url.pathname }
    }
    return { ...meta, context, contract: signature(agent, rule, nonce, context) }
  }
  async function prepare(row, message, previous) {
    const meta = message.meta || previous || {}
    row.id = previous?.id || message.recordId || crypto.randomUUID()
    row.updatedAt = Date.now()
    row.agentName = clean(meta.agentName) || row.agentId
    row.source = meta.source
    if (meta.owner) {
      row.owner = meta.owner
      Object.assign(row, policy.persistAccount?.(meta))
    }
    row.title = clean(meta.title)
    if (/^\d{1,64}$/.test(meta.business)) row.business = meta.business
    if (meta.single) row.single = true
    if (meta.context && meta.contract) {
      row.context = meta.context
      row.contract = message.meta ? await key(meta.contract) : previous.contract
    }
    row.dialog.turns = row.dialog.turns.map(cleanTurn)
  }
  async function manage(storage, rows, { action, id, key, tabId, owner }, helpers) {
    if (action === 'recover-owner') return policy.recoverOwner?.(storage, rows, helpers) ?? { ok: false }
    if (action === 'delete') {
      const row = rows.find((r) => r.id === id)
      if (!id || !row || (row.owner && !visibleThread(row, await currentAccount()))) return { ok: false }
      if (row.dialog.turns.some((t) => t.pending)) return { ok: false, busy: true }
      await storage.set({ threads: rows.filter((r) => r !== row) })
      return { ok: true }
    }
    const liveTabs = action === 'sweep' ? new Set((await chrome.tabs.query({})).map((t) => t.id)) : null
    let changed = false
    for (const row of rows) {
      if (policy.upgrade && (await policy.upgrade(row, helpers))) changed = true
      if (row.dialog.turns.some((t) => t.pending)) {
        const abandoned =
          action === 'restart' ||
          action === 'recover' ||
          (action === 'close' && tabId === (row.viewerTab ?? row.tabId)) ||
          (liveTabs &&
            (!liveTabs.has(row.viewerTab ?? row.tabId) ||
              (await exclusive(
                row.id,
                () => true,
                () => false,
              ))))
        if (abandoned) {
          interrupt(row)
          changed = true
        }
      }
      if (!row.key || action === 'recover' || liveTabs?.has(row.tabId)) continue
      if (action === 'new' && (row.key !== key || row.tabId !== tabId || row.owner !== owner)) continue
      if (action === 'close' && row.tabId !== tabId) continue
      // Release only the business tab. A history follow-up uses the archived
      // record ID and the remote session, independent of the business page.
      delete row.key
      delete row.scope
      delete row.tabId
      if (!row.context) row.dialog.sessionId = null
      changed = true
    }
    if (changed) await storage.set({ threads: rows.filter((row) => row.key || row.dialog.turns.length) })
    return { ok: true }
  }
  return Object.freeze({
    ...policy,
    currentAccount,
    visibleThread,
    key,
    taskContext,
    exclusive,
    signature,
    describe,
    prepare,
    follow,
    manage,
    get clearPrompt() {
      return msg(
        '清除本机所有历史会话和临时引用？此操作无法撤销。',
        'Delete all chats and temporary quotes on this device? This cannot be undone.',
      )
    },
    get cleared() {
      return msg('已清除本机对话和历史记录。', 'All local chats and history cleared.')
    },
  })
}

function cleanTurn(t) {
  const turn = { question: clean(t.question), quote: clean(t.quote), answer: clean(t.answer) }
  for (const field of ['opening', 'error']) if (t[field]) turn[field] = clean(t[field])
  if (t.messageId) turn.messageId = t.messageId
  if (t.answerId) turn.answerId = t.answerId
  if (t.pending) turn.pending = true
  if (t.at) turn.at = t.at
  return turn
}
// The viewer may append to an existing record, never replace a transcript,
// retarget a thread, create a new one or resurrect a cleared record.
function follow(row, { viewerTab, turn, previous, sessionId }, policy, byteSize) {
  const turns = row.dialog.turns,
    last = turns.at(-1)
  if (!row.context || !Number.isInteger(viewerTab) || !last || !turn?.messageId) return false
  if (previous) {
    if (
      last.pending ||
      !turn.pending ||
      last.messageId !== previous ||
      !sameData(row.dialog.sessionId, sessionId)
    )
      return false
    row.viewerTab = viewerTab
    turns.push(cleanTurn(turn))
  } else {
    if (row.viewerTab !== viewerTab || !last.pending || last.messageId !== turn.messageId) return false
    turns[turns.length - 1] = cleanTurn(turn)
    if (sessionId) row.dialog.sessionId = sessionId
    if (!turn.pending) {
      delete row.viewerTab
      if (!turn.error) row.dialog.started = true
    }
  }
  row.updatedAt = Date.now()
  const latest = turns.at(-1)
  if (byteSize([{ ...row, dialog: { ...row.dialog, turns: [latest] } }]) > policy.kb * 1024) {
    // Avoid dropping both the original conversation and its pending owner.
    latest.answer = ''
    if (!latest.pending)
      latest.error = msg(
        '回复超过本机保留上限，未保存正文。',
        'Reply exceeds local retention limit. Text omitted.',
      )
  }
  return true
}
function interrupt(row) {
  delete row.viewerTab
  for (const t of row.dialog.turns)
    if (t.pending) {
      t.pending = false
      t.error = interrupted()
    }
}
