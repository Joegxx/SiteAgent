import { bindContext } from './standard-context.mjs'
import { tr } from './i18n.mjs'
import { checkCatalog } from './catalog.mjs'

export function templates(agentId) {
  const base = { priority: 60, enabled: true, floating: true, path: '/', agents: [agentId] }
  return [
    {
      ...base,
      title: tr('客服工单'),
      host: 'support.example.com',
      path: '/cases',
      sessionKeys: ['case_id'],
      params: [
        { kind: 'url', source: 'caseId', name: 'case_id', format: 'id', required: true },
        { kind: 'dom', source: '#case-status', name: 'status', format: 'text', required: true },
        { kind: 'fixed', source: 'support', name: 'team', format: 'text', required: true },
      ],
      initialPrompt: tr(
        '根据工单 {{case_id}} 的当前状态 {{status}}，为 {{team}} 团队列出待核实信息和下一步处理建议。',
      ),
    },
    {
      ...base,
      title: tr('日志排查'),
      host: 'logs.example.com',
      sessionKeys: ['trace_id'],
      params: [
        { kind: 'url', source: 'traceId', name: 'trace_id', format: 'id', required: true },
        { kind: 'dom', source: '[data-testid="service"]', name: 'service', format: 'text', required: false },
        { kind: 'selection', source: '', name: 'excerpt', format: 'content', required: false },
      ],
      initialPrompt: tr(
        '按请求 {{trace_id}} 排查服务 {{service}} 的异常。结合日志片段 {{excerpt}}，区分已知事实和待验证假设。',
      ),
    },
    {
      ...base,
      title: tr('文档解读'),
      host: 'guide.example.com',
      params: [
        { kind: 'dom', source: 'h1', name: 'heading', format: 'text', required: true },
        { kind: 'selection', source: '', name: 'excerpt', format: 'content', required: false },
      ],
      initialPrompt: tr('用简明的语言解读 {{heading}}。如有选文 {{excerpt}}，优先解释选文。'),
    },
    {
      ...base,
      title: tr('划词翻译'),
      host: 'read.example.com',
      params: [{ kind: 'fixed', source: 'English', name: 'language', format: 'text', required: true }],
      initialPrompt: tr(
        '将选文 {{selection}} 翻译成 {{language}}，保留专有名词。如果没有选文，请提示我选择文字。',
      ),
    },
  ]
}
// A portable rule has no agent IDs or connection data. Rebind it before saving.
export function exportRule(rule) {
  const { id, agents, context, ...site } = rule
  if (context) site.extraction = context.template
  return { format: 'siteagent-rule-1', deny: agents.length === 0, site }
}
export function importRule(data, agent) {
  if (
    !data ||
    data.format !== 'siteagent-rule-1' ||
    typeof data.deny !== 'boolean' ||
    Object.keys(data).length !== 3 ||
    !data.site ||
    'context' in Object(data.site) ||
    'agents' in Object(data.site) ||
    'id' in Object(data.site)
  )
    throw Error(tr('请选择 SiteAgent 单站点模板文件'))
  const { extraction, ...site } = data.site
  const rule = { ...site, id: 'template', agents: data.deny ? [] : [agent.id] }
  if (extraction !== undefined) rule.context = bindContext(rule, [agent], extraction)
  checkCatalog({ schema: 1, revision: 1, agents: [agent], rules: [rule] })
  return rule
}
