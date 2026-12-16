import { tr, language, useLanguage } from './i18n/locale'
import { memo, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Pause, Play, RotateCw } from 'lucide-react'
import { preference, recall, wall, type Scene, type User } from './model'
import {
  bindLoop,
  landscape,
  livePreference,
  wallpaperMode,
  wallpaperScene,
  type Connection,
  type WallpaperMode,
} from './wallpaper'

const systemMotion = matchMedia('(prefers-reduced-motion: reduce)')
const compact = matchMedia('(max-width: 960px)')
const network = (navigator as Navigator & { connection?: Connection }).connection
function subscribe(change: () => void) {
  systemMotion.addEventListener('change', change)
  compact.addEventListener('change', change)
  network?.addEventListener?.('change', change)
  return () => {
    systemMotion.removeEventListener('change', change)
    compact.removeEventListener('change', change)
    network?.removeEventListener?.('change', change)
  }
}
export function useWallpaper(user: User | null) {
  // Keep the outgoing lock screen on its original scene while the next account's
  // preferences are saved. Never read device storage on every password keystroke.
  const { live, reduced, choice } = useMemo(
    () => ({
      live: livePreference(user),
      reduced: user ? !!user.preferences.reduce : recall('reduce', false),
      choice: preference(user, 'wallpaper'),
    }),
    [user],
  )
  const mode = useSyncExternalStore(subscribe, () =>
    wallpaperMode(live, reduced || systemMotion.matches, compact.matches, network),
  )
  return { mode, live, choice }
}

function Film({ url, play, blocked }: { url: string; play: boolean; blocked: (url: string) => void }) {
  const video = useRef<HTMLVideoElement>(null)
  const controller = useRef<ReturnType<typeof bindLoop> | null>(null)
  useEffect(() => {
    const loop = bindLoop(video.current!, url, () => blocked(url))
    controller.current = loop
    return () => {
      controller.current = null
      loop.dispose()
    }
  }, [url, blocked])
  useEffect(() => controller.current?.request(play), [url, blocked, play])
  return (
    <video
      ref={video}
      className="coast-film"
      muted
      playsInline
      loop
      disablePictureInPicture
      disableRemotePlayback
      preload="none"
      aria-hidden="true"
    />
  )
}

type Stage = 'base' | 'waiting' | 'entering' | 'shown'
function SceneLayer({
  slot,
  mode,
  stage,
  play,
  blocked,
  reveal,
  finish,
}: {
  slot: Scene
  mode: WallpaperMode
  stage: Stage
  play: boolean
  blocked: (url: string) => void
  reveal: (s: Scene) => void
  finish: () => void
}) {
  const { poster, movie } = landscape(slot, mode)
  const [loaded, ready] = useState(false)
  const [fallback, original] = useState(false)
  useEffect(() => {
    if (loaded && stage === 'waiting') reveal(slot)
  }, [loaded, stage, slot, reveal])
  return (
    <div className={'coast-layer ' + stage} onAnimationEnd={stage === 'entering' ? finish : undefined}>
      <img
        draggable={false}
        alt=""
        fetchPriority="high"
        src={fallback ? wall(slot) : poster}
        onLoad={() => ready(true)}
        onError={() => {
          if (fallback || mode === 'static') ready(true)
          else original(true)
        }}
      />
      {loaded && movie && <Film key={mode} url={movie} play={play && stage !== 'base'} blocked={blocked} />}
    </div>
  )
}

// Keep one opaque frame underneath until the requested image is ready and fully
// visible. Rapid changes replace the pending layer instead of stacking players.
function Coast({
  slot,
  mode,
  play,
  blocked,
}: {
  slot: Scene
  mode: WallpaperMode
  play: boolean
  blocked: (url: string) => void
}) {
  const [current, show] = useState(slot)
  const [previous, keep] = useState<Scene>()
  const waiting = current !== slot
  const base = waiting ? current : previous
  const reveal = useCallback(
    (next: Scene) => {
      keep(mode === 'reduced' ? undefined : current)
      show(next)
    },
    [current, mode],
  )
  return (
    <div className="wall" aria-hidden="true">
      {(base ? [base, slot] : [slot]).map((s) => (
        <SceneLayer
          key={s}
          slot={s}
          mode={mode}
          stage={s === base ? 'base' : waiting ? 'waiting' : previous ? 'entering' : 'shown'}
          play={play}
          blocked={blocked}
          reveal={reveal}
          finish={() => keep(undefined)}
        />
      ))}
    </div>
  )
}

type Intent = 'auto' | 'play' | 'pause'
export const LoginWall = memo(function LoginWall({
  choice,
  mode,
  leaving = false,
}: {
  choice: string
  mode: WallpaperMode
  leaving?: boolean
}) {
  useLanguage()
  const [now, tick] = useState(() => new Date())
  const [intent, change] = useState<Intent>('auto')
  const [failed, setFailed] = useState('')
  const slot = wallpaperScene(choice, now)
  const time = now.toTimeString().slice(0, 5)
  const date = now.toLocaleDateString(language(), { weekday: 'long', month: 'long', day: 'numeric' })
  const { movie } = landscape(slot, mode)
  const retry = failed === movie
  const play = !retry && (intent === 'play' || (intent === 'auto' && mode !== 'save'))
  const label = play ? tr('暂停动态壁纸') : retry ? tr('重试播放壁纸') : tr('播放动态壁纸')
  useEffect(() => {
    let timer: number
    function update() {
      window.clearTimeout(timer)
      if (document.hidden) return
      const date = new Date()
      tick(date)
      timer = window.setTimeout(update, 60000 - (date.getTime() % 60000))
    }
    update()
    document.addEventListener('visibilitychange', update)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', update)
    }
  }, [])
  return (
    <>
      <Coast slot={slot} mode={mode} play={play && !leaving} blocked={setFailed} />
      <div className="wall-clock">
        <span>{date}</span>
        <time dateTime={time}>{time}</time>
      </div>
      {movie && (
        <button
          type="button"
          data-tip={label}
          aria-label={label}
          className="wall-toggle"
          onClick={() => {
            setFailed('')
            change(play ? 'pause' : mode === 'save' ? 'play' : 'auto')
          }}
        >
          {play ? <Pause fill="currentColor" /> : retry ? <RotateCw /> : <Play fill="currentColor" />}
        </button>
      )}
    </>
  )
})
