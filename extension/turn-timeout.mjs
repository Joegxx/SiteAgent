import { tr } from './i18n.mjs'

const idleMs = 6 * 60 * 1000

// Keep the request's original signal throughout the stream. Replacing it on
// each chunk would leave fetch listening to the very first timeout.
export function watchTurn(controller) {
  const { signal } = controller
  let timer
  function clear() {
    clearTimeout(timer)
    timer = undefined
  }
  function restart() {
    clear()
    timer = setTimeout(() => {
      controller.abort(new DOMException('Turn idle timeout', 'TimeoutError'))
    }, idleMs)
  }
  if (!signal.aborted) restart()
  signal.addEventListener('abort', clear, { once: true })
  return {
    signal,
    // Login and page verification have their own budget. Only reply text
    // extends the new one, never SSE keepalives or session checkpoints.
    receive(emit) {
      signal.throwIfAborted()
      restart()
      return (value, replace) => {
        if (timer === undefined || signal.aborted) return
        if (value) restart()
        emit(value, replace)
      }
    },
    close() {
      clear()
      signal.removeEventListener('abort', clear)
    },
  }
}

export function timeoutMessage(turn) {
  if (!turn) return tr('准备请求超时，本轮未发送。请检查登录状态后重试。')
  return turn.answer
    ? tr('已连续 6 分钟没有新内容，已保留收到的回复。请先核对本轮状态，避免重复提交。')
    : tr('已等待 6 分钟，尚未收到回复。请先核对本轮状态，避免重复提交。')
}
