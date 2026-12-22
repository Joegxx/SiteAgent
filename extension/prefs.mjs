export function prefs(raw = {}) {
  return {
    theme: ['light', 'dark'].includes(raw.theme) ? raw.theme : 'auto',
    size: [13, 14, 16, 18].includes(raw.size) ? raw.size : 14,
    shortcut: raw.shortcut === 'mod' ? 'mod' : 'enter',
    floating: raw.floating !== false,
  }
}
export function applyTheme(p) {
  const root = document.documentElement
  root.dataset.theme = p.theme
  root.style.setProperty('--chat-size', p.size + 'px')
}
export function shouldSend(e, shortcut) {
  return (
    e.key === 'Enter' &&
    !e.isComposing &&
    e.keyCode !== 229 &&
    !e.shiftKey &&
    !e.altKey &&
    (shortcut === 'mod' ? !!(e.metaKey || e.ctrlKey) : !e.metaKey && !e.ctrlKey)
  )
}
export const iconPaths = {
  pulse: 'M2 12h5l3-8 4 16 3-8h5',
  code: 'm8 6-6 6 6 6m8-12 6 6-6 6M14 3l-4 18',
  compass: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0Zm-5-4-6 2-2 6 6-2Z',
  copy: 'M8 9a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1ZM4 15V5q0-1 1-1h10',
  check: 'm4 12 5 5L20 6',
  arrow: 'M5 12h14m-6-6 6 6-6 6',
  plus: 'M12 5v14M5 12h14',
  down: 'm6 9 6 6 6-6',
  close: 'M6 6l12 12M18 6 6 18',
  send: 'M12 20V4M5 11l7-7 7 7',
  stop: 'M6 6h12v12H6Z',
}
export function icon(name) {
  if (!iconPaths[name]) {
    const img = document.createElement('img')
    img.src = 'bridge.svg'
    img.alt = ''
    return img
  }
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg'),
    path = document.createElementNS(ns, 'path')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  for (const [k, v] of Object.entries({
    d: iconPaths[name],
    stroke: 'currentColor',
    'stroke-width': '1.8',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    fill: name === 'stop' ? 'currentColor' : 'none',
  }))
    path.setAttribute(k, v)
  svg.append(path)
  return svg
}
