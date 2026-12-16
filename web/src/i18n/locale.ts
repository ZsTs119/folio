import { useSyncExternalStore } from 'react'
import library from './library.json'
import actions from './actions.json'
import workspace from './workspace.json'
import messages from './messages.json'

// The Chinese source strings are also the fallback. Never pass user content to tr.
export const english = { ...library, ...actions, ...workspace, ...messages }
type Locale = 'en' | 'zh-CN'
export type LanguagePreference = Locale | 'auto'
export function resolveLanguage(choice: LanguagePreference, browser: string): Locale {
  if (choice !== 'auto') return choice
  return /^zh(?:-|$)/i.test(browser) ? 'zh-CN' : 'en'
}

export function deviceChoice(): LanguagePreference {
  try {
    const value = localStorage.getItem('folio.locale')
    if (value === 'zh-CN' || value === 'en') return value
  } catch { /* storage is optional */ }
  return 'auto'
}
let choice = deviceChoice()
const system = () => typeof window === 'undefined' ? 'zh-CN' : window.navigator.language
let active = resolveLanguage(choice, system())
const listeners = new Set<() => void>()
function subscribe(next: () => void) {
  listeners.add(next)
  return () => { listeners.delete(next) }
}
export const language = () => active
export function useLanguage() {
  return useSyncExternalStore(subscribe, language)
}
export function syncLanguage(pref = deviceChoice()) {
  choice = pref
  active = resolveLanguage(choice, system())
  if (typeof document !== 'undefined') document.documentElement.lang = active
  for (const listener of listeners) listener()
}
export function chooseDevice(pref: LanguagePreference) {
  try { localStorage.setItem('folio.locale', pref) } catch { /* session only */ }
  syncLanguage(pref)
}
if (typeof window !== 'undefined') {
  syncLanguage()
  window.addEventListener('languagechange', () => syncLanguage(choice))
}

export function tr(key: string): string {
  return active === 'en' && Object.hasOwn(english, key) ? english[key as keyof typeof english] : key
}
const units = {
  包: 'package', 项: 'item', 份素材: 'asset', 个文件夹: 'folder', 个子文件夹: 'subfolder', 个标签: 'tag',
  个文件: 'file', 个视频: 'video', 张图片: 'image', 天: 'day', 项结果: 'result', 人: 'member', 份新素材: 'new asset',
} as const
export function quantity(n: number, unit: keyof typeof units): string {
  if (active === 'en') return n + ' ' + units[unit] + (n === 1 ? '' : 's')
  return (unit === '份新素材' ? '有 ' : '') + n + ' ' + unit
}
// Compatibility with servers predating machine-readable error codes.
export const legacyReason = (msg: string) => msg === '当前密码不正确' ? 'invalid_current_password' : ''
export function activityDetail(action: string, detail: string) {
  // A move may contain user-entered paths. Translate only the operation.
  if (action === 'move' && detail.startsWith('撤销 · ')) {
    return tr('撤销') + ' · ' + detail.slice('撤销 · '.length)
  }
  if (['download', 'note', 'preview', 'rules', 'tag', 'expire'].includes(action)) return tr(detail)
  return detail
}

export function systemMessage(message: string): string {
  if (active !== 'en') return message
  if (message.startsWith('标签 · ')) return 'Tag · ' + message.slice(5)
  for (const lead of ['请补充或调整：', '请重新整理：']) {
    if (message.startsWith(lead)) return tr(lead) + message.slice(lead.length).split('、').map(systemMessage).join(', ')
  }
  const m = /^本批第 (\d+) 项已变更，请重新预览后确认$/.exec(message)
  return m ? 'Item ' + m[1] + ' changed. Review the preview again.' : tr(message)
}
