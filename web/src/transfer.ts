import { create } from 'zustand'
import { API, api, refresh, notify, human } from './model'

export type Phase =
  'waiting' | 'checking' | 'uploading' | 'paused' | 'failed' | 'finishing' | 'done' | 'conflict' | 'skipped'
export type Transport = '直传' | '中转' | '部分中转' | '断点续传' | '复用原件'
interface Task {
  key: string
  file: File
  folder: string
  relative: string
  phase: Phase
  percent: number
  hash?: string
  id?: string
  message?: string
  target?: string
  speed?: number
  transport?: Transport
  preview?: string
  conflict?: 'same' | 'name'
  existingName?: string
  path?: string
  next?: string
  mode?: 'keep'
}
type Entry = File & { folioPath?: string }
interface TransferState {
  tasks: Task[]
  showConflicts: boolean
  open: boolean
  destination: string | null
}
interface Session {
  state: string
  id: string
  parts: number[]
  count: number
  chunkSize: number
  direct: boolean
  conflict?: 'same' | 'name'
  existingName?: string
  path?: string
  next?: string
  reused?: boolean
  asset?: string
  name?: string
}
export const transfers = create<TransferState>(() => ({
  tasks: [],
  showConflicts: false,
  open: false,
  destination: null,
}))
const state = transfers.getState
const change = transfers.setState
let running = false
let current: { key: string; cancel: AbortController } | null = null
function update(t: Task, a: Partial<Task>) {
  change({ tasks: state().tasks.map((v) => (v.key === t.key ? { ...v, ...a } : v)) })
}
export function enqueue(files: File[], folder: string, max: number) {
  const tasks: Task[] = []
  for (const file of files) {
    const path = (file as Entry).folioPath || file.webkitRelativePath || ''
    const relative = path.split('/').slice(0, -1).join('/')
    const invalid = !file.size || file.size > max
    tasks.push({
      key: crypto.randomUUID(),
      file,
      folder,
      relative,
      percent: 0,
      phase: invalid ? 'failed' : 'waiting',
      message: invalid ? (!file.size ? '空文件不能上传' : '文件超过 ' + human(max)) : undefined,
      preview: file.type.startsWith('image/') && file.size < 15e6 ? URL.createObjectURL(file) : undefined,
    })
  }
  if (!tasks.length) {
    notify('没有可上传的文件')
    return
  }
  change({ tasks: [...state().tasks, ...tasks], open: true, destination: null })
  void pump()
}
export async function dropped(data: DataTransfer): Promise<File[]> {
  const items = Array.from(data.items)
    .map((i) => i.webkitGetAsEntry?.())
    .filter(Boolean) as FileSystemEntry[]
  if (!items.length) return Array.from(data.files)
  const files: File[] = []
  async function walk(node: FileSystemEntry) {
    if (node.isFile) {
      const f = await new Promise<Entry>((y, n) => (node as FileSystemFileEntry).file(y, n))
      f.folioPath = node.fullPath.replace(/^\//, '')
      files.push(f)
    } else if (node.isDirectory) {
      const reader = (node as FileSystemDirectoryEntry).createReader()
      while (true) {
        const entries = await new Promise<FileSystemEntry[]>((y, n) => reader.readEntries(y, n))
        if (!entries.length) break
        for (const x of entries) await walk(x)
      }
    }
  }
  for (const n of items) await walk(n)
  return files
}
async function digest(t: Task, signal: AbortSignal) {
  const { createSHA256 } = await import('hash-wasm')
  const hash = await createSHA256()
  hash.init()
  for (let p = 0; p < t.file.size; p += 4 << 20) {
    signal.throwIfAborted()
    hash.update(new Uint8Array(await t.file.slice(p, p + (4 << 20)).arrayBuffer()))
    update(t, { percent: Math.round((100 * p) / t.file.size) })
  }
  return hash.digest('hex')
}
function put(link: string, blob: Blob, direct: boolean, signal: AbortSignal, progress: (n: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const req = new XMLHttpRequest()
    req.open('PUT', link)
    req.timeout = 900000
    if (!direct) req.setRequestHeader('X-Folio', '1')
    const stop = () => req.abort()
    req.upload.onprogress = (e) => progress(e.loaded)
    req.onload = () => {
      if (req.status >= 200 && req.status < 300) resolve()
      else reject(Error('分片上传失败'))
    }
    req.onerror = req.ontimeout = req.onabort = () => reject(Error('上传中断'))
    req.onloadend = () => signal.removeEventListener('abort', stop)
    if (signal.aborted) {
      reject(Error('已暂停'))
      return
    }
    signal.addEventListener('abort', stop, { once: true })
    req.send(blob)
  })
}
async function transmit(t: Task, signal: AbortSignal) {
  const file = t.file
  update(t, { phase: 'checking', percent: 0, message: '', transport: undefined })
  const hash = t.hash || (await digest(t, signal))
  signal.throwIfAborted()
  update(t, { hash })
  const start = await api<Session>(
    '/uploads',
    'POST',
    {
      name: file.name,
      bytes: file.size,
      folder: t.folder,
      relative: t.relative,
      mode: t.mode || '',
      digest: hash,
    },
    signal,
  )
  if (start.conflict) {
    update(t, {
      phase: 'conflict',
      conflict: start.conflict,
      existingName: start.existingName,
      path: start.path,
      next: start.next,
    })
    change({ showConflicts: true })
    return
  }
  if (start.state === 'done') {
    update(t, {
      phase: 'done',
      percent: 100,
      target: start.name,
      transport: start.reused ? '复用原件' : undefined,
    })
    refresh()
    return
  }
  update(t, { id: start.id, phase: 'uploading', percent: 0 })
  const base = '/uploads/' + start.id
  const snap = await api<Session>(base, 'GET', undefined, signal)
  const rest = new Set(snap.parts)
  let complete = 0
  for (const n of rest) complete += Math.min(file.size - (n - 1) * start.chunkSize, start.chunkSize)
  let direct = start.direct && snap.direct
  let directCount = 0
  let relayCount = 0
  for (let n = 1; n <= start.count; n++) {
    if (rest.has(n)) continue
    signal.throwIfAborted()
    const blob = file.slice((n - 1) * start.chunkSize, n * start.chunkSize)
    const began = performance.now()
    const progress = (done: number) =>
      update(t, {
        phase: 'uploading',
        percent: Math.floor((100 * (complete + done)) / file.size),
        speed: Math.round((1000 * done) / Math.max(200, performance.now() - began)),
      })
    if (direct) {
      try {
        const { url } = await api<{ url: string }>(base + '/sign/' + n, 'POST', undefined, signal)
        const destination = new URL(url)
        if (destination.protocol !== 'https:' || !destination.hostname.endsWith('.volces.com')) {
          throw Error('直传暂不可用')
        }
        await put(url, blob, true, signal, progress)
        directCount++
      } catch {
        signal.throwIfAborted()
        direct = false
      }
    }
    if (!direct) {
      await put(API + base + '/parts/' + n, blob, false, signal, progress)
      relayCount++
    }
    complete += blob.size
  }
  update(t, { phase: 'finishing', percent: 100 })
  const result = await api<Session>(base + '/finish', 'POST', undefined, signal)
  // Report the acknowledged requests, never a configuration flag. After resuming,
  // parts from an older page have no trustworthy transport record.
  const transport: Transport = relayCount
    ? directCount || rest.size
      ? '部分中转'
      : '中转'
    : rest.size
      ? '断点续传'
      : '直传'
  update(t, { phase: 'done', target: result.name, percent: 100, transport })
  refresh()
}
async function pump() {
  if (running) return
  running = true
  try {
    while (true) {
      const t = state().tasks.find((x) => x.phase === 'waiting')
      if (!t) break
      const ctrl = new AbortController()
      current = { key: t.key, cancel: ctrl }
      try {
        await transmit(t, ctrl.signal)
      } catch (e) {
        if (!ctrl.signal.aborted)
          update(t, { phase: 'failed', message: e instanceof Error ? e.message : '上传失败' })
      } finally {
        current = null
      }
    }
  } finally {
    running = false
  }
}
export function pause(t: Task) {
  if (t.key === current?.key) current.cancel.abort()
  update(t, { phase: 'paused' })
}
export function resume(t: Task) {
  update(t, { phase: 'waiting' })
  void pump()
}
export function clear(t: Task) {
  if (current?.key === t.key) current.cancel.abort()
  if (t.id && !['done', 'skipped'].includes(t.phase)) void api('/uploads/' + t.id, 'DELETE').catch(() => {})
  if (t.preview) URL.revokeObjectURL(t.preview)
  change({ tasks: state().tasks.filter((v) => v.key !== t.key) })
}
export function closeSession() {
  current?.cancel.abort()
  for (const t of state().tasks) {
    if (t.preview) URL.revokeObjectURL(t.preview)
  }
  change({ tasks: [], open: false, showConflicts: false, destination: null })
}
export function resolveConflicts(values: Record<string, string>) {
  const tasks = state().tasks.map((t) => {
    if (t.phase !== 'conflict') return t
    const v = values[t.key] || (t.conflict === 'same' ? 'skip' : 'keep')
    return { ...t, phase: v === 'keep' ? 'waiting' : 'skipped', mode: 'keep' } as Task
  })
  change({ tasks, showConflicts: false })
  void pump()
}
export type { Task }
