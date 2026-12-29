import { tr } from './i18n.mjs'
export const contextPolicy = {
  check() {
    throw Error(tr('不支持该提取模板'))
  },
  accepts: () => false,
  outputs: () => [],
}
