import { tr } from './i18n.mjs'
export const exactKeys = (v, keys) =>
  !!v &&
  typeof v === 'object' &&
  !Array.isArray(v) &&
  Object.keys(v).length === keys.length &&
  keys.every((k) => Object.hasOwn(v, k))

// Match a sequence of sticky single-character atoms. Quantifiers never wrap
// groups and can't backtrack into a preceding atom. No remote JS or flags.
export function compileExtraction(extract) {
  const invalid = () => {
    throw Error(tr('正则仅支持整段匹配、普通字符、字符集和非嵌套捕获组。请检查表达式和分组。'))
  }
  if (!exactKeys(extract, ['pattern', 'group'])) invalid()
  const { pattern, group } = extract
  if (
    typeof pattern !== 'string' ||
    !pattern.length ||
    pattern.length > 160 ||
    /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(pattern) ||
    !Number.isInteger(group) ||
    group < 1 ||
    group > 8
  )
    invalid()
  const atom =
    /(?:\\[dsw.():+*?^$\\-]|\[[a-zA-Z0-9_:：./ -]{1,48}\]|[^()[\]{}\\^$.*+?|])(?:[+*?]|\{\d{1,3}(?:,\d{1,3})?\})?/uy
  const steps = []
  let count = 0,
    capture = 0,
    offset = pattern.startsWith('^') ? 1 : 0
  while (offset < pattern.length) {
    const c = pattern[offset]
    if (c === '$' && offset === pattern.length - 1) break
    if (c === '(' || c === ')') {
      if (c === '(' ? capture || count >= 8 : !capture || steps.at(-1)?.capture !== capture) invalid()
      capture = c === '(' ? ++count : 0
      offset++
      continue
    }
    atom.lastIndex = offset
    const match = atom.exec(pattern)
    if (!match) invalid()
    offset = atom.lastIndex
    try {
      steps.push({ capture, re: new RegExp(match[0], 'uy') })
    } catch {
      invalid()
    }
  }
  if (capture || group > count) invalid()
  return (text) => {
    if (typeof text !== 'string' || text.length > 2000) return null
    let cursor = 0,
      output = ''
    for (const step of steps) {
      step.re.lastIndex = cursor
      const part = step.re.exec(text)
      if (!part) return null
      cursor = step.re.lastIndex
      if (step.capture === group) output += part[0]
    }
    return cursor === text.length && output ? output : null
  }
}
