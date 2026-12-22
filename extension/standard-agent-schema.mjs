// Supplied at build time. Configuration documents contain data only.
import { tr } from './i18n.mjs'
import { protocols, endpoint } from './connections.mjs'

export const targetFields = () => ['connection']
export const extraSecret = () => false
export const reservedField = () => false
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
