import { readSources } from './sources.mjs'
import { resolve, showFloating } from './routes.mjs'
import { serial } from './sync.mjs'
import { platform } from './platform.mjs'
import { contextURL, recordTemplate } from './context-schema.mjs'

const scriptId = 'float-bridge'
const pattern = (url) => new URL(url).origin.replace(/:\d+$/, '') + '/*'
export function floatingAllowed(rule, href, prefs = {}) {
  if (!rule?.enabled || !rule.agents.length || rule.floating === false) return false
  const pref = prefs[new URL(pattern(href)).origin]
  return pref !== false && (showFloating(rule) || pref === true)
}
// Only plain quotes and narrowly scoped record headings can cross this boundary.
// A separate policy on the child always takes precedence.
export function embeddedQuoteAllowed(config, rule, href, frame) {
  if (!rule?.enabled || !rule.agents.length || rule.floating !== true) return false
  if (typeof frame !== 'string') return false
  try {
    const top = new URL(href)
    const child = new URL(frame)
    if (rule.context && (!recordTemplate(rule.context.template) || !contextURL(rule, top))) return false
    if (top.protocol !== 'https:' || rule.host !== top.hostname || child.origin !== top.origin) return false
    if (frame !== child.origin + child.pathname) return false
    return resolve(config, frame).hits.every(
      (r) => r.id === rule.id || (r.host === '*' && r.agents.length && r.floating !== false),
    )
  } catch {
    return false
  }
}
export async function stateFor(href, tabId, frame) {
  const { profile, floatPrefs, preferences } = await readSources(['floatPrefs', 'preferences'])
  const current = platform.activeConfig(profile)
  const page = await platform.inspectPage(current, href, 'local', tabId)
  const rule = current.rules.find((r) => r.id === page.ruleId)
  const floating =
    preferences?.floating !== false &&
    page.enabled &&
    (!rule?.when || !page.issues.length) &&
    floatingAllowed(rule, href, floatPrefs) &&
    (frame === undefined || embeddedQuoteAllowed(current, rule, href, frame))
  return { page, floating, rule }
}
export function injectionPatterns(config, prefs, origins) {
  const matches = new Set()
  for (const origin of origins) {
    if (!/^https?:\/\/[a-z0-9.-]+\/\*$/.test(origin)) continue
    const base = new URL(origin).origin
    if (prefs[base] === false) continue
    const host = new URL(origin).hostname
    const included = config.rules.some(
      (r) =>
        showFloating(r) &&
        r.host !== '*' &&
        (host === r.host || (r.host.startsWith('*.') && host.endsWith(r.host.slice(1)))),
    )
    if (included || prefs[base] === true) matches.add(origin)
  }
  return [...matches].sort()
}
// Register only on hosts Chrome already permits. Each selection also passes an exact rule check.
export function reconcile() {
  return serial(async () => {
    const saved = (await chrome.scripting.getRegisteredContentScripts()).filter((s) =>
      s.id.startsWith('float-'),
    )
    const { profile, floatPrefs = {}, preferences } = await readSources(['floatPrefs', 'preferences'])
    await platform.migrateScripts?.(
      saved.filter((s) => s.id !== scriptId),
      floatPrefs,
    )
    const granted = (await chrome.permissions.getAll()).origins || []
    const matches =
      preferences?.floating === false
        ? []
        : injectionPatterns(platform.activeConfig(profile), floatPrefs, granted)
    const current = saved.find((s) => s.id === scriptId)
    const spec = {
      id: scriptId,
      matches,
      js: ['float.js'],
      runAt: 'document_idle',
      persistAcrossSessions: true,
    }
    if (matches.length) {
      if (!current) await chrome.scripting.registerContentScripts([spec])
      else if (JSON.stringify(current.matches.slice().sort()) !== JSON.stringify(matches))
        await chrome.scripting.updateContentScripts([spec])
    } else if (current) await chrome.scripting.unregisterContentScripts({ ids: [scriptId] })
    const domains = [...new Set([...(current?.matches || []), ...matches])].filter((m) => granted.includes(m))
    if (!domains.length) return
    const tabs = await chrome.tabs.query({ url: domains })
    await Promise.allSettled(
      tabs
        .filter((t) => t.id && t.url && !t.discarded)
        .map(async (tab) => {
          if (matches.includes(pattern(tab.url))) {
            await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['float.js'] })
          } else {
            await chrome.scripting.executeScript({
              target: { tabId: tab.id },
              func: () => globalThis.__siteAgentHelper?.(),
            })
          }
        }),
    )
  })
}
