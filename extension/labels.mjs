import { tr } from './i18n.mjs'
// Extension storage may reorder object keys.
export function ordered(value) {
  if (Array.isArray(value)) return value.map(ordered)
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((k) => [k, ordered(value[k])]),
  )
}
export const sameData = (a, b) => JSON.stringify(ordered(a)) === JSON.stringify(ordered(b))

export function sourceLabel(row) {
  return row?.source && row.source !== 'local' ? tr('远程') + ' · ' + row.sourceName : tr('本地')
}
export function choiceLabel(a) {
  return a.source ? a.name + ' · ' + sourceLabel(a) : a.name
}
