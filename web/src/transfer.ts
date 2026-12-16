import { tr } from './i18n/locale'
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
import { API, api, currentSession, RequestError } from './model'

export type Phase =
  | 'waiting'
  | 'checking'
  | 'uploading'
  | 'paused'
  | 'failed'
  | 'finishing'
  | 'done'
  | 'conflict'
  | 'skipped'
export type Transport = '直传' | '中转' | '部分中转' | '断点续传' | '断点续传 · 中转' | '复用原件'
interface Task {
  batch: string
  input?: UploadInput
  asset?: string
  revise?: boolean
  key: string
  file?: File
  name: string
  bytes: number
  mediaState?: 'queued' | 'failed' | 'ready' | 'gone'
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
  folder?: string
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
const confirmed = new Set<string>()
export function justUploaded() {
  return [...confirmed].slice(0, 1000)
}
export function acknowledged(ids: string[]) {
  for (const id of ids) confirmed.delete(id)
}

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
      name: file.name,
      bytes: file.size,
      folder: input.folder,
      relative: input.relative,
      hash: input.digest,
      input,
      percent: 0,
      phase: 'waiting',
      id: draft.taskID,
      mode: draft.mode,
    })
  }
  if (!tasks.length) return
  const ids = new Set(tasks.map((t) => t.key))
  updateRows([...ids], (d) => ({ ...d, submitted: true }))
  change({
    tasks: [...state().tasks.filter((t) => !ids.has(t.key)), ...tasks],
    open: true,
    destination: null,
  })
  void pump()
}
export function revise(t: Task) {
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
        reject(new RequestError(tr('分片上传失败'), req.status, 'part_failed'))
      }
    }
    req.onerror = req.ontimeout = req.onabort = () => reject(new RequestError(tr('上传中断'), 0))
    req.onloadend = () => signal.removeEventListener('abort', stop)
    if (signal.aborted) {
      reject(Error(tr('已暂停')))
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
function terminal(t: Task, phase: 'done' | 'skipped', result?: Session, transport?: Transport): Task {
  const { key, batch, name, bytes, folder, relative } = t
  return {
    key,
    batch,
    name,
    bytes,
    folder: result?.folder ?? folder,
    relative: result?.folder ? '' : relative,
    phase,
    percent: 100,
    id: phase === 'skipped' ? t.id : undefined,
    target: result?.name,
    asset: result?.asset,
    transport,
  }
}

function finishTask(t: Task, result: Session, transport?: Transport) {
  const receipt = terminal(t, 'done', result, transport)
  if (result.asset) confirmed.add(result.asset)
  removeDraft(t.key)
  change({ tasks: state().tasks.map((item) => (item.key === t.key ? receipt : item)) })
}

async function transmit(t: Task, signal: AbortSignal) {
  const file = t.file
  if (!file) throw Error(tr('请重新选择原文件'))
  update(t, { phase: 'checking', percent: 0, message: '', transport: undefined })
  const hash = t.hash || (await fileDigest(file, signal, (percent) => update(t, { percent })))
  signal.throwIfAborted()
  if (!t.hash) update(t, { hash })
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
    finishTask(t, start, start.reused ? '复用原件' : undefined)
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
          throw Error(tr('直传暂不可用'))
        }
        await put(url, blob, true, signal, progress)
        directCount++
      } catch (e) {
        if (e instanceof RequestError && [401, 403, 404].includes(e.code) && e.reason !== 'part_failed')
          throw e
        signal.throwIfAborted()
        direct = false
        // The PUT may have succeeded despite a lost response. Confirm the
        // server's part list before switching to the relay.
        const server = await retry(() => api<Session>(base, 'GET', undefined, signal), signal)
        if (server.parts.includes(n)) {
          complete += blob.size
          rest.add(n)
          continue
        }
      }
    }
    if (!direct) {
      let uncertain = false
      await retry(async () => {
        if (uncertain) {
          const server = await api<Session>(base, 'GET', undefined, signal)
          if (server.parts.includes(n)) return
        }
        uncertain = true
        await put(API + base + '/parts/' + n, blob, false, signal, progress)
      }, signal)
      relayCount++
    }
    complete += blob.size
  }
  update(t, { phase: 'finishing', percent: 100 })
  const result = await retry(() => api<Session>(base + '/finish', 'POST', undefined, signal), signal)
  signal.throwIfAborted()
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
  finishTask(t, result, transport)
}
async function pump() {
  if (running) return
  running = true
  const session = currentSession()
  try {
    while (session === currentSession()) {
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
            message: e instanceof Error ? e.message : tr('上传失败'),
          })
      } finally {
        current = null
      }
    }
  } finally {
    running = false
    if (session === currentSession() && confirmed.size && typeof window !== 'undefined')
      window.dispatchEvent(new Event('folio:transferred'))
    if (session !== currentSession() && state().tasks.some((t) => t.phase === 'waiting')) void pump()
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
  change({ tasks: state().tasks.filter((v) => v.key !== t.key) })
}
export function clearCompleted() {
  change({ tasks: state().tasks.filter((t) => t.phase !== 'done' && t.phase !== 'skipped') })
}

export function closeSession() {
  confirmed.clear()
  leaveDrafts()
  current?.cancel.abort()
  change({ tasks: [], open: false, showConflicts: false, destination: null })
}
export function resolveConflicts(values: Record<string, string>) {
  const decisions = new Map<string, 'keep' | 'number' | null>()
  const tasks = state().tasks.map((t) => {
    if (t.phase !== 'conflict') return t
    const v = values[t.key] || (t.conflict === 'same' ? 'skip' : 'keep')
    const mode = t.conflict === 'same' ? 'keep' : 'number'
    decisions.set(t.key, v === 'keep' ? mode : null)
    return v === 'keep'
      ? { ...t, phase: 'waiting' as const, mode: mode as Task['mode'] }
      : terminal(t, 'skipped')
  })
  updateRows([...decisions.keys()], (draft) => {
    const mode = decisions.get(draft.input.itemKey)
    return mode ? { ...draft, mode } : null
  })
  change({ tasks, showConflicts: false })
  void pump()
}
export type { Task }

// While the workspace is visible one timer tracks only unresolved previews.
// No task depends on a page still being resident. Terminal tasks leave the set.
export function followPreviews() {
  const owner = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  let busy = false
  let after = 0
  const pending = (t: Task) => t.phase === 'done' && t.asset && (!t.mediaState || t.mediaState === 'queued')
  function schedule() {
    if (owner.signal.aborted || timer || busy || !state().tasks.some(pending)) return
    timer = setTimeout(poll, 2500)
  }
  async function poll() {
    timer = undefined
    const active = [
      ...new Set(
        state()
          .tasks.filter(pending)
          .map((t) => t.asset!),
      ),
    ]
    if (!active.length || owner.signal.aborted) return
    // A slow first group must not starve later uploads.
    after = after % active.length
    const ids = active.slice(after, after + 500)
    after += ids.length
    busy = true
    try {
      const statuses = await api<Record<string, 'ready' | 'queued' | 'failed'>>(
        '/uploads/states',
        'POST',
        { ids },
        owner.signal,
      )
      if (owner.signal.aborted) return
      const watched = new Set(ids)
      const rows = state().tasks
      const updated = rows.map((t) => {
        if (!t.asset || !watched.has(t.asset) || !pending(t)) return t
        const mediaState = statuses[t.asset] || ('gone' as const)
        return t.mediaState === mediaState ? t : { ...t, mediaState }
      })
      if (updated.some((t, i) => t !== rows[i])) change({ tasks: updated })
    } catch {
      // A transient failure does not change the verified upload outcome.
    } finally {
      busy = false
      schedule()
    }
  }
  const off = transfers.subscribe(schedule)
  schedule()
  return () => {
    off()
    clearTimeout(timer)
    owner.abort()
  }
}

export async function retryTaskPreview(t: Task) {
  if (t.mediaState !== 'failed' || !t.asset) return
  await api('/assets/' + t.asset + '/preview', 'POST')
  update(t, { mediaState: 'queued' })
}
