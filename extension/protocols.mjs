import { tr } from './i18n.mjs'
import { protocols, endpoint, validToken } from './connections.mjs'
import { frames, chunks, readJson, isolated, delay } from './http.mjs'
import { hasSecret, scrub } from './routes.mjs'

const interrupted = () => tr('未收到结束事件，连接已中断。为避免重复执行，请先检查远端状态。')
const pending = () => tr('需要授权、补充输入或工具调用。请到服务端确认，本插件不会自动批准。')
function ensure(ok, message) {
  if (!ok) throw Error(message)
}
function identifier(value) {
  ensure(typeof value === 'string' && /^[^\s\x00-\x1f\x7f]{1,512}$/.test(value), tr('无效的会话或任务标识'))
  return value
}
function client(c, token, transport, signal) {
  const url = endpoint(c.url)
  const auth = {}
  if (c.auth !== 'none') {
    ensure(validToken(token), tr('请在选项的「连接与凭据」中设置访问密钥。'))
    if (c.auth === 'bearer') auth.Authorization = 'Bearer ' + token
    else if (c.auth === 'x-api-key') auth['x-api-key'] = token
    else throw Error(tr('无效的认证方式'))
  }
  return async (body, headers = {}, cancel = false) => {
    const res = await transport(url, {
      ...isolated,
      method: 'POST',
      signal: cancel ? AbortSignal.timeout(8000) : signal,
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...headers, ...auth },
      body: JSON.stringify(body),
    })
    const hint = {
      400: tr('请检查协议、模型和输入'),
      401: tr('请更新个人凭据'),
      403: tr('无访问权限'),
      404: tr('请核对完整接口地址'),
      429: tr('请求频率或额度受限'),
    }
    if (!res.ok)
      throw Error('HTTP ' + res.status + ' · ' + (hint[res.status] || tr('请求未成功，请检查服务状态')))
    return res
  }
}

// Replay at most six complete, sanitized turns. Failed, partial and single-turn calls have no history.
export function historyMessages(turns, withIds = false) {
  const messages = []
  let remaining = 10000
  for (const t of turns.slice(-6).reverse()) {
    if (t.pending || t.error || !t.answer || [t.question, t.quote, t.answer].some((v) => v && hasSecret(v)))
      continue
    const question = JSON.stringify({
      selection: scrub(t.question || t.quote || ''),
      ...(t.quote && t.question ? { quote: scrub(t.quote) } : {}),
    })
    const answer = scrub(t.answer)
    remaining -= question.length + answer.length
    if (remaining < 0) break
    const user = { role: 'user', content: question },
      assistant = { role: 'assistant', content: answer }
    if (withIds) {
      user.id = t.messageId || crypto.randomUUID()
      assistant.id = t.answerId || crypto.randomUUID()
    }
    messages.unshift(user, assistant)
  }
  return messages
}
const sse = { Accept: 'text/event-stream' }
const jsonResponse = (res) => res.headers.get('content-type')?.toLowerCase().includes('json')
const texts = (parts) =>
  Array.isArray(parts)
    ? parts
        .filter((p) => typeof p.text === 'string')
        .map((p) => p.text)
        .join('')
    : ''
function checkFinish(reason) {
  if (['tool_calls', 'function_call', 'tool_use', 'pause_turn'].includes(reason)) throw Error(pending())
  if (['length', 'max_tokens', 'content_filter', 'refusal', 'model_context_window_exceeded'].includes(reason))
    throw Error(tr('输出受限，本轮未完整结束。'))
}
function responseText(r) {
  ensure(r && !r.error && (!r.status || r.status === 'completed'), tr('Responses 未正常完成'))
  return (
    r.output_text ||
    r.output
      ?.filter((i) => i.type === 'message')
      .map((i) => texts(i.content))
      .join('') ||
    ''
  )
}

async function model({ c, post, input, history, emit, provider }) {
  const messages = [...history, { role: 'user', content: input }]
  const headers = c.stream ? { ...sse } : {}
  const body = { model: c.model, stream: c.stream }
  if (provider && c.kind === 'openai-chat') body.provider = provider
  if (c.kind === 'openai-responses') Object.assign(body, { input: messages, store: false })
  else body.messages = messages
  if (c.kind === 'anthropic') {
    headers['anthropic-version'] = '2023-06-01'
    body.max_tokens = 4096
  }
  const res = await post(body, headers)
  if (jsonResponse(res)) {
    const value = await readJson(res)
    ensure(!value.error, tr('模型返回错误'))
    if (c.kind === 'openai-chat') {
      const choice = value.choices?.[0]
      checkFinish(choice?.finish_reason)
      emit(choice?.message?.content)
    } else if (c.kind === 'anthropic') {
      checkFinish(value.stop_reason)
      emit(texts(value.content?.filter((p) => p.type === 'text')))
    } else emit(responseText(value))
    return
  }
  for await (const { event, value: v, done } of frames(res)) {
    if (done && c.kind === 'openai-chat') return
    if (done) break
    const type = v.type || event
    ensure(!v.error && type !== 'error', tr('模型返回错误'))
    if (c.kind === 'openai-chat') {
      const choice = v.choices?.[0]
      if (choice?.delta?.content) emit(choice.delta.content)
      checkFinish(choice?.finish_reason)
      if (choice?.finish_reason === 'stop') return
    } else if (c.kind === 'openai-responses') {
      if (type === 'response.output_text.delta') emit(v.delta)
      if (type === 'response.failed' || type === 'response.incomplete')
        throw Error(tr('Responses 未正常完成'))
      if (type === 'response.completed') {
        if (v.response) {
          const full = responseText(v.response)
          if (full) emit(full, true)
        }
        return
      }
    } else {
      if (type === 'content_block_delta' && v.delta?.type === 'text_delta') emit(v.delta.text)
      if (type === 'message_delta') checkFinish(v.delta?.stop_reason)
      if (type === 'message_stop') return
    }
  }
  throw Error(interrupted())
}

async function agUI({ post, input, history, sessionId, checkpoint, emit, messageId }) {
  const threadId = sessionId || crypto.randomUUID(),
    runId = crypto.randomUUID()
  const messages = [...history, { id: messageId, role: 'user', content: input }].map((m) => ({
    ...m,
    id: m.id || crypto.randomUUID(),
  }))
  const res = await post(
    { threadId, runId, state: {}, messages, tools: [], context: [], forwardedProps: {} },
    sse,
  )
  let started = false,
    answerId
  for await (const { value: v, done } of frames(res)) {
    if (done) break
    ensure(
      (!v.runId || v.runId === runId) && (!v.threadId || v.threadId === threadId),
      tr('AG-UI 会话或运行标识不匹配'),
    )
    if (v.type === 'RUN_ERROR') throw Error(tr('AG-UI 运行失败'))
    if (v.type === 'RUN_STARTED') {
      started = true
      continue
    }
    ensure(started, tr('缺少 AG-UI 运行开始事件'))
    if (['TEXT_MESSAGE_CONTENT', 'TEXT_MESSAGE_CHUNK'].includes(v.type) && v.delta) {
      if (v.messageId) answerId = identifier(v.messageId)
      emit(v.delta)
    }
    if (v.type === 'RUN_FINISHED') {
      if (v.outcome?.type === 'interrupt' || v.interrupt) throw Error(pending())
      checkpoint({ contextId: threadId, answerId })
      return
    }
  }
  throw Error(interrupted())
}

async function dify({ post, c, input, sessionId, emit, checkpoint }) {
  const user = sessionId?.user || crypto.randomUUID()
  const body = { query: input, user, inputs: {}, response_mode: c.stream ? 'streaming' : 'blocking' }
  let conversationId = sessionId?.conversationId
  if (conversationId) body.conversation_id = conversationId
  function remember(v) {
    if (v.conversation_id) {
      ensure(!conversationId || v.conversation_id === conversationId, tr('Dify 会话不匹配'))
      conversationId = identifier(v.conversation_id)
    }
  }
  function finish() {
    ensure(conversationId, tr('缺少 Dify 会话标识'))
    checkpoint({ contextId: { user, conversationId } })
  }
  const res = await post(body, c.stream ? sse : {})
  if (jsonResponse(res)) {
    const v = await readJson(res)
    remember(v)
    emit(v.answer)
    finish()
    return
  }
  let agentDeltas = false
  for await (const { value: v, done } of frames(res)) {
    if (done) break
    remember(v)
    if (v.event === 'error') throw Error(tr('Dify 调用失败'))
    if (v.event === 'agent_message') {
      agentDeltas = true
      emit(v.answer)
    }
    if (v.event === 'message' || v.event === 'message_replace')
      emit(v.answer, agentDeltas || v.event === 'message_replace')
    if (v.event === 'message_end') {
      finish()
      return
    }
  }
  throw Error(interrupted())
}

// Send JSON-RPC only to the configured endpoint. Never follow URLs supplied by a remote agent.
export async function a2a({
  c,
  post,
  input,
  sessionId,
  emit,
  checkpoint,
  stop,
  signal,
  pause,
  checkId = identifier,
}) {
  const modern = c.kind === 'a2a'
  async function rpc(method, params, cancel = false) {
    const id = crypto.randomUUID()
    const res = await post(
      { jsonrpc: '2.0', id, method, params },
      { 'A2A-Version': modern ? '1.0' : '0.3' },
      cancel,
    )
    const v = await readJson(res)
    ensure(v.jsonrpc === '2.0' && v.id === id, tr('A2A 回执不匹配'))
    if (v.error) throw Error(tr('A2A 调用失败 · ') + (Number(v.error.code) || tr('未知错误')))
    ensure(v.result, tr('A2A 缺少结果'))
    return v.result
  }
  const messageId = crypto.randomUUID()
  const message = modern
    ? { messageId, role: 'ROLE_USER', parts: [{ text: input }] }
    : { kind: 'message', messageId, role: 'user', parts: [{ kind: 'text', text: input }] }
  if (sessionId) message.contextId = checkId(sessionId)
  function context(value) {
    if (!value) return
    ensure(!sessionId || sessionId === value, tr('A2A 上下文不匹配'))
    sessionId = checkId(value)
    checkpoint({ contextId: sessionId })
  }
  const result = await rpc(modern ? 'SendMessage' : 'message/send', {
    message,
    configuration: modern ? { returnImmediately: true } : { blocking: false },
  })
  const direct = modern ? result.message : result.kind === 'message' ? result : null
  if (direct) {
    context(direct.contextId)
    emit(texts(direct.parts))
    return
  }
  let task = modern ? result.task : result
  const id = checkId(task?.id)
  stop(() => rpc(modern ? 'CancelTask' : 'tasks/cancel', { id }, true))
  for (let i = 0; i < 120; i++) {
    ensure(task.id === id, tr('返回的任务与原任务不一致'))
    context(task.contextId)
    const state = String(task.status?.state)
      .replace(/^TASK_STATE_/, '')
      .replaceAll('-', '_')
      .toUpperCase()
    if (['AUTH_REQUIRED', 'INPUT_REQUIRED'].includes(state)) throw Error(pending())
    if (state === 'COMPLETED') {
      const msg = task.history?.filter((m) => ['agent', 'ROLE_AGENT'].includes(m.role)).at(-1)
      const answer =
        task.artifacts?.map((a) => texts(a.parts)).join('\n') ||
        texts(msg?.parts) ||
        texts(task.status.message?.parts)
      if (answer) {
        emit(answer)
        return
      }
      if (i > 0) throw Error(tr('任务已完成，没有文本产物'))
    } else {
      ensure(['SUBMITTED', 'WORKING'].includes(state), tr('A2A 任务未正常完成'))
      await pause(Math.min(1000 + i * 250, 3000), signal)
    }
    const next = await rpc(modern ? 'GetTask' : 'tasks/get', { id, historyLength: 20 })
    task = next.task || next
  }
  throw Error(tr('等待超时，远端任务可能仍在运行'))
}

export async function textStream({ post, input, emit }) {
  const res = await post({ input }, { Accept: 'text/plain' })
  ensure(
    res.headers.get('content-type')?.toLowerCase().startsWith('text/plain'),
    tr('该接口须使用 text/plain 文本流'),
  )
  for await (const part of chunks(res)) if (part) emit(part)
}
const adapters = {
  'openai-chat': model,
  'openai-responses': model,
  anthropic: model,
  'ag-ui': agUI,
  dify,
  a2a,
  'a2a-0.3': a2a,
  text: textStream,
}
export async function execute({
  connection: c,
  token,
  input,
  history = [],
  messageId = crypto.randomUUID(),
  sessionId,
  signal = AbortSignal.timeout(360000),
  emit,
  checkpoint = () => {},
  stop = () => {},
  transport = fetch,
  pause = delay,
  provider,
}) {
  ensure(Object.hasOwn(protocols, c.kind) && Object.hasOwn(adapters, c.kind), tr('未知协议'))
  let length = 0
  function append(s, replace = false) {
    ensure(typeof s === 'string', tr('服务没有返回文本'))
    length = (replace ? 0 : length) + s.length
    ensure(length <= 150000, tr('输出过长，已停止接收'))
    emit(s, replace)
  }
  signal.throwIfAborted()
  if (history.length && (c.kind === 'text' || (c.kind.startsWith('a2a') && !sessionId))) {
    input = tr('仅作参考的历史对话\n') + JSON.stringify(history) + '\n' + input
  }
  await adapters[c.kind]({
    c,
    post: client(c, token, transport, signal),
    provider,
    input,
    history,
    messageId,
    sessionId,
    signal,
    emit: append,
    checkpoint,
    stop,
    pause,
  })
  ensure(length > 0, tr('任务已结束，没有收到文本'))
}
