import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Scrubber, timeAt, type Presented } from './scrub'

function fixture() {
  const videos: ReturnType<typeof video>[] = []
  let painted: ((now: number, meta: { mediaTime: number }) => void) | undefined
  function video() {
    const events = new EventTarget()
    const media = {
      play: vi.fn().mockResolvedValue(undefined),
      pause: vi.fn(),
      load: vi.fn(),
      remove: vi.fn(),
      removeAttribute: vi.fn(),
      setAttribute: vi.fn(),
      addEventListener: events.addEventListener.bind(events),
      fire: (name: string) => events.dispatchEvent(new Event(name)),
      classList: { add: vi.fn() },
      currentTime: 0,
      readyState: 3,
      seeking: false,
      duration: 6,
      src: '',
      requestVideoFrameCallback: vi.fn((fn) => {
        painted = fn
        return 19
      }),
      cancelVideoFrameCallback: vi.fn(),
    }
    return media
  }
  vi.stubGlobal('window', globalThis)
  vi.stubGlobal('document', {
    createElement: () => {
      const v = video()
      videos.push(v)
      return v
    },
    body: { classList: { contains: () => false } },
    documentElement: { dataset: {} },
    querySelector: () => null,
    hidden: false,
  })
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  vi.stubGlobal('requestAnimationFrame', (fn: () => void) => setTimeout(fn, 16))
  vi.stubGlobal('cancelAnimationFrame', clearTimeout)
  const layer = { isConnected: true, getBoundingClientRect: () => ({ left: 0, width: 120 }), append: vi.fn() }
  const marks: (Presented | undefined)[] = []
  const used = vi.fn()
  const s = new Scrubber()
  return {
    videos,
    layer,
    used,
    s,
    marks,
    move: (x: number, id = 'one') =>
      s.move(id, layer as unknown as HTMLElement, x, 6, (p) => marks.push(p), used),
    frame: (mediaTime: number) => painted?.(1000, { mediaTime }),
  }
}
beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('does not start while crossing a tile or when a virtual tile is gone', () => {
  const h = fixture()
  h.move(20)
  vi.advanceTimersByTime(449)
  h.s.end()
  h.move(10)
  h.layer.isConnected = false
  vi.advanceTimersByTime(500)
  expect(h.videos).toHaveLength(0)
})
it('limits seeks to valid times and keeps an idle preview out of double click', () => {
  expect(timeAt(9, 2, 0, 6)).toBeNull()
  expect(timeAt(9, 2, 10, Infinity)).toBeNull()
  expect(timeAt(-1, 2, 1, 6)).toBe(0)
  expect(timeAt(500, 2, 10, 6)).toBe(5.96)
  const h = fixture()
  h.move(40)
  h.move(60)
  vi.advanceTimersByTime(450)
  h.move(67)
  h.frame(1)
  expect(h.s.take('one')).toBeNull()
  expect(h.used).not.toHaveBeenCalled()
  expect(h.marks).toHaveLength(0)
  const v = h.videos[0]
  expect(v.pause).toHaveBeenCalledOnce()
  expect(v.removeAttribute).toHaveBeenCalledWith('src')
  expect(v.load).toHaveBeenCalledOnce()
  expect(v.remove).toHaveBeenCalledOnce()
  expect(v.cancelVideoFrameCallback).toHaveBeenCalledWith(19)
})
it('combines rapid seeks and hands the painted frame to the matching tile just once', () => {
  const h = fixture()
  h.move(40)
  vi.advanceTimersByTime(450)
  h.move(48)
  h.move(60)
  h.move(80)
  const v = h.videos[0]
  expect(v.currentTime).toBe(0)
  vi.advanceTimersByTime(16)
  expect(v.currentTime).toBe(4)
  v.seeking = true
  h.frame(1)
  v.seeking = false
  h.frame(3.96)
  h.move(95)
  vi.advanceTimersByTime(16)
  expect(v.currentTime).toBe(4.75)
  expect(h.used).toHaveBeenCalledOnce()
  expect(h.s.take('one')).toBe(3.96)
  h.frame(4.75)
  expect(h.marks).toEqual([{ at: 3.96, duration: 6 }, undefined])
  expect(h.s.take('one')).toBeNull()
  expect(vi.getTimerCount()).toBe(0)
})
it('accepts the presented media time if seeked arrives after the only paused frame', () => {
  const h = fixture()
  h.move(22)
  vi.advanceTimersByTime(450)
  const v = h.videos[0]
  h.frame(0.5)
  h.move(65)
  vi.advanceTimersByTime(16)
  v.seeking = true
  v.readyState = 1
  h.frame(3.125)
  expect(h.marks).toEqual([])
  v.seeking = false
  v.readyState = 4
  v.fire('seeked')
  v.fire('seeked')
  expect(h.marks).toEqual([{ at: 3.125, duration: 6 }])
  expect(h.s.take('one')).toBe(3.125)
  v.fire('seeked')
  h.frame(4)
  expect(h.marks).toHaveLength(2)
})
it('ignores idle frames if a requested seek never delivers a picture', () => {
  const h = fixture()
  h.move(30)
  vi.advanceTimersByTime(450)
  h.frame(1)
  h.move(80)
  vi.advanceTimersByTime(16)
  h.videos[0].fire('seeked')
  expect(h.s.take('one')).toBeNull()
})
it('does not leak a time across reused nodes or let a late callback affect the next item', () => {
  const h = fixture()
  h.move(20)
  vi.advanceTimersByTime(450)
  h.move(50)
  vi.advanceTimersByTime(16)
  h.frame(2.5)
  h.move(10, 'two')
  h.frame(2.6)
  vi.advanceTimersByTime(450)
  h.s.end('one')
  expect(h.videos).toHaveLength(2)
  expect(h.videos[0].remove).toHaveBeenCalledOnce()
  expect(h.videos[1].remove).not.toHaveBeenCalled()
  expect(h.s.take('two')).toBeNull()
  expect(h.marks).toEqual([{ at: 2.5, duration: 6 }, undefined])
})
