import { tr } from './i18n/locale'
import { useContext, useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { Volume2, VolumeX, Pause, Play, RotateCcw, RotateCw, Music2, LoaderCircle } from 'lucide-react'
import { Icon } from './ui'
import { clock, url, api, run, notify, type Asset } from './model'
import { MediaContext } from './PooledImage'
import { releaseMedia } from './scrub'
export default function Media({
  file: a,
  target,
  start,
  pausedStart,
}: {
  pausedStart: boolean
  start: number | null
  file: Asset
  target: RefObject<HTMLMediaElement | null>
}) {
  const pool = useContext(MediaContext)?.pool
  const video = a.kind === 'video'
  const [playing, toggle] = useState(false),
    [muted, mute] = useState(false),
    [time, seek] = useState(0),
    [speed, rate] = useState(1),
    [failed, fail] = useState(false)
  const wave = useRef<HTMLDivElement>(null)
  const length = a.duration / 1000
  const [opening, waitForSeek] = useState(start !== null && video)
  const [slow, setSlow] = useState(false)
  const [waveError, failWave] = useState(false)
  const [attempt, retry] = useState(0)
  const assign = useCallback(
    (v: HTMLMediaElement | null) => {
      target.current = v
    },
    [target],
  )

  useLayoutEffect(() => {
    const element = target.current
    if (!element || failed) return
    const owner = new AbortController()
    const { signal } = owner
    // Install native observers before requesting bytes. A cached failure
    // can otherwise fire while the lazy stage is not yet committed.
    const timeout = window.setTimeout(() => {
      if (!signal.aborted && element.readyState < 1) setSlow(true)
    }, 8000)
    element.addEventListener('error', () => fail(true), { once: true, signal })
    element.addEventListener(
      'loadedmetadata',
      () => {
        clearTimeout(timeout)
        setSlow(false)
      },
      { once: true, signal },
    )
    element.addEventListener('loadeddata', () => pool?.recovered(a.id), { once: true, signal })
    const pause = () => {
      if (document.hidden) element.pause()
    }
    document.addEventListener('visibilitychange', pause, { signal })
    const positioned = () => {
      if (signal.aborted || element.seeking || element.readyState < 2) return
      seek(element.currentTime)
      waitForSeek(false)
    }
    function position() {
      if (signal.aborted || start === null || !element) return
      const duration = element.duration
      if (!Number.isFinite(duration) || duration <= 0) {
        waitForSeek(false)
        notify(tr('无法定位到该时间，已从开头打开'))
        return
      }
      try {
        const next = Math.min(Math.max(0, duration - 0.001), Math.max(0, start))
        element.pause()
        element.currentTime = next
        seek(next)
        if (!pausedStart && !document.hidden) void element.play().catch(() => {})
        positioned()
      } catch {
        waitForSeek(false)
        notify(tr('无法定位到该时间，已从开头打开'))
      }
    }
    if (start !== null) {
      waitForSeek(video)
      element.addEventListener('seeked', positioned, { signal })
      element.addEventListener('loadeddata', positioned, { signal })
      element.addEventListener('loadedmetadata', position, { once: true, signal })
    }
    element.defaultPlaybackRate = speed
    element.src = url(a.id, 'preview')
    return () => {
      clearTimeout(timeout)
      owner.abort()
      releaseMedia(element)
    }
  }, [a.id, target, attempt, failed, pool])
  const events = {
    muted,
    preload: start !== null ? 'auto' : 'metadata',
    onTimeUpdate: () => seek(target.current?.currentTime || 0),
    onPlay: () => toggle(true),
    onPause: () => toggle(false),
    ref: assign,
  }
  useEffect(() => {
    if (video || !target.current || !wave.current || failed || waveError || !a.variants.includes('peaks'))
      return
    const owner = new AbortController()
    const { signal } = owner
    const current = target.current
    let clean: (() => void) | undefined
    async function init() {
      const peaks = await api<number[]>('/assets/' + a.id + '/view/peaks', 'GET', undefined, signal)
      signal.throwIfAborted()
      const { default: WaveSurfer } = await import('wavesurfer.js')
      if (signal.aborted || !wave.current || target.current !== current) return
      const ws = WaveSurfer.create({
        container: wave.current,
        media: target.current,
        peaks: [peaks],
        duration: length,
        height: 96,
        waveColor: '#717986',
        progressColor: '#8ac6fc',
        cursorColor: '#feffff',
        cursorWidth: 2,
        barWidth: 2,
        barGap: 2,
        barRadius: 2,
        normalize: true,
      })
      clean = () => ws.destroy()
    }
    void init().catch(() => {
      if (!signal.aborted) failWave(true)
    })
    return () => {
      owner.abort()
      clean?.()
    }
  }, [a.id, attempt, failed, waveError])
  const play = () => {
    const m = target.current
    if (m) {
      if (m.paused) run(m.play())
      else m.pause()
    }
  }
  const jump = (d: number) => {
    const m = target.current
    if (m) m.currentTime = Math.min(length, Math.max(0, m.currentTime + d))
  }
  const slide = (
    <input
      aria-label={tr('进度')}
      type="range"
      max={length || 1}
      step=".01"
      value={time}
      onChange={(e) => {
        if (target.current) target.current.currentTime = +e.target.value
      }}
      style={{ '--played': (time / (length || 1)) * 100 + '%' } as React.CSSProperties}
    />
  )
  const restart = () => {
    fail(false)
    setSlow(false)
    failWave(false)
    waitForSeek(video && start !== null)
    toggle(false)
    seek(0)
    retry((n) => n + 1)
  }
  if (failed)
    return (
      <div className="center-state" role="status">
        <strong>{tr('未能载入预览')}</strong>
        <button className="pill" onClick={restart}>
          {tr('重新载入')}
        </button>
      </div>
    )
  return (
    <div className={video ? 'movie' : 'sound'}>
      {slow ? (
        <div className="media-wait surface" role="status">
          <button onClick={restart}>{tr('预览仍在载入，重试')}</button>
        </div>
      ) : (
        opening && <LoaderCircle className="media-loading spinner" aria-label={tr('正在定位播放时间')} />
      )}
      {video ? (
        <video
          {...events}
          style={{ opacity: opening ? 0 : 1 }}
          playsInline
          onClick={play}
          poster={a.variants.includes('medium') ? url(a.id, 'medium') : undefined}
        />
      ) : (
        <>
          <audio {...events} />
          {a.variants.includes('thumb') ? (
            <img alt="" className="album" src={url(a.id, 'medium')} />
          ) : (
            <Music2 size={82} strokeWidth={1.1} />
          )}
          <h2>{a.name.replace(/\.[^.]+$/, '')}</h2>
          <small>
            {a.details.codec?.toUpperCase()}{' '}
            {a.details.rate && ' · ' + Number(a.details.rate) / 1000 + ' kHz'}{' '}
            {a.details.channels === 2 ? (' ' + tr('· 立体声')) : ''}
          </small>
          <div className="waveform">
            {a.variants.includes('peaks') && !waveError ? <div ref={wave} /> : slide}
            <div className="row">
              {clock(time)}
              <span className="grow" />
              {clock(length)}
            </div>
          </div>
        </>
      )}
      <div className="preview-controls surface">
        {!video && (
          <Icon title={tr('后退 10 秒')} onClick={() => jump(-10)}>
            <RotateCcw />
          </Icon>
        )}
        <Icon title={playing ? tr('暂停') : tr('播放')} onClick={play}>
          {playing ? <Pause fill="white" /> : <Play fill="white" />}
        </Icon>
        {video ? (
          <>
            <span>{clock(time)}</span>
            {slide}
            <span>{clock(length)}</span>
          </>
        ) : (
          <Icon title={tr('前进 10 秒')} onClick={() => jump(10)}>
            <RotateCw />
          </Icon>
        )}
        <i />
        <Icon
          title={muted ? tr('取消静音') : tr('静音')}
          onClick={() => {
            if (target.current) target.current.muted = !muted
            mute(!muted)
          }}
        >
          {muted ? <VolumeX /> : <Volume2 />}
        </Icon>
        <button
          data-tip={tr('播放速度')}
          aria-label={`${tr('播放速度')} ${speed}${tr('倍')}`}
          onClick={() => {
            const v = speed >= 2 ? 0.5 : speed + 0.25
            if (target.current) target.current.playbackRate = v
            rate(v)
          }}
        >
          {speed}×
        </button>
      </div>
    </div>
  )
}
