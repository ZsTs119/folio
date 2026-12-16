import { url } from './model'

export function releaseMedia(media: HTMLMediaElement) {
  media.pause()
  media.removeAttribute('src')
  media.removeAttribute('poster')
  media.load()
}

export function timeAt(x: number, left: number, width: number, duration: number) {
  if (!(width > 0 && duration > 0 && Number.isFinite(duration))) return null
  return Math.min(Math.max(0, duration - 0.04), Math.max(0, ((x - left) * duration) / width))
}

export type Presented = { at: number; duration: number }
type Hover = {
  id: string
  layer: HTMLElement
  x: number
  origin: number
  duration: number
  controller: AbortController
  timer?: number
  frame?: number
  seekFrame?: number
  media?: HTMLVideoElement
  intent?: number
  issued?: number
  painted?: number
  shown?: number
  draw: (value?: Presented) => void
  used: () => void
}

// One owner per workspace. Pointer position is a request, never evidence of
// the frame that was actually shown.
export class Scrubber {
  private hover?: Hover
  move(id: string, layer: HTMLElement, x: number, duration: number, draw: Hover['draw'], used: () => void) {
    if (!duration || !Number.isFinite(duration)) return
    if (!this.hover || this.hover.layer !== layer || this.hover.id !== id) {
      this.end()
      const h: Hover = { id, layer, x, origin: x, duration, controller: new AbortController(), draw, used }
      this.hover = h
      h.timer = window.setTimeout(() => this.start(h), 450)
      return
    }
    const h = this.hover
    h.x = x
    if (!h.media || (h.intent === undefined && Math.abs(x - h.origin) < 8)) return
    const rect = layer.getBoundingClientRect()
    const time = timeAt(x, rect.left, rect.width, h.duration)
    if (time === null) return
    if (h.intent === undefined) {
      h.media.pause()
      h.used()
    }
    h.intent = time
    this.seek(h)
  }
  private start(h: Hover) {
    if (this.hover !== h) return
    if (
      !h.layer.isConnected ||
      document.hidden ||
      document.body.classList.contains('moving-items') ||
      document.querySelector('[role=dialog],[role=menu]')
    ) {
      this.end()
      return
    }
    h.origin = h.x
    const video = document.createElement('video')
    h.media = video
    video.muted = true
    video.playsInline = true
    video.preload = 'metadata'
    video.setAttribute('aria-hidden', 'true')
    const { signal } = h.controller
    // A paused seek can present its one frame before the seeked event.
    // Join the two signals in either order. Never synthesize a time from x.
    const present = () => {
      if (
        this.hover !== h ||
        !h.layer.isConnected ||
        video.readyState < 2 ||
        video.seeking ||
        h.painted === undefined
      )
        return
      video.classList.add('drawn')
      if (h.issued === undefined || h.shown === h.painted) return
      h.shown = h.painted
      h.draw({ at: h.shown, duration: h.duration })
    }
    const frame = (seconds: number) => {
      if (!Number.isFinite(seconds)) return
      h.painted = Math.min(h.duration, Math.max(0, seconds))
      present()
    }
    if (typeof video.requestVideoFrameCallback === 'function') {
      const painted: VideoFrameRequestCallback = (_, details) => {
        if (this.hover !== h) return
        frame(details.mediaTime)
        h.frame = video.requestVideoFrameCallback(painted)
      }
      h.frame = video.requestVideoFrameCallback(painted)
    } else {
      const paint = () => {
        if (!video.seeking) frame(video.currentTime)
      }
      video.addEventListener('loadeddata', paint, { signal })
      video.addEventListener('seeked', paint, { signal })
    }
    video.addEventListener(
      'loadedmetadata',
      () => {
        if (Number.isFinite(video.duration) && video.duration > 0) h.duration = video.duration
        this.seek(h)
      },
      { signal },
    )
    video.addEventListener('loadeddata', present, { signal })
    video.addEventListener(
      'seeked',
      () => {
        present()
        this.seek(h)
      },
      { signal },
    )
    video.addEventListener('error', () => this.end(h.id), { signal })
    h.layer.append(video)
    video.src = url(h.id, 'preview')
    if (
      document.documentElement.dataset.reduce !== '1' &&
      !matchMedia('(prefers-reduced-motion: reduce)').matches
    )
      void video.play().catch(() => {})
  }
  private seek(h: Hover) {
    if (h.intent === undefined || h.seekFrame !== undefined) return
    h.seekFrame = requestAnimationFrame(() => {
      h.seekFrame = undefined
      const v = h.media
      if (this.hover !== h || !v || v.seeking || v.readyState < 1 || h.intent === undefined) return
      const next = Math.min(Math.max(0, h.duration - 0.04), h.intent)
      if (h.issued === undefined || Math.abs(next - h.issued) > 0.015) {
        h.painted = undefined
        h.issued = next
        try {
          v.currentTime = next
        } catch {
          this.end(h.id)
        }
      }
    })
  }
  take(id: string) {
    const time = this.hover?.id === id ? this.hover.shown : undefined
    this.end()
    return time ?? null
  }
  end(id?: string) {
    const h = this.hover
    if (!h || (id && id !== h.id)) return
    this.hover = undefined
    clearTimeout(h.timer)
    h.controller.abort()
    if (h.seekFrame !== undefined) cancelAnimationFrame(h.seekFrame)
    if (h.media) {
      if (h.frame !== undefined) h.media.cancelVideoFrameCallback(h.frame)
      releaseMedia(h.media)
      h.media.remove()
    }
    if (h.shown !== undefined) h.draw()
  }
}
