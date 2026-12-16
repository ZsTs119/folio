import { defaults } from './Rules'
import { afterEach, expect, it, vi } from 'vitest'
import { api, API } from './model'
import { abandonReview, drafts, openDrafts, updateRows, type Draft } from './drafts'
import { closeSession, submitFiles, transfers, dropped, resolveConflicts, type Task } from './transfer'

vi.mock('./model', async (previous) => ({
  ...(await previous<typeof import('./model')>()),
  api: vi.fn(),
  refresh: vi.fn(),
}))

afterEach(() => {
  closeSession()
  vi.resetAllMocks()
  vi.unstubAllGlobals()
})

function prepareReview(n: number) {
  const storage = new Map<string, string>()
  const write = vi.fn((k: string, v: string) => storage.set(k, v))
  vi.stubGlobal('localStorage', { getItem: (k: string) => storage.get(k), setItem: write })
  openDrafts('first')
  const rows: Draft[] = Array.from({ length: n }, (_, i) => ({
    input: {
      batchKey: 'batch',
      itemKey: 'draft-' + i,
      sequence: i + 1,
      name: 'demo-' + i + '.txt',
      title: '待核对 “项目”',
      folder: 'folder',
      relative: '',
      source: '',
      bytes: 2,
      digest: 'digest',
      pending: false,
      naming: 'original',
    },
    file: new File(['ok'], 'demo-' + i + '.txt'),
    added: [],
    removed: [],
  }))
  drafts.setState({ active: 'batch', rows })
  return {
    rows,
    write,
    read: () => JSON.parse(storage.get('folio.upload-drafts-v11-first') || 'null') as Draft[],
  }
}
it('drops 500 local drafts with one compatible write and keeps other batches and submitted files', async () => {
  const { rows, write, read } = prepareReview(502)
  rows[500].input.batchKey = 'other'
  rows[501].submitted = true
  await abandonReview('batch', rows)
  expect(write).toHaveBeenCalledTimes(1)
  expect(api).not.toHaveBeenCalled()
  expect(read().map((x) => x.input.itemKey)).toEqual(['draft-500', 'draft-501'])
  expect(read().every((d) => !('file' in d))).toBe(true)
  expect(drafts.getState().active).toBe('')
  expect(drafts.getState().rows[0].file).toBe(rows[500].file)
  const update = (i: number, title: string) =>
    updateRows([rows[i].input.itemKey], (d) => ({ ...d, input: { ...d.input, title } }))
  update(501, '含换行\\n和"引号"')
  update(500, '保留其他条目')
  openDrafts('second')
  expect(drafts.getState().rows).toEqual([])
  openDrafts('first')
  expect(drafts.getState().rows.map((r) => r.input.title)).toEqual(['保留其他条目', '含换行\\n和"引号"'])
  expect(drafts.getState().rows.every((r) => !r.file && !r.submitted)).toBe(true)
})
it('keeps unacknowledged work recoverable and treats already removed sessions as cancelled', async () => {
  const { rows, read } = prepareReview(3)
  rows[0].taskID = 'one'
  rows[1].taskID = 'two'
  vi.mocked(api).mockRejectedValueOnce({ code: 404 }).mockRejectedValueOnce({ code: 503 })
  await expect(abandonReview('batch', rows)).rejects.toMatchObject({ code: 503 })
  expect(read().map((d) => d.input.itemKey)).toEqual(['draft-1', 'draft-2'])
  expect(drafts.getState().active).toBe('batch')
  vi.mocked(api).mockResolvedValueOnce({})
  await abandonReview('batch', drafts.getState().rows)
  expect(read()).toEqual([])
  expect(vi.mocked(api).mock.calls.map(([k]) => k)).toEqual(['/uploads/one', '/uploads/two', '/uploads/two'])
})
it('does not apply late cancellation to a new login with a different review', async () => {
  const { rows, write } = prepareReview(2)
  rows[0].taskID = 'one'
  vi.mocked(api).mockImplementationOnce(async () => {
    openDrafts('second')
    drafts.setState({ active: 'other', rows: [rows[1]] })
    return {}
  })
  await abandonReview('batch', rows)
  expect(drafts.getState()).toMatchObject({ owner: 'second', active: 'other', rows: [rows[1]] })
  expect(write).not.toHaveBeenCalled()
})
it('persists one bulk decision without retaining any skipped files', () => {
  const { rows, write, read } = prepareReview(500)
  const tasks = rows.map(
    (d): Task => ({
      key: d.input.itemKey,
      file: d.file,
      name: d.input.name,
      bytes: 2,
      folder: 'folder',
      relative: '',
      batch: 'batch',
      phase: 'conflict',
      conflict: 'same',
      percent: 0,
    }),
  )
  transfers.setState({ tasks, showConflicts: true })
  resolveConflicts({})
  expect(write).toHaveBeenCalledTimes(1)
  expect(read()).toEqual([])
  expect(transfers.getState().tasks.every((t) => t.phase === 'skipped' && !t.file)).toBe(true)
})
async function exercise(options: {
  direct?: boolean
  failAt?: number
  existing?: number[]
  reused?: boolean
  failFinish?: boolean
  lateConflict?: boolean
  failOnce?: number
  badDestination?: boolean
  acceptedAfterFailure?: boolean
}) {
  const sent: string[] = []
  let currentPart = 0
  let failed = false
  const direct = options.direct ?? true
  vi.mocked(api).mockImplementation(async (path) => {
    if (path === '/uploads') {
      if (options.reused) return { state: 'done', name: 'demo.bin', reused: true }
      return { state: 'open', id: 'sample', direct, count: 3, chunkSize: 2 }
    }
    if (path === '/uploads/sample')
      return { direct, parts: options.acceptedAfterFailure && failed ? [1, 2] : (options.existing ?? []) }
    if (path.startsWith('/uploads/sample/sign/')) {
      currentPart = Number(path.split('/').at(-1))
      const host = options.badDestination ? 'other.invalid' : 'bucket.tos-example.volces.com'
      return { url: 'https://' + host + '/sample' }
    }
    if (path === '/uploads/sample/finish') {
      if (options.lateConflict)
        return { conflict: 'same', id: 'sample', path: '目录', existingName: '已登记.bin' }
      if (options.failFinish) throw Error('校验未通过')
      return { state: 'done', name: 'demo.bin' }
    }
    throw Error('Unexpected API path')
  })

  class Request {
    link = ''
    headers: Record<string, string> = {}
    status = 200
    upload = {}
    onload = () => {}
    onloadend = () => {}
    open(method: string, link: string) {
      expect(method).toBe('PUT')
      this.link = link
    }
    setRequestHeader(name: string, value: string) {
      this.headers[name] = value
    }
    send(blob: Blob) {
      const relay = this.link.startsWith(API + '/uploads/sample/parts/')
      const part = relay ? Number(this.link.split('/').at(-1)) : currentPart
      expect(this.headers).toEqual(relay ? { 'X-Folio': '1' } : {})
      expect(blob.size).toBe(part === 3 ? 1 : 2)
      sent.push((relay ? 'relay' : 'direct') + part)
      if (!relay && options.failAt === part) this.status = 403
      if (relay && options.failOnce === part && !failed) {
        failed = true
        this.status = 503
      }
      this.onload()
      this.onloadend()
    }
  }
  vi.stubGlobal('XMLHttpRequest', Request)

  const done = new Promise<Task>((resolve) => {
    const unsubscribe = transfers.subscribe((state) => {
      const item = state.tasks[0]
      if (item?.phase === 'done' || item?.phase === 'failed' || item?.phase === 'conflict') {
        unsubscribe()
        resolve(item)
      }
    })
  })
  const file = new File(['folio'], 'demo.bin')
  const input = {
    batchKey: 'batch',
    itemKey: 'item',
    name: file.name,
    bytes: 5,
    folder: '',
    relative: '',
    digest: '',
    title: 'demo',
    source: 'test',
    tags: [],
    sequence: 1,
    naming: 'original' as const,
    pending: true,
  }
  submitFiles([
    {
      draft: { input, file, added: [], removed: [] },
      plan: { input, template: '保留原名', next: file.name, rules: defaults, missing: [], hint: '' },
    },
  ])
  return { sent, item: await done }
}

it('shows direct only after all PUTs and server-side verification', async () => {
  const { sent, item } = await exercise({})
  expect(sent).toEqual(['direct1', 'direct2', 'direct3'])
  expect(item.transport).toBe('直传')
  expect(item.file).toBeUndefined()
  expect('preview' in item).toBe(false)
  expect(item.input).toBeUndefined()
  expect([item.name, item.bytes]).toEqual(['demo.bin', 5])
})

it('retries the failed part through the relay without replaying successful parts', async () => {
  const { sent, item } = await exercise({ failAt: 2 })
  expect(sent).toEqual(['direct1', 'direct2', 'relay2', 'relay3'])
  expect(item.transport).toBe('部分中转')
})

it('only uses the relay when direct uploads are disabled', async () => {
  const { sent, item } = await exercise({ direct: false })
  expect(sent).toEqual(['relay1', 'relay2', 'relay3'])
  expect(item.transport).toBe('中转')
})

it('never sends bytes to an unexpected signing destination', async () => {
  const { sent, item } = await exercise({ badDestination: true })
  expect(sent).toEqual(['relay1', 'relay2', 'relay3'])
  expect(item.transport).toBe('中转')
})

it('distinguishes resumed uploads from fully observed direct uploads', async () => {
  const { sent, item } = await exercise({ existing: [1, 2] })
  expect(sent).toEqual(['direct3'])
  expect(item.transport).toBe('断点续传')
})

it('distinguishes deduplication from a successful transfer', async () => {
  const { sent, item } = await exercise({ reused: true })
  expect(sent).toEqual([])
  expect(item.transport).toBe('复用原件')
  expect(item.file).toBeUndefined()
})

it('does not claim success when server-side verification fails', async () => {
  const { item } = await exercise({ failFinish: true })
  expect(item.phase).toBe('failed')
  expect(item.file).toBeInstanceOf(File)
  expect(item.transport).toBeUndefined()
})

it('recovers from a temporary network failure without replaying successful parts', async () => {
  const { sent, item } = await exercise({ direct: false, failOnce: 2 })
  expect(sent).toEqual(['relay1', 'relay2', 'relay2', 'relay3'])
  expect(item.phase).toBe('done')
})
it('checks the acknowledged part list before retrying a lost response', async () => {
  const { sent, item } = await exercise({ direct: false, failOnce: 2, acceptedAfterFailure: true })
  expect(sent).toEqual(['relay1', 'relay2', 'relay3'])
  expect(item.phase).toBe('done')
})
it('returns a duplicate detected at finish to review and defaults to skipping it', async () => {
  const { item } = await exercise({ lateConflict: true })
  expect([item.phase, item.id, item.conflict]).toEqual(['conflict', 'sample', 'same'])
  expect(transfers.getState().showConflicts).toBe(true)
  resolveConflicts({})
  expect(transfers.getState().tasks[0].phase).toBe('skipped')
  expect(transfers.getState().tasks[0].file).toBeUndefined()
  expect(vi.mocked(api)).toHaveBeenCalledWith('/uploads/sample', 'DELETE')
})

it('collects nested entries across directory pages and retains plain files in the same drop', async () => {
  const entry = (fullPath: string) => ({
    isDirectory: false,
    isFile: true,
    fullPath,
    file: (next: (file: File) => void) => next(new File(['file'], fullPath.split('/').at(-1)!)),
  })
  const directory = (...pages: unknown[][]) => ({
    isFile: false,
    isDirectory: true,
    createReader: () => ({ readEntries: (next: (list: unknown[]) => void) => next(pages.shift() || []) }),
  })
  const dir = directory(
    [entry('/作品/主片.mov')],
    [directory([entry('/作品/字幕/文案.txt')])],
    [entry('/作品/封面.png')],
  )
  const plain = new File(['notes'], '其他.txt')
  const files = await dropped({
    items: [{ webkitGetAsEntry: () => dir }, { webkitGetAsEntry: () => null, getAsFile: () => plain }],
  } as unknown as DataTransfer)
  expect(files.map((file) => (file as File & { folioPath?: string }).folioPath || file.name)).toEqual([
    '作品/主片.mov',
    '作品/字幕/文案.txt',
    '作品/封面.png',
    '其他.txt',
  ])
  expect(await dropped({ items: [], files: [plain] } as unknown as DataTransfer)).toEqual([plain])
})
