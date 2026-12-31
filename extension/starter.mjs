import { element as el, msg } from './history-menu.mjs'
import { sameData, checkCatalog } from './catalog.mjs'
import { activeConfig } from './sync.mjs'
import { approval, preset, presets, suggestRegion, validKey } from './free-models.mjs'

function link(text, url) {
  const a = el('a', text + ' ↗')
  a.href = url
  a.target = '_blank'
  a.rel = 'noopener noreferrer'
  return a
}

// Never add a cloud destination to a deny rule, a remote source, or a rule
// that supplies site fields, structured selections or an opening prompt.
function eligible(r) {
  return r.enabled && r.agents.length && !r.params?.length && !r.context && !r.initialPrompt
}

function assistant(p) {
  const code = p.provider === 'recursive'
  return {
    id: p.id,
    name: p.name,
    task: msg(
      '根据问题和提供的资料回答，说明不确定之处。',
      'Answer using the supplied material. Flag uncertainty.',
    ),
    connection: { kind: 'openai-chat', url: p.url, model: p.model, auth: 'bearer', stream: true },
    ui: {
      icon: code ? 'code' : 'compass',
      greeting: '',
      summary:
        p.region === 'CN'
          ? msg('通过硅基流动提问。仅发送可公开的内容。', 'Via SiliconFlow. Send public information only.')
          : msg(
              '通过 OpenRouter 提问。仅发送可公开的内容。',
              'Via OpenRouter. Send public information only.',
            ),
      multiTurn: true,
      collapsed: true,
      questions: code
        ? [
            msg('用例子解释异步任务', 'Explain async tasks with an example'),
            msg('如何读懂一段陌生代码？', 'How do I read unfamiliar code?'),
          ]
        : [
            msg('用日常例子解释复利', 'Explain compound interest with an example'),
            msg('如何判断一篇文章的可信度？', 'How do I check a source?'),
          ],
    },
  }
}

export function plan(profile, agent, ruleId) {
  const next = structuredClone(profile.local)
  const rule = next.rules.find((r) => r.id === ruleId && eligible(r))
  if (!rule) throw Error(msg('请选择不附带页面参数的可用规则。', 'Select a rule without page fields.'))
  const found = next.agents.find((a) => a.id === agent.id)
  if (
    profile.centers.some((c) => c.snapshot?.agents.some((a) => a.id === agent.id)) ||
    (found && !sameData(found, agent))
  ) {
    throw Error(
      msg(
        '专家 ID 已被占用。请在目录中核对原有配置。',
        'This agent ID is in use. Review the existing entry.',
      ),
    )
  }
  if (found && rule.agents.includes(agent.id)) return null
  if (!found) next.agents.push(agent)
  rule.agents.push(agent.id)
  next.revision++
  checkCatalog(next)
  activeConfig(profile, next)
  return next
}

const router = 'https://openrouter.ai'
const providers = {
  decart: ['Decart', 'https://cogito.decart.ai/legal/privacy', 'https://cogito.decart.ai/legal/terms'],
  primeintellect: [
    'Prime Intellect',
    'https://www.primeintellect.ai/privacy-policy',
    'https://www.primeintellect.ai/terms-of-service',
  ],
  recursive: [
    'Recursive',
    'https://recursive.com/legal/privacy-policy',
    'https://recursive.com/legal/terms-of-use',
  ],
}
const silicon = 'https://docs.siliconflow.cn/docs/legals/'
function disclosure(box, p) {
  const cn = p.region === 'CN'
  const [host, privacy, terms] = cn
    ? [msg('硅基流动', 'SiliconFlow'), silicon + 'privacy-policy', silicon + 'terms-of-service']
    : providers[p.provider]
  const target = cn ? host : 'OpenRouter → ' + host
  const heading = el('strong', target)
  const details = el(
    'p',
    msg(
      '发送后，以上服务将处理问题、引用、已配置的提示和页面字段，以及本对话的近期问答，用于生成回复。只发送可公开的内容。',
      'To answer, these services receive your question, quote, configured prompts and page fields, and recent turns in this chat. Send public content only.',
    ),
  )
  const policy = cn
    ? msg(
        '中国站需实名认证。平台记录调用日志，开启增强诊断后可留存内容。授权前请核对模型仍免费。',
        'Identity verification is required. The service logs usage and can retain content for enhanced diagnostics. Confirm current pricing.',
      )
    : msg(
        '仅请求限制数据收集的免费线路。请关闭账号内容日志和付费附加项。安全审查和法定留存仍可能适用。',
        'Free routes only, with provider data collection denied. Disable account logging and paid extras. Abuse and legal exceptions may apply.',
      )
  const links = el('div', null, 'policyLinks')
  if (!cn)
    links.append(
      link(msg('OpenRouter 隐私政策', 'OpenRouter privacy'), router + '/privacy'),
      link(msg('平台条款', 'Platform terms'), router + '/terms'),
    )
  links.append(
    link(host + msg(' 隐私政策', ' privacy'), privacy),
    link(msg('服务条款', 'Service terms'), terms),
  )
  if (cn) links.append(link(msg('实时价格', 'Pricing'), 'https://www.siliconflow.cn/pricing'))
  else links.append(link(msg('线路政策', 'Route policy'), router + '/provider/' + p.provider))
  box.replaceChildren(heading, details, el('p', policy), links)
}

function field(text, input) {
  const label = el('label', text)
  label.append(input)
  return label
}

export function openStarter({ tip, profile, save, authorize }, existing) {
  const initial = profile?.()
  if (!existing && !initial)
    return tip(msg('请先保存或放弃当前草稿。', 'Save or discard the current draft first.'))
  if (document.getElementById('starter')) return
  if (!document.getElementById('starterStyle')) {
    const style = el('link')
    style.id = 'starterStyle'
    style.rel = 'stylesheet'
    style.href = 'starter.css'
    document.head.append(style)
  }
  const dialog = el('dialog')
  dialog.id = 'starter'
  const title = el(
    'h2',
    existing ? msg('确认免费线路授权', 'Review free route') : msg('添加免费模型', 'Add a free model'),
  )
  title.id = 'starterTitle'
  dialog.setAttribute('aria-labelledby', title.id)
  const desc = el(
    'p',
    existing
      ? existing.name + ' · ' + existing.connection.model
      : msg(
          '按设备时区或地区设置预选，请确认所在地。更换线路不会转发原对话。',
          'Check the region suggested by your time zone or locale. Switching does not transfer chats.',
        ),
  )
  const fields = el('div', null, 'choices')
  const region = el('select'),
    model = el('select'),
    scope = el('select'),
    key = el('input')
  region.id = 'freeRegion'
  model.id = 'freeModel'
  scope.id = 'freeScope'
  region.add(new Option(msg('中国大陆', 'Mainland China'), 'CN'))
  region.add(new Option(msg('其他支持的国家或地区', 'Other supported regions'), 'other'))
  const fixed = existing && preset(existing.connection)
  region.value =
    fixed?.region || suggestRegion(Intl.DateTimeFormat().resolvedOptions().timeZone, navigator.language)
  const rules = initial?.local.rules.filter(eligible) || []
  scope.add(new Option(msg('选择一条站点规则', 'Choose a site rule'), ''))
  for (const r of rules) {
    const site =
      r.host === '*' && r.path === '/' ? msg('所有匹配网页', 'All matching pages') : r.host + r.path
    scope.add(new Option(r.title + ' · ' + site, r.id))
  }
  const requested = location.hash.startsWith('#starter-') && location.hash.slice('#starter-'.length)
  if (rules.some((r) => r.id === requested)) scope.value = requested
  else if (initial?.sample && !initial.centers.length) scope.value = 'any'
  if (!existing)
    fields.append(
      field(msg('国家或地区', 'Country or region'), region),
      field(msg('模型', 'Model'), model),
      field(msg('站点规则 · 保留默认专家', 'Site rule · keep current default'), scope),
    )
  key.type = 'password'
  key.autocomplete = 'off'
  key.spellcheck = false
  key.maxLength = 4096
  key.placeholder = msg('密钥仅在本次浏览器会话有效', 'Key saved only for this browser session')
  const create = link(msg('创建密钥', 'Create key'), router + '/settings/keys')
  const credentials = field('', key)
  const label = el('span')
  credentials.prepend(create, label)
  const note = el('div', null, 'dataNote')
  note.setAttribute('aria-live', 'polite')
  const consent = el('input')
  consent.type = 'checkbox'
  const agree = el('label', null, 'check')
  agree.append(
    consent,
    el(
      'span',
      msg(
        '我已满 18 岁，符合地区限制，已阅读并同意所选模型服务的隐私政策和条款，允许按以上说明发送数据。',
        'I am 18+, meet regional restrictions, accept the selected services’ privacy policies and terms, and agree to the data sharing above.',
      ),
    ),
  )
  const message = el('p')
  message.setAttribute('role', 'alert')
  const footer = el('div', null, 'actions')
  const cancel = el('button', msg('取消', 'Cancel'))
  const add = el(
    'button',
    existing ? msg('确认授权', 'Authorize') : msg('添加并授权', 'Add and authorize'),
    'dark',
  )
  const selected = () => fixed || presets.find((p) => p.id === model.value && p.region === region.value)
  const update = () => {
    add.disabled = (!existing && !scope.value) || !consent.checked || !key.value || !selected()
  }
  function review() {
    const p = selected()
    key.value = ''
    consent.checked = false
    message.textContent = ''
    const cn = p.region === 'CN'
    label.textContent = (cn ? msg('硅基流动', 'SiliconFlow') : 'OpenRouter') + msg(' 个人密钥', ' API key')
    create.href = cn ? 'https://cloud.siliconflow.cn/account/ak' : router + '/settings/keys'
    disclosure(note, p)
    if (!existing && !rules.length)
      message.textContent = msg(
        '请先新建一条允许提问且不附带页面参数的本地规则。',
        'Create a local rule without page fields first.',
      )
    update()
  }
  function chooseRegion() {
    model.replaceChildren(
      ...presets.filter((p) => p.region === region.value).map((p) => new Option(p.name, p.id)),
    )
    if (fixed) model.value = fixed.id
    review()
  }
  region.onchange = chooseRegion
  model.onchange = review
  scope.onchange = () => {
    consent.checked = false
    update()
  }
  chooseRegion()
  dialog.oninput = update
  cancel.onclick = () => dialog.close()
  dialog.onclose = () => {
    key.value = ''
    dialog.remove()
  }
  add.onclick = async () => {
    const p = selected()
    if (add.disabled || !consent.checked || !p) return
    const agent = existing || assistant(p)
    const controls = [cancel, add, region, model, scope, key, consent]
    const busy = (v) => {
      for (const c of controls) c.disabled = v
    }
    try {
      if (agent.connection.auth !== 'bearer')
        throw Error(msg('请先将此模型设为 Bearer 认证。', 'Set this model to Bearer authentication first.'))
      if (!validKey(p, key.value))
        throw Error(msg('请核对密钥是否属于所选平台。', 'Check that the key belongs to this provider.'))
      const snapshot = existing ? null : plan(initial, agent, scope.value)
      busy(true)
      await authorize(agent, key.value, async () => {
        if (!dialog.open || (!existing && profile() !== initial))
          throw Error(msg('配置已变化，请重新打开。', 'Settings changed. Reopen this dialog.'))
        if (snapshot) await save(snapshot)
        return approval(p)
      })
      key.value = ''
      title.textContent = agent.name + msg(' 已授权', ' authorized')
      desc.textContent = msg(
        '返回匹配的网页，点击插件图标，在侧栏顶部选择这位专家。可在「连接与凭据」移除授权。',
        'Return to a matching page, click the extension icon and select this agent. Revoke access in Connections.',
      )
      cancel.disabled = false
      cancel.textContent = msg('完成', 'Done')
      dialog.replaceChildren(title, desc, cancel)
      cancel.focus()
    } catch (e) {
      busy(false)
      update()
      message.textContent = e.message
    }
  }
  footer.append(cancel, add)
  dialog.append(title, desc, fields, note, credentials, agree, message, footer)
  document.body.append(dialog)
  dialog.showModal()
}
