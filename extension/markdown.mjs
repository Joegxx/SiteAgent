import { tr } from './i18n.mjs'
import { lexer } from './marked.mjs'

// Render a limited set of Markdown nodes. Never interpret HTML or fetch remote images.
const tags = {
  paragraph: 'p',
  blockquote: 'blockquote',
  em: 'em',
  strong: 'strong',
  del: 'del',
  codespan: 'code',
}
function node(host, tag) {
  const el = document.createElement(tag)
  host.append(el)
  return el
}
function render(host, tokens, depth = 0) {
  if (depth > 24) throw Error(tr('嵌套层数超限'))
  for (const t of tokens || []) {
    const put = (el) => (t.tokens ? render(el, t.tokens, depth + 1) : el.append(t.text || ''))
    switch (t.type) {
      case 'space':
        break
      case 'hr':
      case 'br':
        node(host, t.type)
        break
      case 'heading':
        put(node(host, 'h' + Math.min(6, Math.max(2, t.depth + 1))))
        break
      case 'html':
        host.append(t.raw)
        break
      case 'image':
        host.append(t.text || tr('图片'))
        break
      case 'code':
        node(node(host, 'pre'), 'code').textContent = t.text
        break
      case 'checkbox':
        host.append(t.checked ? '☑ ' : '☐ ')
        break
      case 'link': {
        let u
        try {
          u = new URL(t.href)
        } catch {}
        if (!u || !['http:', 'https:'].includes(u.protocol) || u.username || u.password) {
          put(host)
          break
        }
        const a = node(host, 'a')
        a.href = u.href
        a.rel = 'noopener noreferrer'
        a.target = '_blank'
        a.title = u.host
        put(a)
        break
      }
      case 'list': {
        const list = node(host, t.ordered ? 'ol' : 'ul')
        if (t.ordered && Number.isInteger(t.start)) list.start = t.start
        for (const item of t.items) render(node(list, 'li'), item.tokens, depth + 1)
        break
      }
      case 'table': {
        const wrap = node(host, 'div')
        wrap.className = 'table'
        const table = node(wrap, 'table')
        function row(parent, entries, tag) {
          const tr = node(parent, 'tr')
          for (const cell of entries) render(node(tr, tag), cell.tokens, depth + 1)
        }
        row(node(table, 'thead'), t.header, 'th')
        const body = node(table, 'tbody')
        for (const cells of t.rows) row(body, cells, 'td')
        break
      }
      default:
        put(Object.hasOwn(tags, t.type) ? node(host, tags[t.type]) : host)
    }
  }
}
export function markdown(el, text) {
  const fragment = document.createDocumentFragment()
  try {
    render(fragment, lexer(text, { gfm: true, breaks: true }))
    el.replaceChildren(fragment)
  } catch {
    el.textContent = text
  }
}
