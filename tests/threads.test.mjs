import { test } from 'node:test'
import assert from 'node:assert/strict'
import { archive, prune, limits, byteSize } from '../extension/threads.mjs'
import { shouldSend, sendChord } from '../extension/prefs.mjs'
import { checkRetention } from '../extension/routes.mjs'
const row = (n, count = 1, text = '答复') => ({
  tabId: n,
  key: 'key' + n,
  agentId: 'assistant',
  scope: 's',
  dialog: {
    sessionId: 'id' + n,
    turns: Array.from({ length: count }, (_, i) => ({ question: String(i + 1), quote: '', answer: text })),
  },
})
test('团队阈值有硬上限，个人配置只能缩小团队存储', () => {
  assert.deepEqual(limits(), { chats: 10, turns: 20, kb: 1024 })
  assert.deepEqual(limits(undefined, { chats: 3, turns: 50, kb: 256 }), { chats: 3, turns: 20, kb: 256 })
  for (const patch of [
    { kb: 0 },
    { kb: 3073 },
    { turns: 51 },
    { turns: 3.5 },
    { chats: 31 },
    { other: true },
    { kb: '1024' },
  ])
    assert.throws(() => checkRetention({ ...limits(), ...patch }))
})
test('百个对话 × 百轮按时序只保留最近 10 个对话，每个 20 轮，不截断问答', () => {
  const sample = Array.from({ length: 100 }, (_, i) => row(100 - i, 100))
  const data = prune(sample, limits())
  assert.equal(data.length, 10)
  assert.equal(data.at(-1).tabId, 91)
  for (const d of data) {
    assert.equal(d.dialog.turns.length, 20)
    assert.equal(d.dialog.turns[0].question, '81')
    assert.equal(d.dialog.turns.at(-1).question, '100')
  }
  assert(byteSize(data) <= 1024 * 1024)
})
test('中文、emoji、换行、超长回复按序列化后的实际 UTF-8 字节清理', () => {
  const sample = [row(9, 20, '消息🚄\n'.repeat(1111)), row(8, 4)]
  const pruned = prune(sample, { chats: 2, turns: 20, kb: 64 })
  assert(pruned[0].dialog.turns.length > 1 && pruned[0].dialog.turns.length < 20)
  assert.equal(pruned.at(-1).tabId, 9)
  assert.equal(pruned[0].dialog.turns.at(-1).question, '20')
  assert(Buffer.byteLength(JSON.stringify(pruned)) <= 65536)
  const huge = prune([row(1, 1, '超'.repeat(150000))], { chats: 2, turns: 20, kb: 64 })
  assert.equal(huge[0].dialog.sessionId, 'id1')
  assert.deepEqual(huge[0].dialog.turns, [])
})
test('清除时作废未完成请求，迟到的回答不能恢复已删记录，关页仅清对应标签', async () => {
  const values = {}
  globalThis.chrome = {
    tabs: { get: async (id) => ({ id }) },
    storage: {
      local: { get: async () => ({}) },
      session: {
        get: async () => structuredClone(values),
        set: async (obj) => Object.assign(values, structuredClone(obj)),
      },
    },
  }
  try {
    const save = (n) => archive({ ...row(n), action: 'save', epoch: 0 })
    await Promise.all([save(1), save(2), save(3)])
    await save(1)
    assert.deepEqual(
      values.threads.map((t) => t.tabId),
      [1, 3, 2],
    )
    await archive({ action: 'close', tabId: 3 })
    assert.deepEqual(
      values.threads.map((t) => t.tabId),
      [1, 2],
    )
    await archive({ action: 'clear' })
    assert.equal((await save(1)).ok, false)
    assert.deepEqual(values.threads, [])
  } finally {
    delete globalThis.chrome
  }
})
test('中文候选、换行和个人发送快捷键', () => {
  const event = { key: 'Enter' }
  assert(shouldSend(event, 'enter'))
  for (const e of [{ isComposing: true }, { keyCode: 229 }, { shiftKey: true }, { ctrlKey: true }])
    assert(!shouldSend({ ...event, ...e }, 'enter'))
  assert.equal(sendChord('Win32'), 'Ctrl + Enter')
  assert.equal(sendChord('Windows'), 'Ctrl + Enter')
  assert.equal(sendChord('macOS'), '⌘ + Enter')
  assert.equal(sendChord('MacIntel'), '⌘ + Enter')
  assert(shouldSend({ ...event, ctrlKey: true }, 'mod'))
  for (const flag of [
    { shiftKey: true },
    { repeat: true },
    { isComposing: true },
    { keyCode: 229 },
    { altKey: true },
  ])
    assert(!shouldSend({ ...event, ctrlKey: true, ...flag }, 'mod'))
  assert(!shouldSend({ ...event, repeat: true }, 'enter'))
  assert(shouldSend({ ...event, metaKey: true }, 'mod'))
  assert(!shouldSend(event, 'mod'))
})
