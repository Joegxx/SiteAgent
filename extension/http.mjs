import { tr } from './i18n.mjs'
export async function* chunks(res, limit = 8_000_000) {
  const reader = res.body?.getReader()
  if (!reader) throw Error(tr('服务没有返回内容'))
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let size = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > limit) throw Error(tr('响应过大，已断开'))
      yield decoder.decode(value, { stream: true })
    }
    yield decoder.decode()
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}
export async function readJson(res, limit = 2_000_000) {
  if (!res.headers.get('content-type')?.toLowerCase().includes('json'))
    throw Error(tr('请检查接口路径，预期 JSON 响应'))
  let text = ''
  for await (const chunk of chunks(res, limit)) text += chunk
  try {
    return JSON.parse(text)
  } catch {
    throw Error(tr('服务返回了无效 JSON'))
  }
}
export async function* frames(res) {
  if (!res.headers.get('content-type')?.toLowerCase().startsWith('text/event-stream'))
    throw Error(tr('接口没有返回 SSE 事件流'))
  let rest = '',
    id = '',
    event = '',
    data = [],
    size = 0
  for await (const block of chunks(res)) {
    rest += block
    let match
    while ((match = /\r\n|\n|\r(?!$)/.exec(rest))) {
      const line = rest.slice(0, match.index)
      rest = rest.slice(match.index + match[0].length)
      if (!line) {
        const raw = data.join('\n')
        if (raw === '[DONE]') {
          yield { done: true }
          return
        }
        if (raw) {
          let value
          try {
            value = JSON.parse(raw)
          } catch {
            throw Error(tr('收到无效的 SSE 事件'))
          }
          yield { ...(id ? { id } : {}), event, value }
        }
        id = ''
        event = ''
        data = []
        size = 0
        continue
      }
      if (line.startsWith(':')) continue
      const i = line.indexOf(':'),
        name = i < 0 ? line : line.slice(0, i),
        v = i < 0 ? '' : line.slice(i + 1).replace(/^ /, '')
      size += line.length
      if (size > 2_000_000) throw Error(tr('单个事件过大'))
      if (name === 'data') data.push(v)
      else if (name === 'event') event = v
      else if (name === 'id' && !v.includes('\0')) id = v
    }
    if (rest.length > 2_000_000) throw Error(tr('单个事件过大'))
  }
}
export const isolated = {
  credentials: 'omit',
  redirect: 'error',
  referrerPolicy: 'no-referrer',
  cache: 'no-store',
}

export function delay(ms, signal) {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted()
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', stop)
      resolve()
    }, ms)
    function stop() {
      clearTimeout(timer)
      reject(signal?.reason)
    }
    signal?.addEventListener('abort', stop, { once: true })
  })
}
