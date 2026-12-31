import { contextEditor, simulation } from './context-editor.mjs'
import { tr } from './i18n.mjs'
import { taskModeControl, taskPreview } from './task-mode.mjs'
import { pickForRule } from './dom.mjs'
import { elementPolicy } from './agent-schema.mjs'
import { templates, importRule, exportRule } from './templates.mjs'
import { protocols, endpoint } from './connections.mjs'
import {
  sourceKind,
  pathsForRule,
  safeSelector,
  showFloating,
  resolve,
  pageParams,
  buildInput,
  taskModeLabel,
  checkRetention,
  defaultRetention,
  retentionRanges,
} from './routes.mjs'
import { choiceLabel, sourceLabel, checkCatalog, maxBytes, sameData } from './catalog.mjs'
const $ = (id) => document.getElementById(id)
const description = (a) =>
  (a.connection.label || protocols[a.connection.kind].name) + ' · ' + a.connection.url
let timer
function el(tag, content, cls) {
  const node = document.createElement(tag)
  if (content != null) node.textContent = content
  if (cls) node.className = cls
  return node
}
function btn(text, fn, cls) {
  const b = el('button', text, cls)
  b.type = 'button'
  b.onclick = fn
  return b
}
export function tip(text) {
  clearTimeout(timer)
  $('toast').textContent = text
  $('toast').hidden = false
  timer = setTimeout(() => ($('toast').hidden = true), 4000)
}
export function mount(initial, { mode, apply, combine }) {
  const center = mode === 'center'
  let display
  let live = checkCatalog(initial),
    config = structuredClone(live),
    view = 'agents',
    selectedId = '',
    save
  const agent = (id) => display.agents.find((a) => a.id === id)
  const previewTask = taskPreview($('followup'))
  const dirty = () => config.revision !== live.revision
  const action = center ? tr('核对并发布') : tr('保存到本机')
  $('publishDraft').textContent = action
  $('lead').textContent = center
    ? tr('编辑团队规则与 Agent，发布后插件会定时同步。')
    : tr('本地配置与已启用的配置中心同时生效。远程项只读，可在「连接与凭据」中管理来源和授权。')
  const defaultHint = center
    ? tr('草稿仅保留在当前页面，点击「') + action + tr('」后生效。')
    : tr('保存、导入和导出仅作用于本地配置。')
  $('linkStatus').textContent = defaultHint
  if (!center) $('export').textContent = tr('导出本地配置')
  $('localOnly').onchange = () => {
    selectedId = ''
    render()
  }
  function pill(a) {
    if (!a) return el('span', tr('禁止调用'), 'pill t4')
    return el('span', a.name, 'pill t' + (Object.keys(protocols).indexOf(a.connection.kind) % 4))
  }
  function urlFor(r) {
    const u = new URL(
      'https://' + (r.host === '*' ? 'other.example.org' : r.host.replace('*.', 'demo.')) + r.path,
    )
    if (!r.params?.length && !r.context) return u.href + (r.path === '/' ? 'demo' : '/42')
    if (r.when) u.searchParams.set(r.when.source, r.when.equals)
    ;(r.params || [])
      .filter((p) => sourceKind(p) === 'url')
      .forEach((p, i) =>
        u.searchParams.set(
          p.source,
          p.format === 'digits'
            ? ['100000000001', '3000000000000000001', '1700000000000'][i] || String(i + 1)
            : 'DEMO_' + (i + 1),
        ),
      )
    return u.href
  }
  function ruleTitle(r) {
    return display.sourceCount ? r.title + ' · ' + (r.sourceName || tr('本地')) : r.title
  }
  function sample(r, scroll = true) {
    $('url').value = urlFor(r)
    $('sample').value = tr('请概括这段网页资料的要点。')
    selectedId = r.agents[0] || ''
    $('testQuestion').value = ''
    $('simulated').replaceChildren()
    preview()
    if (scroll && innerWidth <= 805) document.querySelector('aside').scrollIntoView({ behavior: 'smooth' })
  }
  function render() {
    const merged = combine?.(config)
    const count = merged?.sourceCount || 0
    $('catalogScope').hidden = center || !count
    if (!count) $('localOnly').checked = false
    display = merged && !$('localOnly').checked ? merged : config
    $('modeName').textContent = center ? tr('配置中心') : count ? tr('本地') + ' + ' + count : tr('本地')
    $('sourceSummary').textContent =
      tr('启用的远程中心') + ' ' + count + ' · ' + tr('重复 ID') + ' ' + (merged?.duplicateCount || 0)

    $('syncInfo').textContent =
      (dirty() ? tr('草稿 ') : center ? tr('已发布 ') : tr('当前 ')) + 'v' + config.revision
    $('publishDraft').disabled = $('restore').disabled = !dirty()
    if (!dirty()) $('linkStatus').textContent = defaultHint
    const rules = view === 'rules'
    $('rules').classList.toggle('active', rules)
    $('agents').classList.toggle('active', !rules)
    const retention = config.retention || defaultRetention
    $('retention').textContent =
      tr('历史保留 · ') +
      retention.chats +
      tr(' 个对话 / ') +
      retention.turns +
      tr(' 轮 / ') +
      retention.kb +
      ' KB'
    $('nr').textContent = display.rules.length
    $('na').textContent = display.agents.length
    $('add').textContent = rules ? tr('＋ 新建规则') : tr('＋ 添加 Agent')
    const legend = el('div', null, 'item legend')
    for (const key of rules ? [tr('页面范围'), tr('默认 Agent')] : [tr('名称与目标'), tr('任务说明')])
      legend.append(el('div', key))
    legend.append(el('div', tr('操作')))
    $('list').replaceChildren(legend)
    for (const v of display[view]) {
      const row = el('div', null, 'item' + (v.enabled === false ? ' off' : '')),
        left = el('div'),
        right = el('div')
      const remote = v.source && v.source !== 'local'
      row.dataset.source = v.source || 'local'
      row.dataset.itemId = v.id
      if (rules) {
        row.dataset.rid = v.id
        left.append(
          btn(v.title, () => sample(v), 'key'),
          el('div', v.host + (v.path === '/' ? '' : v.path), 'sub code'),
        )
        if (v.when)
          left.append(el('div', tr('先校验 ') + v.when.source + ' = ' + v.when.equals, 'sub paramsHint'))
        if (v.params?.length)
          left.append(
            el(
              'div',
              v.params.length + tr(' 个参数 · ') + v.params.filter((p) => p.required).length + tr(' 个必填'),
              'sub paramsHint',
            ),
          )
        for (const path of v.additionalPaths || []) {
          const link = btn(path, () => sample({ ...v, path }), 'flat')
          link.classList.add('pathPreview')
          left.append(link)
        }
        if (v.context) left.append(el('div', v.context.template.name, 'sub paramsHint'))
        if (v.initialPrompt) left.append(el('div', tr('首轮提示词'), 'sub paramsHint'))
        right.append(
          v.shadowed ? el('span', tr('已被同 ID 覆盖'), 'pill t4') : pill(agent(v.agents[0])),
          el(
            'div',
            v.enabled
              ? v.agents.length > 1
                ? tr('另有 ') + (v.agents.length - 1) + tr(' 位可选')
                : v.agents.length
                  ? tr('仅此专家')
                  : tr('优先级 ') + v.priority
              : tr('已停用'),
            'sub',
          ),
        )
      } else {
        left.append(
          pill(v),
          el(
            'div',
            (v.connection.label || protocols[v.connection.kind].name) +
              (v.connection.model ? ' · ' + v.connection.model : ''),
            'sub',
          ),
          el('div', v.connection.url, 'sub code'),
        )
        right.append(
          el('div', v.ui?.summary || v.task, 'sub'),
          el(
            'div',
            (v.ui?.multiTurn === false ? tr('单轮对话') : tr('多轮对话')) +
              ' · ' +
              tr('任务说明') +
              ' ' +
              taskModeLabel(v) +
              ' · ' +
              (v.ui?.questions?.length || 0) +
              tr(' 个快捷问题'),
            'sub paramsHint',
          ),
        )
      }
      if (rules && showFloating(v)) right.append(el('div', tr('已开启划词'), 'sub floating'))
      if (!center) {
        const tag = el('span', sourceLabel(v), remote ? 'origin remote' : 'origin')
        tag.title = sourceLabel(v)
        left.append(tag)
      }
      if (!rules) left.append(el('span', 'ID · ' + v.id, 'sub agentId'))
      const edit = remote
        ? btn(
            tr('查看'),
            () => {
              modal(v.title || v.name, tr('关闭'), () => $('modal').close())
              const { sourceWeight } = v
              const item = rules ? { ...v.originalRule } : { ...v }
              delete item.source
              delete item.sourceName
              delete item.sourceWeight
              $('fields').append(
                el('p', sourceLabel(v) + ' · ' + tr('只读') + ' · ' + tr('权重') + ' ' + sourceWeight),
                el('pre', JSON.stringify(item, null, 2), 'code'),
              )
            },
            'viewRemote',
          )
        : btn(tr('编辑'), () => openEdit(config[view].find((x) => x.id === v.id)), 'edit')
      edit.setAttribute('aria-label', (remote ? tr('查看') : tr('编辑')) + ' ' + (v.title || v.name))
      row.append(left, right, edit)
      $('list').append(row)
    }
    $('hints').replaceChildren(
      el('strong', rules ? tr('如何决定默认 Agent') : tr('如何添加调用目标')),
      document.createTextNode(
        count && !$('localOnly').checked
          ? rules
            ? tr('禁用规则优先。未匹配到指定网站时才使用 *。切换 Agent 时使用该来源的参数和提示词。')
            : tr(
                '同 ID 只保留权重最高的 Agent。同权重本地优先，远程按添加顺序。切换到本地视图可编辑被覆盖的记录。',
              )
          : rules
            ? tr(
                '禁止调用的规则先执行。其他规则依次比较域名精确度、域名长度、路径长度和优先级。仍相同时采用列表中靠前的规则。插件还会按站点权限筛选这些目标。',
              )
            : tr(
                '使用完整调用地址。模型服务需填写模型名称，其他 Agent 按各自协议调用。配置中不保存访问密钥。',
              ),
      ),
    )
    $('quick').replaceChildren()
    for (const r of display.rules.filter((x) => x.enabled && !x.shadowed).slice(0, 5)) {
      const b = btn(ruleTitle(r), () => sample(r))
      b.dataset.rid = r.id
      $('quick').append(b)
    }
    preview()
  }
  document.getElementById('contextSimulation')?.remove()
  const contextRoot = el('div')
  contextRoot.id = 'contextSimulation'
  $('simulated').after(contextRoot)
  const simulateContext = simulation({
    field,
    check: (...args) => check(...args),
    el,
    sample: $('sample'),
    root: contextRoot,
    preview,
  })
  function simulate(rule) {
    simulateContext(rule)
    const root = $('simulated')
    const fields = rule?.agents.length ? rule.params?.filter((p) => p.kind === 'dom') || [] : []
    const key = JSON.stringify([rule?.id, fields])
    if (root.dataset.key !== key || root.childElementCount !== fields.length) {
      root.replaceChildren()
      root.dataset.key = key
      for (const p of fields) {
        const input = field(
          tr('模拟页面元素 · ') + p.name,
          'input',
          elementPolicy?.sample(rule, p) ?? (p.format === 'digits' ? '00123' : 'DEMO'),
          root,
        )
        input.oninput = preview
        input.placeholder = p.fallback ? tr('留空模拟元素不存在') : p.source
      }
    }
    const inputs = root.querySelectorAll('input')
    const dom = Object.fromEntries(fields.map((p, i) => [p.name, inputs[i].value.trim() || []]))
    return pageParams(rule, $('url').value, { dom, selection: $('sample').value.trim() })
  }
  $('sample').oninput = preview
  function preview() {
    let r, error
    try {
      r = resolve(display, $('url').value, selectedId)
    } catch {
      error = tr('请输入完整的 HTTP(S) 测试网址。')
    }
    document
      .querySelectorAll('[data-rid]')
      .forEach((n) => n.classList.toggle(n.matches('button') ? 'on' : 'hit', n.dataset.rid === r?.rule?.id))
    const route = $('route')
    route.replaceChildren()
    $('try').hidden = !r?.choices.length
    if (!r?.choices.length) $('simulated').replaceChildren()
    $('inspect').disabled = false
    if (!r?.rule) {
      route.append(el('p', error || tr('无匹配规则，扩展将停用调用。')))
      return
    }
    const top = el('div', null, 'split')
    top.append(
      el('div', ruleTitle(r.rule), 'name'),
      el(
        'span',
        r.choices.length ? tr('命中规则') : r.rule.shadowed ? tr('已被同 ID 覆盖') : tr('禁止调用'),
        r.choices.length ? 'pill t3' : 'pill t4',
      ),
    )
    route.append(top)
    if (!r.choices.length) {
      route.append(el('p', tr('不提交选文，也不回退到通用 Agent。')))
      return
    }
    const { values, issues } = simulate(r.rule)
    if (r.rule.params?.length) {
      const box = el('div', null, 'parsed')
      if (r.rule.when)
        box.append(el('div', tr('仅校验 ') + r.rule.when.source + ' = ' + r.rule.when.equals, 'sub'))
      box.append(el('strong', tr('每轮发送的页面参数')))
      for (const p of r.rule.params) {
        const line = el('div', null, 'split')
        line.append(
          el('span', p.name + (r.rule.sessionKeys?.includes(p.name) ? tr(' · 会话') : ' ')),
          el('code', values[p.name] ?? (p.required ? tr('必填') : tr('未提供'))),
        )
        box.append(line)
      }
      route.append(box)
      if (issues.length) {
        route.append(el('p', issues.join('、') + tr('，已阻止发送。'), 'invalid'))
        $('inspect').disabled = true
      }
    }
    const select = el('select')
    select.id = 'testAgent'
    select.setAttribute('aria-label', tr('预演 Agent'))
    r.choices.forEach((a, i) => select.add(new Option(choiceLabel(a) + (i ? '' : tr('  ·  默认')), a.id)))
    const info = el('div', null, 'mini')
    select.onchange = () => {
      selectedId = select.value
      preview()
    }
    if (r.choices.some((a) => a.id === selectedId)) select.value = selectedId
    selectedId = select.value
    const active = agent(selectedId)
    info.textContent = description(active) + ' · ' + tr('任务说明') + ' ' + taskModeLabel(active)
    previewTask(active)
    route.append(select, info)
    if (r.hits.length > 1)
      route.append(
        el(
          'div',
          tr('同时匹配 · ') +
            r.hits
              .filter((hit) => hit.id !== r.rule.id)
              .map(ruleTitle)
              .join(' · '),
          'more',
        ),
      )
  }
  $('url').oninput = () => {
    selectedId = ''
    preview()
  }
  $('rules').onclick = () => {
    view = 'rules'
    render()
  }
  $('agents').onclick = () => {
    view = 'agents'
    render()
  }
  function modal(title, action, submit) {
    $('title').textContent = title
    $('error').textContent = ''
    $('save').textContent = action
    $('remove').hidden = true
    $('cancel').textContent = action === tr('关闭') ? tr('返回') : tr('取消')
    $('cancel').hidden = action === tr('关闭')
    $('fields').oninput = $('fields').onchange = null
    $('fields').replaceChildren()
    save = submit
    if (!$('modal').open) $('modal').showModal()
    $('modal').scrollTop = 0
  }
  function field(title, tag, value, parent = $('fields'), type = 'text') {
    const l = el('label', title),
      i = el(tag)
    if (tag === 'input') i.type = type
    i.value = value
    l.append(i)
    parent.append(l)
    return i
  }
  const check = (title, on, parent = $('fields')) => {
    const l = el('label', null, 'check'),
      i = el('input')
    i.type = 'checkbox'
    i.checked = on
    l.append(i, document.createTextNode(title))
    parent.append(l)
    return i
  }
  function group() {
    const n = el('div', null, 'group')
    $('fields').append(n)
    return n
  }
  function commit(rows, renamed) {
    const next = { ...config, [view]: rows, revision: live.revision + 1 }
    if (renamed)
      next.rules = config.rules.map((r) => ({
        ...r,
        agents: r.agents.map((key) => (key === renamed.from ? renamed.to : key)),
      }))
    checkCatalog(next)
    config = next
    render()
    $('modal').close()
    tip(tr('草稿已更新。点击「') + action + tr('」生效。'))
  }
  function download(data, name) {
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }))
    const a = el('a')
    a.href = url
    a.download = name + '.json'
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  $('templates').onclick = () => {
    modal(tr('站点模板'), tr('关闭'), () => $('modal').close())
    const choose = (item) => {
      view = 'rules'
      render()
      openEdit(null, structuredClone(item))
    }
    const list = el('div', null, 'templateList')
    for (const item of templates(config.agents[0].id)) {
      const card = btn('', () => choose(item), 'template')
      card.append(
        el('strong', item.title),
        el('small', item.params.map((p) => p.name).join(' · ')),
        el('span', item.initialPrompt),
      )
      list.append(card)
    }
    const file = el('input')
    file.type = 'file'
    file.accept = '.json,application/json'
    file.hidden = true
    file.onchange = async () => {
      try {
        if (!file.files[0]) return
        if (file.files[0].size > maxBytes) throw Error(tr('配置文件过大'))
        choose(importRule(JSON.parse(await file.files[0].text()), config.agents[0]))
      } catch (e) {
        $('error').textContent = e instanceof SyntaxError ? tr('无法解读配置文件') : e.message
      } finally {
        file.value = ''
      }
    }
    $('fields').append(
      el('p', tr('选择模板后，请修改示例域名、字段与默认 Agent。保存会新增规则，原有规则保持不变。')),
      list,
      btn(tr('导入单站点模板'), () => file.click()),
      file,
    )
    const existing = field(tr('复用已有规则'), 'select', '')
    config.rules.forEach((r) => existing.add(new Option(r.title + ' · ' + r.host + r.path, r.id)))
    const selected = () => config.rules.find((r) => r.id === existing.value)
    const tools = el('div', null, 'actions')
    tools.append(
      btn(tr('复制为新规则'), () => choose(selected())),
      btn(tr('导出单站点模板'), () => download(exportRule(selected()), 'siteagent-' + selected().id)),
    )
    $('fields').append(tools, el('p', tr('模板包含站点、固定值和提示词，不含接口和凭据。分享前请核对内容。')))
  }
  function openEdit(existing, template) {
    const v = existing || template
    const rules = view === 'rules',
      id =
        existing?.id ||
        'id_' + Array.from(crypto.getRandomValues(new Uint32Array(2)), (x) => x.toString(36)).join('')
    let collect
    modal((existing ? tr('编辑') : tr('新建')) + (rules ? tr('规则') : ' Agent'), tr('保存'), () => {
      const row = collect()
      const rows = existing ? config[view].map((x) => (x.id === id ? row : x)) : [...config[view], row]
      commit(rows, !rules && existing && row.id !== id ? { from: id, to: row.id } : null)
    })
    if (existing) {
      $('remove').hidden = false
      $('remove').textContent = tr('删除')
      $('remove').onclick = () => {
        if (!rules && config.rules.some((x) => x.agents.includes(id))) {
          $('error').textContent = tr('请先从所有规则中移除此 Agent。')
          return
        }
        if ($('remove').textContent === tr('删除')) {
          $('remove').textContent = tr('确认删除')
          return
        }
        try {
          commit(config[view].filter((x) => x.id !== id))
        } catch (e) {
          $('error').textContent = e.message
        }
      }
    }
    if (rules) {
      const top = group(),
        name = field(tr('规则名称'), 'input', v?.title || '', top)
      name.maxLength = 40
      name.required = true
      const host = field(tr('域名'), 'input', v?.host || '', top)
      host.placeholder = tr('data.example.com 或 *.example.com')
      host.required = true
      host.id = 'ruleHost'
      if (template) {
        host.focus()
        host.select()
      }
      $('fields').append(el('p', tr('* 匹配全部普通网页。*.example.com 只匹配子域名。')))
      const g = group(),
        path = field(tr('路径前缀'), 'input', v?.path || '/', g),
        prio = field(tr('优先级'), 'input', v?.priority ?? 50, g, 'number')
      g.classList.add('scope')
      path.required = true
      let context
      const extra = el('section', null, 'extraPaths')
      const more = el('div')
      const isolated = check(tr('不同路径前缀独立保存会话'), !!v?.isolatePaths, extra)
      const paths = () => [...more.querySelectorAll('input')].map((input) => input.value.trim())
      function addPath(value) {
        const line = el('div', null, 'split')
        const input = field(tr('附加路径前缀'), 'input', value, line)
        input.required = true
        input.maxLength = 200
        line.append(
          btn(
            tr('移除'),
            () => {
              line.remove()
              context?.draw()
              isolated.parentElement.hidden = !paths().length
            },
            'danger',
          ),
        )
        more.append(line)
        context?.draw()
        isolated.parentElement.hidden = false
        return input
      }
      isolated.parentElement.hidden = true
      for (const p of v?.additionalPaths || []) addPath(p)
      const plus = btn(tr('＋ 添加路径前缀'), () => addPath('').focus(), 'flat')
      plus.id = 'addPath'
      extra.prepend(more, plus)
      $('fields').append(extra)
      prio.min = 0
      prio.max = 999
      const switches = el('div', null, 'switches')
      $('fields').append(switches)
      const enabled = check(tr('启用规则'), v?.enabled ?? true, switches),
        deny = check(tr('禁止调用所有 Agent'), v?.agents.length === 0, switches)
      const floating = check(tr('显示划词图标'), v?.floating ?? v?.host !== '*', switches)
      floating.id = 'floating'
      $('fields').append(el('p', tr('划词图标仅在已授权的站点生效。侧栏仅显示下方选中且可用的专家。')))
      const first = field(tr('默认 Agent'), 'select', '')
      config.agents.forEach((a) => first.add(new Option(a.name, a.id)))
      first.value = v?.agents[0] || config.agents[0].id
      const note = el('p', tr('允许切换的其他专家')),
        box = el('div', null, 'options')
      const checks = config.agents.map((a) => check(a.name, v?.agents.includes(a.id) ?? false, box))
      $('fields').append(note, box)
      const mappings = el('section', null, 'mappings'),
        head = el('div', null, 'split')
      const rows = el('div'),
        entries = []
      const promptBox = el('section', null, 'promptBox')
      const initial = field(tr('首轮提示词（可选）'), 'textarea', v?.initialPrompt || '', promptBox)
      initial.id = 'initialPrompt'
      initial.rows = 4
      initial.maxLength = 2000
      initial.placeholder = tr('例如，请总结工单 {{case_id}} 的进展。')
      const chips = el('div', null, 'chips')
      promptBox.append(
        chips,
        el(
          'p',
          tr(
            '点击插入字段。{{question}} 为提问，{{selection}} 为选文。缺失值显示为 null。点击发送才会执行，新对话重新生效。',
          ),
        ),
      )
      let outputs = []
      function updateChips() {
        chips.replaceChildren()
        for (const k of new Set([
          ...entries.map((e) => e().name).filter(Boolean),
          'question',
          'selection',
          ...outputs,
        ])) {
          const token = '{{' + k + '}}'
          chips.append(
            btn(token, () => {
              initial.setRangeText(token, initial.selectionStart, initial.selectionEnd, 'end')
              initial.focus()
            }),
          )
        }
      }
      function addRow(p = { source: '', name: '', format: 'digits', required: true }) {
        const row = el('div', null, 'mapping')
        const kind = field(tr('来源'), 'select', '', row)
        kind.className = 'kind'
        for (const [key, label] of [
          ['url', tr('网址参数')],
          ['dom', tr('页面元素')],
          ['selection', tr('网页选文')],
          ['fixed', tr('固定值')],
        ])
          kind.add(new Option(label, key))
        kind.value = sourceKind(p)
        const source = field(tr('来源值'), 'input', p.source, row)
        source.className = 'source'
        const name = field(tr('传给专家的字段'), 'input', p.name, row)
        name.className = 'fieldName'
        name.maxLength = 48
        name.required = true
        name.placeholder = 'case_id'
        name.oninput = updateChips
        for (const i of [name, source]) {
          i.spellcheck = false
          i.autocomplete = 'off'
        }
        const format = field(tr('格式'), 'select', '', row)
        for (const [key, label] of [
          ['digits', tr('数字串')],
          ['id', tr('标识符')],
          ['text', tr('短文本')],
          ['content', tr('正文')],
        ])
          format.add(new Option(label, key))
        format.value = p.format
        const tools = el('div', null, 'rowActions')
        row.append(tools)
        const pick = btn(
          center ? tr('粘贴选择器') : tr('从页面选取'),
          async () => {
            $('error').textContent = ''
            pick.disabled = true
            try {
              const result = center
                ? await navigator.clipboard.readText()
                : await pickForRule(host.value.trim().toLowerCase(), [path.value.trim(), ...paths()])
              if (center && !safeSelector(result.trim())) {
                $('error').textContent = tr('请指定安全的 CSS 选择器，例如 #case-id 或 .case > span')
                return
              }
              if (result && kind.value === 'dom') {
                source.value = result.trim()
                context?.draw()
                source.focus()
              }
            } catch (e) {
              $('error').textContent = center ? tr('请手动粘贴选择器。') : e.message
            } finally {
              pick.disabled = false
            }
          },
          'pick',
        )
        tools.append(pick)
        const required = check(tr('必填'), p.required, tools)
        const key = check(tr('区分会话'), v?.sessionKeys?.includes(p.name) ?? false, tools)
        key.className = 'sessionKey'
        key.onchange = () => {
          if (key.checked) required.checked = true
        }
        required.onchange = () => {
          if (!required.checked) key.checked = false
        }
        const help = el(
          'p',
          center
            ? tr('在目标页面右键选择 SiteAgent 的选取并复制功能，再将 CSS 选择器粘贴到来源值。')
            : tr(
                '在此窗口打开目标页，再点击「从页面选取」。也可以输入 CSS 选择器。仅提取唯一匹配的可见正文。',
              ),
        )
        const extraction = el('details', null, 'extract')
        extraction.open = !!(p.watch || p.extract || p.fallback)
        extraction.append(el('summary', tr('提取与监听')))
        const watch = check(tr('监听页面变化'), p.watch, extraction)
        watch.className = 'watchElement'
        const pattern = field(tr('整段匹配（留空使用原文）'), 'input', p.extract?.pattern || '', extraction)
        pattern.className = 'extractPattern'
        pattern.placeholder = '^Case #([0-9]+)$'
        pattern.maxLength = 160
        const capture = field(tr('提取分组'), 'input', p.extract?.group ?? 1, extraction, 'number')
        capture.min = 1
        capture.max = 8
        capture.className = 'extractGroup'
        extraction.append(el('p', tr('只支持非嵌套分组。监听仅在侧栏打开时生效，页面变化不会发起提问。')))
        const fallback = check(tr('元素不存在时，按条件读取网址参数'), !!p.fallback, extraction)
        fallback.className = 'useFallback'
        const alternate = el('div')
        const urlField = field(tr('备用网址参数'), 'input', p.fallback?.source || '', alternate)
        const guard = field(tr('查询类型参数'), 'input', p.fallback?.when.source || '', alternate)
        const expected = field(tr('匹配值'), 'input', p.fallback?.when.equals || '', alternate)
        urlField.placeholder = 'recordId'
        guard.placeholder = 'type'
        expected.placeholder = 'record'
        for (const item of [urlField, guard, expected]) item.maxLength = 48
        alternate.append(el('p', tr('仅用于必填的数字或标识符。隐藏、重复、格式错误的元素不会触发备用取值。请核对精确路径和所有接收目标。')))
        extraction.append(alternate)
        fallback.onchange = () => { alternate.hidden = !fallback.checked }
        fallback.onchange()
        row.append(help, extraction)
        function sourceControls() {
          const dom = kind.value === 'dom',
            selection = kind.value === 'selection'
          source.required = !selection
          source.readOnly = selection
          source.placeholder = dom
            ? '#case-status'
            : selection
              ? tr('本轮引用的选文')
              : kind.value === 'url'
                ? 'caseId'
                : 'support'
          source.maxLength = dom ? 320 : kind.value === 'url' ? 48 : 160
          pick.hidden = help.hidden = extraction.hidden = !dom
          key.parentElement.hidden = selection || kind.value === 'fixed'
          if (key.parentElement.hidden) key.checked = false
          format.lastElementChild.disabled = !(dom || selection)
        }
        kind.onchange = () => {
          source.value = ''
          format.value = kind.value === 'selection' ? 'content' : kind.value === 'url' ? 'digits' : 'text'
          sourceControls()
        }
        sourceControls()
        const entry = () => ({
          kind: kind.value,
          source: source.value.trim(),
          name: name.value.trim(),
          format: format.value,
          required: required.checked,
          ...(kind.value === 'dom' && watch.checked ? { watch: true } : {}),
          ...(kind.value === 'dom' && fallback.checked
            ? {
                fallback: {
                  source: urlField.value.trim(),
                  when: { source: guard.value.trim(), equals: expected.value.trim() },
                },
              }
            : {}),
          ...(kind.value === 'dom' && pattern.value
            ? { extract: { pattern: pattern.value, group: capture.valueAsNumber } }
            : {}),
        })
        entry.sessionKey = () => (key.checked ? name.value.trim() : null)
        entries.push(entry)
        tools.append(
          btn(
            tr('移除'),
            () => {
              row.remove()
              context?.draw()
              entries.splice(entries.indexOf(entry), 1)
              updateChips()
            },
            'danger',
          ),
        )
        rows.append(row)
        updateChips()
        return source
      }
      const addParam = btn(
        tr('＋ 添加参数'),
        () => {
          if (entries.length >= 12) {
            $('error').textContent = tr('每条规则最多配置 12 个参数')
            return
          }
          addRow().focus()
          context?.draw()
        },
        'flat',
      )
      addParam.id = 'addParam'
      head.append(el('strong', tr('每轮对话的页面参数')), addParam)
      mappings.append(
        head,
        el(
          'p',
          tr(
            '网址和页面元素仅支持精确 HTTPS 域名。长数字保留原文，正文限 2000 字。必填项缺失会阻止发送。默认按路径、网址参数和页面元素区分会话。',
          ),
        ),
        rows,
      )
      const guard = el('details'),
        pair = el('div', null, 'group')
      guard.open = !!v?.when
      guard.append(
        el('summary', tr('读取条件（可选）')),
        el('p', tr('先检查查询类型，匹配后再读取下方参数。校验字段不会发送给专家。')),
        pair,
      )
      const selector = field(tr('查询类型参数'), 'input', v?.when?.source || '', pair)
      const equals = field(tr('必须等于'), 'input', v?.when?.equals || '', pair)
      selector.id = 'matchSource'
      equals.id = 'matchEquals'
      selector.placeholder = 'type'
      equals.placeholder = 'document'
      for (const input of [selector, equals]) {
        input.maxLength = 48
        input.spellcheck = false
        input.autocomplete = 'off'
      }
      mappings.insertBefore(guard, rows)
      $('fields').append(mappings, promptBox)
      updateChips()
      for (const p of v?.params || []) addRow(p)
      const sync = () => {
        first.disabled = floating.disabled = deny.checked
        if (context) context.root.hidden = deny.checked
        promptBox.hidden = mappings.hidden = box.hidden = note.hidden = deny.checked
        for (const node of mappings.querySelectorAll('input,select')) node.disabled = deny.checked
        checks.forEach((b, i) => {
          b.disabled = config.agents[i].id === first.value
          b.parentElement.hidden = b.disabled
          if (b.disabled) b.checked = false
        })
      }
      const currentRule = () => ({
        id,
        title: name.value.trim(),
        host: host.value.trim().toLowerCase(),
        path: path.value.trim(),
        ...(paths().length ? { additionalPaths: paths(), isolatePaths: isolated.checked } : {}),
        priority: Number(prio.value),
        enabled: enabled.checked,
        floating: floating.checked && !deny.checked,
        ...(!deny.checked && initial.value.trim() ? { initialPrompt: initial.value.trim() } : {}),
        params: deny.checked ? [] : entries.map((get) => get()),
        ...(!deny.checked && (selector.value.trim() || equals.value.trim())
          ? { when: { source: selector.value.trim(), equals: equals.value.trim() } }
          : {}),
        ...(!deny.checked && entries.some((e) => e.sessionKey())
          ? { sessionKeys: entries.map((e) => e.sessionKey()).filter(Boolean) }
          : {}),
        agents: deny.checked
          ? []
          : [
              first.value,
              ...config.agents.filter((a, i) => checks[i].checked && a.id !== first.value).map((a) => a.id),
            ],
      })
      context = contextEditor({
        el,
        btn,
        field,
        check,
        agents: config.agents,
        rule: v,
        form: $('fields'),
        recipients: currentRule,
        refresh: (names) => {
          outputs = names
          updateChips()
        },
      })
      $('fields').insertBefore(context.root, promptBox)
      deny.onchange = first.onchange = () => {
        sync()
        context.draw()
      }
      sync()
      collect = () => context.apply(currentRule())
    } else {
      const name = field(tr('显示名称'), 'input', v?.name || '')
      name.maxLength = 40
      name.required = true
      const agentId = field(tr('Agent ID（合并去重依据）'), 'input', id)
      Object.assign(agentId, {
        id: 'agentId',
        required: true,
        maxLength: 48,
        spellcheck: false,
        pattern: '[a-z][a-z0-9_\\-]{0,47}',
      })
      $('fields').append(
        el(
          'p',
          tr('以小写字母开头，可用小写字母、数字、下划线和短横线。修改 ID 会同步更新本配置的站点规则。'),
        ),
      )
      const conn = v?.connection
      const target = field(tr('调用协议'), 'select', '')
      for (const [k, spec] of Object.entries(protocols)) target.add(new Option(spec.name, k))
      target.id = 'protocol'
      target.value = conn?.kind || 'openai-chat'
      const url = field(tr('完整调用地址'), 'input', conn?.url || '', $('fields'), 'url')
      Object.assign(url, { id: 'endpoint', required: true, spellcheck: false, maxLength: 600 })
      const hint = el('p')
      $('fields').append(hint)
      const pair = group()
      const model = field(tr('模型名称'), 'input', conn?.model || '', pair)
      model.id = 'model'
      model.maxLength = 160
      const auth = field(tr('认证方式'), 'select', '', pair)
      auth.id = 'auth'
      for (const [key, label] of [
        ['bearer', 'Bearer Token'],
        ['x-api-key', 'x-api-key'],
        ['none', tr('无需认证')],
      ])
        auth.add(new Option(label, key))
      auth.value = conn?.auth || 'bearer'
      const stream = check(tr('流式回复'), conn?.stream ?? true)
      stream.id = 'stream'
      const adjust = () => {
        const spec = protocols[target.value]
        model.parentElement.hidden = !spec.model
        model.required = !!spec.model
        stream.parentElement.hidden = !spec.stream
        url.placeholder = 'https://agent.example.com' + spec.path
        hint.textContent =
          tr('示例 ') + url.placeholder + tr('。按此处的完整地址调用，密钥由每位用户在插件中单独设置。')
      }
      target.onchange = () => {
        url.value = ''
        model.value = ''
        stream.checked = true
        auth.value = target.value === 'anthropic' ? 'x-api-key' : 'bearer'
        adjust()
      }
      adjust()
      const task = field(tr('任务说明'), 'textarea', v?.task || '')
      task.required = true
      task.rows = 4
      task.maxLength = 300
      $('fields').append(
        el('p', tr('只写处理目的，扩展会附上选文与配置的页面参数。请勿填入密钥、个人信息或脚本。')),
      )
      const taskMode = taskModeControl(field, v)
      taskMode.protocol?.(target)
      const ui = v?.ui || {}
      const card = el('section', null, 'mappings identity')
      card.append(el('strong', tr('对话体验')))
      const icon = field(tr('专家图标'), 'select', '', card)
      for (const [k, label] of [
        ['chat', tr('对话')],
        ['code', tr('代码')],
        ['pulse', tr('诊断')],
        ['compass', tr('指南针')],
        ['database', tr('数据库')],
        ['bot', tr('机器人')],
      ])
        icon.add(new Option(label, k))
      icon.id = 'agentIcon'
      icon.value = ui.icon || 'chat'
      const summary = field(tr('专家简介'), 'input', ui.summary || '', card)
      const greeting = field(tr('开场白'), 'input', ui.greeting || '', card)
      summary.id = 'summary'
      greeting.id = 'greeting'
      summary.maxLength = greeting.maxLength = 120
      const questions = field(
        tr('快捷问题 · 每行一个，最多 6 个'),
        'textarea',
        (ui.questions || []).join('\n'),
        card,
      )
      questions.id = 'questions'
      questions.rows = 3
      const switches = el('div', null, 'switches')
      const multiTurn = check(tr('连续多轮对话'), ui.multiTurn !== false, switches)
      const collapsed = check(tr('默认折叠页面参数'), ui.collapsed !== false, switches)
      multiTurn.id = 'multiTurn'
      taskMode.bind(multiTurn)
      collapsed.id = 'collapsed'
      card.append(switches)
      $('fields').append(card)
      collect = () => {
        const spec = protocols[target.value]
        return {
          id: agentId.value.trim(),
          name: name.value.trim(),
          connection: {
            kind: target.value,
            url: endpoint(url.value.trim()),
            model: spec.model ? model.value.trim() : '',
            stream: !!spec.stream && stream.checked,
            auth: auth.value,
          },
          ui: {
            icon: icon.value,
            summary: summary.value.trim(),
            greeting: greeting.value.trim(),
            questions: questions.value
              .split('\n')
              .map((v) => v.trim())
              .filter(Boolean),
            multiTurn: multiTurn.checked,
            collapsed: collapsed.checked,
          },
          task: task.value.trim().replace(/[\r\n]+/g, ' '),
          ...taskMode.collect(),
        }
      }
    }
  }
  $('retention').onclick = () => {
    const current = config.retention || defaultRetention
    const inputs = {}
    modal(tr('对话历史保留上限'), tr('保存草稿'), () => {
      const retention = checkRetention(
        Object.fromEntries(Object.entries(inputs).map(([k, node]) => [k, node.valueAsNumber])),
      )
      const next = { ...config, retention, revision: live.revision + 1 }
      checkCatalog(next)
      config = next
      render()
      $('modal').close()
      const result = tr('草稿已更新。点击「') + action + tr('」生效。')
      $('linkStatus').textContent = result
      tip(result)
    })
    $('fields').append(
      el(
        'p',
        tr('保存到草稿后，点击「') + action + tr('」生效。') + tr('个人偏好和多个来源的上限取较小值。'),
      ),
    )
    for (const [key, title] of [
      ['chats', tr('最多保留对话数')],
      ['turns', tr('每个对话最多轮数')],
      ['kb', tr('历史总容量（KB）')],
    ]) {
      const [min, max] = retentionRanges[key]
      const input = field(
        title + ' · ' + min + tr(' 至 ') + max,
        'input',
        current[key],
        $('fields'),
        'number',
      )
      Object.assign(input, { id: 'limit-' + key, min, max, step: 1, required: true })
      input.oninvalid = () => {
        $('error').textContent = input.labels[0].textContent + ' · ' + input.validationMessage
      }
      input.oninput = () => {
        $('error').textContent = ''
      }
      inputs[key] = input
    }
    $('fields').append(
      el('p', tr('达到上限会滚动删除较早的问答和最久未使用的对话。调低上限后，配置生效时会执行清理。')),
    )
  }
  $('add').onclick = () => openEdit(null)
  $('editor').onsubmit = async (e) => {
    e.preventDefault()
    if ($('save').disabled) return
    $('error').textContent = ''
    $('save').disabled = true
    try {
      await save()
    } catch (err) {
      $('error').textContent = err.message
    } finally {
      $('save').disabled = false
    }
  }
  $('close').onclick = $('cancel').onclick = () => $('modal').close()
  $('restore').onclick = () => {
    modal(tr('放弃草稿'), tr('还原'), () => {
      config = structuredClone(live)
      render()
      $('modal').close()
    })
    $('fields').append(el('p', tr('放弃本页尚未生效的修改，恢复上次保存的版本。')))
  }
  $('inspect').onclick = () => {
    try {
      const { rule } = resolve(display, $('url').value, selectedId)
      const { values, issues } = simulate(rule)
      if (issues.length) throw Error(issues.join('、'))
      const a = agent(selectedId),
        input = buildInput(
          a,
          $('testQuestion').value,
          rule,
          values,
          $('sample').value,
          a.ui?.multiTurn === false || !$('followup').checked,
          null,
          simulateContext(rule),
          $('parametersChanged').checked,
        )
      modal(tr('发送预览'), tr('关闭'), () => $('modal').close())
      $('fields').append(
        pill(a),
        el('p', description(a)),
        el('pre', input, 'code'),
        el('p', tr('这是各适配器接收的输入。域名和完整网址不在输入中。此处只预览，不请求网络。')),
      )
      $('fields').querySelector('pre').id = 'payload'
    } catch (e) {
      tip(e.message)
    }
  }
  async function persist() {
    const snapshot = structuredClone(checkCatalog(config))
    await apply(snapshot)
    live = snapshot
    render()
    $('modal').close()
  }
  $('publishDraft').onclick = async () => {
    if (!dirty()) return
    if (!center) {
      $('publishDraft').disabled = true
      try {
        await persist()
        tip(tr('已保存本机配置 v') + live.revision)
      } catch (e) {
        tip(e.message)
        $('publishDraft').disabled = false
      }
      return
    }
    modal(tr('发布团队配置 v') + config.revision, tr('确认发布'), persist)
    const changes = el('ul', null, 'revision-list')
    for (const key of ['agents', 'rules']) {
      const label = key === 'agents' ? 'Agent' : tr('规则')
      for (const row of config[key]) {
        const old = live[key].find((v) => v.id === row.id)
        if (old && sameData(old, row)) continue
        const detail =
          key === 'agents'
            ? row.name + ' · ' + description(row)
            : row.title +
              ' · ' +
              row.host +
              pathsForRule(row).join(' · ') +
              ' → ' +
              (row.enabled
                ? row.agents.map((id) => agent(id).name).join('、') || tr('禁止调用')
                : tr('已停用')) +
              (row.params?.length
                ? ' · ' + row.params.map((p) => p.name + ' ← ' + (p.source || tr('选文'))).join(', ')
                : '') +
              (row.initialPrompt ? ' · ' + tr('首轮提示词') + ' · ' + row.initialPrompt : '')
        changes.append(el('li', (old ? tr('修改') : tr('新增')) + label + '「' + detail + '」'))
      }
      for (const old of live[key])
        if (!config[key].some((v) => v.id === old.id))
          changes.append(el('li', tr('删除') + label + '「' + (old.name || old.title) + '」'))
    }
    if (!sameData(config.retention, live.retention)) changes.append(el('li', tr('调整对话保留上限')))
    $('fields').append(
      el('p', tr('请核对 v') + live.revision + tr(' 以来的变更。所有订阅此中心的插件都能读取新版本。')),
      changes,
    )
  }
  $('export').onclick = () => download(config, 'siteagent-v' + config.revision)
  $('import').onclick = () => $('file').click()
  $('file').onchange = async () => {
    const file = $('file').files[0]
    $('file').value = ''
    if (!file) return
    try {
      if (file.size > maxBytes) throw Error(tr('配置文件过大'))
      const next = checkCatalog(JSON.parse(await file.text()))
      next.revision = live.revision + 1
      modal(tr('导入配置'), tr('替换草稿'), () => {
        config = next
        render()
        $('modal').close()
        tip(tr('请核对所有调用地址，再点击「') + action + '」。')
      })
      $('fields').append(
        el(
          'p',
          tr('将替换当前草稿，共 ') +
            next.agents.length +
            tr(' 个 Agent、') +
            next.rules.length +
            tr(' 条规则。请核对来源。'),
        ),
      )
      for (const a of next.agents) $('fields').append(el('p', a.name + ' · ' + description(a), 'code'))
    } catch (e) {
      tip(e instanceof SyntaxError ? tr('无法解读配置文件') : e.message)
    }
  }
  render()
  const first = display.rules.find((r) => r.enabled && r.agents.length)
  if (first) sample(first, false)
  return {
    dirty,
    refresh: render,
    recorded({ host, template }) {
      view = 'rules'
      render()
      openEdit(null, {
        title: template.name,
        host,
        path: '/',
        enabled: false,
        agents: [config.agents[0].id],
        floating: true,
        context: { template, agents: [{ id: config.agents[0].id }] },
      })
      $('contextPreset').scrollIntoView({ block: 'center' })
    },
  }
}
