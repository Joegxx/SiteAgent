import { historyPreference, historyUnavailable } from './history-menu.mjs'
import { tr, initPage } from './i18n.mjs'
import { mount, tip } from './editor.mjs'
import { platform } from './platform.mjs'
import { readSources, sourcesChanged } from './sources.mjs'
const { activeConfig } = platform
import { sourceLabel, sameData } from './catalog.mjs'
import { registryUI } from './registry-ui.mjs'
import { protocols, hostAccess, bindingKey, validToken } from './connections.mjs'
import { prefs, sendChord } from './prefs.mjs'
import { showFloating, defaultRetention } from './routes.mjs'
import { limits, byteSize, usesLocalHistory } from './threads.mjs'

const $ = (id) => document.getElementById(id)
const local = chrome.storage.local
const session = chrome.storage.session
const rpc = (message) => chrome.runtime.sendMessage(message)
const buttons = [...document.querySelectorAll('[data-page]')]
let editor,
  settings,
  profile,
  saving = false
await initPage(() => {
  if (!editor?.dirty()) return true
  tip(tr('请先保存或放弃草稿，再切换语言。'))
  return false
}, platform.defaultLanguage)
await platform.setupOptions?.({ tip })
const modifiedEnter = $('shortcut').querySelector('[value="mod"]')
modifiedEnter.textContent = modifiedEnter.textContent.replace('⌘ / Ctrl + Enter', sendChord())
const historySetting =
  platform.localHistory?.optional && historyPreference($('usage'), tip, !!platform.historyStorage)
function navigate() {
  const page = buttons.find((b) => b.dataset.page === location.hash.slice(1))?.dataset.page || 'catalog'
  for (const b of buttons) {
    const active = b.dataset.page === page
    b.setAttribute('aria-current', String(active))
    $(b.dataset.page).hidden = !active
  }
  if (page === 'connections') {
    showBindings()
    centers.refresh()
  } else if (!$('connect').hidden) centers.cancel()
}
for (const b of buttons)
  b.onclick = () => {
    location.hash = b.dataset.page
  }
window.addEventListener('hashchange', navigate)
window.addEventListener('beforeunload', (e) => {
  if (editor?.dirty()) {
    e.preventDefault()
    e.returnValue = true
  }
})

async function change(message) {
  const result = await rpc(message)
  if (!result?.ok) throw Error(result?.message || tr('操作未完成，请重试。'))
}
const centers = registryUI(change)
async function showProfile() {
  profile = (await readSources()).profile
  editor = mount(profile.local, {
    mode: 'local',
    combine: (draft) => activeConfig(profile, draft),
    async apply(snapshot) {
      saving = true
      try {
        await change({ kind: 'local', snapshot })
        profile = (await readSources()).profile
        await Promise.all([showBindings(), updateSites(), limitsUI(), centers.refresh()])
      } finally {
        saving = false
      }
    },
  })
  await Promise.all([centers.refresh(), showBindings(), limitsUI(), updateSites()])
}
function element(tag, text) {
  const node = document.createElement(tag)
  node.textContent = text
  return node
}
async function authorize(agent, token, beforeBind) {
  const c = agent.connection
  if (c.auth !== 'none' && !validToken(token)) throw Error(tr('请填写不含空格的个人访问密钥。'))
  if (!(await chrome.permissions.request(hostAccess(c.url)))) throw Error(tr('未取得接口权限。'))
  const consent = await beforeBind?.()
  const key = bindingKey(agent.source || 'local', agent)
  await session.set({ [key]: { token, nonce: crypto.randomUUID(), ...(consent ? { consent } : {}) } })
  await showBindings()
}
async function showBindings() {
  const agents = activeConfig(profile).agents
  const saved = await session.get(agents.map((a) => bindingKey(a.source, a)))
  const entries = []
  for (const a of agents) {
    const source = a.source,
      c = a.connection,
      key = bindingKey(source, a)
    const item = element('div', '')
    item.className = 'binding'
    item.dataset.agentId = a.id
    item.dataset.source = source
    const label = element('span', sourceLabel(a))
    label.className = source === 'local' ? 'origin' : 'origin remote'
    item.append(label, element('span', ' · ' + a.id), element('br', ''))
    item.append(
      element(
        'strong',
        a.name + ' · ' + (c.label || protocols[c.kind].name) + (c.model ? ' · ' + c.model : ''),
      ),
      element('code', c.url),
    )
    const managed = platform.managedBinding?.(a)
    if (managed) {
      item.append(element('small', managed))
      entries.push(item)
      continue
    }
    const controls = element('div', '')
    controls.className = 'actions'
    const secret = c.auth !== 'none'
    const status = saved[key]
      ? tr('本次会话已授权')
      : secret
        ? tr('需要个人密钥')
        : source === 'local'
          ? tr('无需密钥，发送时按需授权站点')
          : tr('请先授权此调用地址')
    item.append(element('small', status))
    const input = element('input', '')
    const dialog = platform.bindingDialog?.(a, authorize)
    if (secret && !dialog) {
      input.type = 'password'
      input.autocomplete = 'off'
      input.placeholder = (c.auth === 'bearer' ? 'Bearer Token' : 'x-api-key') + tr(' · 只输入密钥值')
      input.setAttribute('aria-label', a.name + tr(' 访问密钥'))
      controls.append(input)
    }
    const bind = element('button', saved[key] ? tr('更新授权') : tr('授权访问'))
    bind.className = 'dark'
    bind.onclick =
      dialog ||
      (async () => {
        try {
          await authorize(a, input.value)
          input.value = ''
          tip(tr('已授权，仅本次浏览器会话有效。'))
        } catch (e) {
          tip(e.message)
        }
      })
    controls.append(bind)
    if (saved[key]) {
      const erase = element('button', tr('移除授权'))
      erase.onclick = async () => {
        await session.remove(key)
        await showBindings()
        tip(tr('已移除本次会话授权。'))
      }
      controls.append(erase)
    }
    item.append(controls)
    entries.push(item)
  }
  $('bindings').replaceChildren(...entries)
}
const fields = ['size', 'theme', 'shortcut']
function renderSettings(raw) {
  settings = prefs(raw)
  for (const k of fields) $(k).value = settings[k]
  $('enableFloat').checked = settings.floating
}
for (const key of [...fields, 'enableFloat'])
  $(key).onchange = async () => {
    const patch =
      key === 'enableFloat'
        ? { floating: $('enableFloat').checked }
        : { [key]: key === 'size' ? Number($(key).value) : $(key).value }
    await local.set({
      preferences: { ...(await local.get('preferences')).preferences, ...settings, ...patch },
    })
    tip(tr('偏好已保存'))
  }
async function updateSites() {
  const [{ origins }, { floatPrefs = {}, profile }] = await Promise.all([
    chrome.permissions.getAll(),
    readSources(['floatPrefs']),
  ])
  const config = activeConfig(profile)
  const list = $('permissions')
  list.replaceChildren()
  for (const pattern of origins || []) {
    if (!/^https?:\/\/[a-z0-9.-]+\/\*$/.test(pattern)) continue
    const { origin, hostname } = new URL(pattern)
    if (platform.excludeSite?.(origin)) continue
    const explicit = config.rules.some(
      (r) =>
        showFloating(r) &&
        (r.host === hostname || (r.host.startsWith('*.') && hostname.endsWith(r.host.slice(1)))),
    )
    if (!explicit && !Object.hasOwn(floatPrefs, origin)) continue
    const l = document.createElement('label'),
      c = document.createElement('input')
    c.type = 'checkbox'
    c.checked = floatPrefs[origin] ?? explicit
    c.disabled = !settings.floating
    c.onchange = async () => {
      const { floatPrefs = {} } = await local.get('floatPrefs')
      await local.set({ floatPrefs: { ...floatPrefs, [origin]: c.checked } })
      tip(tr('站点偏好已保存'))
    }
    l.append(origin, c)
    list.append(l)
  }
  if (!list.children.length) list.textContent = tr('暂未启用站点')
}
$('addSite').onsubmit = async (e) => {
  e.preventDefault()
  try {
    const value = $('origin').value.trim()
    const u = new URL(value.includes('://') ? value : 'https://' + value)
    if (
      !['https:', 'http:'].includes(u.protocol) ||
      u.username ||
      u.password ||
      u.port ||
      platform.excludeSite?.(u.origin) ||
      !/^[a-z0-9.-]+$/.test(u.hostname)
    )
      throw Error()
    if (!(await chrome.permissions.request({ origins: [u.origin + '/*'] })))
      return tip(tr('未取得此站点访问权限。'))
    const { floatPrefs = {} } = await local.get('floatPrefs')
    await local.set({ floatPrefs: { ...floatPrefs, [u.origin]: true } })
    $('origin').value = ''
    tip(settings.floating ? tr('已授权，禁用规则仍会生效。') : tr('已授权。启用上方划词开关后生效。'))
  } catch {
    tip(tr('请填写有效的网站地址，并核对浏览器权限。'))
  }
}
const capKeys = ['chats', 'turns', 'kb']
let usageRevision = 0
async function usage() {
  const stamp = ++usageRevision
  const keep = await usesLocalHistory()
  if (stamp !== usageRevision) return
  if (historySetting) historySetting(keep)
  const { threads = [], historyLocked } = await (keep ? platform.historyStorage || local : session).get(
    'threads',
  )
  if (stamp !== usageRevision) return
  if (historyLocked) {
    $('usage').textContent = historyUnavailable()
    return
  }
  $('usage').textContent =
    tr('当前 ') +
    threads.length +
    tr(' 个对话，共 ') +
    threads.reduce((n, t) => n + t.dialog.turns.length, 0) +
    tr(' 轮，约 ') +
    Math.ceil((threads.length ? byteSize(threads) : 0) / 1024) +
    ' KB'
}
async function limitsUI() {
  const { profile, historyLimits } = await readSources(['historyLimits'])
  const cap = activeConfig(profile).retention || defaultRetention
  const actual = limits(cap, historyLimits)
  $('cap').textContent =
    tr('配置上限为 ') +
    cap.chats +
    tr(' 个对话，每个 ') +
    cap.turns +
    tr(' 轮，合计 ') +
    cap.kb +
    tr(' KB。可自定义更低的上限。')
  for (const key of capKeys) {
    $(key).max = cap[key]
    $(key).value = actual[key]
  }
  await usage()
}
async function applyLimits(values) {
  if (values) await local.set({ historyLimits: values })
  else await local.remove('historyLimits')
  const result = await chrome.runtime.sendMessage({ kind: 'history', action: 'prune' })
  await limitsUI()
  tip(result?.ok ? tr('已保存，历史记录已按当前上限清理。') : tr('暂时无法清理，请重试。'))
}
$('saveLimits').onclick = () => {
  const values = {}
  for (const key of capKeys) {
    const field = $(key)
    field.required = true
    if (!field.reportValidity()) {
      tip(field.validationMessage)
      return
    }
    values[key] = field.valueAsNumber
  }
  applyLimits(values).catch(() => tip(tr('操作未完成，请重试。')))
}
$('defaultLimits').onclick = () => applyLimits(null)
const clear = () => chrome.runtime.sendMessage({ kind: 'history', action: 'clear' })
$('clear').onclick = async () => {
  const history = (await usesLocalHistory()) ? platform.localHistory : null
  if (!confirm(history?.clearPrompt || tr('清除所有标签页中的专家对话和临时引用？'))) return
  tip((await clear())?.ok ? history?.cleared || tr('已清除本机临时对话。') : tr('未能清除对话，请重试。'))
}

renderSettings((await local.get('preferences')).preferences)
await showProfile()
$('workspace').hidden = false
$('pages').hidden = false
navigate()
platform.setupCatalog?.({
  tip,
  authorize,
  profile: () => (editor.dirty() || $('modal').open ? null : profile),
  save: (snapshot) => change({ kind: 'local', snapshot }),
})
async function openRecording() {
  if (!platform.recordToEditor || $('modal').open || document.hidden) return
  const { recordedTemplate } = await session.get('recordedTemplate')
  if (!recordedTemplate || $('modal').open) return
  await session.remove('recordedTemplate')
  location.hash = 'catalog'
  editor.recorded(recordedTemplate)
}
document.addEventListener('visibilitychange', openRecording)
$('modal').addEventListener('close', openRecording)
await openRecording()
chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area === 'session' && changes.recordedTemplate?.newValue) openRecording()
  if (changes.threads || (area === 'local' && changes.keepHistory)) usage()
  if (area !== 'local') return
  if (changes.preferences) renderSettings(changes.preferences.newValue)
  if (changes.preferences || changes.floatPrefs) updateSites()
  if (sourcesChanged(changes) && !saving) {
    const next = (await readSources()).profile
    const localChanged = !sameData(next.local, profile.local)
    profile = next
    if (localChanged && !editor.dirty() && !$('modal').open) showProfile()
    else {
      if (localChanged) tip(tr('其他页面已修改了配置，请导出当前草稿，再刷新页面。'))
      editor.refresh()
      showBindings()
      updateSites()
      limitsUI()
      centers.refresh()
    }
  }
  if (changes.historyLimits) limitsUI()
  if (changes.syncStates || platform.statusChanged?.(changes)) centers.refresh()
})
chrome.permissions.onRemoved.addListener(updateSites)
rpc({ kind: 'seen' }).catch(() => {})
