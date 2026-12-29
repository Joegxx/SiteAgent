// Supplied at build time. Configuration documents contain data only.
import { tr } from './i18n.mjs'
import { protocols, endpoint } from './connections.mjs'

import { compileExtraction } from './extraction.mjs'

export const targetFields = () => ['connection']
export const extraSecret = () => false
export const reservedField = () => false
export const taskDefault = (agent) =>
  ['dify', 'a2a', 'a2a-0.3'].includes(agent?.connection?.kind) ? 'first' : 'always'
export const promptFields = (_, values) => (values ? {} : [])
export function preparePrompt({ template, first, openingText, rule, payload, question, selected }) {
  const opening = first ? openingText(rule, payload, question, selected) : ''
  return { task: template, opening, sentOpening: opening }
}
export const elementPolicy = {
  sample: () => undefined,
  fields(p, hasSecret) {
    if (Object.hasOwn(p, 'watch') && typeof p.watch !== 'boolean') throw Error(tr('请检查监听设置'))
    if (Object.hasOwn(p, 'extract')) {
      compileExtraction(p.extract)
      if (hasSecret(p.extract.pattern)) throw Error(tr('正则表达式中不能包含凭据。'))
    }
    return ['extract', 'watch'].filter((k) => Object.hasOwn(p, k))
  },
  validate(rule) {
    if (rule.params?.some((p) => p.fallback)) throw Error(tr('请检查页面元素设置'))
  },
  allowed(rule, u) {
    return (
      !rule.params?.some((p) => p.kind === 'dom' && (p.watch || p.extract)) ||
      u.origin === 'https://' + rule.host
    )
  },
  watch: (_, p) => p.watch === true,
  read(p, list) {
    return list.length === 1 && p.extract ? [compileExtraction(p.extract)(list[0])] : list
  },
}
export const retentionPolicy = { defaults: { chats: 10, turns: 20, kb: 1024 }, maxKB: 3072 }
export function checkTarget(a, { fields, assert, label, hasSecret }) {
  const c = a.connection
  fields(c, ['kind', 'url', 'model', 'stream', 'auth'])
  assert(typeof c.kind === 'string' && Object.hasOwn(protocols, c.kind), tr('未知调用协议'))
  const spec = protocols[c.kind]
  assert(endpoint(c.url) === c.url && !hasSecret(c.url), tr('请核对调用地址，不得携带凭据'))
  assert(['bearer', 'x-api-key', 'none'].includes(c.auth), tr('未知认证方式'))
  assert(typeof c.stream === 'boolean' && (spec.stream || !c.stream), tr('流式设置无效'))
  assert(
    typeof c.model === 'string' && (spec.model ? label(c.model, 160) && !hasSecret(c.model) : c.model === ''),
    tr('请检查模型名称'),
  )
}
