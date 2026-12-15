import { create } from 'zustand'
import {
  fileDigest,
  leaveDrafts,
  removeDraft,
  repairDraft,
  updateRows,
  type UploadInput,
  type Draft,
  type Plan,
} from './drafts'
import { API, api, refresh, RequestError } from './model'

export type Phase =
  'waiting' | 'checking' | 'uploading' | 'paused' | 'failed' | 'finishing' | 'done' | 'conflict' | 'skipped'
export type Transport = '直传' | '中转' | '部分中转' | '断点续传' | '断点续传 · 中转' | '复用原件'
interface Task {
  batch: string
  input?: UploadInput
  asset?: string
  revise?: boolean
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
  mode?: 'keep' | 'number'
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
export function submitFiles(rows: { draft: Draft; plan: Plan }[]) {
  const tasks: Task[] = []
  for (const { draft, plan } of rows) {
    const file = draft.file
    if (!file || plan.missing.length) continue
    const input = plan.input
    tasks.push({
      key: input.itemKey,
      batch: input.batchKey,
      file,
      folder: input.folder,
      relative: input.relative,
      hash: input.digest,
      input,
      percent: 0,
      phase: 'waiting',
      id: draft.taskID,
      mode: draft.mode,
      preview: file.type.startsWith('image/') && file.size < 15e6 ? URL.createObjectURL(file) : undefined,
    })
  }
  if (!tasks.length) return
  const ids = tasks.map((t) => t.key)
  updateRows(ids, (d) => ({ ...d, submitted: true }))
  change({
    tasks: [...state().tasks.filter((t) => !ids.includes(t.key)), ...tasks],
    open: true,
    destination: null,
  })
  void pump()
}
export function revise(t: Task) {
  if (t.preview) URL.revokeObjectURL(t.preview)
  change({ tasks: state().tasks.filter((d) => d.key !== t.key), open: false })
  repairDraft(t.key)
}
export async function dropped(data: DataTransfer): Promise<File[]> {
  // All handles must be captured before awaiting the first directory read.
  // A platform may expose entries for some items and only plain Files for others.
  const items = Array.from(data.items)
    .map((i) => i.webkitGetAsEntry?.() ?? i.getAsFile?.())
    .filter((f): f is File | FileSystemEntry => !!f)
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
  for (const n of items) {
    if ('isDirectory' in n) await walk(n)
    else files.push(n)
  }
  return files
}
async function retry<T>(fn: () => Promise<T>, signal: AbortSignal) {
  for (let n = 0; ; n++) {
    signal.throwIfAborted()
    try {
      return await fn()
    } catch (e) {
      signal.throwIfAborted()
      if (
        n >= 2 ||
        (e instanceof RequestError && e.code < 500 && ![0, 408, 429].includes(e.code)) ||
        !(e instanceof TypeError || e instanceof RequestError)
      )
        throw e
      await new Promise((resolve) => setTimeout(resolve, 400 * 2 ** n))
    }
  }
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
      else {
        if (!direct && req.status === 401) window.dispatchEvent(new CustomEvent('folio:expired'))
        reject(new RequestError('分片上传失败', req.status))
      }
    }
    req.onerror = req.ontimeout = req.onabort = () => reject(new RequestError('上传中断', 0))
    req.onloadend = () => signal.removeEventListener('abort', stop)
    if (signal.aborted) {
      reject(Error('已暂停'))
      return
    }
    signal.addEventListener('abort', stop, { once: true })
    req.send(blob)
  })
}
function needsConfirmation(t: Task, result: Session) {
  if (!result.conflict) return false
  update(t, {
    phase: 'conflict',
    id: result.id || t.id,
    conflict: result.conflict,
    existingName: result.existingName,
    path: result.path,
    next: result.next,
  })
  change({ showConflicts: true })
  return true
}
async function transmit(t: Task, signal: AbortSignal) {
  const file = t.file
  update(t, { phase: 'checking', percent: 0, message: '', transport: undefined })
  const hash = t.hash || (await fileDigest(file, signal, (percent) => update(t, { percent })))
  signal.throwIfAborted()
  update(t, { hash })
  const start = await retry(
    () =>
      api<Session>(
        '/uploads',
        'POST',
        {
          ...t.input,
          name: file.name,
          bytes: file.size,
          folder: t.folder,
          relative: t.relative,
          mode: t.mode || '',
          digest: hash,
        },
        signal,
      ),
    signal,
  )
  signal.throwIfAborted()
  if (needsConfirmation(t, start)) return
  if (start.state === 'done') {
    update(t, {
      phase: 'done',
      percent: 100,
      target: start.name,
      asset: start.asset,
      transport: start.reused ? '复用原件' : undefined,
    })
    removeDraft(t.key)
    refresh()
    return
  }
  update(t, { id: start.id, phase: 'uploading', percent: 0 })
  updateRows([t.key], (d) => ({ ...d, taskID: start.id }))
  const base = '/uploads/' + start.id
  const snap = await retry(() => api<Session>(base, 'GET', undefined, signal), signal)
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
      } catch (e) {
        if (e instanceof RequestError && [401, 403, 404].includes(e.code) && e.message !== '分片上传失败')
          throw e
        signal.throwIfAborted()
        direct = false
      }
    }
    if (!direct) {
      await retry(() => put(API + base + '/parts/' + n, blob, false, signal, progress), signal)
      relayCount++
    }
    complete += blob.size
  }
  update(t, { phase: 'finishing', percent: 100 })
  const result = await retry(() => api<Session>(base + '/finish', 'POST', undefined, signal), signal)
  if (needsConfirmation(t, result)) return
  // Report the acknowledged requests, never a configuration flag. After resuming,
  // parts from an older page have no trustworthy transport record.
  const transport: Transport = relayCount
    ? rest.size && !directCount
      ? '断点续传 · 中转'
      : directCount
        ? '部分中转'
        : '中转'
    : rest.size
      ? '断点续传'
      : '直传'
  update(t, { phase: 'done', target: result.name, asset: result.asset, percent: 100, transport })
  removeDraft(t.key)
  refresh()
}
async function pump() {
  if (running) return
  running = true
  try {
    while (true) {
      const skipped = state().tasks.find((x) => x.phase === 'skipped' && x.id)
      if (skipped) {
        update(skipped, { id: undefined })
        await api('/uploads/' + skipped.id, 'DELETE').catch(() => {}) // Expired tasks are also reclaimed by the worker.
        continue
      }
      const t = state().tasks.find((x) => x.phase === 'waiting')
      if (!t) break
      const ctrl = new AbortController()
      current = { key: t.key, cancel: ctrl }
      try {
        await transmit(t, ctrl.signal)
      } catch (e) {
        if (!ctrl.signal.aborted)
          update(t, {
            phase: 'failed',
            revise: e instanceof RequestError && [400, 403, 404, 409].includes(e.code),
            message: e instanceof Error ? e.message : '上传失败',
          })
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
  removeDraft(t.key)
  if (current?.key === t.key) current.cancel.abort()
  if (t.id && !['done', 'skipped'].includes(t.phase)) void api('/uploads/' + t.id, 'DELETE').catch(() => {})
  if (t.preview) URL.revokeObjectURL(t.preview)
  change({ tasks: state().tasks.filter((v) => v.key !== t.key) })
}
export function closeSession() {
  leaveDrafts()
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
    const mode = t.conflict === 'same' ? 'keep' : 'number'
    if (v === 'skip') removeDraft(t.key)
    else updateRows([t.key], (d) => ({ ...d, mode }))
    return { ...t, phase: v === 'keep' ? 'waiting' : 'skipped', mode } as Task
  })
  change({ tasks, showConflicts: false })
  void pump()
}
export type { Task }
