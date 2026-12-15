import { afterEach, expect, it, vi } from 'vitest'
import { bindLoop, landscape, livePreference, sceneKeys, wallpaperMode, wallpaperScene } from './wallpaper'
import type { User } from './model'

afterEach(() => vi.unstubAllGlobals())

it('chooses a fixed wallpaper or the current local scene, rejecting invalid device values', () => {
  const at = (h: number) => new Date(2026, 11, 15, h, 0)
  expect([4, 5, 7, 8, 15, 16, 18, 19, 23].map((h) => wallpaperScene('auto', at(h)))).toEqual([
    'night',
    'morning',
    'morning',
    'day',
    'day',
    'evening',
    'evening',
    'night',
    'night',
  ])
  expect(wallpaperScene('morning', at(21))).toBe('morning')
  expect(wallpaperScene('../bad', at(21))).toBe('night')
})
it('remembers the last device setting only before authentication', () => {
  vi.stubGlobal('localStorage', { getItem: () => null })
  expect(livePreference(null)).toBe(true)
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => (key === 'folio.liveWallpaper' ? 'false' : null),
  })
  expect(livePreference(null)).toBe(false)
  expect(livePreference({ preferences: {} } as User)).toBe(true)
  expect(livePreference({ preferences: { liveWallpaper: false } } as User)).toBe(false)
})
it('honors static, reduced motion, low data and narrow screen policies', () => {
  expect(wallpaperMode(false, false, false)).toBe('static')
  expect(wallpaperMode(true, true, true, { saveData: true })).toBe('reduced')
  expect(wallpaperMode(true, false, false, { saveData: true })).toBe('save')
  for (const effectiveType of ['slow-2g', '2g'])
    expect(wallpaperMode(true, false, false, { effectiveType })).toBe('save')
  expect(wallpaperMode(true, false, false, { effectiveType: '3g' })).toBe('lite')
  expect(wallpaperMode(true, false, true)).toBe('lite')
  expect(wallpaperMode(true, false, false)).toBe('hd')
})
it('has a matching first frame, HD loop and light loop per scene with a static-only path', () => {
  const urls = new Set<string>()
  for (const key of sceneKeys) {
    const { poster, movie } = landscape(key, 'hd')
    expect(poster).toContain(key + '.webp')
    expect(movie).toContain(key + '.mp4')
    const small = landscape(key, 'lite')
    expect(small.poster).toBe(poster)
    expect(small.movie).toContain(key + '-lite.mp4')
    expect(landscape(key, 'save')).toEqual(small)
    expect(landscape(key, 'reduced').movie).toBeUndefined()
    expect(landscape(key, 'static').poster).toContain(key + '.png')
    expect(landscape(key, 'static').movie).toBeUndefined()
    for (const url of [poster, movie!, small.movie!]) urls.add(url)
  }
  expect(urls.size).toBe(12)
})
function harness() {
  const page = Object.assign(new EventTarget(), { hidden: false })
  const classes = new Set<string>()
  const video = Object.assign(new EventTarget(), {
    src: '',
    muted: false,
    paused: true,
    classList: {
      add: (v: string) => classes.add(v),
      remove: (v: string) => classes.delete(v),
      has: (v: string) => classes.has(v),
    },
    pause: vi.fn(() => {
      video.paused = true
    }),
    play: vi.fn(async () => {
      video.paused = false
    }),
    hasAttribute: (name: string) => name === 'src' && !!video.src,
    removeAttribute: (name: string) => {
      if (name === 'src') video.src = ''
    },
    load: vi.fn(),
  })
  const blocked = vi.fn()
  const loop = bindLoop(video as unknown as HTMLVideoElement, 'wave.mp4', blocked, page as Document)
  const visibility = (hidden: boolean) => {
    page.hidden = hidden
    page.dispatchEvent(new Event('visibilitychange'))
  }
  return { video, loop, blocked, visibility }
}
it('does not request motion before opt-in or while hidden, and respects manual pause', () => {
  const { video, loop, visibility } = harness()
  loop.request(false)
  expect(video.src).toBe('')
  visibility(true)
  loop.request(true)
  expect(video.play).not.toHaveBeenCalled()
  expect(video.src).toBe('')
  visibility(false)
  expect(video.src).toBe('wave.mp4')
  expect(video.muted).toBe(true)
  video.dispatchEvent(new Event('playing'))
  expect(video.classList.has('started')).toBe(true)
  visibility(true)
  expect(video.paused).toBe(true)
  visibility(false)
  expect(video.play).toHaveBeenCalledTimes(2)
  loop.request(false)
  visibility(true)
  visibility(false)
  expect(video.play).toHaveBeenCalledTimes(2)
  loop.dispose()
  expect(video.src).toBe('')
  expect(video.load).toHaveBeenCalledTimes(1)
  expect(video.classList.has('started')).toBe(false)
  visibility(true)
  visibility(false)
  expect(video.play).toHaveBeenCalledTimes(2)
})
it('shows the still after failed autoplay or decoding, allowing an explicit retry', async () => {
  const { loop, video, blocked, visibility } = harness()
  video.play.mockRejectedValueOnce(new Error('blocked'))
  loop.request(true)
  await Promise.resolve()
  expect(blocked).toHaveBeenCalledTimes(1)
  expect(video.src).toBe('')
  visibility(true)
  visibility(false)
  expect(video.play).toHaveBeenCalledTimes(1)
  loop.request(true)
  video.dispatchEvent(new Event('playing'))
  expect(video.classList.has('started')).toBe(true)
  video.dispatchEvent(new Event('error'))
  expect(video.classList.has('started')).toBe(false)
  expect(video.src).toBe('')
  expect(blocked).toHaveBeenCalledTimes(2)
  loop.dispose()
})
it('discards a late media error from a paused or outgoing scene without stopping its replacement', () => {
  const { loop, video, blocked } = harness()
  loop.request(true)
  loop.request(false)
  video.dispatchEvent(new Event('error'))
  expect(blocked).not.toHaveBeenCalled()
  expect(video.src).toBe('')
  loop.request(true)
  expect(video.paused).toBe(false)
  loop.dispose()
})
it('ignores a stale playback rejection after a pause, resume, or disposal', async () => {
  const { loop, video, blocked } = harness()
  let reject!: () => void
  video.play.mockImplementationOnce(
    () =>
      new Promise<void>((_, no) => {
        reject = () => no(new Error('stale'))
      }),
  )
  loop.request(true)
  loop.request(false)
  loop.request(true)
  reject()
  await Promise.resolve()
  expect(video.src).toBe('wave.mp4')
  expect(blocked).not.toHaveBeenCalled()
  video.play.mockRejectedValueOnce(new Error('disposed'))
  loop.request(true)
  loop.dispose()
  video.dispatchEvent(new Event('error'))
  await Promise.resolve()
  expect(blocked).not.toHaveBeenCalled()
})
