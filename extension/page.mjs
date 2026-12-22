import { tr } from './i18n.mjs'
import { readDOM } from './dom.mjs'
import { resolve, pageParams } from './routes.mjs'
export function pageContext(config, href, source = 'local', context, selectedId, allow) {
  const u = new URL(href),
    raw = u.origin + u.pathname
  let { rule, choices: candidates } = resolve(config, href, selectedId)
  const choices = allow ? candidates.filter(allow) : candidates
  // Filtering may remove the selected agent and switch to a different source.
  // Resolve its own rule before reading any URL or DOM fields.
  const selected = choices.find((a) => a.id === selectedId) || choices[0]
  if (allow && selected && !rule?.agents.includes(selected.id)) {
    rule = resolve(config, href, choices[0].id).rule
  }
  const { values, issues } = pageParams(rule, href, context)
  return {
    source: rule?.source || source,
    raw,
    ruleId: rule?.id || '',
    revision: config.revision,
    values,
    issues,
    enabled: choices.length > 0,
    available: choices.map((a) => a.id),
    ids: issues.length ? [] : choices.map((a) => a.id),
  }
}

// Match the site, deny list, query guard and URL fields before touching the document.
// A passive floating-icon eligibility check never reads DOM values.
export async function inspectPage(config, href, source, tabId, selectedId, allow) {
  if (Number.isInteger(tabId) && !selectedId && globalThis.chrome?.storage?.session) {
    const key = 'choice:' + tabId
    const saved = (await chrome.storage.session.get(key))[key]
    if (saved) {
      const match = resolve(config, href, saved.id)
      if (
        saved.source === match.rule?.source &&
        saved.ruleId === match.rule.id &&
        match.rule.agents.includes(saved.id)
      )
        selectedId = saved.id
    }
  }
  const page = pageContext(config, href, source, { deferDOM: true }, selectedId, allow)
  if (!page.ids.length || !Number.isInteger(tabId)) return page
  const rule = config.rules.find((r) => r.id === page.ruleId)
  if (!rule.params?.some((p) => p.kind === 'dom')) return page
  try {
    const dom = await readDOM(tabId, href, rule)
    return pageContext(config, href, source, { dom }, selectedId, allow)
  } catch {
    return { ...page, ids: [], issues: [tr('无法读取页面元素，请在目标页点击插件图标重试。')] }
  }
}
