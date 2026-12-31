// Static routing. Never probe a user's location or delegate endpoint selection to a page.
const router = 'https://openrouter.ai/api/v1/chat/completions'
const mainland = 'https://api.siliconflow.cn/v1/chat/completions'
export const presets = [
  { id: 'glm-z1-9b', name: 'GLM-Z1-9B', model: 'THUDM/GLM-Z1-9B-0414', url: mainland, region: 'CN' },
  {
    id: 'glm-5-3',
    name: 'GLM-5.3',
    model: 'z-ai/glm-5.3:free',
    url: router,
    region: 'other',
    provider: 'decart',
    zdr: true,
  },
  {
    id: 'intellect-4',
    name: 'INTELLECT-4',
    model: 'prime-intellect/intellect-4:free',
    url: router,
    region: 'other',
    provider: 'primeintellect',
  },
  {
    id: 'flint-1-1',
    name: 'Flint 1.1',
    model: 'recursive/flint-v1.1:free',
    url: router,
    region: 'other',
    provider: 'recursive',
  },
]

export function preset(c) {
  return c.kind === 'openai-chat' && presets.find((p) => p.url === c.url && p.model === c.model)
}

// Only a local suggestion for the picker. Never apply it to saved agents or messages.
export function suggestRegion(zone, locale) {
  if (['Asia/Shanghai', 'Asia/Urumqi', 'Asia/Chongqing', 'Asia/Harbin', 'Asia/Kashgar', 'PRC'].includes(zone))
    return 'CN'
  if (!zone || zone === 'UTC' || zone === 'Etc/UTC') {
    try {
      if (new Intl.Locale(locale).region === 'CN') return 'CN'
    } catch {}
  }
  return 'other'
}

export function validKey(p, token) {
  if (typeof token !== 'string') return false
  return p.region === 'CN' ? /^sk-(?!or-)[!-~]+$/.test(token) : /^sk-or-[!-~]+$/.test(token)
}

// The session binding key already pins the source, agent, protocol, URL, model and auth.
// Bump this revision if the recipients or purposes change.
export const approval = (p) => 'free-v1/' + (p.provider || 'siliconflow')
export function routing(p) {
  if (!p.provider) return undefined
  return {
    only: [p.provider],
    data_collection: 'deny',
    ...(p.zdr ? { zdr: true } : {}),
    allow_fallbacks: false,
    max_price: { prompt: 0, completion: 0, request: 0 },
  }
}
