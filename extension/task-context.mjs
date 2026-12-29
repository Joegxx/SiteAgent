import { scopeField, scrub, quoteValues } from './routes.mjs'
import { ordered } from './labels.mjs'
export async function key(value) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('')
}
// Remember only digests of the business inputs, never question text, identity,
// DOM anchors, or the rest of the URL. A plain follow-up keeps the last quote.
export async function taskContext(previous, rule, values, quote, reference) {
  const fields = (rule.params || []).filter(
    (p) => scopeField(p) && Object.hasOwn(values, p.name) && values[p.name] !== undefined,
  )
  const page = await Promise.all(
    fields.map((p) => {
      const value = values[p.name]
      return key(JSON.stringify([p.name, p.format === 'content' ? scrub(value) : value]))
    }),
  )
  // Old history has no baseline. Do not repeat a task just because the plugin was upgraded.
  const pageChanged = previous && page.some((digest) => !previous.page.includes(digest))
  const selected = scrub(quote.trim())
  const selection = selected
    ? await key(JSON.stringify([selected, ordered(quoteValues(reference))]))
    : pageChanged
      ? undefined
      : previous?.selection
  return {
    changed: Boolean(pageChanged || (selected && selection !== previous?.selection)),
    next: { page, ...(selection ? { selection } : {}) },
  }
}
