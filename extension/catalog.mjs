import { contextPolicy } from './agent-schema.mjs'
import { tr } from './i18n.mjs'
import { validate, defaultRetention } from './routes.mjs'

export function initialConfig() {
  return {
    schema: 1,
    revision: 1,
    retention: { ...defaultRetention },
    agents: [
      {
        id: 'assistant',
        name: tr('本地助手'),
        task: tr('根据问题和提供的资料回答，说明不确定之处。'),
        connection: {
          kind: 'openai-chat',
          url: 'http://127.0.0.1:11434/v1/chat/completions',
          model: 'qwen3:8b',
          auth: 'none',
          stream: true,
        },
        ui: {
          icon: 'chat',
          summary: tr('解读网页选文，或直接提问。'),
          greeting: '',
          questions: [tr('概括这段文字的要点'), tr('解释其中的专业术语')],
          multiTurn: true,
          collapsed: true,
        },
      },
    ],
    rules: [
      {
        id: 'private',
        title: tr('支付页禁用示例'),
        host: 'pay.example.com',
        path: '/',
        priority: 90,
        enabled: true,
        agents: [],
      },
      {
        id: 'docs',
        title: tr('文档站示例'),
        host: 'docs.example.com',
        path: '/',
        priority: 50,
        enabled: true,
        agents: ['assistant'],
        floating: true,
      },
      {
        id: 'any',
        title: tr('其他网页'),
        host: '*',
        path: '/',
        priority: 0,
        enabled: true,
        agents: ['assistant'],
      },
    ],
  }
}
export const maxBytes = 180000
export function checkCatalog(snapshot) {
  validate(snapshot)
  contextPolicy.checkCatalog?.(snapshot)
  // Registry and local documents can only define standard connections.
  if (snapshot.agents.some((a) => !Object.hasOwn(a, 'connection'))) throw Error(tr('未知调用协议'))
  if (new TextEncoder().encode(JSON.stringify(snapshot)).length > maxBytes)
    throw Error(tr('配置超过容量限制'))
  return snapshot
}

export { sourceLabel, choiceLabel, sameData } from './labels.mjs'
