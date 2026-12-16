import { tr } from './i18n/locale'
import { notify } from './model'
export type LinkKind = 'asset' | 'folder' | 'collection'
export function route(hash: string) {
  const match = /^#\/(asset|folder|collection)\/([a-f0-9]{32})(?:\?t=(\d{1,6}(?:\.\d{1,3})?))?$/.exec(hash)
  if (!match || (match[1] !== 'asset' && match[3] !== undefined)) return null
  return {
    kind: match[1] as LinkKind,
    id: match[2],
    time: match[3] !== undefined ? Number(match[3]) : undefined,
  }
}
export function internalLink(kind: LinkKind, id: string, time?: number) {
  return (
    location.origin +
    '/folio/#/' +
    kind +
    '/' +
    id +
    (time === undefined ? '' : '?t=' + Math.max(0, Math.floor(time * 1000) / 1000))
  )
}
export async function copyText(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text)
    notify(what + tr('已复制'))
  } catch {
    window.dispatchEvent(new CustomEvent('folio:copy', { detail: { what, text } }))
  }
}
export function share(kind: LinkKind, id: string, time?: number) {
  return copyText(internalLink(kind, id, time), tr('站内链接'))
}
