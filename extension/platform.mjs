import { historyStorage } from './vault.mjs'
import { platform as base } from './standard-platform.mjs'
import { element, msg } from './history-menu.mjs'
import { icon } from './prefs.mjs'
import { approval, preset, routing } from './free-models.mjs'

const start = () => msg('试用免费模型', 'Try a free model')

export const platform = Object.freeze({
  ...base,
  historyStorage,
  destinationLabel: (c) => preset(c) && msg('云端 · 免费线路', 'Cloud · Free tier'),
  welcome(profile, { c, nonce, rule }) {
    document.getElementById('quickStart')?.remove()
    const first = profile.sample && !profile.centers.length
    if (!first && !preset(c)) return
    const reconnect = !first && !nonce
    const text = first
      ? start()
      : reconnect
        ? msg('重新授权个人密钥', 'Reconnect your key')
        : msg('选择其他免费线路', 'Other free routes')
    const button = element('button', text, 'more')
    button.id = 'quickStart'
    button.append(icon('external'))
    const hash = reconnect ? 'connections' : 'starter-' + encodeURIComponent(rule.id)
    button.onclick = () => chrome.tabs.create({ url: chrome.runtime.getURL('options.html#' + hash) })
    document.getElementById('questions').after(button)
  },
  setupCatalog(actions) {
    const policy = element('a', msg('隐私政策', 'Privacy policy'))
    policy.href = 'https://joegxx.github.io/SiteAgent/privacy.html#' + msg('zh', 'en')
    policy.target = '_blank'
    policy.rel = 'noopener noreferrer'
    document.getElementById('openHistory').before(policy, ' ')
    const limit = document.getElementById('retention')
    const row = element('div', null, 'actions')
    const button = element('button', start(), 'historyCap')
    button.id = 'tryFree'
    limit.before(row)
    row.append(button, limit)
    button.onclick = async () => {
      const { openStarter } = await import('./starter.mjs')
      openStarter(actions)
    }
    if (location.hash.startsWith('#starter-')) button.click()
  },
  bindingDialog(agent, authorize) {
    if (!preset(agent.connection)) return
    return async () => {
      const { openStarter } = await import('./starter.mjs')
      openStarter({ authorize }, agent)
    }
  },
  authorize(request) {
    const match = preset(request.agent.connection)
    if (!match) return base.authorize(request)
    return base.authorize({ ...request, requiredConsent: approval(match) })
  },
  execute(options) {
    const match = preset(options.connection)
    return match ? base.execute({ ...options, provider: routing(match) }) : base.execute(options)
  },
})
