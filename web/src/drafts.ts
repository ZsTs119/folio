import { create } from 'zustand'
import { api, notify, recall, save, human } from './model'
import type { Rules } from './Rules'
import type { Tag } from './model'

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
function store(rows: Draft[]) {
  const uid = state().owner
  if (!uid) return
  change({ rows })
  // Persist recovery metadata only. No file bytes, session cookies, URLs or handles.
  const saved = rows.map(({ file: _, ...v }) => v)
  save(key(uid), saved)
  const stored = recall<Draft[]>(key(uid), [])
  if (stored.length !== rows.length) change({ problem: '本机存储空间不足，离开页面前请完成上传。' })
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
export function updateRows(ids: string[], fn: (d: Draft) => Draft) {
  const keys = new Set(ids)
  store(state().rows.map((d) => (keys.has(d.input.itemKey) ? fn(d) : d)))
}
export function removeDraft(id: string) {
  if (state().rows.some((d) => d.input.itemKey === id))
    store(state().rows.filter((d) => d.input.itemKey !== id))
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
  if (!files.length) return notify('没有可上传的文件')
  const batchKey = newKey()
  const rows = files.map((file, i): Draft => {
    const path = (file as File & { folioPath?: string }).folioPath || file.webkitRelativePath || ''
    const relative = path.split('/').slice(0, -1).join('/')
    const error = !file.size ? '空文件不能上传' : file.size > max ? '文件超过 ' + human(max) : undefined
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
export async function checkFiles() {
  if (state().checking) return
  const ctrl = new AbortController()
  controller = ctrl
  change({ checking: true, paused: false })
  try {
    while (!ctrl.signal.aborted) {
      const d = state().rows.find((t) => !t.error && t.file && !t.input.digest && !t.submitted)
      if (!d || !d.file) break
      const digest = await fileDigest(d.file, ctrl.signal)
      updateRows([d.input.itemKey], (v) => ({ ...v, input: { ...v.input, digest } }))
    }
  } catch {
    if (!ctrl.signal.aborted) change({ problem: '读取文件失败，请重新选择或重试。', paused: true })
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
      updateRows([d.input.itemKey], (v) => ({ ...v, file, input: { ...v.input, digest } }))
      matched++
    }
    notify('已匹配 ' + matched + ' 项' + (matched < files.length ? '，其余文件不匹配' : ''))
  } catch {
    if (!ctrl.signal.aborted) notify('文件无法读取，请重新选择')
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
          t.name === d.orientation ||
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
