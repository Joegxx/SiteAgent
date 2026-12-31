export function prefs(raw = {}) {
  return {
    theme: ['light', 'dark'].includes(raw.theme) ? raw.theme : 'auto',
    size: [13, 14, 16, 18].includes(raw.size) ? raw.size : 14,
    shortcut: raw.shortcut === 'mod' ? 'mod' : 'enter',
    recent: raw.recent !== false,
    floating: raw.floating !== false,
  }
}
export function applyTheme(p) {
  const root = document.documentElement
  root.dataset.theme = p.theme
  root.style.setProperty('--chat-size', p.size + 'px')
}
export function sendChord(
  platform = globalThis.navigator?.userAgentData?.platform || globalThis.navigator?.platform,
) {
  return /^(mac|ipad|iphone)/i.test(platform) ? '⌘ + Enter' : 'Ctrl + Enter'
}
export function shouldSend(e, shortcut) {
  return (
    e.key === 'Enter' &&
    !e.isComposing &&
    !e.repeat &&
    e.keyCode !== 229 &&
    !e.shiftKey &&
    !e.altKey &&
    (shortcut === 'mod' ? !!(e.metaKey || e.ctrlKey) : !e.metaKey && !e.ctrlKey)
  )
}
export const iconPaths = {
  chat: 'M10 1C4.8 1 1 4.5 1 9.3c0 2.4 1 4.5 2.8 6l-.6 2.6c-.2.8.4 1.2 1.1 1l3.9-1.5c.6.1 1.2.2 1.8.2 5.2 0 9-3.6 9-8.3S15.2 1 10 1ZM5 7.4a1 1 0 0 1 1-1h8a1 1 0 0 1 0 2H6a1 1 0 0 1-1-1Zm0 4a1 1 0 0 1 1-1h4a1 1 0 0 1 0 2H6a1 1 0 0 1-1-1Z',
  dialog: 'M6 3h8a4 4 0 0 1 4 4v5a4 4 0 0 1-4 4H9l-4.2 2v-2.2A4 4 0 0 1 2 12V7a4 4 0 0 1 4-4Zm0 6.5h8',
  code: 'm6 5-5 5 5 5m8-10 5 5-5 5M12 2 8 18',
  compass:
    'M19 10a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM4.6 14.6l2.8-7a1.1 1.1 0 0 1 .6-.6l6.7-2.5q1.1-.4.7.8l-2.7 6.9q-.2.5-.7.7l-6.6 2.5q-1.2.4-.8-.8ZM8.8 9l2.4 2.4-3.8 1.4Z',
  database:
    'M2.3 5c0-4.6 15.4-4.6 15.4 0s-15.4 4.6-15.4 0Zm0 3.4c3.5 2.6 11.9 2.6 15.4 0v2.1c0 4.5-15.4 4.5-15.4 0Zm0 5.5c3.5 2.6 11.9 2.6 15.4 0v1.3c0 4.5-15.4 4.5-15.4 0Z',
  bot: 'M9 4V3.8a1.7 1.7 0 1 1 2 0V5h2.7A4.8 4.8 0 0 1 18.5 9.8v3.4a4.8 4.8 0 0 1-4.8 4.8H6.3a4.8 4.8 0 0 1-4.8-4.8V9.8A4.8 4.8 0 0 1 6.3 5H9Zm-3.6 6.6v1.8a1.3 1.3 0 1 0 2.6 0v-1.8a1.3 1.3 0 1 0-2.6 0Zm6.6 0v1.8a1.3 1.3 0 1 0 2.6 0v-1.8a1.3 1.3 0 1 0-2.6 0Z',
  pulse:
    'M1 9.4a9 9 0 0 1 18 0h-4.6q-.7 0-1 .6l-1.1 2-2.8-7q-.7-1.5-1.6-.1L5.5 9.4Zm0 1.9H6q.6 0 .9-.6l1.6-3 2.8 7.1q.7 1.6 1.7.1l2-3.6h4a9.1 9.1 0 0 1-18 0Z',
  stop: 'M6 4h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z',
  recent: 'M2 3.3v4.5h4.5M2.4 7.6A7.9 7.9 0 1 1 3 13.9M10 5.7V10l3 1.9',
  sliders:
    'M2 6h8m5 0h3M2 14h3m5 0h8M15 6a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0ZM10 14a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0Z',
  write:
    'M9 3H5.5A3 3 0 0 0 2.5 6v8.5a3 3 0 0 0 3 3H14a3 3 0 0 0 3-3V11M7.1 12.9l.7-3.5 7-7a2 2 0 0 1 2.8 2.8l-7 7Z',
  text: 'M6 2h8a2.5 2.5 0 0 1 2.5 2.5v11A2.5 2.5 0 0 1 14 18H6a2.5 2.5 0 0 1-2.5-2.5v-11A2.5 2.5 0 0 1 6 2Zm1 4.5h6M7 10h6m-6 3.5h3',
  book: 'M10 5Q6.5 2.5 2 3.6v12Q6.4 14.5 10 17q3.6-2.5 8-1.4v-12Q13.5 2.5 10 5Zm0 0v12',
  list: 'm2 6 1.9 1.9L7.6 4M11 6h7M2 14l1.9 1.9L7.6 12m3.4 2h7',
  insert: 'M17 4v4a4 4 0 0 1-4 4H3m4.5-4.5L3 12l4.5 4.5',
  external:
    'M8.5 3H5a2.5 2.5 0 0 0-2.5 2.5v9A2.5 2.5 0 0 0 5 17h9a2.5 2.5 0 0 0 2.5-2.5v-3M12 2.5h5.5V8m0-5.5-8 8',
  copy: 'M7 9.5A2.5 2.5 0 0 1 9.5 7h6A2.5 2.5 0 0 1 18 9.5v6a2.5 2.5 0 0 1-2.5 2.5h-6A2.5 2.5 0 0 1 7 15.5ZM12.8 4a2.5 2.5 0 0 0-2.4-2H4.5A2.5 2.5 0 0 0 2 4.5v5.9a2.5 2.5 0 0 0 2 2.4',
  search: 'M15 8.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 1 1 13 0Zm-1.7 4.8L18 18',
  shield: 'm10 1.8 7 2.6v4.5c0 4.7-3 7.7-7 9.4-4-1.7-7-4.7-7-9.4V4.4ZM7 9.6l2 2 4-4',
  file: 'M11.5 2H6a2.5 2.5 0 0 0-2.5 2.5v11A2.5 2.5 0 0 0 6 18h8a2.5 2.5 0 0 0 2.5-2.5V7Zm0 0v5h5M7 12h6',
  down: 'm5 7.5 5 5 5-5',
  check: 'm3 10 4.6 4.6L17 5.2',
  close: 'M4.5 4.5l11 11m0-11-11 11',
  send: 'M10 17V3m-5.8 5.8L10 3l5.8 5.8',
}
export function icon(name) {
  if (!Object.hasOwn(iconPaths, name)) name = 'chat'
  const filled = ['chat', 'compass', 'database', 'bot', 'pulse', 'stop'].includes(name)
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg'),
    path = document.createElementNS(ns, 'path')
  svg.setAttribute('viewBox', '0 0 20 20')
  svg.setAttribute('aria-hidden', 'true')
  for (const [k, v] of Object.entries({
    d: iconPaths[name],
    stroke: filled ? 'none' : 'currentColor',
    'stroke-width': name === 'send' ? '2' : '1.55',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'fill-rule': 'evenodd',
    fill: filled ? 'currentColor' : 'none',
  }))
    path.setAttribute(k, v)
  svg.append(path)
  return svg
}
