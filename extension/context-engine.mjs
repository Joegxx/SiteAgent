// Runs in the extension's isolated world. A short-lived weak anchor lets the
// send path verify the very same range even after focus moves to the panel.
export function captureSelection(href, selected, template, anchor = '', preview = false, record = null) {
  if (window.top !== window || location.href !== href) return null
  const t = template || { modes: ['text'], excerpt: 160 }
  const excluded =
    'input,textarea,select,iframe,script,style,noscript,template,form,[hidden],[aria-hidden="true"],' +
    '[inert],[role="textbox"],[role="searchbox"],[contenteditable]:not([contenteditable="false"])'
  const visible = (el) =>
    el?.nodeType === 1 &&
    el instanceof el.ownerDocument.defaultView.HTMLElement &&
    el.isConnected &&
    !el.closest(excluded) &&
    el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
    el.getClientRects().length > 0
  const clean = (s) => s.replace(/\s+/gu, ' ').trim()
  const read = (element, max = 96) => {
    if (
      !visible(element) ||
      element.querySelector(excluded) ||
      element === element.ownerDocument.body ||
      element === element.ownerDocument.documentElement ||
      element.innerText.length > max
    )
      return ''
    return clean(element.innerText)
  }
  const all = (root, selector) => {
    if (!root || !selector) return []
    const list = root.querySelectorAll(selector)
    if (list.length > 5000) return []
    return [...list].filter(visible)
  }
  const unique = (list) => (list.length === 1 ? list[0] : null)
  const memory = (globalThis.__siteAgentRanges ||= new Map())
  const previous = anchor && memory.get(anchor)
  let saved = previous
  if (!anchor && record?.pick) {
    saved = globalThis.__siteAgentPick
    if (!saved || saved.pick !== record.pick || saved.href !== href || saved.expires < Date.now()) return null
    delete globalThis.__siteAgentPick
    saved.stop()
    if (saved.changed) return null
  }
  let range
  if (anchor || record?.pick) {
    const a = saved?.start.deref(),
      b = saved?.end.deref()
    if (
      !a?.isConnected ||
      !b?.isConnected ||
      a.ownerDocument !== b.ownerDocument ||
      saved.from > a.length ||
      saved.to > b.length
    )
      return null
    if (record && saved.source !== a.ownerDocument.location?.href) return null
    range = a.ownerDocument.createRange()
    range.setStart(a, saved.from)
    range.setEnd(b, saved.to)
  } else {
    const selection = window.getSelection()
    if (selection?.rangeCount !== 1 || selection.isCollapsed) return null
    range = selection.getRangeAt(0)
  }
  if (!selected || range.toString().trim() !== selected) return null
  const node = range.startContainer,
    endNode = range.endContainer
  if (node.nodeType !== Node.TEXT_NODE || endNode.nodeType !== Node.TEXT_NODE) return null
  const el = node.parentElement,
    start = range.startOffset,
    end = range.endOffset
  if (
    !visible(el) ||
    !visible(endNode.parentElement) ||
    el.closest('button') ||
    endNode.parentElement.closest('button')
  )
    return null
  const within = (selector) => {
    const owner = selector && el.closest(selector)
    return visible(owner) && owner.contains(endNode) ? owner : null
  }
  const doc = node.ownerDocument
  const frame = doc !== document && doc.defaultView?.frameElement
  if (doc !== document) {
    if (
      !record ||
      !frame ||
      frame.ownerDocument !== document ||
      frame.contentDocument !== doc ||
      frame.localName !== 'iframe' ||
      frame.hasAttribute('sandbox') ||
      frame.hasAttribute('srcdoc') ||
      frame.parentElement?.closest(excluded) ||
      frame.matches('[hidden],[aria-hidden="true"],[inert]') ||
      !frame.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) ||
      !frame.getClientRects().length ||
      location.protocol !== 'https:' ||
      doc.location.origin !== location.origin ||
      (!anchor && record.frame !== doc.location.origin + doc.location.pathname)
    )
      return null
  } else if (record?.frame) return null
  const scope = frame ? frame.closest(t.scope) : t.scope ? within(t.scope) : document.body
  const info = t.detail ? within(t.detail) : scope
  const scoped = scope && info && (frame ? visible(scope) : scope.contains(info))
  if (!scoped) return null
  const local = (item) => !t.scope || item.closest(t.scope) === scope
  const region = scoped && t.region ? within(t.region) : null
  let activeRow, menu
  if (record) {
    // Only look up the heading of the nearest enclosing record. Never search
    // by selected text, which may appear in any number of other records.
    if (
      !region ||
      !region.contains(info) ||
      (!frame && !scope.contains(region)) ||
      (saved && saved.row?.deref() !== region) ||
      endNode.parentElement.closest(t.region) !== region ||
      endNode.parentElement.closest(t.detail) !== info ||
      (!frame && endNode.parentElement.closest(t.scope) !== scope)
    )
      return null
    const heading = unique(all(region, t.heading).filter((h) => h.closest(t.region) === region))
    if (!heading || heading.contains(node) || heading.closest('button') || heading.childElementCount)
      return null
    const value = read(heading)
    if (!/^(?:\d{1,64}|\( ?\d{1,64} ?\)|（ ?\d{1,64} ?）)$/.test(value)) return null
    activeRow = region
    return finish({ source: value })
  }
  const heading =
    region && info.contains(region) && t.heading
      ? read(unique(all(region, t.heading).filter((h) => h.closest(t.region) === region)))
      : ''
  const source = heading || t.source || '网页选文'
  function activeMenu(m) {
    const root = m.root ? unique(all(scope, m.root).filter(local)) : scope
    if (!root) return null
    const items = all(root, m.items).filter(local)
    const active = items.filter((item) => item.matches(m.active))
    const groups = active.filter((item) => m.group && item.matches(m.group))
    const rows = active.filter((item) => !groups.includes(item))
    if (!active.length || groups.length > 1 || rows.length > 1) return null
    const row = rows[0] || groups[0]
    const group = rows.length && groups[0]
    if (group && !(m.child && row.matches(m.child))) return null
    const text = (item, selector) =>
      read(selector ? unique(all(item, selector).filter((part) => part.closest(m.items) === item)) : item)
    const node = text(row, m.title)
    const parent = group ? text(group, m.title) : ''
    if (!node || (group && !parent)) return null
    const codes = new Set()
    for (const item of active)
      for (const attr of m.attributes || []) {
        const value = item.getAttribute(attr)?.trim()
        if (value) codes.add(value)
      }
    for (const label of all(info, m.codeLabel).filter(local)) {
      const value = label.nextElementSibling
      if (
        read(label)
          .replace(/[:：]$/, '')
          .trim()
          .toLowerCase() === m.codeName.toLowerCase() &&
        value?.matches(m.codeValue) &&
        read(value)
      )
        codes.add(read(value))
    }
    activeRow = row
    return {
      node,
      parent,
      pane: [...document.querySelectorAll(t.scope)].indexOf(scope),
      position: items.indexOf(row),
      time: m.identity ? text(row, m.identity) : '',
      code: codes.size > 1 ? null : [...codes][0] || '',
    }
  }
  menu = scoped && t.menu ? activeMenu(t.menu) : null
  function finish(data) {
    if (menu) data.menu = menu
    if (!data.path && !menu && !data.excerpt && !record) return null
    if (frame) data.frame = doc.location.origin + doc.location.pathname
    if (!preview && (data.path || menu || record)) {
      if (anchor) {
        if (activeRow !== previous.row?.deref() || scope !== previous.scope?.deref()) return null
        data.anchor = anchor
      } else {
        if (memory.size >= 40) memory.delete(memory.keys().next().value)
        data.anchor = crypto.randomUUID()
        memory.set(data.anchor, {
          start: new WeakRef(node),
          end: new WeakRef(endNode),
          from: start,
          to: end,
          row: activeRow && new WeakRef(activeRow),
          scope: scope && new WeakRef(scope),
          ...(record ? { source: doc.location.href } : {}),
        })
      }
    }
    return data
  }
  function excerpt(before, after) {
    if (!t.excerpt) return ''
    const left = before.slice(-t.excerpt),
      right = after.slice(0, t.excerpt)
    if (!left.trim() && !right.trim()) return ''
    const marker = selected.length <= 80 ? '【' + selected + '】' : '【…】'
    return clean(
      (before.length > t.excerpt ? '…' : '') + left + marker + right + (after.length > t.excerpt ? '…' : ''),
    )
  }
  // Walk JSON tokens up to the selected scalar. Never parse a number into
  // a JS Number or search for its value. Keep just the containing key path.
  function jsonAt(text, from, to, parents = [], nesting = 0) {
    if (nesting > 3 || to > 524288 || from >= to) return null
    const token =
      /"(?:[^"\\\x00-\x1f]|\\(?:["\\/bfnrt]|u[\da-fA-F]{4}))*"|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null|[{}\[\],:]/y
    const space = /\s*/y
    let pos = 0
    const next = () => {
      space.lastIndex = pos
      space.exec(text)
      token.lastIndex = space.lastIndex
      const item = token.exec(text)
      if (!item || item.index > from) throw Error()
      pos = token.lastIndex
      return item[0]
    }
    function scan(part, path) {
      if (path.length > 24) throw Error()
      if (part === '{' || part === '[') {
        if (path.length && from === pos - 1 && to > pos && to - from <= 6000) {
          // Validate a complete selected container, preserving the original
          // text. It cannot satisfy a mapping requiring a single scalar.
          const fragment = text.slice(from, to)
          JSON.parse(fragment)
          return { path, kind: 'fragment', excerpt: '' }
        }
        const object = part === '{'
        const close = object ? '}' : ']'
        let item = next()
        if (item === close) return null
        for (let index = 0; ; index++) {
          let key = index
          if (object) {
            if (item[0] !== '"' || item.length > 512) throw Error()
            key = JSON.parse(item)
            if (from >= pos - item.length && to <= pos)
              return { path: [...path, key], kind: 'field', excerpt: '' }
            if (next() !== ':') throw Error()
            item = next()
          }
          const found = scan(item, [...path, key])
          if (found) return found
          const delimiter = next()
          if (delimiter === close) return null
          if (delimiter !== ',') throw Error()
          item = next()
        }
      }
      if (!/^["0-9tfn-]/.test(part)) throw Error()
      const offset = pos - part.length
      if (to > pos || from < offset) return null
      if (!/^\s*[,}\]]/.test(text.slice(pos, pos + 128))) return null
      const string = part[0] === '"'
      const first = offset + Number(string)
      const last = pos - Number(string)
      const full = (from === first && to === last) || (from === offset && to === pos)
      // For a nested JSON string, decode just the containing
      // string and translate range offsets through its escaped prefix.
      if (string && !full && /^"\s*[\[{]/.test(part)) {
        const mapped = (at) => JSON.parse(part.slice(0, at - offset) + '"').length
        return jsonAt(JSON.parse(part), mapped(from), mapped(to), path, nesting + 1)
      }
      if (!full && !string) return /^\d+$/.test(part) ? { path, kind: 'fragment', excerpt: '' } : null
      const before = text.slice(Math.max(first, from - 161), from)
      const after = text.slice(to, Math.min(last, to + 161))
      const field = path.findLast((key) => typeof key === 'string')
      if (!field) return null
      const snippet =
        excerpt(before, after) || (t.excerpt && selected.length <= 80 ? '【' + selected + '】' : '')
      return { path, kind: full ? 'value' : 'fragment', excerpt: snippet && field + ' = ' + snippet }
    }
    return scan(next(), parents)
  }

  const json = scoped && t.modes.includes('json') && within(t.json || 'pre')
  if (json && info.contains(json)) {
    // Syntax highlighters can split a scalar across spans. Translate the actual
    // range to text offsets, without finding the value by string search.
    if (json.querySelector(excluded) || (t.region && !region) || (t.heading && !heading)) return null
    const walker = document.createTreeWalker(json, NodeFilter.SHOW_TEXT)
    let text = '',
      from = -1,
      to = -1,
      count = 0
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (++count > 16000 || text.length + n.length > 1048576 || !visible(n.parentElement)) return null
      if (n === node) from = text.length + start
      if (n === endNode) to = text.length + end
      text += n.data
    }
    if (from < 0 || to < 0) return null
    while (from < to && /\s/.test(text[from])) from++
    while (to > from && /\s/.test(text[to - 1])) to--
    try {
      const match = jsonAt(text, from, to)
      return match ? finish({ source, ...match }) : null
    } catch {
      return null
    }
  }
  if (scoped && node === endNode) {
    let label,
      description = '',
      kind = 'value',
      valueElement = el
    const columns = {}
    const cell = t.modes.includes('table') && within('td')
    const table = cell && cell.closest('table')
    const row = t.modes.includes('labels') && within(t.row)
    if (table && table.matches(t.table || 'table') && info.contains(table)) {
      // Ambiguous headers, merged cells or hidden fields must never shift a
      // related value onto the wrong column.
      const headers =
        table.tHead?.rows.length === 1
          ? table.tHead.rows[0].cells
          : !table.tHead && table.rows[0]?.querySelector('th')
            ? table.rows[0].cells
            : null
      const cells = cell.parentElement.cells
      if (
        !headers ||
        headers.length !== cells.length ||
        headers.length > 200 ||
        [...headers, ...cells].some((c) => c.colSpan !== 1 || c.rowSpan !== 1)
      )
        return null
      const names = Array.from(headers, (h) => read(h))
      const byName = (name) => {
        if (!name) return null
        const i = names.indexOf(name)
        return i >= 0 && i === names.lastIndexOf(name) ? cells[i] : null
      }
      valueElement = cell
      label = t.keyHeader && names.includes(t.keyHeader) ? byName(t.keyHeader) : headers[cell.cellIndex]
      if (!label || !byName(names[cell.cellIndex])) return null
      if (cell === label) kind = 'field'
      if (t.description && byName(t.description) !== cell) description = read(byName(t.description), 100)
      for (const p of t.outputs)
        if (p.from === 'column') {
          const v = read(byName(p.column), 160)
          if (v) columns[p.name] = v
        }
    } else if (row && info.contains(row)) {
      label = unique(all(row, t.key).filter((k) => k.closest(t.row) === row))
      if (label?.contains(node)) kind = 'field'
      else {
        valueElement = within(t.value)
        if (!valueElement || !row.contains(valueElement)) return null
      }
    } else if (
      t.modes.includes('labels') &&
      el.matches('label + span') &&
      info.contains(el.previousElementSibling)
    )
      label = el.previousElementSibling
    if (label) {
      const key = read(label, 80)
        .replace(/[：:]$/, '')
        .replace(/^"(.*)"$/, '$1')
      if (!key) return null
      const value = read(valueElement, 6000).replace(/^"(.*)"$/, '$1')
      if (kind === 'value' && value !== selected) kind = 'fragment'
      const snippet = excerpt(
        node.substringData(Math.max(start - 161, 0), Math.min(start, 161)),
        node.substringData(end, 161),
      )
      return finish({
        source,
        path: [key],
        kind,
        columns,
        excerpt: t.excerpt ? [description, snippet && key + ' = ' + snippet].filter(Boolean).join(' · ') : '',
      })
    }
  }
  if (
    !t.modes.includes('text') ||
    !t.excerpt ||
    json ||
    (region && t.modes.includes('json')) ||
    el.closest('table') ||
    (t.row && el.closest(t.row))
  )
    return finish({ source })
  // Only visible text close to this range. Skip form controls, hidden children,
  // raw log dumps and JSON trees, never use body.innerText or the page URL.
  const block = el.closest(t.paragraph || 'p,li,td,dd,blockquote,pre,h1,h2,h3,h4,h5,h6,div,article')
  if (
    !block ||
    (t.scope && (!scoped || !info.contains(block))) ||
    !block.contains(endNode) ||
    !visible(block)
  )
    return null
  if (block.matches('pre') && (json || /^\s*[\[{]/.test(node.data.slice(0, 80)))) return null
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT)
  function nearby(first, offset, left) {
    walker.currentNode = first
    let out = left
      ? first.substringData(Math.max(0, offset - 161), Math.min(offset, 161))
      : first.substringData(offset, 161)
    for (let i = 0; i < 24 && out.length < 161; i++) {
      const n = left ? walker.previousNode() : walker.nextNode()
      if (!n) break
      if (!visible(n.parentElement)) continue
      const chunk = n.substringData(left ? Math.max(n.length - 161, 0) : 0, 161)
      out = left ? chunk + out : out + chunk
    }
    const neighbor = left ? block.previousElementSibling : block.nextElementSibling
    if (
      !t.paragraph &&
      out.length < 161 &&
      block.matches('p') &&
      neighbor?.matches('p') &&
      info.contains(neighbor) &&
      local(neighbor) &&
      visible(neighbor) &&
      neighbor.childElementCount === 0 &&
      neighbor.firstChild?.nodeType === Node.TEXT_NODE
    ) {
      const n = neighbor.firstChild
      const text = n.substringData(left ? Math.max(n.length - 161, 0) : 0, 161)
      out = left ? text + ' ' + out : out + ' ' + text
    }
    return out
  }
  const snippet = excerpt(nearby(node, start, true), nearby(endNode, end, false))
  return finish({ source: heading || '网页正文', excerpt: snippet })
}
