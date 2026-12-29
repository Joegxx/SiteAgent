import { tr } from './i18n.mjs'
import { checkTemplate, recordTemplate } from './context-schema.mjs'
import { bindContext } from './standard-context.mjs'
import { captureSelection } from './context-engine.mjs'

export function starterTemplates() {
  const output = (from, name, extra = {}) => ({ from, name, format: 'id', required: false, ...extra })
  return [
    { id: 'json', name: tr('JSON 属性'), modes: ['json'], json: 'pre', outputs: [] },
    {
      id: 'table',
      name: tr('表格同行'),
      modes: ['table'],
      table: 'table',
      outputs: [output('column', 'record_id', { column: 'ID' })],
    },
    {
      id: 'labels',
      name: tr('键值属性'),
      modes: ['labels'],
      row: '.property',
      key: '.label',
      value: '.value',
      outputs: [],
    },
    { id: 'text', name: tr('正文段落'), modes: ['text'], paragraph: 'p', excerpt: 120, outputs: [] },
    {
      id: 'record',
      name: tr('同条记录编号'),
      modes: ['text'],
      scope: '.records',
      region: '.record',
      detail: '.body',
      heading: '.number',
      outputs: [output('source', 'record_id', { format: 'digits' })],
    },
    {
      id: 'menu',
      name: tr('动态菜单'),
      modes: ['text'],
      scope: '.panel',
      detail: '.detail',
      menu: {
        root: '.menu',
        items: '.item',
        active: '.active',
        mapping: {},
      },
      outputs: [output('node', 'active_node', { format: 'text' })],
    },
    { id: 'fields', name: tr('仅参数授权'), modes: ['text'], outputs: [] },
  ].map((t) => ({ version: 1, excerpt: 0, ...t }))
}

export function contextEditor({ el, btn, field, check, agents, rule, form, recipients, refresh }) {
  const existing = rule?.context
  const root = el('details', null, 'contextEditor mappings')
  root.open = !!existing
  root.append(el('summary', tr('划词上下文与接收授权')))
  const preset = field(tr('提取模板'), 'select', '', root)
  preset.id = 'contextPreset'
  const presets = starterTemplates()
  preset.add(new Option(tr('仅普通选文与可选段落'), ''))
  for (const item of presets) preset.add(new Option(item.name, item.id))
  preset.add(new Option(tr('自定义 / 导入录制结果'), 'custom'))
  const area = el('section')
  root.append(area)
  const raw = field(tr('模板 JSON（可编辑）'), 'textarea', '', area)
  raw.id = 'contextJSON'
  raw.rows = 9
  raw.spellcheck = false
  const hint = el('p')
  const prefix = check(tr('允许读取子路径（默认仅精确路径）'), !!existing?.prefix, area)
  prefix.id = 'contextPrefix'
  const list = el('div', null, 'recipients')
  const summary = el('p')
  area.append(
    hint,
    btn(tr('校验并刷新字段'), () => draw(true), 'flat'),
    summary,
    list,
  )
  const confirmed = check(tr('已核对域名、路径、提取内容及接收目标'), false, area)
  confirmed.id = 'contextConfirm'
  form.append(root)
  let template,
    pins = []
  const choices = new Map()
  for (const a of agents) {
    const pin = existing?.agents?.find((p) => p.id === a.id)
    choices.set(a.id, { enabled: !!pin || !existing, omit: new Set(pin?.omit || []) })
  }
  function draw(report = false) {
    confirmed.checked = false
    list.replaceChildren()
    hint.textContent = ''
    template = null
    pins = []
    area.hidden = !preset.value
    if (!preset.value) {
      refresh([])
      return
    }
    try {
      const data = JSON.parse(raw.value)
      template = checkTemplate({ id: 'custom', version: 1, ...data })
    } catch (e) {
      hint.textContent = e instanceof SyntaxError ? tr('请填写有效的模板 JSON') : e.message
      if (report) hint.setAttribute('role', 'alert')
      refresh([])
      return
    }
    const scope = recipients()
    summary.textContent = scope.host + ' · ' + [scope.path, ...(scope.additionalPaths || [])].join(' · ')
    for (const id of scope.agents) {
      const a = agents.find((x) => x.id === id)
      const choice = choices.get(id)
      const section = el('section')
      const enabled = check(a.name, choice.enabled, section)
      enabled.onchange = () => {
        choice.enabled = enabled.checked
        draw()
      }
      section.append(
        el('small', a.connection.kind + ' · ' + a.connection.url + ' ' + a.connection.model, 'code'),
      )
      const row = el('div', null, 'switches')
      const fields = []
      for (const p of template.outputs) {
        const active = check(p.name + (p.required ? ' *' : ''), p.required || !choice.omit.has(p.name), row)
        active.disabled = p.required || !choice.enabled
        active.onchange = () => {
          confirmed.checked = false
          if (active.checked) choice.omit.delete(p.name)
          else choice.omit.add(p.name)
        }
        fields.push({ name: p.name, active })
      }
      if (choice.enabled)
        pins.push(() => ({ id, omit: fields.filter((f) => !f.active.checked).map((f) => f.name) }))
      section.append(row)
      list.append(section)
    }
    refresh([
      ...template.outputs.map((p) => p.name),
      ...['field', 'path', 'source', 'kind', 'node', 'group', 'excerpt'].map((k) => 'selection_context.' + k),
    ])
  }
  function load(t) {
    raw.value = t ? JSON.stringify(t, null, 2) : ''
    draw()
  }
  preset.onchange = () =>
    load(
      presets.find((t) => t.id === preset.value) || (preset.value === 'custom' ? existing?.template : null),
    )
  raw.oninput = () => {
    preset.value = 'custom'
    draw()
  }
  prefix.onchange = () => {
    confirmed.checked = false
  }
  function invalidate(event) {
    if (!root.contains(event.target) && event.target.id !== 'initialPrompt') draw()
  }
  form.oninput = form.onchange = invalidate
  if (existing) preset.value = 'custom'
  load(existing?.template)
  return {
    root,
    draw,
    apply(row) {
      if (row.agents.length && !preset.value && row.params?.some((p) => p.fallback)) {
        preset.value = 'fields'
        load(presets.find((t) => t.id === preset.value))
      }
      if (!row.agents.length || !preset.value) return row
      if (!template || !confirmed.checked || !pins.length) {
        root.open = true
        ;(template ? confirmed : raw).focus()
        throw Error(hint.textContent || tr('请先确认提取范围与接收目标'))
      }
      return {
        ...row,
        context: bindContext(
          row,
          agents,
          template,
          prefix.checked,
          pins.map((get) => get()),
        ),
      }
    },
  }
}

// Preview uses user-supplied samples only. Never inject into a business page.
export function simulation({ field, check, el, sample, root, preview }) {
  let last,
    read = () => null
  return function simulate(rule) {
    const t = rule?.context?.template
    const key = JSON.stringify([rule?.id, t])
    if (key === last) return read()
    last = key
    root.replaceChildren()
    read = () => null
    if (!t) return null
    root.append(el('strong', t.name))
    const source = field(
      tr('模拟来源或记录编号'),
      'input',
      recordTemplate(t) ? '00042' : t.source || tr('网页选文'),
      root,
    )
    const path = t.modes.some((m) => ['json', 'labels', 'table'].includes(m))
      ? field(tr('模拟字段路径'), 'input', 'status', root)
      : null
    let captured
    if (t.modes.includes('json')) {
      const json = el('pre', '{"request":{"id":"0042"},"response":{"id":"0042"}}', 'code')
      json.id = 'contextExample'
      root.append(el('p', tr('可在示例中选中相同的值，比较属性路径。')), json)
      json.onmouseup = () => {
        const selected = getSelection().toString().trim()
        if (!selected || !json.contains(getSelection().anchorNode)) return
        const data = captureSelection(
          location.href,
          selected,
          { modes: ['json'], json: 'pre', excerpt: t.excerpt, outputs: [] },
          '',
          true,
        )
        if (!data?.path) return
        captured = data
        path.value = data.path.join('.')
        sample.value = selected
        preview()
      }
      path.oninput = () => {
        captured = null
      }
    }
    const columns = t.outputs
      .filter((p) => p.from === 'column')
      .map((p) => [p.name, field(p.column, 'input', '00042', root)])
    const node = t.menu && field(tr('模拟选中项'), 'input', 'Overview', root)
    const excerpt = t.excerpt && field(tr('模拟来源段落'), 'input', '', root)
    const include = excerpt && check(tr('附带来源段落'), false, root)
    read = () => ({
      selected: sample.value.trim(),
      source: source.value,
      ...(path && path.value
        ? {
            path: path.value.split('.').map((k) => (/^\d+$/.test(k) ? Number(k) : k)),
            kind: captured?.kind || 'value',
          }
        : {}),
      columns: Object.fromEntries(columns.map(([k, i]) => [k, i.value])),
      ...(node?.value ? { menu: { node: node.value, pane: 0, position: 0, code: '' } } : {}),
      ...(include?.checked ? { include: true, excerpt: excerpt.value || captured?.excerpt } : {}),
    })
    return read()
  }
}
