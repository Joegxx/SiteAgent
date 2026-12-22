import { tr, initPage } from './i18n.mjs'
import { mount, tip } from './editor.mjs'
import { validToken } from './connections.mjs'
import { readJson, isolated } from './http.mjs'
import { sameData } from './catalog.mjs'

const $ = (id) => document.getElementById(id)
let editor
await initPage(() => {
  if (!editor?.dirty()) return true
  tip(tr('请先保存或放弃草稿，再切换语言。'))
  return false
})
$('gate').hidden = false
$('login').onsubmit = async (event) => {
  event.preventDefault()
  const token = $('adminToken').value
  $('adminToken').value = ''
  async function request(path, config) {
    const headers = { Authorization: 'Bearer ' + token }
    const init = { ...isolated, headers, signal: AbortSignal.timeout(15000) }
    if (config) {
      headers['Content-Type'] = 'application/json'
      headers['If-Match'] = '"' + (config.revision - 1) + '"'
      init.method = 'PUT'
      init.body = JSON.stringify(config)
    }
    const res = await fetch('api/' + path, init)
    const result = await readJson(res)
    if (!res.ok) throw Error(tr(result.error) || tr('配置中心不可用'))
    return result
  }
  $('enter').disabled = true
  try {
    if (!validToken(token)) throw Error(tr('请检查管理员令牌'))
    const initial = await request('admin')
    editor = mount(initial, {
      mode: 'center',
      async apply(snapshot) {
        const stored = await request('config', snapshot)
        if (!sameData(stored, snapshot)) throw Error(tr('回执不匹配，请刷新后核对版本。'))
        tip(tr('已发布 v') + stored.revision + tr('。插件可立即同步。'))
      },
    })
    $('gate').hidden = true
    $('workspace').hidden = false
    $('logout').hidden = false
    $('logout').onclick = () => location.reload()
  } catch (e) {
    $('gateText').textContent = e.message
  } finally {
    $('enter').disabled = false
  }
}
