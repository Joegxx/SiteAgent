import { checkTemplate, shape, requireContext } from './context-schema.mjs'
import { sameData } from './labels.mjs'
import { tr } from './i18n.mjs'

const domRows = (rule) => (rule.params || []).filter((p) => p.kind === 'dom')
const paths = (rule) => [rule.path, ...(rule.additionalPaths || [])]
const pinFor = (agent, rule) =>
  rule.context.agents.find(
    (pin) => pin.id === agent?.id && agent.connection && sameData(pin.connection, agent.connection),
  )

// Only the editor binds a reviewed template. Imports and remote snapshots must
// pass the same pin checks, including the complete standard connection.
export function bindContext(
  rule,
  agents,
  template,
  prefix = false,
  recipients = rule.agents.map((id) => ({ id })),
) {
  const pins = recipients.map(({ id, omit = [] }) => {
    const a = agents.find((x) => x.id === id)
    if (!a?.connection) throw Error(tr('请检查提取模板的接收目标'))
    return { id, connection: structuredClone(a.connection), omit: [...omit] }
  })
  return {
    host: rule.host,
    paths: paths(rule),
    dom: structuredClone(domRows(rule)),
    prefix,
    template,
    agents: pins,
  }
}
export const contextPolicy = {
  check(rule, config) {
    const c = rule.context
    const keys = ['host', 'paths', 'dom', 'prefix', 'agents', 'template']
    shape(c, keys, keys)
    requireContext(
      c.host === rule.host &&
        !c.host.includes('*') &&
        typeof c.prefix === 'boolean' &&
        sameData(c.paths, paths(rule)) &&
        sameData(c.dom, domRows(rule)),
      tr('站点、路径或页面字段已变化，请重新确认提取范围'),
    )
    const t = checkTemplate(c.template)
    const names = new Set((rule.params || []).map((p) => p.name.toLowerCase()))
    requireContext(
      !names.has('selection_context') && t.outputs.every((p) => !names.has(p.name.toLowerCase())),
      tr('提取字段不能覆盖页面参数'),
    )
    requireContext(
      Array.isArray(c.agents) &&
        c.agents.length > 0 &&
        new Set(c.agents.map((p) => p.id)).size === c.agents.length,
      tr('请检查提取模板的接收目标'),
    )
    for (const pin of c.agents) {
      shape(pin, ['id', 'connection', 'omit'], ['id', 'connection', 'omit'])
      const agent = config.agents.find((a) => a.id === pin.id)
      requireContext(
        rule.agents.includes(pin.id) && agent && pinFor(agent, rule) === pin,
        tr('接收目标已变化，请先解除关联再重新授权'),
      )
      requireContext(
        Array.isArray(pin.omit) &&
          new Set(pin.omit).size === pin.omit.length &&
          pin.omit.every((name) => t.outputs.some((o) => o.name === name && !o.required)),
        tr('只能关闭可选的提取字段'),
      )
    }
  },
  accepts(agent, rule) {
    return (
      !!agent &&
      rule.source === agent.source &&
      rule.agents.includes(agent.id) &&
      rule.host === rule.context.host &&
      sameData(paths(rule), rule.context.paths) &&
      sameData(domRows(rule), rule.context.dom) &&
      !!pinFor(agent, rule)
    )
  },
  outputs(agent, rule) {
    const pin = pinFor(agent, rule)
    return pin ? rule.context.template.outputs.filter((p) => !pin.omit.includes(p.name)) : []
  },
}
