import { describe, expect, it, vi } from 'vitest'
import {
  PageDelay,
  failedPage,
  getAsset,
  getIndex,
  insertPage,
  nearbyPages,
  openBook,
  pageLimit,
  patchBook,
  type WindowPage,
} from './pageBook'
import { api, localSave, setSession, type Asset } from './model'
import { MediaPool, thumbnailSize, versionOf, type ImageResource, type Source } from './mediaPool'
import { onlySorting } from './useAssetWindow'
import { sweptItems } from './marquee'
import {
  batches,
  changePicks,
  describeIssues,
  keepPicks,
  rangePicks,
  selectionSummary,
  selectionWindow,
  submitRows,
  unpack,
  type Projection,
} from './selection'

function asset(i: number): Asset {
  return {
    id: String(i),
    revision: 1,
    media: 'one',
    kind: 'image',
    width: 1440,
    height: 960,
    variants: ['medium', 'thumb'],
    status: 'none',
    tags: [],
    name: '测试' + i,
    bytes: i,
    note: '',
    title: '',
    original: '',
    code: '',
    source: '',
    purpose: '',
    limits: '',
    sound: '',
    clips: [],
    folder: '',
    owner: '',
    created: '',
    reason: '',
    mime: 'image/jpeg',
    duration: 0,
    state: 'ready',
    favorite: false,
    details: {},
  } satisfies Asset
}
function page(offset: number): WindowPage {
  return {
    view: 'scope',
    offset,
    total: 10000,
    incoming: 0,
    index: -1,
    items: Array.from({ length: 100 }, (_, i) => asset(offset + i)),
  }
}

describe('session boundaries', () => {
  it('translates browser network errors and preserves the retry signal', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
    try {
      const error = await api('/catalog').catch((e) => e)
      expect(error).toBeInstanceOf(TypeError)
      expect(error.message).toBe('网络连接失败，请检查网络后重试')
    } finally {
      vi.unstubAllGlobals()
    }
  })
  it('rejects a file picker resolved after the workspace logged out', async () => {
    let resolve!: (handle: object) => void
    const picker = new Promise<object>((r) => {
      resolve = r
    })
    vi.stubGlobal('window', { showSaveFilePicker: () => picker })
    try {
      const selected = localSave('sample.zip')
      setSession(null)
      resolve({})
      await expect(selected).rejects.toMatchObject({ name: 'AbortError' })
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
describe('absolute asset window', () => {
  it('skips pages crossed in a fling, without starving persistent or foreground demand', () => {
    vi.useFakeTimers()
    try {
      const wait = new PageDelay()
      const reads: number[] = []
      const visit = (items: number[], fast = true) => {
        wait.retain(new Set(items))
        for (const i of items) wait.start(i, fast, () => reads.push(i))
      }
      for (let i = 0; i < 100; i++) {
        visit([i * 100])
        vi.advanceTimersByTime(14)
      }
      expect(reads).toEqual([])
      visit([9900, 10000])
      vi.advanceTimersByTime(24)
      visit([9900, 10000])
      vi.advanceTimersByTime(10)
      expect(reads).toEqual([9900])
      visit([10000], false)
      vi.advanceTimersByTime(50)
      expect(reads).toEqual([9900, 10000])
      visit([500])
      wait.retain()
      vi.advanceTimersByTime(50)
      expect(reads).toEqual([9900, 10000])
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })
  it('only offers retry for the missing page in view, including offset zero and mixed folder rows', () => {
    const errors = new Set([200, 100])
    expect(failedPage(errors, 0, 99)).toBeUndefined()
    expect(failedPage(errors, 99, 100)).toBe(100)
    expect(failedPage(errors, 199, 205)).toBe(100)
    expect(failedPage(errors, 201, 201)).toBe(200)
    errors.add(0)
    expect(failedPage(errors, -30, -1)).toBeUndefined()
    expect(failedPage(errors, -4, 1)).toBe(0)
    expect(failedPage(errors, 305, 325)).toBeUndefined()
  })
  it('retains the logical scope on reordering, but not filtering', () => {
    expect(onlySorting('folder=a&tags=5,7', 'sort=name&tags=5,7&folder=a')).toBe(true)
    expect(onlySorting('q=sun&folder=a&sort=name', 'q=sun&folder=b')).toBe(false)
    expect(onlySorting('collection=b', 'collection=b&owner=4')).toBe(false)
    expect(onlySorting('folder=b', 'folder=b')).toBe(false)
  })
  it('pages bidirectionally without using the retained length for an offset', () => {
    let book = openBook(page(0), 1)
    for (let n = 1; n <= 50; n++) book = insertPage(book, page(n * 100), n * 100)
    expect(book.pages).toHaveLength(pageLimit)
    expect(getAsset(book, 50)).toBeUndefined()
    expect(getIndex(book, '5099')).toBe(5099)
    expect(getAsset(book, 5001)?.id).toBe('5001')
    expect(insertPage(book, { ...page(0), view: 'previous' }, 99)).toBe(book)
    for (let i = 50; i >= 0; i--) book = insertPage(book, page(i * 100), i * 100)
    expect(book.pages.map((p) => p.offset)).toEqual([0, 100, 200, 300, 400, 500])
    expect(getAsset(book, 99)?.id).toBe('99')
    expect(getAsset(book, 100)?.id).toBe('100')
    expect(getIndex(book, '9999')).toBe(-1)
    expect(getAsset(book, -1)).toBeUndefined()
    expect(nearbyPages(90, 110, 10000, false)).toEqual([100, 0])
    expect(nearbyPages(9988, 10007, 10000, true)).toEqual([9900])
    expect(nearbyPages(-15, -1, 10000, true)).toEqual([])
  })
  it('updates only matching revisions and does not insert pending assets', () => {
    const base = openBook(page(0), 1)
    const incoming = { view: 'next', total: 10000, incoming: 12, removed: [], catalog: false }
    const held = patchBook(base, incoming, 1)
    expect(held.pages).toBe(base.pages)
    const patched = patchBook(held, { ...incoming, patch: [{ ...asset(6), revision: 3 }] }, 1)
    expect(getAsset(patched, 6)?.revision).toBe(3)
    const late = patchBook(patched, { ...incoming, patch: [{ ...asset(6), revision: 2 }] }, 1)
    expect(getAsset(late, 6)?.revision).toBe(3)
    expect(getAsset(late, 5)).toBe(getAsset(base, 5))
    expect(
      patchBook(held, { ...incoming, page: { ...page(800), index: 808 }, first: '808' }, 1).move,
    ).toEqual({ anchor: '808', index: 808, inset: 0, focus: true })
  })
  it('keeps a fixed order and revision after exclusions, eviction, additions and updates', () => {
    const projection: Projection = {
      selection: 'frozen',
      total: 10000,
      ttl: 900,
      captions: {},
      groups: [{ kind: 'image', folder: 'place', status: 'none', favorite: false, tags: ['tag'] }],
      members: Array.from({ length: 10000 }, (_, i) => [String(i), 1, 100, 0]),
    }
    const all = unpack(projection, 0)
    const reduced = keepPicks(
      all,
      all.ids.filter((_, i) => i < 100 || i > 102),
      new Map(),
    )
    const delta = {
      view: 'new',
      total: 10012,
      incoming: 0,
      catalog: true,
      removed: [],
      patch: [asset(10000), { ...asset(4), revision: 3, status: 'blocked' as const }],
    }
    const next = changePicks(reduced, delta)
    expect(next.ids).toHaveLength(9997)
    expect(next.rows.has('10000')).toBe(false)
    expect(next.rows.get('4')).toMatchObject({ revision: 1, status: 'blocked' })
    expect(changePicks(next, { ...delta, removed: ['4'] }).rows.has('4')).toBe(false)
    const status = changePicks(next, {
      ...delta,
      patch: [],
      favorites: ['6'],
      statuses: [{ ids: ['9999', '6', '101', '10000'], status: 'blocked', reason: '重复内容被禁用' }],
    })
    expect(status.rows.get('9999')).toMatchObject({
      status: 'blocked',
      reason: '重复内容被禁用',
      selection: 'frozen',
      revision: 1,
    })
    expect(status.rows.get('6')).toMatchObject({ status: 'blocked', favorite: true })
    expect(status.rows.has('101')).toBe(false)
    expect(status.rows.has('10000')).toBe(false)
    const restored = changePicks(status, {
      ...delta,
      patch: [],
      statuses: [{ ids: ['9999'], status: 'none', reason: '' }],
    })
    expect(restored.rows.get('9999')).toMatchObject({ status: 'none', reason: '' })
    expect(restored.ids).toHaveLength(9997)
    const parts = [...batches([...next.rows.values()])]
    expect(parts).toHaveLength(34)
    expect(parts[33]).toHaveLength(97)
    expect(parts.flat().map((a) => a.id)).toEqual(next.ids)
    expect(() => unpack({ ...projection, total: 10001 }, 0)).toThrow()
  })
  it('keeps large frozen picks stable on scroll without hiding changed or restricted rows', () => {
    const list = Array.from({ length: 153 }, (_, i) => asset(i))
    const picks = { ids: list.map((v) => v.id), rows: new Map(list.map((v) => [v.id, v])), expires: 1 }
    const one = asset(143)
    const known = new Map([[one.id, one]])
    expect(selectionWindow(picks, known)).toBeUndefined()
    expect(selectionWindow({ ...picks, expires: undefined }, known)).toBe(known)
    const changes: Partial<Asset>[] = [
      { status: 'blocked' },
      { revision: 3 },
      { favorite: true },
      { folder: 'another' },
    ]
    for (const change of changes) {
      known.set(one.id, { ...one, ...change })
      expect(selectionWindow(picks, known)).toBe(known)
    }
    const common = selectionSummary(list)
    expect(common).toMatchObject({ bytes: (152 * 153) / 2, status: 'none', favorite: false, banned: [] })
    expect(common.byKind.get('image')).toBe(153)
    const b = { ...one, status: 'blocked' as const, tags: ['b', 'c'], kind: 'video' as const }
    const mixed = selectionSummary([{ ...asset(1), favorite: true, tags: ['a', 'b'] }, b])
    expect(mixed.status).toBeUndefined()
    expect(mixed.banned).toEqual([b])
    expect([...mixed.tags]).toEqual(['b'])
    expect(mixed.byKind.get('video')).toBe(1)
    expect(mixed.favorite).toBe(false)
  })
  it('keeps the original numbering transaction for a manual pick and overlapping selection sources', async () => {
    const calls: {
      path: string
      body: { ids: string[]; selections?: string[] }
      key?: string
      operation?: string
    }[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (path: string, options: RequestInit) => {
        const headers = options.headers as Record<string, string>
        const body = JSON.parse(String(options.body))
        calls.push({ path, body, key: headers['X-Folio-Selection'], operation: headers['X-Folio-Operation'] })
        return Response.json({ missing: [], conflicts: [], restricted: [] })
      }),
    )
    try {
      const mixed = [
        asset(1),
        { ...asset(2), selection: 'left' },
        { ...asset(3), selection: 'right' },
        { ...asset(4), selection: 'left' },
      ]
      await submitRows('/batch/names', mixed, { apply: false })
      expect(calls.map((c) => c.body.ids)).toEqual([['2', '4'], ['3'], ['1', '2', '3', '4']])
      expect(calls[2].key).toBe('left')
      expect(calls[2].body.selections).toEqual(['', 'left', 'right', 'left'])
      expect(calls[2].operation).toBeUndefined()
      await submitRows('/batch/names', mixed, { apply: true })
      expect(calls[5].operation).toMatch(/^[0-9a-f]{32}$/)
      expect(calls[5].body.selections).toEqual(calls[2].body.selections)
      await expect(submitRows('/batch', mixed, {})).rejects.toThrow('选择范围不一致')
      expect(calls).toHaveLength(6)
    } finally {
      vi.unstubAllGlobals()
    }
  })
  it('identifies individual preflight problems without revealing missing names', () => {
    const rows = ['a', 'b', 'c', 'd'].map((id) => ({ id, selection: 's' }))
    const issue = describeIssues(rows, {
      missing: ['a'],
      conflicts: ['c'],
      restricted: ['c', 'b'],
      names: { a: 'old', c: 'live' },
    })
    expect(issue.rows).toEqual([
      { number: 1, name: '', problem: '不可用' },
      { number: 2, name: '', problem: '禁止使用' },
      { number: 3, name: 'live', problem: '已更改、禁止使用' },
    ])
    expect(issue.summary).toBe('1 项不可用、1 项已更改、2 项禁止使用')
  })
})

const src = (id: string, variant: Source['variant'] = 'thumb'): Source => ({
  id,
  variant,
  version: id + '/one',
})
const mockImage = (href: string): ImageResource => ({ href, pixels: 100, bytes: 100, dispose: vi.fn() })

describe('session media leases', () => {
  it('chooses an available rendition by the real painted long edge', () => {
    const a = asset(1)
    expect(thumbnailSize(a, 220, 184, false, 1)).toBe('thumb')
    expect(thumbnailSize(a, 220, 184, false, 2)).toBe('medium')
    const portrait = { ...a, width: 900, height: 1600 }
    expect(thumbnailSize(portrait, 220, 184, false, 1)).toBe('medium')
    expect(thumbnailSize(portrait, 220, 184, true, 1)).toBe('thumb')
    expect(thumbnailSize({ ...a, variants: ['thumb'] }, 850, 600, true, 2)).toBe('thumb')
    expect(versionOf(a)).not.toBe(versionOf({ ...a, status: 'blocked' }))
    expect(versionOf(a)).not.toBe(versionOf({ ...a, media: 'two' }))
  })
  it('coalesces two consumers and reuses the richer authorized image', async () => {
    const media = mockImage('test')
    const loader = vi.fn(async () => media)
    const pool = new MediaPool(800, loader)
    const a = pool.acquire(src('a', 'medium'), 2),
      b = pool.acquire(src('a', 'medium'), 1)
    a.release()
    expect(await b.ready).toBe(media)
    const c = pool.acquire(src('a'), 1)
    expect(c.hit).toBe(media)
    expect(loader).toHaveBeenCalledTimes(1)
    b.release()
    pool.resize(0)
    expect(media.dispose).not.toHaveBeenCalled()
    c.release()
    await Promise.resolve()
    expect(media.dispose).toHaveBeenCalledTimes(1)
    expect(pool.inspect()).toMatchObject({ active: 0, entries: 0, bytes: 0, shared: 1, hits: 1 })
  })
  it('retries failed thumbnails only when the same file recovers or the session resumes', async () => {
    const pool = new MediaPool(5000, async (s) => mockImage(s.id))
    const live = vi.fn(),
      gone = vi.fn(),
      other = vi.fn(),
      replacement = vi.fn()
    const clearOld = pool.onRecovery('one', live)
    const cancel = pool.onRecovery('one', gone)
    cancel()
    pool.onRecovery('two', other)
    const large = pool.acquire(src('one', 'preview'), 0)
    await large.ready
    expect(live).toHaveBeenCalledTimes(1)
    expect(gone).not.toHaveBeenCalled()
    expect(other).not.toHaveBeenCalled()
    pool.onRecovery('one', replacement)
    clearOld()
    pool.recovered('one')
    pool.recovered('one')
    expect(live).toHaveBeenCalledTimes(1)
    expect(replacement).toHaveBeenCalledTimes(1)
    pool.suspend(true)
    expect(other).not.toHaveBeenCalled()
    pool.suspend(false)
    pool.suspend(false)
    expect(other).toHaveBeenCalledTimes(1)
    large.release()
    pool.invalidate()
  })
  it('schedules screen before adjacent images and disposes a late result after logout', async () => {
    const order: string[] = []
    const late = mockImage('late')
    let finish!: (image: ImageResource) => void
    const pool = new MediaPool(10000, async (source) => {
      order.push(source.id)
      if (source.id === 'late')
        return new Promise<ImageResource>((ok) => {
          finish = ok
        })
      return mockImage(source.id)
    })
    const after = pool.acquire(src('adjacent'), 2)
    const visible = pool.acquire(src('visible'), 1)
    const main = pool.acquire(src('late'), 0)
    await visible.ready
    await after.ready
    expect(order).toEqual(['late', 'visible', 'adjacent'])
    const result = expect(main.ready).rejects.toMatchObject({ name: 'AbortError' })
    pool.invalidate()
    await result
    finish(late)
    await vi.waitFor(() => expect(late.dispose).toHaveBeenCalledTimes(1))
    expect(pool.inspect().entries).toBe(0)
  })
  it('frees all six scheduling slots even when cancelled decoders never settle', async () => {
    const loader = vi.fn(async (source: Source) =>
      source.id === 'live' ? mockImage('live') : new Promise<ImageResource>(() => {}),
    )
    const pool = new MediaPool(100000, loader)
    const leases = Array.from({ length: 6 }, (_, i) => pool.acquire(src(String(i)), 1))
    for (const lease of leases) void lease.ready.catch(() => {})
    await Promise.resolve()
    expect(pool.inspect().running).toBe(6)
    for (const lease of leases) lease.release()
    await Promise.resolve()
    expect(pool.inspect().running).toBe(0)
    const active = pool.acquire(src('live'), 1)
    expect((await active.ready).href).toBe('live')
    expect(pool.inspect()).toMatchObject({ running: 0, active: 1, cancelled: 6 })
    pool.invalidate()
  })
  it('does not replace a leased small thumbnail when a larger idle entry expires before its timer', async () => {
    vi.useFakeTimers()
    const thumb = mockImage('thumb'),
      medium = mockImage('medium')
    const load = vi.fn(async (v: Source) => (v.variant === 'medium' ? medium : thumb))
    const pool = new MediaPool(5000, load)
    try {
      const original = pool.acquire(src('a'), 1)
      await original.ready
      const high = pool.acquire(src('a', 'medium'), 1)
      await high.ready
      high.release()
      await Promise.resolve()
      // A sleeping tab may miss the idle timer. The smaller copy still
      // belongs to an independent inspector on the same screen.
      vi.setSystemTime(Date.now() + 90001)
      const next = pool.acquire(src('a'), 1)
      expect(next.hit).toBe(thumb)
      expect(medium.dispose).toHaveBeenCalledTimes(1)
      expect(load).toHaveBeenCalledTimes(2)
      original.release()
      expect(thumb.dispose).not.toHaveBeenCalled()
      next.release()
      pool.resize(0)
      expect(thumb.dispose).toHaveBeenCalledTimes(1)
      expect(pool.inspect()).toMatchObject({ active: 0, entries: 0, bytes: 0 })
    } finally {
      pool.invalidate()
      vi.useRealTimers()
    }
  })
  it('cancels orphaned work and expires the last idle blob', async () => {
    vi.useFakeTimers()
    try {
      const pool = new MediaPool(5000, async (source) => mockImage(source.id))
      const image = pool.acquire(src('never'), 2)
      const aborted = expect(image.ready).rejects.toMatchObject({ name: 'AbortError' })
      image.release()
      await aborted
      const a = pool.acquire(src('kept'), 1)
      await a.ready
      a.release()
      await Promise.resolve()
      expect(pool.inspect().entries).toBe(1)
      await vi.advanceTimersByTimeAsync(90001)
      expect(pool.inspect().entries).toBe(0)
      pool.invalidate()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('marquee selection', () => {
  const grid = { columns: 4, gap: 12, tileWidth: 100, rowHeight: 148, folders: 2, total: 10000, list: false }
  it('counts only asset columns touched, even when the first row includes folders', () => {
    const box = sweptItems({ x: 210, y: 0, w: 130, h: 50000 }, grid)
    const indices = Array.from({ length: grid.total }, (_, k) => k).filter(box.includes)
    expect(indices).toHaveLength(box.size)
    expect(indices.slice(0, 5)).toEqual([0, 1, 3, 4, 5])
    expect(indices.length).toBeGreaterThan(600)
    expect(sweptItems({ x: 101, y: 8, w: 10, h: 105 }, grid).size).toBe(0)
    expect(sweptItems({ x: 0, y: 124, w: 440, h: 15 }, grid).size).toBe(0)
  })
  it('merges explicit and frozen rows while preserving the earliest expiry', () => {
    const range = {
      ids: ['5', '6', '7', '8'],
      rows: new Map([5, 6, 7, 8].map((i) => [String(i), asset(i)])),
      expires: 400,
    }
    const base = { ids: ['7', '10'], rows: new Map([7, 10].map((i) => [String(i), asset(i)])), expires: 330 }
    const picked = rangePicks(range, 4, (i) => i % 2 === 0, base)
    expect(picked.ids).toEqual(['7', '10', '5'])
    expect(picked.expires).toBe(330)
    expect(base.ids).toEqual(['7', '10'])
  })
})
