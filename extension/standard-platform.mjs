import { taskDefault } from './standard-agent-schema.mjs'
import { watchPage } from './watch-elements.mjs'
// Static entry point. An alternate distribution supplies its own implementation
// when packaging. Web pages and remote snapshots cannot select an adapter.
import { tr } from './i18n.mjs'
import { activeConfig, synchronize, registerCenter, updateSource, saveLocal } from './sync.mjs'
import { inspectPage } from './page.mjs'
import { bindingKey } from './connections.mjs'
import { execute, historyMessages } from './protocols.mjs'

import { createHistory } from './history-store.mjs'
import { key } from './task-context.mjs'
import { setupHistoryMenu } from './history-menu.mjs'

const localHistory = createHistory({
  optional: true,
  scopeFields: (rule, agent) => [rule.additionalPaths, rule.isolatePaths, rule.context, agent.taskMode],
  // Bind the contract to this chat and the original authorization. Do not
  // persist the token or a reusable cross-chat credential identifier.
  proof: (id, token) => (token ? key(JSON.stringify([id, token])) : null),
})

export const platform = Object.freeze({
  storageKey: 'profile',
  picker: true,
  recordToEditor: true,
  localHistory,
  setupPanel(current) {
    return setupHistoryMenu(current, localHistory, undefined, this.historyStorage)
  },
  // Some servers answer without returning a reusable conversation identifier.
  needsTask: (agent, sessionId) => !agent.taskMode && !sessionId && taskDefault(agent) === 'first',
  threadIdentity: (_agent, c) => [c.kind, c.url, c.model, c.auth],
  activeConfig,
  inspectPage,
  watchPage,
  onAlarm: () => synchronize({ force: true }),
  control(message, sender, options) {
    if (!options) return
    switch (message.kind) {
      case 'sync':
        return synchronize({ force: true, id: message.id })
      case 'register':
        return registerCenter(message.center, message.auth, message.id)
      case 'source':
        return updateSource(message.id, message.patch)
      case 'local':
        return saveLocal(message.snapshot)
    }
  },
  async authorize({ agent, source, nonce, requiredConsent }) {
    const key = bindingKey(source, agent)
    const binding = (await chrome.storage.session.get(key))[key]
    if (
      (requiredConsent && binding?.consent !== requiredConsent) ||
      (!binding && (source !== 'local' || agent.connection.auth !== 'none'))
    )
      throw Error(tr('请先在选项的「连接与凭据」中核对并授权此接口。'))
    if (binding?.nonce !== nonce) throw Error(tr('授权已变化，请核对后重新提问。'))
    return binding?.token
  },
  history: (turns, c) => historyMessages(turns, c.kind === 'ag-ui'),
  execute,
})
