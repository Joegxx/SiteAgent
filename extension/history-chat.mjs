// A history tab has no business tab. Revalidate only the saved route, the
// currently authorized destination and the archived conversation.
import { readSources } from './sources.mjs'
import { platform } from './platform.mjs'
import { contextURL } from './context-schema.mjs'
import { composeTurn, isFirstTurn, resolve } from './routes.mjs'
import { bindingKey, hostAccess } from './connections.mjs'
import { sameData } from './labels.mjs'
import { msg } from './history-menu.mjs'
import { watchTurn, timeoutMessage } from './turn-timeout.mjs'

const changed = () =>
  msg('会话已变更或被清理，请核对后重试。', 'Chat changed or removed. Check before retrying.')
const unavailable = () =>
  msg(
    '原专家或站点规则已变更，请核对配置和授权。',
    'Original agent or rule changed. Check configuration and access.',
  )
export function disabledReason(row) {
  if (row.single) return msg('原专家仅支持单轮问答。', 'The original agent supports single turns only.')
  if (!row.context || !row.contract)
    return msg('这条记录缺少原始参数，只能回看。', 'Original context is unavailable. View only.')
  if (row.dialog.turns.at(-1)?.pending)
    return msg('该会话正在回复，完成后可继续提问。', 'Wait for the current reply to finish.')
  return ''
}
export async function restore(row, checkStored = false) {
  const history = platform.localHistory
  // Legacy records may be inspected during recovery before they have an owner.
  // Visibility and the network send both require a verified account for scoped agents.
  if (row.owner && !history.visibleThread(row, await history.currentAccount()))
    throw Error(platform.accountChangedMessage?.() || changed())
  const reason = disabledReason(row)
  if (reason) throw Error(reason)
  const {
    profile,
    threads = [],
    keepHistory,
  } = await readSources(checkStored ? ['threads', 'keepHistory'] : ['keepHistory'])
  if (history.optional && keepHistory !== true) throw Error(changed())
  if (checkStored) {
    const saved = threads.find((r) => r.id === row.id)
    if (
      !saved ||
      saved.owner !== row.owner ||
      !sameData(saved.dialog, row.dialog) ||
      saved.contract !== row.contract
    )
      throw Error(changed())
  }
  const config = platform.activeConfig(profile)
  const context = row.context
  const route = config.rules.find((r) => r.id === context.ruleId && r.source === row.source)
  if (!route) throw Error(unavailable())
  const address = context.location
    ? context.location.origin + context.location.path
    : 'https://' + route.host + route.path
  const { rule, choices } = resolve(config, address, row.agentId)
  const agent = choices.find((a) => a.id === row.agentId && a.source === row.source)
  if (
    rule !== route ||
    !agent ||
    agent.ui?.multiTurn === false ||
    (rule.context && !contextURL(rule, new URL(address)))
  )
    throw Error(unavailable())
  const c = agent.connection
  const binding = bindingKey(row.source, agent)
  const session = await chrome.storage.session.get([binding, 'blocked'])
  const nonce = session[binding]?.nonce
  if (history.allowed && !history.allowed(agent, address, session)) throw Error(unavailable())
  const proof = history.proof ? await history.proof(row.id, session[binding]?.token) : nonce
  if (
    history.proof &&
    ((!session[binding] && row.source !== 'local') || (c.auth !== 'none' && !session[binding]?.token))
  )
    throw Error(
      msg(
        '请在连接与凭据中重新授权原接口，再继续追问。',
        'Reauthorize the original endpoint in Connections to continue.',
      ),
    )
  if ((await history.key(history.signature(agent, rule, proof, context))) !== row.contract)
    throw Error(unavailable())
  if (history.requiresSession?.(c) && !row.dialog.sessionId)
    throw Error(msg('缺少原专家会话标识，只能回看。', 'Original remote session unavailable. View only.'))
  return { agent, rule, nonce, c }
}
export async function follow(row, question, job, notify, live) {
  const { agent, rule, nonce, c } = await restore(row, true)
  if (platform.usesAccount?.(agent) && !row.owner) throw Error(platform.accountChangedMessage())
  const history = platform.history(row.dialog.turns, c)
  let sessionId = row.dialog.sessionId,
    timer,
    turn
  const verify = async () => {
    signal.throwIfAborted()
    await restore(row, true)
    signal.throwIfAborted()
  }
  // Serialize checkpoints so a delayed partial answer cannot replace the final one.
  let pending = Promise.resolve()
  const save = (previous) => {
    const message = { kind: 'history', action: 'follow', id: row.id, turn: { ...turn }, previous, sessionId }
    pending = pending.then(async () => {
      const result = await chrome.runtime.sendMessage(message).catch(() => null)
      if (!result?.ok || !result.kept) {
        job.controller.abort()
        return false
      }
      return true
    })
    return pending
  }
  const timeout = watchTurn(job.controller)
  const { signal } = timeout
  try {
    signal.throwIfAborted()
    if (!(await chrome.permissions.contains(hostAccess(c.url))))
      throw Error(msg('请先在插件选项中授权原专家接口。', 'Grant the original endpoint access in settings.'))
    const token = await platform.authorize({ agent, source: row.source, nonce, signal, verify, notify })
    await verify()
    if (platform.usesAccount?.(agent)) await platform.checkAccount(c, token, row.owner)
    const { input, opening } = composeTurn(
      agent,
      question,
      rule,
      row.context.values,
      row.context.selection || '',
      isFirstTurn(agent, row.dialog),
      platform.promptIdentity?.(token),
      null,
      platform.needsTask?.(agent, sessionId),
    )
    turn = { question, quote: '', answer: '', at: Date.now(), messageId: crypto.randomUUID(), pending: true }
    if (opening) turn.opening = opening
    if (!(await save(row.dialog.turns.at(-1).messageId))) {
      turn = null
      throw Error(changed())
    }
    job.sent = true
    notify('')
    signal.throwIfAborted()
    await platform.execute({
      connection: c,
      token,
      input,
      history,
      messageId: turn.messageId,
      sessionId: sessionId || undefined,
      signal,
      checkpoint: ({ contextId, answerId }) => {
        if (answerId) turn.answerId = answerId
        if (contextId) sessionId = contextId
        save()
      },
      emit: timeout.receive((value, replace) => {
        const first = !turn.answer
        turn.answer = (replace ? '' : turn.answer) + value
        live(turn.answer)
        if (first) save()
        else if (!timer)
          timer = setTimeout(() => {
            timer = undefined
            save()
          }, 600)
      }),
      stop: (fn) => {
        job.cancel = fn
      },
    })
    signal.throwIfAborted()
  } catch (e) {
    const message = job.stopping
      ? msg('已停止接收本轮回复。', 'Stopped receiving the reply.')
      : signal.reason?.name === 'TimeoutError'
        ? timeoutMessage(turn)
        : e.name === 'TimeoutError'
          ? msg('等待回复超时，请核对结果。', 'Timed out. Check the result.')
          : e instanceof TypeError || e instanceof SyntaxError
            ? msg('连接异常，请核对本轮状态。', 'Connection failed. Check this turn.')
            : platform.describeError?.(e) || e.message
    if (turn) turn.error = message
    await platform.onFailure?.(e, c, sessionId)
    if (!turn) throw Error(message)
  } finally {
    timeout.close()
    clearTimeout(timer)
    if (turn) {
      turn.pending = false
      if (!(await save()))
        throw Error(
          msg('未能保存本轮，请核对记录及容量上限。', 'Could not save. Check the record and storage limit.'),
        )
    }
  }
}
