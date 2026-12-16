import { tr, language, type LanguagePreference, systemMessage, legacyReason } from './i18n/locale'
import { QueryClient } from '@tanstack/react-query'
import { create } from 'zustand'

export const API = '/folio/api/v1'
export type Theme = 'auto' | 'dark' | 'light'
export type Scene = 'morning' | 'day' | 'evening' | 'night'
export interface Prefs {
  locale?: LanguagePreference
  theme?: Theme
  wallpaper?: Scene | 'auto'
  liveWallpaper?: boolean
  reduce?: boolean
  hideTips?: boolean
  exploreV11?: import('./explore/guide').ExploreProgress
}
export type Person = { id: string; name: string; color: number; avatar: string; disabled?: boolean }
export type Member = Person & {
  account: string
  role: 'admin' | 'member'
  disabled: boolean
  mustChange: boolean
}
export type User = Member & { preferences: Prefs; maxBytes: number; source?: string }
export type Folder = {
  id: string
  name: string
  parent: string
  count: number
  total: number
  children: number
  audio: number
  videos: number
  images: number
  documents: number
  description: string
  cover: string
  covers: string[]
  inbox: boolean
  revision: number
}
export type Tag = {
  id: string
  name: string
  color: string
  group: string
  position: number
  revision: number
}
export type Group = Pick<Tag, 'id' | 'name' | 'position' | 'revision'>
export type Clip = { start: number; end: number; label: string }
export type Collection = {
  id: string
  name: string
  owner: string
  description: string
  members: string[]
  cover: string
  covers: string[]
  total: number
  revision: number
  team: boolean
  editable: boolean
  manage: boolean
  edit: boolean
}
export type Catalog = {
  folders: Folder[]
  pending: number
  groups: Group[]
  tags: Tag[]
  people: Person[]
  maxBytes: number
  direct: boolean
  collections: Collection[]
}
export type Kind = 'video' | 'audio' | 'image' | 'text' | 'pdf' | 'zip' | 'other' | 'office'
export const kinds: Record<Kind, string> = {
  get image() { return tr('图片') },
  get video() { return tr('视频') },
  get audio() { return tr('音频') },
  pdf: 'PDF',
  get text() { return tr('文本') },
  get zip() { return tr('压缩包') },
  get office() { return tr('Office 文档') },
  get other() { return tr('其他') },
}
export const statuses = {
  get none() { return tr('未标记') },
  get candidate() { return tr('候选') },
  get approved() { return tr('已采用') },
  get retired() { return tr('已弃用') },
  get blocked() { return tr('禁止使用') },
}
export type Status = keyof typeof statuses
export interface Asset {
  id: string
  name: string
  note: string
  title: string
  original: string
  code: string
  source: string
  purpose: string
  limits: string
  sound: string
  clips: Clip[]
  revision: number
  media?: string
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
  details: {
    video?: string
    codec?: string
    rate?: string
    channels?: number
    tracks?: number
    rotation?: number
  }
}
// Bulk actions need the live selection projection, not complete asset details.
export type Picked = Pick<
  Asset,
  'id' | 'name' | 'revision' | 'folder' | 'tags' | 'status' | 'reason' | 'kind' | 'bytes' | 'favorite'
> & { selection?: string; media?: string; variants?: string[] }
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
export type Entry = Pick<Asset, 'id' | 'name'> &
  Partial<Pick<Asset, 'status' | 'revision' | 'media' | 'width' | 'height' | 'variants'>> & {
    kind: Kind | 'folder'
  }
export type Filter = {
  scope: 'all' | 'unfiled' | 'favorites' | 'recent' | 'trash'
  q: string
  folder: string
  tags: string[]
  any: boolean
  deep: boolean
  shallow?: boolean
  global?: boolean
  collection?: string
  dateMode?: string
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
  get all() { return tr('全部素材') },
  get favorites() { return tr('收藏') },
  get recent() { return tr('最近添加') },
  get unfiled() { return tr('待整理') },
  get trash() { return tr('回收站') },
}
export function activeFilters(v: Filter) {
  return !!(v.q || v.type || v.tags.length || v.owner || v.status || v.after || v.before)
}
export function params(v: Filter) {
  const q = new URLSearchParams()
  if (v.q) q.set('literal', '1')
  const actual = v.global
    ? { ...v, scope: 'all', folder: '', collection: '', deep: false }
    : { ...v, deep: !!v.folder && (activeFilters(v) ? !v.shallow : v.deep) }
  for (const [k, val] of Object.entries(actual)) {
    if (['global', 'shallow', 'dateMode'].includes(k)) continue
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
  name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toUpperCase() : tr('文件')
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
  return new Date(s).toLocaleDateString(language(), { year: 'numeric', month: 'long', day: 'numeric' })
}
export function dayInput(d: Date) {
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0'),
  ].join('-')
}
export function locationPath<T extends Pick<Folder, 'parent' | 'id' | 'name'>>(folders: T[], id: string) {
  const path: T[] = []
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
      .join(' › ') || tr('待整理')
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
export function suggestions(tags: Tag[], selected: string[], input: string) {
  const q = input.trim().toLocaleLowerCase()
  if (!q) return []
  const rank = (t: Tag) => {
    const n = t.name.toLocaleLowerCase()
    return n === q ? 0 : n.startsWith(q) ? 1 : n.includes(q) ? 2 : 3
  }
  return tags.filter((t) => !selected.includes(t.id) && rank(t) < 3).sort((a, b) => rank(a) - rank(b))
}
export function clearFilter(v: Filter): Filter {
  return { ...clean, folder: v.folder, collection: v.collection, scope: v.scope, sort: v.sort, deep: v.deep }
}
export function dayRange(mode: string, now = new Date()) {
  const d = new Date(now)
  if (['1', '7', '30'].includes(mode)) d.setDate(d.getDate() - Number(mode) + 1)
  return { dateMode: mode, after: mode ? dayInput(d) : '', before: mode ? dayInput(now) : '' }
}
export const client = new QueryClient({
  defaultOptions: { queries: { staleTime: 15000, refetchOnWindowFocus: true, retry: false, gcTime: 120000 } },
})
// Keep the active "me" observer attached so that switching accounts takes effect
// immediately. Dropping the whole QueryClient leaves mounted observers orphaned.
let sessionEpoch = 0
let sessionRequests = new AbortController()
let noticeTimer: ReturnType<typeof setTimeout> | undefined
const downloads = new Map<string, ReturnType<typeof setTimeout>>()
function releaseDownload(url: string) {
  clearTimeout(downloads.get(url))
  downloads.delete(url)
  URL.revokeObjectURL(url)
}
export function currentSession() {
  return sessionEpoch
}
export function setSession(user: User | null) {
  sessionEpoch++
  sessionRequests.abort()
  sessionRequests = new AbortController()
  clearTimeout(noticeTimer)
  for (const href of downloads.keys()) releaseDownload(href)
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
    public reason = '',
  ) {
    super(message)
  }
}
type ScopeHeaders = {
  'X-Folio-View'?: string
  'X-Folio-Selection'?: string
  'X-Folio-Operation'?: string
  'X-Folio-Receipt'?: 'only'
}
export async function response(
  path: string,
  method = 'GET',
  data?: unknown,
  signal?: AbortSignal,
  scope?: ScopeHeaders,
) {
  const generation = currentSession()
  const headers: Record<string, string> = { 'X-Folio': '1', ...scope }
  let body: BodyInit | undefined
  if (data instanceof Blob) body = data
  else if (data !== undefined) {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(data)
  }
  const pending =
    signal && typeof AbortSignal.any === 'function'
      ? AbortSignal.any([signal, sessionRequests.signal])
      : (signal ?? sessionRequests.signal)
  let res: Response
  try {
    res = await fetch(API + path, { method, body, headers, signal: pending, credentials: 'same-origin' })
  } catch (error) {
    if (pending.aborted || generation !== currentSession()) throw new DOMException(tr('请求已取消'), 'AbortError')
    // Keep the error type used by retry / receipt lookup while translating
    // browser-specific network messages for the active dialog.
    if (error instanceof TypeError) throw new TypeError(tr('网络连接失败，请检查网络后重试'))
    throw error
  }
  if (generation !== currentSession() || signal?.aborted) {
    void res.body?.cancel().catch(() => {})
    throw new DOMException(tr('请求已取消'), 'AbortError')
  }
  if (res.status === 401 && !['/login', '/me'].includes(path))
    window.dispatchEvent(new CustomEvent('folio:expired'))
  if (!res.ok) {
    const body = await res.json().catch(() => null)
    const message = typeof body?.error === 'string' ? body.error : tr('网络连接失败，请重试')
    throw new RequestError(systemMessage(message), res.status, body?.code || legacyReason(message))
  }
  return res
}
export async function api<T = Record<string, never>>(
  path: string,
  method = 'GET',
  data?: unknown,
  signal?: AbortSignal,
  scope?: ScopeHeaders,
): Promise<T> {
  const epoch = currentSession()
  const body = await (await response(path, method, data, signal, scope)).json()
  if (epoch !== currentSession() || signal?.aborted) throw new DOMException(tr('请求已取消'), 'AbortError')
  return body
}
export function post<T = Record<string, never>>(path: string, data?: unknown) {
  return api<T>(path, 'POST', data)
}
export function refresh() {
  void client.invalidateQueries({ queryKey: ['library'] })
}
export function save<T>(key: string, v: T, encode: (value: T) => string = JSON.stringify) {
  try {
    localStorage.setItem('folio.' + key, encode(v))
    return true
  } catch {
    return false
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
export function notify(msg: unknown, action?: () => void, label = tr('撤销')) {
  const key = performance.now()
  useNotice.setState({
    notice: { key, text: msg instanceof Error ? msg.message : String(msg), action, label },
  })
  clearTimeout(noticeTimer)
  noticeTimer = setTimeout(
    () => {
      if (useNotice.getState().notice?.key === key) useNotice.setState({ notice: null })
    },
    action ? 6500 : 3500,
  )
}
export function run<T>(f: Promise<T>) {
  const session = currentSession()
  void f.catch((e) => {
    if (session === currentSession() && e?.name !== 'AbortError') notify(e)
  })
}
// The desktop budget covers a typical short clip, but stays far below
// the ten-gigabyte archive limit. Compact clients use a smaller budget.
export const downloadLimit = () =>
  (typeof innerWidth !== 'undefined' && innerWidth > 800 ? 256 : 32) * 1024 * 1024
type SavePicker = (options: { suggestedName: string }) => Promise<FileSystemFileHandle>
type PickerWindow = Window & { showSaveFilePicker?: SavePicker }
// Our ZIP writer never appends a comment. Size alone cannot detect losing
// the central directory after receiving all of the file payloads.
function completeZip(tail: Uint8Array) {
  return (
    tail.length === 22 &&
    tail[0] === 0x50 &&
    tail[1] === 0x4b &&
    tail[2] === 5 &&
    tail[3] === 6 &&
    tail[20] === 0 &&
    tail[21] === 0
  )
}
// Fetch only bounded same-origin data into memory. Never pass session
// headers to signed object storage. Large archives have a streaming option.
export async function receiveFile(
  link: string,
  name: string,
  bytes: number,
  zip = false,
  stream?: FileSystemFileHandle,
) {
  if (!link.startsWith(API + '/') || (!stream && bytes > downloadLimit())) {
    saveURL(link, name)
    return
  }
  const { signal } = sessionRequests
  const res = await response(link.slice(API.length))
  if (!res.headers.get('content-type')?.includes(zip ? 'application/zip' : 'application/octet-stream')) {
    await res.body?.cancel().catch(() => {})
    throw Error(tr('下载响应无效，请重试'))
  }
  if (stream) {
    if (!res.body) throw Error(tr('文件流中断，请重试'))
    const sink = await stream.createWritable().catch(async (e) => {
      await res.body?.cancel().catch(() => {})
      throw e
    })
    // The browser commits a picked file only after the stream closes. A
    // failed integrity check aborts the writable, keeping any prior file.
    let total = 0
    const tail = new Uint8Array(22)
    await res.body
      .pipeThrough(
        new TransformStream<Uint8Array, Uint8Array>({
          transform(chunk, control) {
            total += chunk.byteLength
            if (zip) {
              const bytes = chunk.subarray(-tail.length)
              tail.copyWithin(0, bytes.length)
              tail.set(bytes, tail.length - bytes.length)
            }
            control.enqueue(chunk)
          },
          flush() {
            if (zip ? total < bytes + 22 || !completeZip(tail) : total !== bytes)
              throw Error(tr('下载未完成，请重试'))
          },
        }),
      )
      .pipeTo(sink, { signal })
    return
  }
  const file = await res.blob()
  if (
    zip
      ? file.size < bytes + 22 || !completeZip(new Uint8Array(await file.slice(-22).arrayBuffer()))
      : file.size !== bytes
  )
    throw Error(tr('下载未完成，请重试'))
  signal.throwIfAborted()
  const local = URL.createObjectURL(file)
  try {
    saveURL(local, name)
    downloads.set(
      local,
      setTimeout(() => releaseDownload(local), 60000),
    )
  } catch (error) {
    releaseDownload(local)
    throw error
  }
}
export async function localSave(name: string) {
  const { signal } = sessionRequests
  const file = await (window as PickerWindow).showSaveFilePicker?.({ suggestedName: name })
  signal.throwIfAborted()
  return file
}
export function canStream(bytes: number) {
  return bytes > downloadLimit() && !!(window as PickerWindow).showSaveFilePicker
}
export async function original(file: Pick<Asset, 'id' | 'name' | 'bytes'>, stream?: FileSystemFileHandle) {
  if (stream) {
    await receiveFile(API + '/assets/' + file.id + '/original', file.name, file.bytes, false, stream)
    return
  }
  const result = await post<{ url: string; name?: string; bytes?: number }>(
    '/assets/' + file.id + '/download',
  )
  await receiveFile(result.url, result.name || file.name, result.bytes ?? file.bytes)
}
export type DownloadTarget = {
  ids?: string[]
  ranges?: Map<string, string>
  folder?: string
  collection?: string
  release?: boolean
}
export async function download(files: Picked[], admin: boolean) {
  if (files.length > 25000) {
    notify(tr('一次最多下载 25,000 项，请缩小选择范围'))
    return
  }
  if (
    files.length === 1 &&
    !files[0].selection &&
    (admin || files[0].status !== 'blocked') &&
    files[0].status !== 'retired'
  ) {
    const session = currentSession()
    try {
      const u = client.getQueryData<User>(['me'])
      const catalog = u ? client.getQueryData<Catalog>(['library', u.id, u.role, 'catalog']) : undefined
      const dest =
        canStream(files[0].bytes) && catalog && !catalog.direct ? await localSave(files[0].name) : undefined
      await original(files[0], dest)
    } catch (e) {
      if (session === currentSession() && (e as Error).name !== 'AbortError')
        notify(e, () => run(download(files, admin)), tr('重试'))
    }
    return
  }
  const ranges = new Map<string, string>()
  for (const file of files) if (file.selection) ranges.set(file.id, file.selection)
  window.dispatchEvent(
    new CustomEvent<DownloadTarget>('folio:download', { detail: { ids: files.map((a) => a.id), ranges } }),
  )
}
