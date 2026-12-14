import { afterEach, expect, it, vi } from 'vitest'
import { api, API } from './model'
import { closeSession, enqueue, transfers, type Task } from './transfer'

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
  badDestination?: boolean
}) {
  const sent: string[] = []
  let currentPart = 0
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
      this.onload()
      this.onloadend()
    }
  }
  vi.stubGlobal('XMLHttpRequest', Request)

  const done = new Promise<Task>((resolve) => {
    const unsubscribe = transfers.subscribe((state) => {
      const item = state.tasks[0]
      if (item?.phase === 'done' || item?.phase === 'failed') {
        unsubscribe()
        resolve(item)
      }
    })
  })
  enqueue([new File(['folio'], 'demo.bin')], '', 512)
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
