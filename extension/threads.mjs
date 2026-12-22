import { readSources } from './sources.mjs'
import { scopeField, defaultRetention, retentionRanges } from './routes.mjs'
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
export function compact(dialog) {
  return {
    ...(dialog.started ? { started: true } : {}),
    sessionId: dialog.sessionId || null,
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
      dialog: {
        ...(entry.dialog.started ? { started: true } : {}),
        sessionId: entry.dialog.sessionId || null,
        turns: [],
      },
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
// Only the service worker writes the archive. Epoch invalidates late replies after a clear.
let pipeline = Promise.resolve()
export function archive(message) {
  const task = async () => {
    const storage = chrome.storage.session
    const { threads = [], historyEpoch = 0 } = await storage.get(['threads', 'historyEpoch'])
    const { action, key, tabId, scope, dialog, epoch } = message
    if (action === 'clear') {
      await storage.set({ threads: [], historyEpoch: historyEpoch + 1 })
      return { ok: true }
    }
    if (action === 'close') {
      if (threads.some((x) => x.tabId === tabId))
        await storage.set({ threads: threads.filter((x) => x.tabId !== tabId) })
      return { ok: true }
    }
    const { profile, historyLimits } = await readSources(['historyLimits'])
    const policy = limits(platform.activeConfig(profile).retention, historyLimits)
    if (action === 'prune') {
      const rows = prune(threads, policy)
      await storage.set({ threads: rows })
      return { ok: true, count: rows.length, bytes: byteSize(rows) }
    }
    if (action === 'load') {
      const row = threads.find((x) => x.tabId === tabId && (key ? x.key === key : x.scope === scope))
      return { epoch: historyEpoch, row }
    }
    if (epoch !== historyEpoch || typeof key !== 'string' || !Number.isInteger(tabId)) return { ok: false }
    if (action === 'save' || action === 'new') {
      const alive = await chrome.tabs.get(tabId).catch(() => null)
      if (!alive) return { ok: false }
      const row = {
        tabId,
        key,
        scope,
        agentId: message.agentId,
        dialog: action === 'new' ? { turns: [], sessionId: null } : compact(dialog),
      }
      const trimmed = prune([row, ...threads.filter((x) => x.key !== row.key)], policy)
      await storage.set({ threads: trimmed })
      return { ok: true, kept: trimmed[0]?.dialog.turns.length || 0 }
    }
    return { ok: false }
  }
  const p = pipeline.then(task, task)
  pipeline = p.catch(() => {})
  return p
}
