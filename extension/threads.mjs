import { readSources } from './sources.mjs'
import { matchingPath, parts, scopeField, defaultRetention, retentionRanges } from './routes.mjs'
import { platform } from './platform.mjs'
// The business session, Chrome tab and remote conversation have distinct lifetimes.
export function scopeFor(tabId, page, rule) {
  const fields = rule.sessionKeys || rule.params?.filter(scopeField).map((p) => p.name) || []
  const source = rule.sessionKeys ? new URL(page.raw).origin : page.raw
  return JSON.stringify([
    page.source,
    tabId,
    source,
    rule.id,
    ...(rule.isolatePaths ? [matchingPath(rule, parts(page.raw).path)] : []),
    ...(rule.initialPrompt ? [rule.initialPrompt] : []),
    fields.map((k) => [k, page.values[k] ?? null]),
  ])
}
export function threadKey(scope, agent, c, nonce = null) {
  return JSON.stringify([
    scope,
    agent.id,
    agent.task,
    agent.ui?.multiTurn !== false,
    ...platform.threadIdentity(agent, c),
    nonce,
  ])
}
export function limits(team = defaultRetention, personal = {}) {
  const result = {}
  for (const [key, [min, max]] of Object.entries(retentionRanges)) {
    const v = personal?.[key]
    result[key] = Math.min(max, team[key], Number.isInteger(v) && v >= min ? v : max)
  }
  return result
}
const encoder = new TextEncoder()
export const byteSize = (value) => encoder.encode(JSON.stringify(value)).length
function dialogState(dialog) {
  return {
    ...(dialog.started ? { started: true } : {}),
    ...(dialog.taskContext ? { taskContext: dialog.taskContext } : {}),
    sessionId: dialog.sessionId || null,
  }
}
export function compact(dialog) {
  return {
    ...dialogState(dialog),
    turns: dialog.turns.slice(-retentionRanges.turns[1]),
  }
}
// Newest activity first. Keep a contiguous suffix of each dialogue, never half a turn.
export function prune(rows, policy) {
  const keep = []
  let left = policy.kb * 1024 - 2
  for (const entry of rows.slice(0, policy.chats)) {
    const row = {
      ...entry,
      dialog: { ...dialogState(entry.dialog), turns: [] },
    }
    const cost = byteSize(row) + (keep.length ? 1 : 0)
    if (cost > left) break
    left -= cost
    const turns = row.dialog.turns
    for (const turn of entry.dialog.turns.slice(-policy.turns).reverse()) {
      const n = byteSize(turn) + (turns.length ? 1 : 0)
      if (n > left) break
      left -= n
      turns.unshift(turn)
    }
    if (!turns.length && entry.dialog.turns.length) {
      if (!keep.length) keep.push(row)
      break
    }
    keep.push(row)
    if (turns.length < Math.min(entry.dialog.turns.length, policy.turns)) break
  }
  return keep
}
export async function usesLocalHistory() {
  const history = platform.localHistory
  return (
    !!history && (!history.optional || (await chrome.storage.local.get('keepHistory')).keepHistory === true)
  )
}

// Changing modes discards the previous archive. In particular, never copy
// chats sent before consent into persistent storage. Fence both storage areas
// against late replies, including after an immediate switch back.
async function setHistory(enabled, current, threads) {
  if (!platform.localHistory?.optional || typeof enabled !== 'boolean') return { ok: false }
  if (enabled === current) return { ok: true }
  if (threads.some((r) => r.dialog.turns.some((t) => t.pending))) return { ok: false, busy: true }
  if (enabled && platform.historyStorage) {
    try {
      await platform.historyStorage.keyFor(true)
    } catch {
      return { ok: false, historyLocked: true }
    }
  }
  const { local, session } = chrome.storage
  const [a, b] = await Promise.all([local.get('historyEpoch'), session.get('historyEpoch')])
  const reset = { threads: [], historyEpoch: Math.max(a.historyEpoch || 0, b.historyEpoch || 0) + 1 }
  await session.set(reset)
  await local.set({ ...reset, keepHistory: enabled })
  return { ok: true }
}
// Only the service worker writes the archive. Epoch invalidates late replies after a clear.
let pipeline = Promise.resolve()
export function archive(message) {
  const task = async () => {
    const history = (await usesLocalHistory()) ? platform.localHistory : null
    const vault = history && platform.historyStorage
    const storage = vault || (history ? chrome.storage.local : chrome.storage.session)
    const keys = ['threads', 'historyEpoch']
    const {
      threads = [],
      historyEpoch = 0,
      historyLocked,
    } = vault ? await vault.get(keys, true) : await storage.get(keys)
    const { action, key, tabId, scope, dialog, epoch } = message
    // Only the confirmed, profile-wide reset in settings may discard unreadable data.
    if (
      historyLocked &&
      !(action === 'setHistory' && message.enabled === false) &&
      !(action === 'clear' && message.viewerTab == null)
    )
      return { ok: false, historyLocked: true }
    if (action === 'setHistory') return setHistory(message.enabled, !!history, threads)
    if (message.persistent !== undefined && message.persistent !== !!history) return { ok: false }
    if (!history && (message.viewerTab != null || ['restart', 'recover', 'sweep'].includes(action)))
      return { ok: false }
    if (action === 'clear') {
      const account = history && message.viewerTab != null ? await history.currentAccount() : null
      const kept =
        history && message.viewerTab != null ? threads.filter((r) => !history.visibleThread(r, account)) : []
      await storage.set({ threads: kept, historyEpoch: historyEpoch + 1 })
      return { ok: true }
    }
    const manage = () =>
      history.manage(storage, threads, message, {
        scopeFor,
        threadKey,
        readSources,
        activeConfig: platform.activeConfig,
      })
    if (history && ['close', 'restart', 'recover', 'delete', 'sweep', 'recover-owner'].includes(action))
      return manage()
    if (action === 'close') {
      if (threads.some((x) => x.tabId === tabId))
        await storage.set({ threads: threads.filter((x) => x.tabId !== tabId) })
      return { ok: true }
    }
    const { profile, historyLimits } = await readSources(['historyLimits'])
    const policy = limits(platform.activeConfig(profile).retention, historyLimits)
    if (history && action === 'follow') {
      const row = threads.find((item) => item.id === message.id)
      if (row?.owner && message.previous && !history.visibleThread(row, await history.currentAccount()))
        return { ok: false }
      if (!row || !history.follow(row, message, policy, byteSize)) return { ok: false }
      const trimmed = prune([row, ...threads.filter((item) => item !== row)], policy)
      await storage.set({ threads: trimmed })
      return { ok: true, kept: trimmed[0]?.dialog.turns.length || 0 }
    }
    if (action === 'prune') {
      const rows = prune(threads, policy)
      await storage.set({ threads: rows })
      return { ok: true, count: rows.length, bytes: byteSize(rows) }
    }
    if (action === 'load') {
      const account = history && threads.some((r) => r.owner) ? await history.currentAccount() : undefined
      const row = threads.find(
        (x) =>
          (!history || history.visibleThread(x, account)) &&
          x.tabId === tabId &&
          (key ? x.key === key : x.scope === scope),
      )
      return { epoch: historyEpoch, row, ...(vault ? { encrypted: true } : {}) }
    }
    if (epoch !== historyEpoch || typeof key !== 'string' || !Number.isInteger(tabId)) return { ok: false }
    if (action === 'save' || action === 'new') {
      const alive = await chrome.tabs.get(tabId).catch(() => null)
      if (!alive) return { ok: false }
      if (history && action === 'new') return manage()
      const row = {
        tabId,
        key,
        scope,
        agentId: message.agentId,
        dialog: action === 'new' ? { turns: [], sessionId: null } : compact(dialog),
      }
      const sameThread = (item) =>
        item.key === key && (!history || item.owner === (message.meta?.owner || message.owner))
      if (history) {
        const previous = threads.find(sameThread)
        if (
          !previous &&
          message.meta?.owner &&
          message.meta.owner !== (await history.currentAccount())?.owner
        )
          return { ok: false }
        if (previous && message.recordId && previous.id !== message.recordId) return { ok: false }
        if (previous?.viewerTab != null) return { ok: false }
        await history.prepare(row, message, previous)
      }
      const trimmed = prune([row, ...threads.filter((x) => !sameThread(x))], policy)
      await storage.set({ threads: trimmed })
      return { ok: true, kept: trimmed[0]?.dialog.turns.length || 0 }
    }
    return { ok: false }
  }
  const p = pipeline.then(task, task)
  pipeline = p.catch(() => {})
  return p
}
