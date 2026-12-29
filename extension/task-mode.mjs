import { tr } from './i18n.mjs'
import { includeTask } from './routes.mjs'

import { taskDefault } from './agent-schema.mjs'
export function taskModeControl(field, agent) {
  const select = field(tr('任务说明附加时机'), 'select', '')
  select.id = 'taskMode'
  select.add(new Option(tr('首轮及参数变化时'), 'first'))
  select.add(new Option(tr('每轮'), 'always'))
  select.value = agent?.taskMode ?? taskDefault(agent)
  const hint = document.createElement('p')
  hint.id = 'taskModeHint'
  select.setAttribute('aria-describedby', hint.id)
  select.parentElement.after(hint)
  let manual = true
  return {
    protocol(target) {
      manual = !!agent?.taskMode
      select.addEventListener('change', () => {
        manual = true
      })
      target.addEventListener('change', () => {
        if (!manual) {
          select.value = taskDefault({ connection: { kind: target.value } })
          select.onchange?.()
        }
      })
    },
    bind(multiTurn) {
      function refresh() {
        select.parentElement.hidden = !multiTurn.checked
        hint.textContent = !multiTurn.checked
          ? tr('单轮模式下，每次提问都会附加任务说明。')
          : select.value === 'first'
            ? tr('首次提问、更换选文或业务参数时附加。普通追问和重复选择相同内容时不再附加。')
            : tr('首轮和后续追问都附加，适合需要每次提醒的输出要求。')
      }
      select.onchange = multiTurn.onchange = refresh
      refresh()
    },
    collect() {
      return manual ? { taskMode: select.value } : {}
    },
  }
}

// A preview has no earlier request to compare against. Let the user simulate
// whether the follow-up supplies new evidence, using the same rule as the panel.
export function taskPreview(followup) {
  // The local editor can be remounted when another tab saves the profile.
  let changed = document.getElementById('parametersChanged')
  if (!changed) {
    const label = document.createElement('label')
    label.className = 'check'
    changed = document.createElement('input')
    changed.id = 'parametersChanged'
    changed.type = 'checkbox'
    label.append(changed, tr('本轮更换了选文或业务参数'))
    label.hidden = true
    followup.parentElement.after(label)
  }
  let previous
  return (agent) => {
    followup.parentElement.hidden = agent.ui?.multiTurn === false
    if (previous !== agent.id || followup.parentElement.hidden) followup.checked = changed.checked = false
    previous = agent.id
    followup.onchange = () => {
      changed.parentElement.hidden = !followup.checked || includeTask(agent, false)
      if (changed.parentElement.hidden) changed.checked = false
    }
    followup.onchange()
  }
}
