import { defaults } from './Rules'
import { afterEach, expect, it, vi } from 'vitest'
import { api, API } from './model'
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

async function exercise(options: {
  direct?: boolean
  failAt?: number
  existing?: number[]
  reused?: boolean
  failFinish?: boolean
  lateConflict?: boolean
  failOnce?: number
  badDestination?: boolean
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
    if (path === '/uploads/sample') return { direct, parts: options.existing ?? [] }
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
})

it('does not claim success when server-side verification fails', async () => {
  const { item } = await exercise({ failFinish: true })
  expect(item.phase).toBe('failed')
  expect(item.transport).toBeUndefined()
})

it('recovers from a temporary network failure without replaying successful parts', async () => {
  const { sent, item } = await exercise({ direct: false, failOnce: 2 })
  expect(sent).toEqual(['relay1', 'relay2', 'relay2', 'relay3'])
  expect(item.phase).toBe('done')
})
it('returns a duplicate detected at finish to review and defaults to skipping it', async () => {
  const { item } = await exercise({ lateConflict: true })
  expect([item.phase, item.id, item.conflict]).toEqual(['conflict', 'sample', 'same'])
  expect(transfers.getState().showConflicts).toBe(true)
  resolveConflicts({})
  expect(transfers.getState().tasks[0].phase).toBe('skipped')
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
