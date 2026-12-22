import { platform } from './platform.mjs'
import { profileView } from './sync.mjs'

// Read every source in a single storage snapshot. Built-in sources never enter
// the editable profile or its export, even while a registry refresh is running.
const keys = [platform.storageKey, ...(platform.extraKeys || [])]
export const sourcesChanged = (changes) => keys.some((k) => Object.hasOwn(changes, k))
export async function readSources(extra = []) {
  const state = await chrome.storage.local.get([...keys, ...extra])
  return { ...state, profile: platform.projectProfile?.(state) ?? profileView(state[platform.storageKey]) }
}
