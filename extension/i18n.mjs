import en from './en.mjs'

function detect() {
  if (!globalThis.navigator || typeof process !== 'undefined') return 'zh-CN'
  return navigator.language.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en'
}
export let language = detect()
export function setLanguage(value) {
  language = ['en', 'zh-CN'].includes(value) ? value : detect()
}
export function tr(key) {
  return language === 'en' && Object.hasOwn(en, key) ? en[key] : key
}
export async function loadLanguage(fallback) {
  const { uiLanguage } = await chrome.storage.local.get('uiLanguage')
  setLanguage(uiLanguage || fallback)
}
export async function initPage(allowChange = () => true, fallback) {
  const extension = location.protocol === 'chrome-extension:'
  if (extension) await loadLanguage(fallback)
  else setLanguage(localStorage.getItem('siteagent.language'))
  document.documentElement.lang = language
  // Only translate the original document. Never interpret user-defined names, messages or page content as UI.
  const walker = document.createTreeWalker(document, NodeFilter.SHOW_TEXT)
  while (walker.nextNode()) {
    const n = walker.currentNode,
      key = n.data.trim()
    if (key && tr(key) !== key) n.data = n.data.replace(key, () => tr(key))
  }
  for (const attr of ['title', 'aria-label', 'placeholder', 'content']) {
    for (const node of document.querySelectorAll('[' + attr + ']')) {
      const key = node.getAttribute(attr)
      if (key !== tr(key)) node.setAttribute(attr, tr(key))
    }
  }
  for (const select of document.querySelectorAll('select.language')) {
    select.add(new Option('English', 'en'))
    select.add(new Option('简体中文', 'zh-CN'))
    select.value = language
    select.onchange = async () => {
      if (!allowChange()) {
        select.value = language
        return
      }
      if (extension) await chrome.storage.local.set({ uiLanguage: select.value })
      else localStorage.setItem('siteagent.language', select.value)
      location.reload()
    }
  }
}
