import { tr } from './i18n.mjs'
import { selectionPath } from './routes.mjs'

function label(ref) {
  const path = selectionPath(ref.path)
  const extra = ref.kind === 'field' ? tr(' · 字段名') : ref.kind === 'fragment' ? tr(' · 片段') : ''
  return tr(ref.source) + ' · ' + path + extra
}

function nodeName(menu) {
  return menu.parent && menu.parent !== menu.node ? menu.parent + ' › ' + menu.node : menu.node
}

// The stored quote only includes the source excerpt the user chose to send.
export function sentQuote(quote, ref) {
  if (!ref) return quote
  const title = ref.path ? label(ref) + ' = ' : ''
  const node = ref.menu ? '\n' + tr('执行节点') + ' · ' + nodeName(ref.menu) : ''
  const mapped = (ref.mapped || []).map((p) => ' · ' + p.name + '=' + p.value).join('')
  const source = ref.include ? '\n' + tr('来源段落') + ' · ' + ref.excerpt : ''
  return title + quote + node + mapped + source
}

export function quotePreview(container, current, changed) {
  const heading = container.querySelector('small')
  const plain = heading.textContent
  const element = (tag, css) => {
    const node = document.createElement(tag)
    node.style.cssText = css
    return node
  }
  const line = 'display:flex;align-items:center;gap:5px;font-size:12px;color:var(--sub)'
  const nodeRow = element('div', line + ';flex-wrap:wrap;row-gap:2px')
  const node = element('span', 'color:var(--text);font-weight:550')
  const mapped = element('code', 'color:var(--blue);background:var(--bg);padding:1px 5px;border-radius:4px')
  node.id = 'executionNode'
  mapped.id = 'mappedCode'
  nodeRow.append(tr('执行节点'), node, mapped)
  const sourceLabel = element('label', line + ';cursor:pointer')
  const include = element('input', 'margin:0;accent-color:var(--blue)')
  include.type = 'checkbox'
  include.id = 'includeSource'
  sourceLabel.append(include, tr('附带来源段落'))
  const actions = element('div', line + ';justify-content:space-between')
  const toggle = element('button', 'color:var(--blue);font-size:12px;padding:0 3px')
  const excerpt = element(
    'div',
    'margin:3px 0 2px;padding:5px 7px;max-height:min(82px,12dvh);overflow:auto;background:var(--bg);' +
      'border-radius:6px;color:var(--sub);font-size:12px;white-space:pre-wrap',
  )
  excerpt.id = 'sourcePreview'
  toggle.type = 'button'
  toggle.id = 'toggleSource'
  toggle.setAttribute('aria-controls', excerpt.id)
  const controls = element('div', 'display:grid;gap:4px;margin-top:5px')
  actions.append(sourceLabel, toggle)
  const extra = element('div', line + ';overflow-wrap:anywhere;max-height:74px;overflow:auto;display:block')
  extra.id = 'mappedFields'
  controls.append(nodeRow, extra, actions, excerpt)
  container.querySelector('#quoted').after(controls)
  function expand(open) {
    excerpt.hidden = !open
    toggle.textContent = open ? tr('收起') : tr('预览')
    toggle.setAttribute('aria-expanded', String(open))
  }
  toggle.onclick = () => expand(excerpt.hidden)
  include.onchange = () => {
    const ref = current()
    if (!ref?.excerpt || include.disabled) return
    ref.include = include.checked
    if (include.checked) expand(true)
    changed?.()
  }
  return {
    collapse: () => expand(false),
    draw(ref, disabled) {
      controls.hidden = !ref?.menu && !ref?.excerpt && !ref?.mapped?.length
      heading.textContent = ref?.path ? label(ref) : plain
      nodeRow.hidden = !ref?.menu
      node.textContent = ref?.menu ? nodeName(ref.menu) : ''
      const codes = ref?.mapped?.filter((p) => p.from === 'code') || []
      mapped.hidden = !codes.length
      mapped.textContent = codes.map((p) => p.name + '=' + p.value).join(' · ')
      extra.textContent = (ref?.mapped || [])
        .filter((p) => p.from !== 'code')
        .map((p) => p.label + ' · ' + p.value)
        .join('  /  ')
      extra.hidden = !extra.textContent
      actions.hidden = !ref?.excerpt
      include.checked = !!ref?.include
      include.disabled = disabled
      if (excerpt.textContent !== (ref?.excerpt || '')) {
        const text = ref?.excerpt || ''
        const [before, quote, after] = text.split(/(【[^】]+】)(.*)/)
        excerpt.textContent = before
        if (quote) {
          const mark = document.createElement('mark')
          mark.textContent = quote
          excerpt.append(mark, after)
        }
        expand(false)
      }
    },
  }
}
