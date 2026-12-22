import { tr } from './i18n.mjs'
import { checkCatalog, initialConfig, sameData } from './catalog.mjs'
import { combineSources } from './routes.mjs'
import { hostAccess } from './connections.mjs'
import {
  checkWeight,
  defaultWeight,
  destination,
  fetchCatalog,
  normalizeAuth,
  normalizeCenter,
} from './registry.mjs'

export const intervalMinutes = 60
export const alarm = 'siteagent-config'
const local = () => chrome.storage.local
const session = () => chrome.storage.session
export const credentialsKey = (c) => 'registry:' + c.id + ':' + c.authId

// v0.2 stored one optional subscription behind a mode switch. Inactive
// subscriptions migrate disabled. Never resume downloads for them implicitly.
export function profileView(raw) {
  if (raw?.version === 2) return raw
  const centers = []
  if (raw?.server?.snapshot) {
    const c = normalizeCenter({ url: raw.server.url })
    centers.push({
      ...c,
      id: 'legacy',
      generation: 'legacy',
      authId: 'legacy',
      authType: 'bearer',
      protected: true,
      enabled: raw.mode === 'server',
      snapshot: raw.server.snapshot,
    })
  }
  return {
    version: 2,
    sample: !raw?.local,
    local: raw?.local || initialConfig(),
    localWeight: defaultWeight,
    centers,
  }
}
export function activeConfig(raw, draft) {
  const profile = profileView(raw)
  return combineSources([
    { id: 'local', name: '', weight: profile.localWeight, snapshot: draft || profile.local },
    ...profile.centers.filter((c) => c.enabled),
  ])
}
export function nextSnapshot(previous, incoming) {
  checkCatalog(incoming)
  if (previous && incoming.revision < previous.revision) throw Error(tr('拒绝旧版本，请检查配置中心'))
  if (previous && incoming.revision === previous.revision && !sameData(previous, incoming))
    throw Error(tr('同版本内容冲突，请重新发布'))
  return incoming
}
// Keep the original center API usable by standalone clients.
export function download(url, token = '', transport = fetch) {
  return fetchCatalog({ kind: 'siteagent', url }, token ? { type: 'bearer', secret: token } : {}, transport)
}
let queue = Promise.resolve()
export function serial(fn) {
  const result = queue.then(fn, fn)
  queue = result.catch(() => {})
  return result
}
async function readState() {
  const { profile, syncStates = {}, syncState } = await local().get(['profile', 'syncStates', 'syncState'])
  const view = profileView(profile)
  if (profile && profile.version !== 2) {
    const { reader } = await session().get('reader')
    const center = view.centers[0]
    if (center) {
      if (reader?.url === center.url) {
        center.protected = !!reader.token
        center.authType = center.protected ? 'bearer' : 'none'
        if (center.protected)
          await saveAuth(center, normalizeAuth({ type: 'bearer', secret: reader.token }, center.kind))
      }
      if (syncState) syncStates[center.id] = syncState
    }
    await local().set({ profile: view, syncStates })
    await session().remove('reader')
    await local().remove('syncState')
  }
  return { profile: view, syncStates }
}
async function updateAlarm(profile) {
  if (!profile.centers.some((c) => c.enabled)) return chrome.alarms.clear(alarm)
  if ((await chrome.alarms.get(alarm))?.periodInMinutes !== intervalMinutes)
    await chrome.alarms.create(alarm, { periodInMinutes: intervalMinutes })
}
export function schedule() {
  return serial(async () => updateAlarm((await readState()).profile))
}
export function saveLocal(snapshot) {
  return serial(async () => {
    const { profile } = await readState()
    const next = checkCatalog(snapshot)
    if (next.revision !== profile.local.revision + 1) throw Error(tr('配置已变化，请刷新后编辑'))
    await local().set({ profile: { ...profile, sample: false, local: next } })
    return { ok: true }
  })
}
async function saveAuth(c, auth) {
  await session().set({ [credentialsKey(c)]: { destination: destination(c), auth } })
}
async function readAuth(c) {
  if (!c.protected) return {}
  const key = credentialsKey(c)
  const record = (await session().get(key))[key]
  if (!record || record.destination !== destination(c)) throw Error(tr('本次浏览器会话需要重新认证'))
  return record.auth
}
async function permission(c) {
  if (!(await chrome.permissions.contains(hostAccess(c.url)))) throw Error(tr('尚未授权配置中心'))
}
function findCenter(profile, id) {
  const existing = profile.centers.find((c) => c.id === id)
  if (!existing) throw Error(tr('配置中心已移除'))
  return existing
}
function duplicate(profile, meta, id) {
  if (profile.centers.some((c) => c.id !== id && destination(c) === destination(meta)))
    throw Error(tr('该配置中心已添加，请在列表中管理'))
}
function success() {
  const checked = Date.now()
  return { ok: true, checked, lastSuccess: checked }
}
function failChanged() {
  throw Error(tr('配置已变化，请刷新后编辑'))
}

// Authentication is bound to the complete logical document (including KV
// key or property). Edits to a destination require a new registration.
export async function registerCenter(input, rawAuth = {}, id) {
  const metadata = normalizeCenter(input)
  const auth = normalizeAuth(rawAuth, metadata.kind)
  const { profile: before } = await serial(readState)
  const prior = id ? findCenter(before, id) : null
  if (prior && destination(prior) !== destination(metadata)) failChanged()
  duplicate(before, metadata, id)
  await permission(metadata)
  const snapshot = await fetchCatalog(metadata, auth)
  return serial(async () => {
    const { profile, syncStates } = await readState()
    const existing = id ? findCenter(profile, id) : null
    if (existing?.generation !== prior?.generation) failChanged()
    duplicate(profile, metadata, id)
    nextSnapshot(existing?.snapshot, snapshot)
    if (!existing && profile.centers.length >= 32) throw Error(tr('最多添加 32 个配置中心'))
    const c = {
      ...metadata,
      id: id || 'r_' + crypto.randomUUID(),
      generation: crypto.randomUUID(),
      enabled: existing?.enabled ?? true,
      authId: crypto.randomUUID(),
      authType: auth.type,
      protected: auth.type !== 'none' || auth.headers.length > 0,
      snapshot,
    }
    if (c.protected) await saveAuth(c, auth)
    if (existing) profile.centers[profile.centers.indexOf(existing)] = c
    else profile.centers.push(c)
    syncStates[c.id] = success()
    try {
      await local().set({ profile, syncStates })
    } catch (error) {
      await session().remove(credentialsKey(c))
      throw error
    }
    if (existing) await session().remove(credentialsKey(existing))
    await updateAlarm(profile)
    return { ok: true, id: c.id }
  })
}
export function updateSource(id, patch) {
  return serial(async () => {
    const { profile, syncStates } = await readState()
    if (id === 'local') {
      profile.localWeight = checkWeight(patch.weight)
    } else {
      const c = findCenter(profile, id)
      if (patch.remove === true) {
        profile.centers = profile.centers.filter((x) => x.id !== id)
        delete syncStates[id]
        await local().set({ profile, syncStates })
        const prefix = 'agent:[' + JSON.stringify(id) + ','
        const keys = Object.keys(await session().get(null)).filter((k) => k.startsWith(prefix))
        await session().remove([credentialsKey(c), ...keys])
        await updateAlarm(profile)
        return { ok: true }
      }
      if (Object.hasOwn(patch, 'enabled')) {
        if (typeof patch.enabled !== 'boolean') failChanged()
        c.enabled = patch.enabled
      }
      if (Object.hasOwn(patch, 'weight')) c.weight = checkWeight(patch.weight)
      if (Object.hasOwn(patch, 'name')) c.name = normalizeCenter({ ...c, name: patch.name }).name
      c.generation = crypto.randomUUID()
    }
    await local().set({ profile })
    await updateAlarm(profile)
    return { ok: true }
  })
}

// The worker serializes storage writes, never network reads. A slow or failed
// registry cannot hold up saving a local draft or updating another registry.
const pending = new Map()
function poll(center) {
  const key = center.id + ':' + center.generation
  if (pending.has(key)) return pending.get(key)
  const work = (async () => {
    let incoming, message
    try {
      await permission(center)
      const auth = await readAuth(center)
      incoming = nextSnapshot(center.snapshot, await fetchCatalog(center, auth))
    } catch (e) {
      message =
        e instanceof TypeError
          ? tr('连接失败，请检查网络和地址')
          : e.name === 'TimeoutError'
            ? tr('配置中心请求超时')
            : e.message
    }
    return serial(async () => {
      const { profile, syncStates } = await readState()
      const c = profile.centers.find((c) => c.id === center.id)
      if (
        !c?.enabled ||
        c.generation !== center.generation ||
        c.snapshot.revision !== center.snapshot.revision
      )
        return { id: center.id, skipped: true }
      const state = incoming ? success() : { ...syncStates[c.id], ok: false, checked: Date.now(), message }
      syncStates[c.id] = state
      const patch = { syncStates }
      if (incoming && incoming.revision !== c.snapshot.revision) {
        c.snapshot = incoming
        patch.profile = profile
      }
      await local().set(patch)
      return { id: center.id, ...state }
    })
  })().finally(() => pending.delete(key))
  pending.set(key, work)
  return work
}
export async function synchronize({ force = false, id } = {}) {
  const { profile, syncStates } = await serial(readState)
  if (id && !findCenter(profile, id).enabled) throw Error(tr('配置中心已停用'))
  const due = profile.centers.filter((c) => {
    if (!c.enabled || (id && c.id !== id)) return false
    const elapsed = Date.now() - syncStates[c.id]?.checked
    return force || !(elapsed >= 0 && elapsed < intervalMinutes * 60000)
  })
  const results = await Promise.all(due.map(poll))
  const failed = results.filter((x) => x.ok === false)
  return {
    ok: failed.length === 0,
    count: results.filter((x) => x.ok).length,
    failed: failed.length,
    message:
      failed.length === 1
        ? failed[0].message
        : failed.length
          ? tr('部分配置中心同步失败，请查看各中心状态')
          : '',
    results,
  }
}
