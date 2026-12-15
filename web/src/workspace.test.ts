import { afterEach, expect, it, vi } from 'vitest'
import { clean, clearFilter, dayRange, params, suggestions, type Tag } from './model'
import { route } from './links'
import { activeFilters } from './model'
import { classifyFiles, type DeliveryFile } from './Downloads'
import {
  appliedTags,
  fileDigest,
  matchFile,
  openDrafts,
  leaveDrafts,
  drafts,
  updateRows,
  reattach,
  newKey,
  type Draft,
} from './drafts'
import { panels } from './layout'
import { defaults } from './Rules'
const tags = ['实机录屏', '手机端', '机身', '机', '手机端演示', '原片', '室内'].map((name, i): Tag => ({
  name,
  id: String(i),
  color: '#2266ff',
  group: '',
  position: i,
  revision: 1,
}))
it('limits the wide inspector to rules and collections and respects manual width', () => {
  expect(panels(1586, 226, 350, true).right).toBe(439)
  expect(panels(1586, 226, 350, false).right).toBe(350)
  expect(panels(1586, 226, 389, true).right).toBe(389)
  expect(panels(1280, 226, 350, true).right).toBeLessThanOrEqual(1280 * 0.28)
})
it('ranks exact then prefix then substring stably, excluding selected tags', () => {
  expect(suggestions(tags, [], ' 机 ').map((t) => t.name)).toEqual([
    '机',
    '机身',
    '实机录屏',
    '手机端',
    '手机端演示',
  ])
  expect(suggestions(tags, ['1'], '手机端').map((t) => t.id)).toEqual(['4'])
  expect(suggestions(tags, [], '')).toEqual([])
})
it('separates browsing depth, local search depth and expanded scope without mutating the filters', () => {
  const f = { ...clean, folder: 'f', sort: 'name' }
  expect(activeFilters({ ...f, deep: true })).toBe(false)
  expect(new URLSearchParams(params(f)).has('deep')).toBe(false)
  const find = { ...f, q: '词', tags: ['a', 'b'], any: true, owner: 'me', type: 'video', status: 'candidate' }
  expect(new URLSearchParams(params(find)).get('deep')).toBe('1')
  expect(new URLSearchParams(params({ ...find, shallow: true })).has('deep')).toBe(false)
  const global = new URLSearchParams(params({ ...find, global: true }))
  expect(global.has('folder')).toBe(false)
  expect(global.get('literal')).toBe('1')
  expect(new URLSearchParams(params({ ...f, tags: ['a'] })).has('literal')).toBe(false)
  for (const key of ['tags', 'q', 'owner', 'type', 'status', 'sort', 'any'])
    expect(global.get(key)).toBe(new URLSearchParams(params(find)).get(key))
  expect(clearFilter(find).folder).toBe('f')
  expect(clearFilter(find).tags).toEqual([])
  expect(clearFilter({ ...find, collection: 'set' }).collection).toBe('set')
  expect(new URLSearchParams(params({ ...find, collection: 'set', global: true })).has('collection')).toBe(
    false,
  )
})
it('keeps today/7/30 selections distinct from custom ranges across month boundaries', () => {
  const now = new Date(2026, 0, 3, 13, 0)
  expect(dayRange('7', now)).toEqual({ dateMode: '7', after: '2025-12-28', before: '2026-01-03' })
  expect(dayRange('30', now).after).toBe('2025-12-05')
  expect(dayRange('1', now).dateMode).toBe('1')
  expect(dayRange('range', now).dateMode).toBe('range')
})
it('accepts only stable internal targets with a finite optional asset time', () => {
  const id = 'b'.repeat(32)
  expect(route('#/asset/' + id + '?t=3.25')).toEqual({ kind: 'asset', id, time: 3.25 })
  expect(route('#/collection/' + id)?.kind).toBe('collection')
  expect(route('#/folder/' + id)?.id).toBe(id)
  for (const tail of [
    '?t=-1',
    '?t=NaN',
    '?t=123&next=https://example.com',
    '/..',
    '?signature=x',
    '?t=1.1234',
  ])
    expect(route('#/asset/' + id + tail)).toBeNull()
  expect(route('#/folder/' + id + '?t=1')).toBeNull()
  expect(route('#/other/' + id)).toBeNull()
})
it('never declares a four-file handoff complete based on count or guesses between multiple videos', () => {
  const files = ['video', 'video', 'portrait', 'extra'].map(
    (part, i) => ({ id: String(i), part, restricted: part === 'portrait' }) as DeliveryFile,
  )
  const parts = classifyFiles(files)
  expect(parts[0].entries.length).toBe(2)
  expect(parts[0].reason).toContain('请选择'.slice(0, 2))
  expect(parts[1].reason).toBe('未识别')
  expect(parts[2].reason).toBe('无权读取')
  expect(parts[3].reason).toBe('未识别')
})
const draft = (): Draft => ({
  input: {
    batchKey: newKey(),
    itemKey: newKey(),
    name: '原片_室内.mp4',
    bytes: 4,
    title: '本地描述',
    source: '合成',
    relative: '相对目录',
    folder: 'dest',
    pending: false,
    sequence: 3,
    naming: 'auto',
    digest: '',
  },
  added: ['0'],
  removed: ['2'],
})
it('keeps explicit tag edits through retargeting and never infers original-footage rights', () => {
  const row = draft()
  expect(appliedTags(row, { ...defaults, tags: ['2', '1'], suggest: ['4'] }, tags)).toEqual(['1', '6', '0'])
  expect(appliedTags(row, { ...defaults, tags: ['3'] }, tags)).toEqual(['3', '6', '0'])
})
afterEach(() => {
  leaveDrafts()
  vi.unstubAllGlobals()
})
it('isolates local metadata and requires byte identity for a same-name, same-size resumed file', async () => {
  const values = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => values.get(k),
    setItem: (k: string, v: string) => values.set(k, v),
  })
  const d = draft()
  const file = new File(['abcd'], d.input.name)
  const wrong = new File(['abce'], d.input.name)
  d.input.digest = await fileDigest(file, new AbortController().signal)
  expect(matchFile(d, wrong, await fileDigest(wrong, new AbortController().signal))).toBe(false)
  openDrafts('u')
  drafts.setState({ rows: [{ ...d, file, submitted: true }] })
  updateRows([d.input.itemKey], (row) => ({ ...row, taskID: 'task' }))
  expect(values.get('folio.upload-drafts-v11-u')).not.toContain('"file":')
  openDrafts('v')
  expect(drafts.getState().rows).toHaveLength(0)
  openDrafts('u')
  expect(drafts.getState().rows[0].file).toBeUndefined()
  expect(drafts.getState().rows[0].input).toEqual(d.input)
  await reattach(d.input.batchKey, [wrong])
  expect(drafts.getState().rows[0].file).toBeUndefined()
  await reattach(d.input.batchKey, [file])
  expect(drafts.getState().rows[0].file).toBe(file)
  expect(drafts.getState().rows[0].taskID).toBe('task')
})

it('streams large files without retaining the full object and aborts a truncated stream', async () => {
  const { receiveFile, API } = await import('./model')
  const extents: number[] = []
  let committed = false,
    aborted = false
  const handle = {
    createWritable: async () =>
      new WritableStream<Uint8Array>({
        write(b) {
          extents.push(b.length)
        },
        close() {
          committed = true
        },
        abort() {
          aborted = true
        },
      }),
  } as unknown as FileSystemFileHandle
  const probe = vi.fn(
    async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(ctrl) {
            ctrl.enqueue(new Uint8Array(10))
            ctrl.enqueue(new Uint8Array(8))
            ctrl.close()
          },
        }),
        { headers: { 'Content-Type': 'application/octet-stream' } },
      ),
  )
  vi.stubGlobal('fetch', probe)
  await receiveFile(API + '/assets/file/original', 'test.bin', 18, false, handle)
  expect(extents).toEqual([10, 8])
  expect(committed).toBe(true)
  committed = false
  await expect(
    receiveFile(API + '/assets/file/original', 'test.bin', 300 * 1024 * 1024, false, handle),
  ).rejects.toThrow('下载未完成')
  expect(aborted).toBe(true)
  expect(committed).toBe(false)
})

it('aborts an incomplete ZIP directory and allows a retry with a split end record', async () => {
  const { receiveFile, API } = await import('./model')
  const url = API + '/bundles/fixture'
  let saved = 0,
    aborted = 0,
    complete = false
  const dest = {
    createWritable: async () =>
      new WritableStream<Uint8Array>({
        close() {
          saved++
        },
        abort() {
          aborted++
        },
      }),
  } as unknown as FileSystemFileHandle
  vi.stubGlobal(
    'fetch',
    async () =>
      new Response(
        new ReadableStream({
          start(c) {
            c.enqueue(new Uint8Array(100))
            if (complete) {
              c.enqueue(Uint8Array.from([0x50, 0x4b, 5]))
              c.enqueue(Uint8Array.from([6]))
              c.enqueue(new Uint8Array(18))
            }
            c.close()
          },
        }),
        { headers: { 'Content-Type': 'application/zip' } },
      ),
  )
  await expect(receiveFile(url, 'test.zip', 5, true, dest)).rejects.toThrow('下载未完成')
  await expect(receiveFile(url, 'test.zip', 5, true)).rejects.toThrow('下载未完成')
  expect([aborted, saved]).toEqual([1, 0])
  complete = true
  await receiveFile(url, 'test.zip', 5, true, dest)
  expect([aborted, saved]).toEqual([1, 1])
})
