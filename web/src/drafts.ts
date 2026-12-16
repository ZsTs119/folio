import { tr } from './i18n/locale'
import { create } from 'zustand'
import { api, currentSession, notify, recall, save, human } from './model'
import type { Rules } from './Rules'
import type { Tag } from './model'
import { releaseMedia } from './scrub'

export interface UploadInput {
  name: string
  bytes: number
  digest: string
  itemKey: string
  batchKey: string
  folder: string
  relative: string
  pending: boolean
  tags?: string[]
  source: string
  sourceEdited?: boolean
  title: string
  sequence: number
  naming: '' | 'original' | 'auto'
  version?: string
  anchor?: string
}
export type Plan = {
  input: UploadInput
  template: string
  rules: Rules
  next: string
  missing: string[]
  hint: string
  conflict?: 'same' | 'name'
  existingName?: string
  path?: string
}
export type Draft = {
  input: UploadInput
  file?: File
  error?: string
  submitted?: boolean
  taskID?: string
  mode?: 'keep' | 'number'
  added: string[]
  removed: string[]
  orientation?: string
  sourceEdited?: boolean
}
type DraftState = {
  owner: string
  rows: Draft[]
  active: string
  checking: boolean
  paused: boolean
  problem: string
}
const initial: DraftState = { owner: '', rows: [], active: '', checking: false, paused: false, problem: '' }
export const drafts = create<DraftState>(() => initial)
const state = drafts.getState,
  change = drafts.setState
const key = (uid: string) => 'upload-drafts-v11-' + uid
let controller: AbortController | undefined
export const newKey = () => crypto.randomUUID().replaceAll('-', '')
// Each immutable row keeps only its metadata encoding, never a handle.
// Reuse the unchanged ones while saving a single complete, V1.1-compatible
// snapshot on every edit and each start/finish receipt.
const metadata = new WeakMap<Draft, string>()
function serializeDrafts(rows: Draft[]) {
  return (
    '[' +
    rows
      .map((row) => {
        let json = metadata.get(row)
        if (json === undefined) {
          const { file: _, ...value } = row
          json = JSON.stringify(value)
          metadata.set(row, json)
        }
        return json
      })
      .join(',') +
    ']'
  )
}
function store(rows: Draft[]) {
  const uid = state().owner
  if (!uid) return
  change({ rows })
  if (!save(key(uid), rows, serializeDrafts)) change({ problem: tr('本机存储空间不足，离开页面前请完成上传。') })
}
export function openDrafts(uid: string) {
  if (uid === state().owner) return
  controller?.abort()
  const rows = recall<Draft[]>(key(uid), []).map((d) => ({ ...d, submitted: false, file: undefined }))
  change({ ...initial, owner: uid, rows })
}
export function leaveDrafts() {
  controller?.abort()
  change(initial)
}
export function updateRows(ids: string[], fn: (d: Draft) => Draft | null) {
  if (!ids.length) return
  const keys = new Set(ids)
  const rows: Draft[] = []
  let changed = false
  for (const row of state().rows) {
    if (!keys.has(row.input.itemKey)) {
      rows.push(row)
      continue
    }
    changed = true
    metadata.delete(row)
    const next = fn(row)
    if (next) rows.push(next)
  }
  if (changed) store(rows)
}
export function removeDraft(id: string) {
  updateRows([id], () => null)
}

// Drop local-only rows together. A resumed upload stays recoverable until
// its own cancellation is acknowledged. Never dismiss a different batch.
export async function abandonReview(batch: string, rows: Draft[]) {
  const session = currentSession(),
    owner = state().owner
  const active = () => owner === state().owner && session === currentSession() && batch === state().active
  if (!active()) return
  const local: string[] = []
  for (const row of rows) {
    if (row.submitted || row.input.batchKey !== batch) continue
    if (!row.taskID) {
      local.push(row.input.itemKey)
      continue
    }
    if (!active()) return
    await api('/uploads/' + row.taskID, 'DELETE').catch((e) => {
      if (e?.code !== 404) throw e
    })
    if (!active()) return
    removeDraft(row.input.itemKey)
  }
  if (!active()) return
  updateRows(local, (row) => (row.submitted || row.taskID ? row : null))
  change({ active: '' })
}
export function repairDraft(id: string) {
  const d = state().rows.find((x) => x.input.itemKey === id)
  if (!d) return
  updateRows([id], (v) => ({ ...v, submitted: false, error: undefined }))
  change({ active: d.input.batchKey })
}
export function matchFile(d: Draft, file: File, hash: string) {
  return d.input.name === file.name && d.input.bytes === file.size && d.input.digest === hash
}
export async function fileDigest(file: File, signal: AbortSignal, progress?: (n: number) => void) {
  const { createSHA256 } = await import('hash-wasm')
  const hash = await createSHA256()
  hash.init()
  for (let p = 0; p < file.size; p += 4 << 20) {
    signal.throwIfAborted()
    hash.update(new Uint8Array(await file.slice(p, p + (4 << 20)).arrayBuffer()))
    progress?.(Math.round((100 * p) / file.size))
  }
  signal.throwIfAborted()
  return hash.digest('hex')
}
export function addFiles(files: File[], folder: string, max: number, pending = false) {
  if (!files.length) return notify(tr('没有可上传的文件'))
  const batchKey = newKey()
  const rows = files.map((file, i): Draft => {
    const path = (file as File & { folioPath?: string }).folioPath || file.webkitRelativePath || ''
    const relative = path.split('/').slice(0, -1).join('/')
    const error = !file.size ? tr('空文件不能上传') : file.size > max ? tr('文件超过') + ' ' + human(max) : undefined
    return {
      input: {
        batchKey,
        itemKey: newKey(),
        name: file.name,
        bytes: file.size,
        digest: '',
        relative,
        folder,
        pending,
        title: '',
        sequence: i + 1,
        naming: '',
        source: '',
      },
      file,
      error,
      added: [],
      removed: [],
    }
  })
  store([...state().rows, ...rows])
  change({ active: batchKey, paused: false })
  void checkFiles()
}
// Orientation affects automatic tags, even for a draft outside the visible
// grid. Inspect local metadata one file at a time during the checksum pass.
// A format the browser cannot open can still be uploaded and handled there.
async function orientation(file: File, signal: AbortSignal): Promise<string | undefined> {
  if (typeof document === 'undefined' || !file.type.match(/^(image|video)\//)) return
  signal.throwIfAborted()
  const el = file.type.startsWith('video/') ? document.createElement('video') : new Image()
  const href = URL.createObjectURL(file)
  try {
    return await new Promise((resolve) => {
      let timer: number
      const done = () => {
        clearTimeout(timer)
        el.removeEventListener('error', done)
        el.removeEventListener('load', done)
        el.removeEventListener('loadedmetadata', done)
        signal.removeEventListener('abort', done)
        const w = el instanceof HTMLVideoElement ? el.videoWidth : el.naturalWidth
        const h = el instanceof HTMLVideoElement ? el.videoHeight : el.naturalHeight
        resolve(w > 0 && h > 0 && w !== h ? (w > h ? '横版' : '竖版') : undefined)
      }
      timer = window.setTimeout(done, 2500)
      el.addEventListener('error', done, { once: true })
      signal.addEventListener('abort', done, { once: true })
      if (el instanceof HTMLVideoElement) {
        el.preload = 'metadata'
        el.muted = true
        el.addEventListener('loadedmetadata', done, { once: true })
      } else el.addEventListener('load', done, { once: true })
      el.src = href
    })
  } finally {
    if (el instanceof HTMLVideoElement) releaseMedia(el)
    URL.revokeObjectURL(href)
  }
}
export async function checkFiles() {
  if (state().checking) return
  const ctrl = new AbortController()
  controller = ctrl
  change({ checking: true, paused: false })
  try {
    while (!ctrl.signal.aborted) {
      const next = state()
        .rows.filter((t) => !t.error && t.file && !t.input.digest && !t.submitted)
        .slice(0, 32)
      if (!next.length) break
      const done = new Map<string, { digest: string; orientation?: string }>()
      const start = performance.now()
      try {
        for (const d of next) {
          const digest = await fileDigest(d.file!, ctrl.signal)
          const direction = d.orientation ?? (await orientation(d.file!, ctrl.signal))
          ctrl.signal.throwIfAborted()
          done.set(d.input.itemKey, { digest, orientation: direction })
          if (performance.now() - start > 100) break
        }
      } finally {
        // Persist editable fields immediately. Only coalesce derived checksums,
        // which can be recomputed after an interrupted local read.
        if (controller === ctrl && done.size)
          updateRows([...done.keys()], (v) => {
            const meta = done.get(v.input.itemKey)!
            return {
              ...v,
              orientation: meta.orientation ?? v.orientation,
              input: { ...v.input, digest: meta.digest },
            }
          })
      }
    }
  } catch {
    if (!ctrl.signal.aborted) change({ problem: tr('读取文件失败，请重新选择或重试。'), paused: true })
  } finally {
    if (controller === ctrl) change({ checking: false })
  }
}
export function pauseChecking() {
  controller?.abort()
  change({ paused: true, checking: false })
}
export async function reattach(batchKey: string, files: File[]) {
  if (state().checking) return
  const ctrl = new AbortController()
  controller = ctrl
  change({ checking: true, paused: false })
  let matched = 0
  try {
    for (const file of files) {
      const candidates = state().rows.filter(
        (d) =>
          d.input.batchKey === batchKey &&
          !d.file &&
          d.input.name === file.name &&
          d.input.bytes === file.size,
      )
      if (!candidates.length) continue
      const digest = await fileDigest(file, ctrl.signal)
      const d =
        candidates.find((x) => matchFile(x, file, digest)) ||
        candidates.find((x) => !x.input.digest && !x.taskID)
      if (!d) continue
      const direction = d.orientation ?? (await orientation(file, ctrl.signal))
      ctrl.signal.throwIfAborted()
      updateRows([d.input.itemKey], (v) => ({
        ...v,
        file,
        orientation: direction,
        input: { ...v.input, digest },
      }))
      matched++
    }
    notify(tr('已匹配') + ' ' + matched + ' ' + tr('项') + (matched < files.length ? tr('，其余文件不匹配') : ''))
  } catch {
    if (!ctrl.signal.aborted) notify(tr('文件无法读取，请重新选择'))
  } finally {
    if (controller === ctrl) change({ checking: false })
  }
}
export function appliedTags(d: Draft, rules: Rules, tags: Tag[], directory: string[] = []) {
  const name = d.input.name.toLocaleLowerCase().split(/[_ .()（）-]+/)
  const dimensions = directory
    .map((v) =>
      v
        .replace(/^[0-9 ._-]+/, '')
        .replace(/素材$/, '')
        .trim(),
    )
    .filter(Boolean)
  const format = d.input.name.split('.').at(-1)?.toUpperCase()
  const automatic = tags
    .filter(
      (t) =>
        t.name !== '原片' &&
        (name.includes(t.name.toLocaleLowerCase()) ||
          (!!d.orientation && (t.name === d.orientation || t.name.toLowerCase() === (d.orientation === '横版' ? 'landscape' : 'portrait'))) ||
          t.name.toUpperCase() === format ||
          (dimensions.includes(t.name) && !rules.suggest.includes(t.id))),
    )
    .map((t) => t.id)
  return [...new Set([...rules.tags, ...automatic, ...d.added])].filter((id) => !d.removed.includes(id))
}
export function requestOf(
  d: Draft,
  rules: Rules | undefined,
  tags: Tag[],
  directory: string[] = [],
): UploadInput {
  return {
    ...d.input,
    sourceEdited: d.sourceEdited,
    tags: rules ? appliedTags(d, rules, tags, directory) : undefined,
  }
}
export async function preflight(items: UploadInput[], signal: AbortSignal) {
  const out: Plan[] = []
  for (let i = 0; i < items.length; i += 250) {
    const response = await api<{ items: Plan[] }>(
      '/uploads/plan',
      'POST',
      { items: items.slice(i, i + 250) },
      signal,
    )
    out.push(...response.items)
  }
  return out
}
