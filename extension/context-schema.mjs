// The portal, publisher and extension all validate the same closed data format.
// No script, arbitrary attribute, request, or expression evaluator is part of it.
import { safeSelector, hasSecret, scrub, paramKey } from './routes.mjs'
import { contextPolicy } from './agent-schema.mjs'
import { tr } from './i18n.mjs'

export function requireContext(ok, message = '上下文提取配置无效') {
  if (!ok) throw Error(tr(message))
}
export function shape(obj, allowed, required = []) {
  requireContext(
    obj &&
      typeof obj === 'object' &&
      !Array.isArray(obj) &&
      Object.keys(obj).every((k) => allowed.includes(k)) &&
      required.every((k) => Object.hasOwn(obj, k)),
    '提取配置含未知字段或缺少必填项。只支持声明式模板。',
  )
}
const privateName =
  /passw|passwd|secret|credential|token|cookie|authorization|private.?key|api.?key|signature|csrf|密码|密钥|口令|令牌|验证码/i
const cleanName = (s, max = 96) =>
  typeof s === 'string' &&
  !!s &&
  s.trim() === s &&
  s.length <= max &&
  !/[\x00-\x1f\x7f<>\u202a-\u202e\u2066-\u2069]/u.test(s) &&
  !hasSecret(s) &&
  !privateName.test(s) &&
  scrub(s) === s &&
  !['constructor', '__proto__', 'prototype'].includes(s)
export const contextModes = ['json', 'table', 'labels', 'text']
export const contextInputs = ['code', 'node', 'group', 'field', 'path', 'source', 'value', 'column']
export const contextSelectors = [
  'scope',
  'detail',
  'region',
  'heading',
  'json',
  'table',
  'row',
  'key',
  'value',
  'paragraph',
]
// A template can request just the numeric heading of the selected record.
// Only this restricted contract can follow a selection into an embedded reader.
export function recordTemplate(t) {
  if (!t?.scope || !t.detail || !t.region || !t.heading || t.outputs?.length !== 1) return false
  const [output] = t.outputs
  return (
    t.modes?.length === 1 &&
    t.modes[0] === 'text' &&
    t.excerpt === 0 &&
    Object.keys(t).every((key) =>
      [
        'id',
        'version',
        'name',
        'modes',
        'excerpt',
        'scope',
        'detail',
        'region',
        'heading',
        'outputs',
      ].includes(key),
    ) &&
    output?.from === 'source' &&
    output.format === 'digits' &&
    !output.mapping &&
    !output.source &&
    !output.field
  )
}
export const menuSelectors = [
  'root',
  'items',
  'active',
  'title',
  'group',
  'child',
  'identity',
  'codeLabel',
  'codeValue',
]
function selectors(obj, keys) {
  for (const k of keys)
    if (Object.hasOwn(obj, k)) {
      const selector = obj[k]
      // Permit common accessible selected states, without arbitrary attribute queries.
      const normalized =
        typeof selector === 'string' &&
        selector.replace(/\[aria-(?:selected|current|expanded)="(?:true|page|step)"\]/g, '.selected')
      requireContext(safeSelector(normalized), '请检查安全选择器 · ' + k)
    }
}
function dictionary(entries, code) {
  requireContext(
    entries &&
      typeof entries === 'object' &&
      !Array.isArray(entries) &&
      Object.keys(entries).length <= 150 &&
      Object.entries(entries).every(
        ([k, v]) => cleanName(k) && cleanName(v) && (!code || /^[A-Za-z][\w.-]{0,63}$/.test(v)),
      ),
    '枚举映射包含无效名称或编码',
  )
}
export function checkTemplate(t) {
  shape(
    t,
    [
      'id',
      'name',
      'version',
      'modes',
      'excerpt',
      'source',
      'menu',
      'keyHeader',
      'description',
      'outputs',
      ...contextSelectors,
    ],
    ['id', 'name', 'version', 'modes', 'excerpt', 'outputs'],
  )
  requireContext(
    cleanName(t.id, 48) &&
      /^[a-z][a-z0-9_-]*$/.test(t.id) &&
      cleanName(t.name, 60) &&
      Number.isSafeInteger(t.version) &&
      t.version >= 1,
    '请核对提取模板名称、编号与版本',
  )
  requireContext(
    Array.isArray(t.modes) &&
      new Set(t.modes).size === t.modes.length &&
      t.modes.every((v) => contextModes.includes(v)) &&
      Number.isInteger(t.excerpt) &&
      t.excerpt >= 0 &&
      t.excerpt <= 160,
    '提取方式重复或来源段落超限，每侧最多 160 字',
  )
  selectors(t, contextSelectors)
  for (const k of ['source', 'keyHeader', 'description'])
    if (Object.hasOwn(t, k)) requireContext(cleanName(t[k]), '请检查区域名称或表头')
  requireContext(
    (!t.heading || t.region) &&
      (!t.detail || t.scope) &&
      (![t.row, t.key, t.value].some(Boolean) || (t.row && t.key && t.value)),
    '标题需要区域，详情需要容器，键值行需同时填写行、键和值',
  )
  if (Object.hasOwn(t, 'menu')) {
    const m = t.menu
    shape(
      m,
      [...menuSelectors, 'attributes', 'codeName', 'mapping', 'childGroups'],
      ['items', 'active', 'mapping'],
    )
    selectors(m, menuSelectors)
    requireContext(
      t.scope && (!m.codeLabel || (cleanName(m.codeName) && m.codeValue)),
      '请指定菜单所属面板，并完整填写编码标签',
    )
    if (Object.hasOwn(m, 'attributes'))
      requireContext(
        Array.isArray(m.attributes) &&
          m.attributes.length <= 3 &&
          m.attributes.every(
            (a) =>
              cleanName(a) &&
              /^data-[a-z][a-z0-9-]{0,40}$/.test(a) &&
              !/auth|ticket|session|key|sign|jwt/i.test(a),
          ),
        '仅支持非敏感的 data-* 编码属性',
      )
    if (Object.hasOwn(m, 'childGroups'))
      requireContext(
        Array.isArray(m.childGroups) &&
          m.childGroups.length <= 24 &&
          m.childGroups.every((v) => cleanName(v)),
        '请检查子级编码分组',
      )
    dictionary(m.mapping, true)
  }
  const used = new Set()
  requireContext(Array.isArray(t.outputs) && t.outputs.length <= 12, '每套模板最多映射 12 个字段')
  for (const p of t.outputs) {
    shape(
      p,
      ['from', 'name', 'format', 'required', 'field', 'source', 'column', 'mapping', 'label'],
      ['from', 'name', 'format', 'required'],
    )
    requireContext(
      contextInputs.includes(p.from) &&
        paramKey(p.name) &&
        !/^(question|selection_context|session_?id|account_?id)$/i.test(p.name) &&
        !used.has(p.name.toLowerCase()),
      '输出字段重复、受保护或来源无效 · ' + String(p.name),
    )
    used.add(p.name.toLowerCase())
    requireContext(
      ['text', 'id', 'digits'].includes(p.format) && typeof p.required === 'boolean',
      '请检查映射格式和必填设置',
    )
    for (const k of ['source', 'field', 'column', 'label'])
      if (Object.hasOwn(p, k)) requireContext(cleanName(p[k]), '筛选条件和展示名称不得包含敏感字段')
    requireContext(
      p.from === 'column' ? t.modes.includes('table') && p.column : !p.column,
      '请指定允许读取的同一行表头',
    )
    requireContext(!['node', 'group', 'code'].includes(p.from) || t.menu, '节点字段需要配置选中项')
    if (Object.hasOwn(p, 'mapping')) dictionary(p.mapping, p.from === 'code')
  }
  return t
}

export function checkContext(rule, config) {
  return contextPolicy.check(rule, config)
}
export function allowedOutputs(agent, rule) {
  return contextPolicy.outputs(agent, rule)
}
export function contextAgent(agent, rule) {
  return !!rule?.context && contextPolicy.accepts(agent, rule)
}
export function contextURL(rule, url) {
  const c = rule.context
  if (
    !c ||
    url.origin !== 'https://' + c.host ||
    url.username ||
    url.password ||
    /%2f|%5c|%25/i.test(url.pathname)
  )
    return false
  return (c.paths || [c.path]).some(
    (path) => url.pathname === path || (c.prefix && (path === '/' || url.pathname.startsWith(path + '/'))),
  )
}
