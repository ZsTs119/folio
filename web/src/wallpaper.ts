import { tr } from './i18n/locale'
import { recall, scene, wall, type Scene, type User } from './model'

export const scenes: Record<Scene, string> = { get morning() { return tr('清晨') }, get day() { return tr('白天') }, get evening() { return tr('傍晚') }, get night() { return tr('夜晚') } }
export const sceneKeys = Object.keys(scenes) as Scene[]
export type WallpaperMode = 'static' | 'reduced' | 'save' | 'lite' | 'hd'

// The build fingerprints individual files. Looking up a URL doesn't fetch any video.
const coast = import.meta.glob<string>('./coast/*.{webp,mp4}', {
  eager: true,
  query: '?url',
  import: 'default',
})
export function landscape(slot: Scene, mode: WallpaperMode) {
  const name = './coast/' + slot
  const still = mode === 'static' || mode === 'reduced'
  return {
    poster: mode === 'static' ? wall(slot) : coast[name + '.webp'],
    movie: still ? undefined : coast[name + (mode === 'hd' ? '' : '-lite') + '.mp4'],
  }
}
export function wallpaperScene(value: string, now: Date) {
  return sceneKeys.find((s) => s === value) ?? scene(now)
}
export function livePreference(user: User | null) {
  return user ? user.preferences.liveWallpaper !== false : recall<boolean>('liveWallpaper', true) !== false
}
export type Connection = EventTarget & { saveData?: boolean; effectiveType?: string }
export function wallpaperMode(
  live: boolean,
  reduced: boolean,
  narrow: boolean,
  connection?: Pick<Connection, 'saveData' | 'effectiveType'>,
): WallpaperMode {
  if (reduced) return 'reduced'
  if (!live) return 'static'
  const speed = connection?.effectiveType
  if (connection?.saveData || speed === '2g' || speed === 'slow-2g') return 'save'
  return narrow || speed === '3g' ? 'lite' : 'hd'
}

// Bind one element to one source. A late rejection from an earlier play attempt
// must not stop a new attempt, nor revive a hidden or unmounted lock screen.
export function bindLoop(video: HTMLVideoElement, url: string, blocked: () => void, page = document) {
  let wanted = false
  let generation = 0
  function pause() {
    generation++
    video.pause()
  }
  function release() {
    pause()
    video.classList.remove('started')
    if (video.hasAttribute('src')) {
      video.removeAttribute('src')
      video.load()
    }
  }
  function fail() {
    if (!video.hasAttribute('src')) return
    const report = wanted
    wanted = false
    release()
    if (report) blocked()
  }
  function reveal() {
    if (wanted && !page.hidden && !video.paused) video.classList.add('started')
  }
  function sync() {
    if (!wanted || page.hidden) {
      pause()
      return
    }
    const id = ++generation
    video.muted = true
    if (!video.hasAttribute('src')) video.src = url
    video.play().catch(() => {
      if (id === generation) fail()
    })
  }
  page.addEventListener('visibilitychange', sync)
  video.addEventListener('playing', reveal)
  video.addEventListener('error', fail)
  return {
    request(play: boolean) {
      wanted = play
      sync()
    },
    dispose() {
      wanted = false
      page.removeEventListener('visibilitychange', sync)
      video.removeEventListener('playing', reveal)
      video.removeEventListener('error', fail)
      release()
    },
  }
}
