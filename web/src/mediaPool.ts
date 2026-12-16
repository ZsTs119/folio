import { tr } from './i18n/locale'
import { response, type Entry } from './model'

export type Rendition = 'thumb' | 'medium' | 'preview'
export type Priority = 0 | 1 | 2 | 3
export type Source = { id: string; version: string; variant: Rendition }
export type ImageResource = { href: string; bytes: number; pixels: number; dispose: () => void }
type Load = (source: Source, signal: AbortSignal) => Promise<ImageResource>

export function versionOf(file: Entry) {
  return [file.id, file.media ?? file.revision ?? '', file.status === 'blocked' ? 'restricted' : 'open'].join(
    '/',
  )
}

export function thumbnailSize(file: Entry, w: number, h: number, contain: boolean, dpr: number): Rendition {
  if (!file.variants?.includes('medium')) return 'thumb'
  if (!file.variants.includes('thumb')) return 'medium'
  if (!w || !h) return 'thumb'
  const { width, height } = file
  const edge =
    width && height
      ? Math.max(width, height) * (contain ? Math.min : Math.max)(w / width, h / height)
      : Math.max(w, h)
  return Math.ceil(edge * dpr) > 320 ? 'medium' : 'thumb'
}

export function canPrefetch() {
  const conn = (
    navigator as Navigator & {
      connection?: { saveData?: boolean; effectiveType?: string; downlink?: number }
    }
  ).connection
  return (
    !document.hidden &&
    navigator.onLine &&
    !conn?.saveData &&
    !/2g|3g/.test(conn?.effectiveType || '') &&
    (conn?.downlink === undefined || conn.downlink >= 2)
  )
}

async function loadImage(source: Source, signal: AbortSignal) {
  const res = await response('/assets/' + source.id + '/view/' + source.variant, 'GET', undefined, signal)
  const blob = await res.blob()
  signal.throwIfAborted()
  const href = URL.createObjectURL(blob)
  const image = new Image()
  const stop = () => image.removeAttribute('src')
  const dispose = () => URL.revokeObjectURL(href)
  try {
    signal.addEventListener('abort', stop, { once: true })
    image.decoding = 'async'
    image.src = href
    // Some decoders do not settle decode() after removing src. End our
    // own wait on abort so the URL is released even if no frame arrives.
    await new Promise<void>((resolve, reject) => {
      const cancel = () => reject(new DOMException(tr('请求已取消'), 'AbortError'))
      signal.addEventListener('abort', cancel, { once: true })
      void image
        .decode()
        .then(resolve, reject)
        .finally(() => signal.removeEventListener('abort', cancel))
    })
    signal.throwIfAborted()
    const pixels = image.naturalWidth * image.naturalHeight
    if (!pixels) throw new Error(tr('无法显示这张图片'))
    return { href, bytes: blob.size, pixels, dispose }
  } catch (error) {
    dispose()
    throw error
  } finally {
    signal.removeEventListener('abort', stop)
  }
}

interface Unit {
  key: string
  source: Source
  controller: AbortController
  ready: Promise<ImageResource>
  resolve: (r: ImageResource) => void
  reject: (e: unknown) => void
  priority: Priority
  refs: number
  used: number
  idle: number
  running: boolean
  priorities: Map<object, Priority>
  image?: ImageResource
}

export type Lease = { ready: Promise<ImageResource>; hit?: ImageResource; release: () => void }
const ttl = 90000
const cost = (r: ImageResource) => r.bytes + 4 * r.pixels
const keyOf = (v: Source) => v.version + '/' + v.variant

// One pool per authenticated workspace. A node owns a lease until its image
// is replaced or unmounted. Entries in use can exceed the idle budget, but
// are never revoked out from under another consumer.
export class MediaPool {
  private readonly pool = new Map<string, Unit>()
  private readonly retries = new Map<string, Set<() => void>>()
  private clock = 0
  private running = 0
  private bytes = 0
  private scheduled = false
  private hidden = false
  private fast?: ReturnType<typeof setTimeout>
  private timer?: ReturnType<typeof setTimeout>
  private stats = { hits: 0, started: 0, cancelled: 0, failed: 0, evicted: 0, shared: 0 }

  constructor(
    private budget: number,
    private readonly load: Load = loadImage,
  ) {}

  inspect() {
    let active = 0,
      pixels = 0,
      blobBytes = 0
    for (const item of this.pool.values()) {
      if (item.refs) active++
      pixels += item.image?.pixels || 0
      blobBytes += item.image?.bytes || 0
    }
    return {
      ...this.stats,
      entries: this.pool.size,
      active,
      running: this.running,
      bytes: this.bytes,
      blobBytes,
      pixels,
    }
  }

  resize(budget: number) {
    this.budget = budget
    this.trim()
  }

  // Only mounted fallback icons subscribe. A successful retry of another
  // rendition or a verified reconnect provides one retry, never a timer loop.
  onRecovery(id: string, retry: () => void) {
    const listeners = this.retries.get(id) ?? new Set<() => void>()
    listeners.add(retry)
    this.retries.set(id, listeners)
    return () => {
      listeners.delete(retry)
      if (!listeners.size && this.retries.get(id) === listeners) this.retries.delete(id)
    }
  }

  recovered(id: string) {
    const listeners = this.retries.get(id)
    if (!listeners) return
    this.retries.delete(id)
    for (const retry of listeners) retry()
  }

  // During a fling most of the overscan rows leave before a decode can
  // finish. Reserve preview priority, then refill the viewport on settling.
  fling() {
    clearTimeout(this.fast)
    this.fast = setTimeout(() => {
      this.fast = undefined
      this.schedule()
    }, 85)
  }

  suspend(hidden: boolean) {
    const resuming = this.hidden && !hidden
    this.hidden = hidden
    if (hidden) {
      for (const unit of this.pool.values()) {
        if (!unit.image && unit.priority > 1) this.drop(unit)
      }
    } else {
      if (resuming) for (const id of [...this.retries.keys()]) this.recovered(id)
      this.trim()
      this.schedule()
    }
  }

  invalidate(ids?: ReadonlySet<string>) {
    for (const unit of this.pool.values()) {
      if (!ids || ids.has(unit.source.id)) this.drop(unit)
    }
    if (!this.pool.size) {
      clearTimeout(this.timer)
      clearTimeout(this.fast)
      this.fast = this.timer = undefined
    }
  }

  private freeSlot(unit: Unit) {
    if (!unit.running) return
    unit.running = false
    this.running--
    this.schedule()
  }

  private drop(unit: Unit) {
    if (this.pool.get(unit.key) !== unit) return
    this.pool.delete(unit.key)
    if (unit.image) {
      this.bytes -= cost(unit.image)
      unit.image.dispose()
      this.stats.evicted++
    } else {
      this.freeSlot(unit)
      unit.controller.abort()
      unit.reject(new DOMException(tr('请求已取消'), 'AbortError'))
      this.stats.cancelled++
    }
  }

  private trim() {
    const now = Date.now()
    const idle: Unit[] = []
    for (const unit of this.pool.values()) {
      if (unit.refs || !unit.image) continue
      if (unit.idle + ttl <= now) this.drop(unit)
      else idle.push(unit)
    }
    idle.sort((a, b) => a.used - b.used)
    for (const unit of idle) {
      if (this.bytes <= this.budget && this.pool.size <= 512) break
      this.drop(unit)
    }
    clearTimeout(this.timer)
    this.timer = undefined
    const first = idle.find((u) => this.pool.has(u.key))
    if (first) this.timer = setTimeout(() => this.trim(), Math.max(1, first.idle + ttl - now))
  }

  private create(source: Source, priority: Priority): Unit {
    let resolve!: Unit['resolve'], reject!: Unit['reject']
    const ready = new Promise<ImageResource>((yes, no) => {
      resolve = yes
      reject = no
    })
    const unit: Unit = {
      source,
      key: keyOf(source),
      priority,
      priorities: new Map(),
      refs: 0,
      used: 0,
      running: false,
      idle: 0,
      controller: new AbortController(),
      ready,
      resolve,
      reject,
    }
    this.pool.set(unit.key, unit)
    return unit
  }

  hasThumbnail(file: Entry) {
    const key = versionOf(file)
    return !!(this.pool.get(key + '/thumb')?.image || this.pool.get(key + '/medium')?.image)
  }

  private lookup(key: string) {
    const item = this.pool.get(key)
    if (item?.image && !item.refs && item.idle + ttl <= Date.now()) {
      this.drop(item)
      return
    }
    return item
  }

  acquire(source: Source, priority: Priority): Lease {
    // Expiry of the optional upgrade must not replace another consumer's
    // live thumbnail, even if the idle timer ran late in a background tab.
    const richer = source.variant === 'thumb' ? this.lookup(source.version + '/medium') : undefined
    const unit = richer?.image ? richer : (this.lookup(keyOf(source)) ?? this.create(source, priority))
    if (unit.image) this.stats.hits++
    else if (unit.refs) this.stats.shared++
    const ref = {}
    unit.priorities.set(ref, priority)
    unit.refs++
    unit.used = ++this.clock
    unit.priority = Math.min(...unit.priorities.values()) as Priority
    if (!unit.image) this.schedule()
    let released = false
    return {
      ready: unit.ready,
      hit: unit.image,
      release: () => {
        if (released) return
        released = true
        unit.priorities.delete(ref)
        if (--unit.refs > 0) {
          unit.priority = Math.min(...unit.priorities.values()) as Priority
          return
        }
        if (this.pool.get(unit.key) !== unit) return
        unit.used = ++this.clock
        unit.idle = Date.now()
        // A replacement consumer may claim the same object in the same commit.
        queueMicrotask(() => {
          if (unit.refs || this.pool.get(unit.key) !== unit) return
          if (!unit.image || unit.source.variant === 'preview') this.drop(unit)
          else this.trim()
        })
      },
    }
  }

  private schedule() {
    if (this.scheduled) return
    this.scheduled = true
    queueMicrotask(() => {
      this.scheduled = false
      const queue = [...this.pool.values()]
        .filter((u) => !u.running && !u.image && u.refs)
        .sort((a, b) => a.priority - b.priority || a.used - b.used)
      for (const unit of queue) {
        // Speculation is allowed only after the visible queue has drained.
        if (this.running >= 6 || (this.fast && unit.priority > 0 && (unit.priority > 1 || this.running >= 2)))
          break
        if (unit.priority > 1 && (this.running >= 2 || this.hidden || this.bytes >= this.budget)) break
        void this.start(unit)
      }
    })
  }

  private async start(unit: Unit) {
    unit.running = true
    this.running++
    this.stats.started++
    try {
      const image = await this.load(unit.source, unit.controller.signal)
      if (unit.controller.signal.aborted || this.pool.get(unit.key) !== unit) {
        image.dispose()
        return
      }
      unit.image = image
      this.bytes += cost(image)
      unit.resolve(image)
      this.recovered(unit.source.id)
      this.trim()
    } catch (error) {
      if (!unit.controller.signal.aborted) {
        this.pool.delete(unit.key)
        this.stats.failed++
        unit.reject(error)
      }
    } finally {
      this.freeSlot(unit)
    }
  }
}
