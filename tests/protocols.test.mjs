import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execute, historyMessages } from '../extension/protocols.mjs'
import { protocols } from '../extension/connections.mjs'
import { frames } from '../extension/http.mjs'

const sse = (...events) =>
  new Response(events.map((v) => 'data: ' + (v === '[DONE]' ? v : JSON.stringify(v)) + '\r\n\r\n').join(''), {
    headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
  })
const json = (body) => Response.json(body)
const history = [
  { role: 'user', content: '之前的问题' },
  { role: 'assistant', content: '之前的回答' },
]
function run(kind, reply, options = {}) {
  let answer = '',
    contextId
  const calls = []
  const connection = {
    kind,
    url: 'https://api.example.com/agent',
    auth: 'bearer',
    model: 'model',
    stream: true,
    ...options.connection,
  }
  const transport = async (url, init) => {
    assert.equal(url, connection.url)
    assert.equal(init.redirect, 'error')
    assert.equal(init.credentials, 'omit')
    assert.equal(init.referrerPolicy, 'no-referrer')
    assert.equal(init.method, 'POST')
    const req = { body: JSON.parse(init.body), headers: init.headers }
    calls.push(req)
    return typeof reply === 'function' ? reply(req.body, calls.length) : reply
  }
  const result = execute({
    input: '当前问题',
    history,
    token: 'example',
    pause: async () => {},
    transport,
    emit: (s, replace) => {
      answer = (replace ? '' : answer) + s
    },
    checkpoint: (state) => {
      contextId = state.contextId
    },
    ...options,
    connection,
  })
  return result.then(() => ({ answer, calls, contextId, body: calls[0].body, headers: calls[0].headers }))
}
test('OpenAI Chat · messages, streamed deltas, DONE and usage-only chunks', async () => {
  const r = await run(
    'openai-chat',
    sse(
      { choices: [{ delta: { role: 'assistant' } }] },
      { choices: [{ delta: { content: '答案' } }] },
      { choices: [] },
      '[DONE]',
    ),
  )
  assert.equal(r.headers.Authorization, 'Bearer example')
  assert.equal(r.answer, '答案')
  assert.deepEqual(r.body, {
    model: 'model',
    messages: [...history, { role: 'user', content: '当前问题' }],
    stream: true,
  })
})
test('OpenAI Chat · nonstreaming and no auth', async () => {
  const r = await run(
    'openai-chat',
    json({ choices: [{ message: { content: 'done' }, finish_reason: 'stop' }] }),
    { connection: { auth: 'none', stream: false } },
  )
  assert.equal(r.answer, 'done')
  assert.equal(r.body.stream, false)
  assert.equal(r.headers.Authorization, undefined)
})
const output = [
  { type: 'reasoning', summary: [] },
  { type: 'message', content: [{ type: 'output_text', text: '完整输出' }] },
]
test('Responses · replay bounded history and replace partial text with final answer', async () => {
  const r = await run(
    'openai-responses',
    sse(
      { type: 'response.output_text.delta', delta: '完整' },
      { type: 'response.completed', response: { status: 'completed', output } },
    ),
  )
  assert.equal(r.body.store, false)
  assert.equal(r.body.input.length, 3)
  assert.equal(r.answer, '完整输出')
  assert.equal((await run('openai-responses', json({ output }))).answer, '完整输出')
})
test('Anthropic · x-api-key, text only, stream and JSON', async () => {
  const r = await run(
    'anthropic',
    sse(
      { type: 'ping' },
      { type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: 'hidden' } },
      { type: 'content_block_delta', delta: { type: 'text_delta', text: '结果' } },
      { type: 'message_stop' },
    ),
    { connection: { auth: 'x-api-key' } },
  )
  assert.equal(r.headers['x-api-key'], 'example')
  assert(!r.headers.Authorization && r.headers['anthropic-version'] && r.body.max_tokens)
  assert.equal(r.answer, '结果')
  const complete = await run('anthropic', json({ content: [{ type: 'text', text: 'JSON' }] }))
  assert.equal(complete.answer, 'JSON')
})
test('AG-UI · HTTP run, thread continuity, ignore tool arguments, verify run identity', async () => {
  const r = await run(
    'ag-ui',
    ({ runId, threadId }) =>
      sse(
        { type: 'RUN_STARTED', runId, threadId },
        { type: 'TOOL_CALL_ARGS', delta: 'internal' },
        { type: 'TEXT_MESSAGE_CONTENT', messageId: 'm', delta: 'hello' },
        { type: 'TEXT_MESSAGE_CHUNK', messageId: 'm', delta: ' world' },
        { type: 'RUN_FINISHED', runId, threadId },
      ),
    { sessionId: 'thread' },
  )
  assert.equal(r.answer, 'hello world')
  assert.equal(r.contextId, 'thread')
  assert.equal(r.body.threadId, 'thread')
  assert.deepEqual(r.body.tools, [])
  assert.equal(new Set(r.body.messages.map((m) => m.id)).size, 3)
  await assert.rejects(run('ag-ui', sse({ type: 'RUN_STARTED', runId: 'wrong' })), /不匹配/)
  await assert.rejects(run('ag-ui', sse({ type: 'RUN_ERROR' })), /运行失败/)
})
test('Dify · streaming Agent final message replaces deltas, blocking Chat continues with the same user', async () => {
  const r = await run(
    'dify',
    sse(
      { event: 'agent_thought', thought: 'hidden' },
      { event: 'agent_message', answer: '结果' },
      { event: 'message', answer: '结果。' },
      { event: 'message_end', conversation_id: 'c1' },
    ),
  )
  assert.equal(r.answer, '结果。')
  assert.equal(r.body.response_mode, 'streaming')
  assert(!r.body.conversation_id)
  const next = await run('dify', json({ answer: '后续', conversation_id: 'c1' }), {
    connection: { stream: false },
    sessionId: r.contextId,
  })
  assert.equal(next.body.user, r.body.user)
  assert.equal(next.body.conversation_id, 'c1')
  assert.equal(next.body.response_mode, 'blocking')
  assert.equal(next.answer, '后续')
  await assert.rejects(
    run('dify', json({ answer: 'oops', conversation_id: 'c2' }), { sessionId: r.contextId }),
    /不匹配/,
  )
})
test('Dify · ordinary message deltas accumulate and message_replace overwrites text', async () => {
  const r = await run(
    'dify',
    sse(
      { event: 'message', answer: 'a', conversation_id: 'c1' },
      { event: 'message', answer: 'b' },
      { event: 'message_end' },
    ),
  )
  assert.equal(r.answer, 'ab')
  const replaced = await run(
    'dify',
    sse(
      { event: 'message', answer: 'a', conversation_id: 'c1' },
      { event: 'message_replace', answer: 'b' },
      { event: 'message_end' },
    ),
  )
  assert.equal(replaced.answer, 'b')
})
for (const kind of ['a2a', 'a2a-0.3']) {
  const modern = kind === 'a2a'
  const rpc = (id, result) => json({ jsonrpc: '2.0', id, result })
  test(kind + ' · direct message with context', async () => {
    const r = await run(
      kind,
      ({ id }) => {
        const message = {
          kind: 'message',
          role: modern ? 'ROLE_AGENT' : 'agent',
          contextId: 'ctx',
          parts: [{ text: '直接回复' }],
        }
        return rpc(id, modern ? { message } : message)
      },
      { sessionId: 'ctx' },
    )
    assert.equal(r.headers['A2A-Version'], modern ? '1.0' : '0.3')
    assert.equal(r.body.method, modern ? 'SendMessage' : 'message/send')
    assert.equal(r.body.params.message.role, modern ? 'ROLE_USER' : 'user')
    assert.equal(r.body.params.message.contextId, 'ctx')
    assert.equal(r.answer, '直接回复')
    assert.equal(r.contextId, 'ctx')
  })
  test(kind + ' · async task polling, artifacts and cancellation', async () => {
    let cancel
    const r = await run(
      kind,
      ({ id }, n) => {
        const task = {
          id: 'task',
          contextId: 'context',
          status: { state: n === 1 ? 'working' : 'completed' },
          artifacts: n === 1 ? [] : [{ parts: [{ text: '产物' }] }],
        }
        return rpc(id, modern && n === 1 ? { task } : task)
      },
      {
        stop: (fn) => {
          cancel = fn
        },
      },
    )
    assert.equal(r.answer, '产物')
    assert.equal(r.calls[1].body.method, modern ? 'GetTask' : 'tasks/get')
    assert.equal(r.contextId, 'context')
    await cancel()
    assert.equal(r.calls[2].body.method, modern ? 'CancelTask' : 'tasks/cancel')
  })
  test(kind + ' · wrong id, mismatched context and human confirmation are never accepted', async () => {
    await assert.rejects(run(kind, rpc('wrong', {})), /回执/)
    await assert.rejects(
      run(
        kind,
        ({ id }) => {
          const task = { id: 'task', contextId: 'other', status: { state: 'completed' } }
          return rpc(id, modern ? { task } : task)
        },
        { sessionId: 'old' },
      ),
      /上下文/,
    )
    await assert.rejects(
      run(kind, ({ id }) => {
        const task = { id: 'task', status: { state: 'TASK_STATE_AUTH_REQUIRED' } }
        return rpc(id, modern ? { task } : task)
      }),
      /授权/,
    )
  })
}
test('HTTP text · one input, opt-in replay, no cookies', async () => {
  const r = await run('text', new Response('文本流'), { history: [] })
  assert((await run('text', new Response('文本流'))).body.input.includes('之前的问题'))
  assert.deepEqual(r.body, { input: '当前问题' })
  assert.equal(r.answer, '文本流')
})
test('SSE · handles split UTF-8, CRLF, comments and multiline data', async () => {
  const content = ': ok\r\nevent: custom\r\ndata: {"text":\r\ndata: "你好 🌐"}\r\n\r\n'
  const stream = new ReadableStream({
    start(controller) {
      for (const byte of new TextEncoder().encode(content)) controller.enqueue(Uint8Array.of(byte))
      controller.close()
    },
  })
  const res = new Response(stream, { headers: { 'content-type': 'text/event-stream' } })
  assert.deepEqual(await Array.fromAsync(frames(res)), [{ event: 'custom', value: { text: '你好 🌐' } }])
})
test('Incomplete streams, tool requirements, bad status and excessive text fail explicitly', async () => {
  await assert.rejects(run('openai-chat', sse({ choices: [{ delta: { content: 'partial' } }] })), /中断/)
  await assert.rejects(run('openai-chat', sse({ choices: [{ finish_reason: 'tool_calls' }] })), /工具/)
  await assert.rejects(run('openai-responses', sse({ type: 'response.incomplete' })), /未正常/)
  await assert.rejects(run('anthropic', sse({ type: 'error' })), /错误/)
  await assert.rejects(run('dify', sse({ event: 'error' })), /失败/)
  await assert.rejects(run('text', new Response('x'.repeat(150001))), /过长/)
  await assert.rejects(
    run('text', new Response('secret error', { status: 401 })),
    (e) => e.message.includes('401') && !e.message.includes('secret error'),
  )
})
test('No request on abort, missing key, unknown protocol or insecure URL', async () => {
  let calls = 0
  const post = () => {
    calls++
    return json({})
  }
  await assert.rejects(run('openai-chat', post, { signal: AbortSignal.abort() }))
  await assert.rejects(run('text', post, { token: '' }), /密钥/)
  await assert.rejects(run('text', post, { connection: { url: 'http://example.com' } }))
  await assert.rejects(run('__proto__', post), /协议/)
  assert.equal(calls, 0)
})
test('History contains only complete sanitized pairs and is bounded', () => {
  const good = { question: '提问', quote: '节选', answer: '联系 demo@example.org' }
  const messages = historyMessages([
    good,
    { ...good, pending: true },
    { ...good, error: '失败' },
    { ...good, answer: 'password=examplevalue' },
  ])
  assert.equal(messages.length, 2)
  assert.equal(messages[1].content, '联系 [邮箱]')
  assert.equal(historyMessages(Array(20).fill(good)).length, 12)
  assert.equal(historyMessages([{ ...good, answer: 'x'.repeat(10100) }]).length, 0)
})
test('Every selectable protocol has a working adapter', async () => {
  for (const kind of Object.keys(protocols)) {
    await assert.rejects(run(kind, new Response(null, { status: 403 })), /HTTP 403/)
  }
})
test('AG-UI · replay stable message identities across turns', async () => {
  const turns = [{ messageId: 'q', answerId: 'a', question: 'query', answer: 'answer' }]
  const r = await run(
    'ag-ui',
    ({ runId, threadId }) =>
      sse(
        { type: 'RUN_STARTED', runId, threadId },
        { type: 'TEXT_MESSAGE_CONTENT', messageId: 'next', delta: 'response' },
        { type: 'RUN_FINISHED', runId, threadId },
      ),
    { history: historyMessages(turns, true), messageId: 'new' },
  )
  assert.deepEqual(
    r.body.messages.map((m) => m.id),
    ['q', 'a', 'new'],
  )
  assert(!historyMessages(turns).some((m) => m.id))
})
