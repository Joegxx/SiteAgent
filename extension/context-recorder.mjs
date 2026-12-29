// Isolated-world visual picker. Only the resulting structural selectors are
// copied, by the user. No page text, URL, or click trace leaves the page.
export function recordContext(href, language = 'zh-CN', editable = false) {
  if (self !== top || location.protocol !== 'https:' || location.href !== href) return
  globalThis.__siteAgentCancelPick?.()
  const host = document.createElement('div')
  host.style.cssText =
    'all:initial!important;position:fixed!important;inset:0!important;pointer-events:none!important;z-index:2147483647!important'
  const root = host.attachShadow({ mode: 'closed' })
  const make = (tag, text, css = '') => {
    const n = document.createElement(tag)
    n.textContent = text
    n.style.cssText = css
    return n
  }
  const border = make(
    'div',
    '',
    'position:fixed;outline:2px solid #2769ff;background:#2464ed16;border-radius:4px',
  )
  border.hidden = true
  const panel = make(
    'section',
    '',
    'position:fixed;top:16px;right:16px;pointer-events:auto;background:white;border:1px solid #cad9f8;color:#152747;font:14px/1.6 system-ui;box-shadow:0 12px 32px #182f5428;padding:16px;border-radius:14px;width:min(365px,80vw);max-height:70vh;overflow:auto',
  )
  const title = make(
    'strong',
    language === 'en' ? 'SiteAgent · Record extraction rules' : 'SiteAgent · 录制上下文提取规则',
  )
  const hint = make('p', '', 'margin:10px 0;color:#4c6384;overflow-wrap:anywhere')
  const options = make('div', '', 'display:flex;gap:7px;flex-wrap:wrap')
  const form = make('div', '')
  let complete
  const pending = editable
    ? new Promise((resolve) => {
        complete = resolve
      })
    : undefined
  const controller = new AbortController()
  const timer = setTimeout(cancel, 180000)
  function cancel() {
    complete?.(null)
    clearTimeout(timer)
    controller.abort()
    host.remove()
    delete globalThis.__siteAgentCancelPick
  }
  globalThis.__siteAgentCancelPick = cancel
  function button(text, act, primary = false) {
    const b = make(
      'button',
      text,
      'border:1px solid #ccdafa;border-radius:8px;font:13px system-ui;padding:6px 9px;cursor:pointer;' +
        (primary ? 'background:#235cde;color:white' : 'background:white;color:#2254ba'),
    )
    b.type = 'button'
    b.onclick = (e) => {
      if (e.isTrusted && location.href === href) act()
    }
    return b
  }
  const close = button(language === 'en' ? 'Close' : '退出', cancel)
  close.style.float = 'right'
  panel.append(close, title, hint, form, options)
  root.append(border, panel)
  document.documentElement.append(host)
  const allowed = (s) =>
    /^[a-zA-Z_][a-zA-Z0-9_-]{0,60}$/.test(s) &&
    !/passw|secret|token|cookie|ticket|credential|auth|api.?key|csrf|signature|principal|\d{5}/i.test(s)
  const visible = (n) =>
    n instanceof HTMLElement &&
    n !== document.body &&
    n !== document.documentElement &&
    n.getClientRects().length &&
    n.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
    !n.closest(
      'input,textarea,form,select,iframe,[hidden],[aria-hidden="true"],[contenteditable],[role="textbox"],[inert]',
    )
  const selector = (n, ignore = '') => {
    const tag = n.localName
    const c = Array.from(n.classList).find((c) => allowed(c) && '.' + c !== ignore)
    return c ? tag + '.' + c : n.id && allowed(n.id) ? '#' + n.id : tag
  }
  const status = (n) => {
    for (const a of ['aria-selected', 'aria-current', 'aria-expanded']) {
      const v = n.getAttribute(a)
      if (['true', 'page', 'step'].includes(v)) return '[' + a + '="' + v + '"]'
    }
    const c = Array.from(n.classList).find(
      (c) => allowed(c) && /(?:^|[-_])(active|selected|current)(?:$|[-_])/i.test(c),
    )
    return c ? '.' + c : ''
  }
  let pick, menu
  function mode(fn, text) {
    border.hidden = true
    form.replaceChildren()
    options.replaceChildren(button(language === 'en' ? 'Start over' : '重新录制', start))
    hint.textContent = text
    pick = fn
  }
  function start() {
    mode(
      null,
      language === 'en'
        ? 'Choose a structure, then click the page. Esc closes. Only selectors are recorded.'
        : '选择一种结构。在页面上点击目标，按 Esc 退出。只生成选择器，业务内容不会上传。',
    )
    menu = null
    options.replaceChildren(
      button(language === 'en' ? 'Record number' : '同条记录编号', () =>
        mode(recordBody, language === 'en' ? 'First click the body of a record.' : '先点击一条记录的正文。'),
      ),
      button(
        language === 'en' ? 'Active menu' : '动态菜单',
        () =>
          mode(first, language === 'en' ? 'Click the highlighted menu title.' : '① 点击当前高亮菜单的标题。'),
        true,
      ),
      button(language === 'en' ? 'Table row' : '表格同行', () =>
        mode(
          (n) => detail(n, 'table'),
          language === 'en'
            ? 'Click a cell and choose the related column in the template.'
            : '点击一个数据单元格，再在模板中指定关联表头。',
        ),
      ),
      button(language === 'en' ? 'JSON properties' : 'JSON 属性', () =>
        mode(
          (n) => detail(n, 'json'),
          language === 'en' ? 'Click the JSON block.' : '点击包含 JSON 的文本块。',
        ),
      ),
      button(language === 'en' ? 'Paragraph' : '正文段落', () =>
        mode((n) => detail(n, 'text'), language === 'en' ? 'Click a paragraph.' : '点击需要定位的段落。'),
      ),
    )
  }
  function recordBody(body) {
    mode(
      (heading) => {
        let region = body.parentElement
        while (visible(region) && !region.contains(heading)) region = region.parentElement
        if (
          !visible(region?.parentElement) ||
          body.contains(heading) ||
          heading.contains(body) ||
          !/^(?:\d{1,64}|\( ?\d{1,64} ?\)|（ ?\d{1,64} ?）)$/.test(heading.innerText.trim())
        ) {
          hint.textContent =
            language === 'en' ? 'Select the numeric heading of this record.' : '请选择同一条记录的数字编号。'
          return
        }
        done({
          name: language === 'en' ? 'Now click the numeric heading of this record.' : '同条记录编号',
          modes: ['text'],
          excerpt: 0,
          scope: selector(region.parentElement),
          region: selector(region),
          detail: selector(body),
          heading: selector(heading),
          outputs: [{ name: 'record_id', from: 'source', format: 'digits', required: false }],
        })
      },
      language === 'en' ? 'Record number' : '再点击同一条记录的数字编号。',
    )
  }
  function first(n) {
    let row = n
    while (visible(row) && !status(row)) row = row.parentElement
    if (!visible(row))
      return (hint.textContent =
        language === 'en'
          ? 'Click a menu item marked active or selected.'
          : '未识别选中状态，请点击带有 active、selected 或 aria-selected 的项目。')
    const active = status(row)
    const parent = row.parentElement
    const common = Array.from(row.classList).find(
      (c) =>
        allowed(c) &&
        '.' + c !== active &&
        [...parent.children].some((p) => p !== row && p.classList.contains(c)),
    )
    const items = row.localName + (common ? '.' + common : '')
    const label = n === row ? '' : selector(n)
    function sample() {
      const matches = [...parent.children].filter((x) => visible(x) && x.matches(items) && x.matches(active))
      if (matches.length !== 1) return null
      const item = matches[0]
      const labels = label ? [...item.querySelectorAll(label)].filter(visible) : [item]
      if (labels.length !== 1 || !labels[0].innerText.trim() || labels[0].innerText.length > 96) return null
      return { item, title: labels[0].innerText.trim() }
    }
    const a = sample()
    if (a?.item !== row)
      return (hint.textContent =
        language === 'en' ? 'Choose a more specific title.' : '标题或选中项不唯一，请选择更具体的标题元素。')
    mode(
      null,
      language === 'en'
        ? 'Switch to a different item in the same menu and verify.'
        : '② 请在同一菜单切换到其他选项，再点击验证。',
    )
    options.prepend(
      button(
        language === 'en' ? 'Verify change' : '验证切换',
        () => {
          const b = sample()
          if (!b || b.item === a.item || b.title === a.title)
            return (hint.textContent =
              language === 'en'
                ? 'Choose another unique selection with a different title.'
                : '未检测到另一个唯一选中项，请切换到不同名称的菜单项再验证。')
          menu = {
            parent,
            shape: { root: selector(parent), items, active, ...(label ? { title: label } : {}), mapping: {} },
          }
          mode(
            (n) => detail(n),
            language === 'en'
              ? 'Now click the detail area in the same panel.'
              : '③ 已验证两次不同的选中项。现在点击同一面板的详情文字。',
          )
        },
        true,
      ),
    )
  }
  function detail(n, kind) {
    const table = n.closest('table')
    const type = kind || (table ? 'table' : n.closest('pre') ? 'json' : 'text')
    const target =
      type === 'table'
        ? table
        : type === 'json'
          ? n.closest('pre,code') || n
          : n.closest('p,blockquote,li,article,div') || n
    if (!visible(target))
      return (hint.textContent =
        language === 'en' ? 'Select a different region.' : '无法识别该区域，请重新选择。')
    const data = {
      name: language === 'en' ? 'Recorded template' : '录制的提取模板',
      modes: [type],
      excerpt: type === 'text' ? 120 : 0,
      [type === 'text' ? 'paragraph' : type]: selector(target),
      outputs: [],
    }
    if (menu) {
      let scope = menu.parent.parentElement
      while (visible(scope) && !scope.contains(n)) scope = scope.parentElement
      if (!visible(scope) || menu.parent.contains(n))
        return (hint.textContent =
          language === 'en'
            ? 'Select a panel containing both the menu and detail.'
            : '需要能同时包含菜单与详情的独立面板。')
      data.scope = selector(scope)
      if (
        n.closest(data.scope) !== scope ||
        menu.parent.closest(data.scope) !== scope ||
        [...scope.querySelectorAll(menu.shape.root)].filter(visible).length !== 1
      )
        return (hint.textContent =
          language === 'en'
            ? 'The menu is ambiguous. Select another detail or edit the selectors.'
            : '菜单范围不唯一，请更换详情元素，或手动配置选择器。')
      data.menu = menu.shape
      data.outputs.push({ from: 'node', name: 'active_node', format: 'text', required: false })
    }
    done(data)
  }
  function done(data) {
    mode(
      null,
      language === 'en'
        ? 'Review the recorded structure in the rule editor.'
        : '已生成结构配置。可复制到规则编辑器，核对后再应用。',
    )
    const result = make(
      'textarea',
      '',
      'box-sizing:border-box;width:100%;height:145px;margin-bottom:10px;color:#152747;background:#f5f8ff;border:1px solid #cad9f8;font:12px/1.4 monospace',
    )
    result.value = JSON.stringify(data, null, 2)
    result.readOnly = true
    form.append(result)
    if (editable)
      options.prepend(
        button(
          language === 'en' ? 'Open in rule editor' : '在规则编辑器中打开',
          () => {
            complete(data)
            cancel()
          },
          true,
        ),
      )
    options.prepend(
      button(
        language === 'en' ? 'Copy configuration' : '复制配置',
        async () => {
          try {
            await navigator.clipboard.writeText(result.value)
            hint.textContent =
              language === 'en' ? 'Copied. Review before applying.' : '已复制。请导入模板并核对。'
          } catch {
            result.select()
            hint.textContent =
              language === 'en' ? 'Copy the selected configuration manually.' : '已选中配置，请手动复制。'
          }
        },
        true,
      ),
    )
  }
  const on = (e, fn) => window.addEventListener(e, fn, { capture: true, signal: controller.signal })
  on('keydown', (e) => {
    if (e.isTrusted && e.key === 'Escape') cancel()
  })
  on('pointermove', (e) => {
    if (location.href !== href) return cancel()
    border.hidden = !pick || e.target === host || !visible(e.target)
    if (!border.hidden) {
      const rect = e.target.getBoundingClientRect()
      for (const k of ['left', 'top', 'width', 'height']) border.style[k] = rect[k] + 'px'
    }
  })
  for (const name of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'auxclick'])
    on(name, (e) => {
      if (!e.isTrusted || !pick || e.target === host) return
      e.preventDefault()
      e.stopImmediatePropagation()
      if (location.href !== href) return cancel()
      if (name === 'click' && visible(e.target)) pick(e.target)
    })
  start()
  return pending
}
