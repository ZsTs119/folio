import { useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import type { useLib } from './Workspace'

type Layout = {
  columns: number
  gap: number
  tileWidth: number
  rowHeight: number
  folders: number
  total: number
  list: boolean
}
type Box = { x: number; y: number; w: number; h: number }
export type Sweep = { start: number; end: number; includes: (index: number) => boolean; size: number }

export function sweptItems(b: Box, grid: Layout): Sweep {
  const { columns, gap, tileWidth, rowHeight, folders, total, list } = grid
  const startRow = Math.max(0, Math.floor((b.y - 8 + (list ? 0 : 42)) / rowHeight))
  const endRow = Math.ceil((b.y + b.h - 8) / rowHeight) - 1
  const start = Math.max(0, startRow * columns - folders)
  const end = Math.min(total - 1, (endRow + 1) * columns - folders - 1)
  const slots = new Set<number>()
  let size = 0
  for (let col = 0; col < columns; col++) {
    const left = col * (tileWidth + gap)
    if (left >= b.x + b.w || left + tileWidth <= b.x) continue
    slots.add(col)
    const first = start + ((col - ((start + folders) % columns) + columns) % columns)
    if (first <= end) size += Math.floor((end - first) / columns) + 1
  }
  return { start, end, size, includes: (i) => i >= start && i <= end && slots.has((i + folders) % columns) }
}

type Drag = { box: Box; range: Sweep; append: boolean }

// During the gesture the saved selection stays untouched. Only commit on
// release. Selection across evicted rows uses one bounded range request.
export function useMarquee(s: ReturnType<typeof useLib>, layout: Layout) {
  const [drag, draw] = useState<Drag>()
  const current = useRef<AbortController | undefined>(undefined)
  const latest = useRef(s)
  latest.current = s
  useLayoutEffect(() => {
    draw(undefined)
    return () => current.current?.abort()
  }, [
    s.query,
    s.filter,
    s.assets.data?.move,
    layout.columns,
    layout.rowHeight,
    layout.folders,
    s.viewID,
    s.dialog,
  ])
  function start(e: ReactPointerEvent<HTMLDivElement>) {
    const area = e.currentTarget
    if (
      !e.isPrimary ||
      e.button !== 0 ||
      e.pointerType !== 'mouse' ||
      !area.contains(e.target as Node) ||
      (e.target as Element).closest('.file,button,input,video,[role=menu]')
    )
      return
    const rect = area.getBoundingClientRect()
    if (e.clientX >= rect.left + area.clientWidth) return
    s.scrub.end()
    current.current?.abort()
    const ctrl = (current.current = new AbortController())
    const { signal } = ctrl
    const pointer = e.pointerId
    const append = e.ctrlKey || e.metaKey
    const initialX = e.clientX,
      initialY = e.clientY
    const x0 = e.clientX - rect.left - 10,
      y0 = e.clientY - rect.top + area.scrollTop
    let x = e.clientX,
      y = e.clientY,
      frame = 0,
      range: Sweep | undefined
    function update() {
      frame = 0
      if (signal.aborted) return
      const maxY = Math.ceil((layout.total + layout.folders) / layout.columns) * layout.rowHeight + 8
      const dx = Math.min(area.clientWidth - 20, Math.max(0, x - rect.left - 10))
      const dy = Math.min(maxY, Math.max(0, y - rect.top + area.scrollTop))
      const box = { x: Math.min(x0, dx), y: Math.min(y0, dy), w: Math.abs(dx - x0), h: Math.abs(dy - y0) }
      range = sweptItems(box, layout)
      draw({ box, range, append })
      const edge = Math.min(54, area.clientHeight * 0.15)
      const distance =
        y < rect.top + edge ? y - rect.top - edge : y > rect.bottom - edge ? y - rect.bottom + edge : 0
      if (distance) {
        const previous = area.scrollTop
        area.scrollTop += Math.sign(distance) * Math.min(26, Math.ceil(Math.abs(distance) * 0.6))
        if (previous !== area.scrollTop) frame = requestAnimationFrame(update)
      }
    }
    function cancel() {
      ctrl.abort()
      draw(undefined)
    }
    function release(ev: PointerEvent) {
      if (ev.pointerId !== pointer) return
      if (frame) {
        cancelAnimationFrame(frame)
        update()
      }
      cancel()
      const live = latest.current
      if (!range?.size) {
        if (!append) live.setIDs([])
        return
      }
      const { start, end, includes, size } = range
      const ids: string[] = []
      for (const page of live.assets.data?.pages || []) {
        page.items.forEach((item, i) => {
          if (includes(page.offset + i)) ids.push(item.id)
        })
      }
      if (ids.length === size) live.setIDs(append ? [...live.ids, ...ids] : ids)
      else void live.selection.freeze(start, end, { includes, append })
    }
    area.setPointerCapture(pointer)
    const options = { signal, capture: true }
    signal.addEventListener(
      'abort',
      () => {
        cancelAnimationFrame(frame)
        if (area.hasPointerCapture(pointer)) area.releasePointerCapture(pointer)
        if (current.current === ctrl) current.current = undefined
      },
      { once: true },
    )
    window.addEventListener(
      'pointermove',
      (ev) => {
        if (ev.pointerId !== pointer) return
        x = ev.clientX
        y = ev.clientY
        if (!range && Math.hypot(x - initialX, y - initialY) < 5) return
        if (!frame) frame = requestAnimationFrame(update)
      },
      options,
    )
    window.addEventListener('pointerup', release, options)
    window.addEventListener('pointercancel', cancel, options)
    area.addEventListener('lostpointercapture', cancel, { signal })
    window.addEventListener('blur', cancel, { signal })
    window.addEventListener(
      'keydown',
      (ev) => {
        if (ev.key !== 'Escape') return
        ev.preventDefault()
        ev.stopImmediatePropagation()
        cancel()
      },
      options,
    )
  }
  return { drag, start }
}
