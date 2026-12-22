import { tr } from './i18n.mjs'
// All modes use exact invocation URLs. No endpoint is discovered from a page, redirect or agent card.
export const protocols = {
  'openai-chat': {
    name: 'OpenAI · Chat Completions',
    path: '/v1/chat/completions',
    model: true,
    stream: true,
  },
  'openai-responses': { name: 'OpenAI · Responses', path: '/v1/responses', model: true, stream: true },
  anthropic: { name: 'Anthropic · Messages', path: '/v1/messages', model: true, stream: true },
  a2a: { name: 'A2A 1.0 · JSON-RPC', path: '/a2a' },
  'a2a-0.3': { name: 'A2A 0.3 · JSON-RPC', path: '/a2a' },
  'ag-ui': { name: 'AG-UI · SSE', path: '/agent' },
  dify: { name: 'Dify · Chat / Agent', path: '/v1/chat-messages', stream: true },
  text: {
    get name() {
      return tr('HTTP · 文本流')
    },
    path: '/chat',
  },
}
export function endpoint(value) {
  const invalid = tr(
    '请输入完整 HTTPS 地址。本机可用 http://localhost 或 http://127.0.0.1。地址不能含凭据、查询串或片段。',
  )
  if (
    typeof value !== 'string' ||
    value.length > 600 ||
    !/^https?:\/\/[a-zA-Z0-9.-]+(?::\d+)?(?:\/[a-zA-Z0-9._~:/-]*)?$/.test(value) ||
    value.split('/').some((s) => s === '.' || s === '..')
  )
    throw Error(invalid)
  let u
  try {
    u = new URL(value)
  } catch {
    throw Error(invalid)
  }
  if (u.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(u.hostname)) throw Error(invalid)
  const inputHost = value
    .split('/')[2]
    .toLowerCase()
    .replace(u.protocol === 'https:' ? /:443$/ : /:80$/, '')
  if (u.host !== inputHost || u.hostname.includes('..')) throw Error(invalid)
  return u.href
}
export function hostAccess(url) {
  const u = new URL(endpoint(url))
  // Chrome match patterns cover all ports. Fetch and credential bindings still pin the exact URL.
  return { origins: [u.protocol + '//' + u.hostname + '/*'] }
}
export function bindingKey(source, agent) {
  const c = agent.connection
  return 'agent:' + JSON.stringify([source, agent.id, c.kind, c.url, c.model, c.auth])
}
export function validToken(token) {
  return typeof token === 'string' && /^[!-~]{1,4096}$/.test(token)
}
