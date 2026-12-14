import { QueryClient } from '@tanstack/react-query'
import { create } from 'zustand'

export const API = '/folio/api/v1'
export type Theme = 'auto' | 'dark' | 'light'
export type Scene = 'morning' | 'day' | 'evening' | 'night'
export interface Prefs {
  theme?: Theme
  wallpaper?: Scene | 'auto'
  reduce?: boolean
}
export type Person = { id: string; name: string; color: number; avatar: string }
export type Member = Person & {
  account: string
  role: 'admin' | 'member'
  disabled: boolean
  mustChange: boolean
}
export type User = Member & { preferences: Prefs; maxBytes: number }
export type Folder = { id: string; name: string; parent: string; count: number }
export type Tag = { id: string; name: string; color: string }
export type Catalog = { folders: Folder[]; tags: Tag[]; people: Person[]; maxBytes: number; direct: boolean }
export type Kind = 'video' | 'audio' | 'image' | 'text' | 'pdf' | 'zip' | 'other' | 'office'
export const kinds: Record<Kind, string> = {
  image: '图片',
  video: '视频',
  audio: '音频',
  pdf: 'PDF',
  text: '文本',
  zip: '压缩包',
  office: 'Office 文档',
  other: '其他',
}
export const statuses = {
  none: '未标记',
  candidate: '候选',
  approved: '已采用',
  retired: '已弃用',
  blocked: '禁止使用',
}
export type Status = keyof typeof statuses
export interface Asset {
  id: string
  name: string
  note: string
  folder: string
  owner: string
  created: string
  status: Status
  reason: string
  kind: Kind
  mime: string
  bytes: number
  width: number
  height: number
  duration: number
  state: 'queued' | 'ready' | 'failed'
  variants: string[]
  favorite: boolean
  tags: string[]
  details: { video?: string; codec?: string; rate?: string; channels?: number }
}
export type Trashed = {
  id: string
  name: string
  kind: Kind | 'folder'
  bytes: number
  folder: string
  path: string
  owner: string
  removed: string
}
export type Entry = Pick<Asset, 'id' | 'name'> & { kind: Kind | 'folder'; variants?: string[] }
export type Filter = {
  scope: 'all' | 'unfiled' | 'favorites' | 'recent' | 'trash'
  q: string
  folder: string
  tags: string[]
  any: boolean
  deep: boolean
  type: string
  owner: string
  status: string
  after: string
  before: string
  sort: string
}
export const clean: Filter = {
  scope: 'all',
  folder: '',
  q: '',
  tags: [],
  any: false,
  deep: false,
  type: '',
  owner: '',
  status: '',
  after: '',
  before: '',
  sort: '',
}
export const scopes = {
  all: '全部素材',
  favorites: '收藏',
  recent: '最近添加',
  unfiled: '未分类',
  trash: '回收站',
}
export function activeFilters(v: Filter) {
  return !!(v.q || v.type || v.tags.length || v.owner || v.status || v.after || v.before || v.deep)
}
export function params(v: Filter) {
  const q = new URLSearchParams()
  for (const [k, val] of Object.entries(v)) {
    if (!val || String(val) === '') continue
    if (k === 'before' || k === 'after') {
      const d = new Date(val + 'T00:00:00')
      if (k === 'before') d.setDate(d.getDate() + 1)
      q.set(k, d.toISOString())
    } else q.set(k, val === true ? '1' : String(val))
  }
  return q.toString()
}
export const ext = (name: string) =>
  name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toUpperCase() : '文件'
export const url = (id: string, variant: string) => API + '/assets/' + id + '/view/' + variant
export function human(n: number) {
  if (!n) return '0 B'
  const i = Math.min(4, Math.floor(Math.log(n) / Math.log(1000)))
  return Number((n / 1000 ** i).toFixed(i === 0 ? 0 : 1)) + ' ' + ['B', 'KB', 'MB', 'GB', 'TB'][i]
}
export function clock(sec: number) {
  const n = Math.max(0, Math.floor(sec || 0))
  return [...(n >= 3600 ? [Math.floor(n / 3600)] : []), Math.floor(n / 60) % 60, n % 60]
    .map((x) => String(x).padStart(2, '0'))
    .join(':')
}
export function day(s: string) {
  return new Date(s).toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' })
}
export function dayInput(d: Date) {
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0'),
  ].join('-')
}
export function locationPath(folders: Folder[], id: string) {
  const path: Folder[] = []
  for (let i = 0; id && i <= folders.length; i++) {
    const f = folders.find((x) => x.id === id)
    if (!f) break
    path.unshift(f)
    id = f.parent
  }
  return path
}
export function folderLabel(folders: Folder[], id: string) {
  return (
    locationPath(folders, id)
      .map((x) => x.name)
      .join(' › ') || '未分类'
  )
}
export function initials(name: string) {
  if (/[\u3400-\u9fff]/.test(name)) return [...name].at(-1)
  return (
    name
      .split(/\s+/)
      .slice(0, 2)
      .map((s) => s[0])
      .join('')
      .toUpperCase() || 'F'
  )
}
export const client = new QueryClient({
  defaultOptions: { queries: { staleTime: 15000, refetchOnWindowFocus: true, retry: false, gcTime: 120000 } },
})
// Keep the active "me" observer attached so that switching accounts takes effect
// immediately. Dropping the whole QueryClient leaves mounted observers orphaned.
export function setSession(user: User | null) {
  void client.cancelQueries({ queryKey: ['me'] })
  client.setQueryData(['me'], user)
  client.removeQueries({ predicate: (q) => q.queryKey[0] !== 'me' })
  useNotice.setState({ notice: null })
}
// Each tab listens and sends through the same port. A second port here would
// receive the tab's own login and discard the pending first-password change.
let accountChannel: BroadcastChannel | null = null
export function listenToAccounts(changed: () => void) {
  if (typeof BroadcastChannel === 'undefined') return () => {}
  const channel = new BroadcastChannel('folio.account')
  channel.onmessage = (event) => {
    if (event.data === 'changed') changed()
  }
  accountChannel = channel
  return () => {
    if (accountChannel === channel) accountChannel = null
    channel.close()
  }
}
export function accountChanged() {
  accountChannel?.postMessage('changed')
}
export class RequestError extends Error {
  constructor(
    message: string,
    public code: number,
  ) {
    super(message)
  }
}
export async function response(path: string, method = 'GET', data?: unknown, signal?: AbortSignal) {
  const headers: Record<string, string> = { 'X-Folio': '1' }
  let body: BodyInit | undefined
  if (data instanceof Blob) body = data
  else if (data !== undefined) {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(data)
  }
  const res = await fetch(API + path, { method, body, headers, signal, credentials: 'same-origin' })
  if (res.status === 401 && !['/login', '/me'].includes(path))
    window.dispatchEvent(new CustomEvent('folio:expired'))
  if (!res.ok)
    throw new RequestError((await res.json().catch(() => ({}))).error || '网络连接失败，请重试', res.status)
  return res
}
export async function api<T = Record<string, never>>(
  path: string,
  method = 'GET',
  data?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  return (await response(path, method, data, signal)).json()
}
export function post<T = Record<string, never>>(path: string, data?: unknown) {
  return api<T>(path, 'POST', data)
}
export function refresh() {
  void client.invalidateQueries({ queryKey: ['library'] })
}
export function save<T>(key: string, v: T) {
  try {
    localStorage.setItem('folio.' + key, JSON.stringify(v))
  } catch {
    /* Private mode */
  }
}
export function recall<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem('folio.' + key) ?? 'null') ?? fallback
  } catch {
    return fallback
  }
}
export const preference = (u: User | null, mode: 'theme' | 'wallpaper') =>
  u ? u.preferences[mode] || 'auto' : recall(mode, 'auto')
export function scene(now: Date): Scene {
  const h = now.getHours()
  return h < 5 || h >= 19 ? 'night' : h < 8 ? 'morning' : h < 16 ? 'day' : 'evening'
}
export const wall = (s: string) => import.meta.env.BASE_URL + 'wallpapers/' + s + '.png'
export function saveURL(href: string, name?: string) {
  const a = document.createElement('a')
  a.href = href
  a.rel = 'noopener noreferrer'
  a.download = name || ''
  document.body.append(a)
  a.click()
  a.remove()
}
type Message = { text: string; action?: () => void; label?: string; key: number }
export const useNotice = create<{ notice: Message | null }>(() => ({ notice: null }))
export function notify(msg: unknown, action?: () => void, label = '撤销') {
  const key = performance.now()
  useNotice.setState({
    notice: { key, text: msg instanceof Error ? msg.message : String(msg), action, label },
  })
  setTimeout(
    () => {
      if (useNotice.getState().notice?.key === key) useNotice.setState({ notice: null })
    },
    action ? 6500 : 3500,
  )
}
export function run<T>(f: Promise<T>) {
  void f.catch((e) => notify(e))
}
export async function download(files: Asset[], admin: boolean) {
  const items = files.filter((f) => admin || f.status !== 'blocked')
  if (!items.length) {
    notify('所选素材禁止下载')
    return
  }
  if (items.some((f) => f.status === 'retired') && !window.confirm('包含已弃用素材，仍要下载吗？')) return
  if (items.length === 1) {
    const { url } = await post<{ url: string }>('/assets/' + items[0].id + '/download')
    saveURL(url, items[0].name)
    return
  }
  if (items.length > 100) throw Error('每次最多打包 100 项')
  const { url } = await post<{ url: string }>('/bundles', { ids: items.map((x) => x.id) })
  saveURL(url, 'Folio.zip')
}
