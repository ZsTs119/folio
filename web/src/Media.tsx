import { useEffect, useRef, useState, type RefObject } from 'react'
import { Volume2, VolumeX, Pause, Play, RotateCcw, RotateCw, Music2 } from 'lucide-react'
import { Icon } from './ui'
import { clock, url, api, run, type Asset } from './model'
export default function Media({
  file: a,
  target,
  start,
}: {
  start: number | null
  file: Asset
  target: RefObject<HTMLMediaElement | null>
}) {
  const video = a.kind === 'video'
  const [playing, toggle] = useState(false),
    [muted, mute] = useState(false),
    [time, seek] = useState(0),
    [speed, rate] = useState(1),
    [failed, fail] = useState(false)
  const wave = useRef<HTMLDivElement>(null)
  const length = a.duration / 1000
  // A cached proxy can finish loading while the lazy player is being
  // mounted. Inspect readyState as well as listening for future metadata.
  useEffect(() => {
    const media = target.current
    if (!media || start === null) return
    const position = () => {
      if (!Number.isFinite(media.duration) || media.duration <= 0) return
      const next = Math.min(Math.max(0, media.duration - 0.001), start)
      media.currentTime = next
      seek(next)
      void media.play().catch(() => {
        /* A deep link may need a play gesture. */
      })
    }
    if (media.readyState >= 1) position()
    else media.addEventListener('loadedmetadata', position, { once: true })
    return () => media.removeEventListener('loadedmetadata', position)
  }, [a.id, start, target])
  const events = {
    src: url(a.id, 'preview'),
    preload: 'metadata',
    onTimeUpdate: () => seek(target.current?.currentTime || 0),
    onPlay: () => toggle(true),
    onPause: () => toggle(false),
    onError: () => fail(true),
    ref: (v: HTMLMediaElement | null) => {
      target.current = v
    },
  }
  useEffect(() => {
    if (video || !target.current || !wave.current || !a.variants.includes('peaks')) return
    let clean: (() => void) | undefined,
      active = true
    async function init() {
      const peaks = await api<number[]>('/assets/' + a.id + '/view/peaks')
      const { default: WaveSurfer } = await import('wavesurfer.js')
      if (!active || !wave.current || !target.current) return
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
    run(init())
    return () => {
      active = false
      clean?.()
    }
  }, [a.id])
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
      aria-label="进度"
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
  if (failed) return <div className="center-state">此媒体无法播放</div>
  return (
    <div className={video ? 'movie' : 'sound'}>
      {video ? (
        <video
          {...events}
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
            {a.details.channels === 2 ? ' · 立体声' : ''}
          </small>
          <div className="waveform">
            {a.variants.includes('peaks') ? <div ref={wave} /> : slide}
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
          <Icon title="后退 10 秒" onClick={() => jump(-10)}>
            <RotateCcw />
          </Icon>
        )}
        <Icon title={playing ? '暂停' : '播放'} onClick={play}>
          {playing ? <Pause fill="white" /> : <Play fill="white" />}
        </Icon>
        {video ? (
          <>
            <span>{clock(time)}</span>
            {slide}
            <span>{clock(length)}</span>
          </>
        ) : (
          <Icon title="前进 10 秒" onClick={() => jump(10)}>
            <RotateCw />
          </Icon>
        )}
        <i />
        <Icon
          title="静音"
          onClick={() => {
            if (target.current) target.current.muted = !muted
            mute(!muted)
          }}
        >
          {muted ? <VolumeX /> : <Volume2 />}
        </Icon>
        <button
          title="播放速度"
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
