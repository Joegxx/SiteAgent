import { contextURL, recordTemplate } from './context-schema.mjs'
import { captureSelection } from './context-engine.mjs'
import { stateFor } from './floating.mjs'

export function templateForPage(page, rule) {
  const c = rule?.context
  if (
    !c ||
    page.source !== rule.source ||
    page.ruleId !== rule.id ||
    !page.ids.some((id) => rule.agents.includes(id) && c.agents.some((a) => a.id === id)) ||
    !contextURL(rule, new URL(page.raw))
  )
    return null
  return c.template
}
export async function readSelectionContext(tabId, href, page, selected, rule, anchor = '', frame, pick) {
  if (!selected) return null
  const template = templateForPage(page, rule)
  if (rule?.context && !template) return null
  const record = recordTemplate(template)
  // Never use an unrelated parent selection for a quote from a child.
  if (frame !== undefined && (!record || !pick || !frame)) return null
  const [{ result }] = await chrome.scripting.executeScript({
    target: { tabId },
    func: captureSelection,
    args: [href, selected, template, anchor, false, record ? { frame: frame || '', pick: pick || '' } : null],
  })
  if (result?.frame) {
    if (!record) return null
    if (anchor) {
      const current = await stateFor(href, undefined, result.frame)
      if (!current.floating || current.rule?.id !== rule.id) return null
    } else if (frame !== result.frame) return null
    delete result.frame
  } else if (frame !== undefined) return null
  return result
}
