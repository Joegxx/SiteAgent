import { tr, language } from './i18n.mjs'
import { tip } from './editor.mjs'
import { readSources } from './sources.mjs'
import { credentialsKey } from './sync.mjs'
import { hostAccess } from './connections.mjs'
import {
  isDirect,
  authNames,
  checkWeight,
  defaultWeight,
  normalizeAuth,
  normalizeCenter,
  registries,
  registryRequest,
} from './registry.mjs'

const $ = (id) => document.getElementById(id)
function el(tag, text, cls) {
  const node = document.createElement(tag)
  if (text) node.textContent = text
  if (cls) node.className = cls
  return node
}
function button(text, action, cls) {
  const node = el('button', text, cls)
  node.type = 'button'
  node.onclick = async () => {
    node.disabled = true
    try {
      await action()
    } catch (e) {
      tip(e.message)
    } finally {
      node.disabled = false
    }
  }
  return node
}
function field(parent, title, value, type = 'text') {
  const label = el('label', title),
    input = el('input')
  input.type = type
  input.autocomplete = type === 'password' ? 'new-password' : 'off'
  input.spellcheck = false
  input.value = value
  label.append(input)
  parent.append(label)
  return input
}
export function registryUI(change) {
  const form = $('connect'),
    kind = $('centerKind'),
    method = $('readerAuth')
  let editing = null,
    renderId = 0,
    busy = false,
    syncingAll = false
  for (const [key, spec] of Object.entries(registries)) kind.add(new Option(spec.name, key))

  function metadata() {
    const params = Object.fromEntries(
      [...$('registryParams').querySelectorAll('input,select')].map((i) => [i.dataset.key, i.value.trim()]),
    )
    return normalizeCenter({
      name: $('centerName').value.trim(),
      weight: $('centerWeight').valueAsNumber,
      kind: kind.value,
      url: $('center').value.trim(),
      params,
    })
  }
  function preview() {
    const json =
      kind.value === 'siteagent' && $('registryParams').querySelector('[data-key=format]')?.value === 'json'
    $('registryHelp').textContent = json
      ? tr('填写可直接读取 SiteAgent 配置 JSON 的完整地址。')
      : kind.value === 'apollo'
        ? tr('填写服务根地址。Property key 指向包含完整 SiteAgent JSON 的配置项。')
        : tr('填写服务根地址，配置内容须为完整的 SiteAgent JSON。')
    try {
      const request = registryRequest(metadata())
      $('resolvedUrl').textContent = request.method + ' ' + request.url
    } catch {
      $('resolvedUrl').textContent = ''
    }
  }
  function credentials() {
    $('reader').value = ''
    $('readerField').hidden = method.value === 'none'
    $('reader').required = method.value !== 'none'
    $('reader').placeholder = method.value === 'basic' ? 'user:password' : tr('只输入读取凭据')
  }
  function fields() {
    const spec = registries[kind.value]
    $('registryParams').replaceChildren()
    for (const [key, label, fallback, choices] of spec.fields) {
      const initial = editing?.params[key] ?? fallback
      let f
      if (choices) {
        const group = el('label', label)
        f = el('select')
        for (const [id, text] of Object.entries(choices).sort(([a], [b]) => b.localeCompare(a)))
          f.add(new Option(text, id))
        f.value = initial
        group.append(f)
        $('registryParams').append(group)
      } else {
        f = field($('registryParams'), label, initial)
        f.maxLength = 300
      }
      f.dataset.key = key
      f.disabled = !!editing
      f.required = !!fallback
    }
    $('registryParams').hidden = !spec.fields.length
    method.replaceChildren(new Option(tr('无需认证'), 'none'))
    for (const key of new Set(['bearer', 'basic', spec.auth].filter(Boolean)))
      method.add(new Option(authNames[key], key))
    method.value = editing?.authType || 'none'
    credentials()
    preview()
  }
  kind.onchange = fields
  method.onchange = credentials
  form.oninput = preview
  $('addHeader').onclick = () => {
    if ($('headers').childElementCount >= 12) return tip(tr('每个中心最多添加 12 个请求头'))
    const row = el('div', null, 'headerRow')
    const name = field(row, tr('请求头名称'), '')
    name.placeholder = 'X-API-Key'
    name.maxLength = 64
    const value = field(row, tr('请求头值'), '', 'password')
    value.maxLength = 4096
    name.required = value.required = true
    row.append(button(tr('移除'), () => row.remove(), 'danger'))
    $('headers').append(row)
    name.focus()
  }
  function cancel() {
    form.reset()
    $('reader').value = ''
    $('registryError').hidden = true
    $('headers').replaceChildren()
    form.hidden = true
    editing = null
  }
  function start(c) {
    if (busy) return
    cancel()
    editing = c || null
    $('formTitle').textContent = c ? tr('重新认证，请重新填写全部凭据和请求头') : tr('添加配置中心')
    $('centerName').value = c?.name || ''
    $('centerWeight').value = c?.weight ?? defaultWeight
    kind.disabled = $('center').disabled = !!c
    kind.value = c?.kind || 'siteagent'
    $('center').value = c?.url || ''
    fields()
    form.hidden = false
    form.scrollIntoView({ block: 'nearest' })
    $(c ? 'readerAuth' : 'centerName').focus()
  }
  $('addCenter').onclick = () => start()
  $('cancelCenter').onclick = cancel
  form.onsubmit = async (e) => {
    e.preventDefault()
    if (busy) return
    $('registryError').hidden = true
    busy = $('link').disabled = $('cancelCenter').disabled = true
    try {
      const center = metadata(),
        id = editing?.id
      const headers = [...$('headers').children].map((row) => {
        const [key, value] = row.querySelectorAll('input')
        return { name: key.value.trim(), value: value.value }
      })
      const auth = normalizeAuth({ type: method.value, secret: $('reader').value, headers }, center.kind)
      if (!(await chrome.permissions.request(hostAccess(center.url))))
        throw Error(tr('未取得配置中心访问权限。'))
      await change({ kind: 'register', center, auth, id })
      cancel()
      await refresh()
      tip(tr('已连接配置中心，请核对下方 Agent 授权。'))
    } catch (e) {
      $('registryError').textContent = e.message
      $('registryError').hidden = false
    } finally {
      busy = $('link').disabled = $('cancelCenter').disabled = false
    }
  }
  async function sync(id) {
    try {
      await change({ kind: 'sync', id })
      tip(tr('已同步最新配置。'))
    } catch (e) {
      tip(e.message)
    } finally {
      await refresh()
    }
  }
  $('refresh').onclick = async () => {
    syncingAll = $('refresh').disabled = true
    try {
      await sync()
    } finally {
      syncingAll = false
      await refresh()
    }
  }
  function rowOf(c, state) {
    const local = c.id === 'local'
    const row = el('div', null, 'centerRow'),
      info = el('div', null, 'centerInfo')
    row.dataset.id = c.id
    if (!c.enabled) row.classList.add('paused')
    const title = el('div', null, 'sourceTitle')
    title.append(
      el('span', local ? tr('本地') : tr('远程'), local ? 'origin' : 'origin remote'),
      el('strong', c.name),
      el(
        'small',
        !c.snapshot ? (language==='en'?'0 Agents':'0 Agent') : 'v' +
          c.snapshot.revision +
          ' · ' +
          c.snapshot.agents.length +
          (language === 'en' && c.snapshot.agents.length !== 1 ? ' Agents' : ' Agent'),
      ),
    )
    info.append(title)
    if (!local) {
      const path = c.builtIn ? { url: c.url } : registryRequest(c)
      const protocol = c.builtIn
        ? c.protocol
        : isDirect(c)
          ? 'HTTP JSON'
          : c.kind === 'siteagent'
            ? 'SiteAgent'
            : registries[c.kind].name
      const endpoint = el(
        'code',
        protocol + ' · ' + path.url + (c.kind === 'apollo' ? ' · ' + c.params.property : ''),
      )
      endpoint.title = path.url
      info.append(endpoint)
      const status = el('small', null, 'centerStatus')
      const time = state?.lastSuccess ? new Date(state.lastSuccess).toLocaleString(language) : tr('未知')
      status.textContent = !c.enabled
        ? tr('已停用')
        : state?.ok === false
          ? tr(state.message) + tr('。保留上次有效版本。') + ' · ' + time
          : tr('最近同步 ') + time
      if (state?.ok === false && c.enabled) status.classList.add('invalid')
      info.append(status)
    }
    const controls = el('div', null, 'controls')
    const patch = async (patch) => {
      await change({ kind: 'source', id: c.id, patch })
      await refresh()
    }
    const weight = field(controls, tr('权重'), c.weight, 'number')
    Object.assign(weight, { className: 'sourceWeight', min: '0', max: '999', required: true })
    if (local) weight.id = 'localWeight'
    weight.defaultValue = String(c.weight)
    const save = button(
      tr('保存权重'),
      async () => {
        if (weight.reportValidity()) await patch({ weight: checkWeight(weight.valueAsNumber) })
      },
      'saveWeight',
    )
    controls.append(save)
    row.append(info, controls)
    if (!local) {
      const actions = el('div', null, 'controls centerActions')
      const pull = button(tr('立即同步'), () => sync(c.id), 'syncOne')
      pull.disabled = !c.enabled
      actions.append(
        pull,
        ...(c.builtIn ? [] : [button(tr('重新认证'), () => start(c), 'reauth')]),
        button(
          c.enabled ? tr('停用') : tr('启用'),
          async () => {
            await patch({ enabled: !c.enabled })
            if (!c.enabled) await sync(c.id)
          },
          'toggleCenter',
        ),
      )
      if (c.builtIn || (c.kind === 'siteagent' && !isDirect(c))) {
        const visit = el('a', tr('打开配置中心 ↗'))
        Object.assign(visit, { href: c.url, target: '_blank', rel: 'noreferrer noopener' })
        actions.append(visit)
      }
      if (!c.builtIn)
        actions.append(
          button(
            tr('移除'),
            async () => {
              if (!confirm(tr('移除此中心及其缓存和本次会话授权？') + ' ' + c.name)) return
              await patch({ remove: true })
              if (editing?.id === c.id) cancel()
            },
            'danger removeCenter',
          ),
        )
      row.append(actions)
    }
    return row
  }
  async function refresh() {
    const stamp = ++renderId
    const { profile: p, syncStates = {} } = await readSources(['syncStates', 'syncState'])
    if (stamp !== renderId) return
    const protectedCenters = p.centers.filter((c) => c.protected)
    const missing = new Set()
    await Promise.all(
      protectedCenters.map(async (c) => {
        if (!(await chrome.storage.session.getBytesInUse(credentialsKey(c)))) missing.add(c.id)
      }),
    )
    if (stamp !== renderId) return
    const status = (c) => {
      const state = syncStates[c.id]
      return missing.has(c.id) ? { ...state, ok: false, message: tr('本次浏览器会话需要重新认证') } : state
    }
    const rows = [
      rowOf({ id: 'local', name: tr('本机配置'), weight: p.localWeight, snapshot: p.saved===false?null:p.local, enabled: true }),
      ...(p.builtIns || []).map((c) => rowOf(c, c.state)),
      ...p.centers.map((c) => rowOf(c, status(c))),
    ]
    const previous = new Map(
      [...$('centers').children].map((row) => [row.dataset.id, row.querySelector('.sourceWeight')]),
    )
    let focus
    for (const row of rows) {
      const old = previous.get(row.dataset.id),
        next = row.querySelector('.sourceWeight')
      if (old?.defaultValue !== next.defaultValue) continue
      next.value = old.value
      if (old === document.activeElement) focus = next
    }
    $('centers').replaceChildren(...rows)
    focus?.focus({ preventScroll: true })
    $('refresh').disabled = syncingAll || ![...(p.builtIns || []), ...p.centers].some((c) => c.enabled)
  }
  return { refresh, cancel }
}
