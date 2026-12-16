import { tr } from './i18n/locale'
import { useLayoutEffect, useRef, useState } from 'react'
import type { Virtualizer } from '@tanstack/react-virtual'
import type { useLib } from './Workspace'
import { notify } from './model'
import { nearbyPages, type Cursor, type Move } from './pageBook'

type Grid = { columns: number; rowHeight: number; width: number; height: number; folders: number }

// Scroll is expressed in logical rows. Eviction never shrinks the scrollbar.
// Cursors keep the item and its inset separately from the CSS pixel offset.
export function useGridWindow(
  s: ReturnType<typeof useLib>,
  virtual: Virtualizer<HTMLDivElement, Element>,
  grid: Grid,
) {
  const { assets, container, query, total } = s
  const { columns, rowHeight, width, height, folders } = grid
  const entry = useRef(true)
  const layout = useRef<Grid | undefined>(undefined)
  const landing = useRef('')
  const moved = useRef<Move | undefined>(undefined)
  const wanted = useRef('')
  const focus = useRef('')
  const lastFocused = useRef('')
  const onFocus = (target: EventTarget) => {
    lastFocused.current =
      target instanceof HTMLElement ? target.closest<HTMLElement>('[data-asset]')?.dataset.asset || '' : ''
  }
  const visible = virtual.getVirtualItems()
  const first = visible[0]?.index ?? 0,
    last = visible.at(-1)?.index ?? 0
  const top = virtual.scrollOffset || 0
  const forward = virtual.scrollDirection !== 'backward'
  const ready = !!(width && height && rowHeight && assets.data && !s.catalog.isPending)
  const release = () => {
    landing.current = ''
    lastFocused.current = ''
    focus.current = ''
    if (s.returning) s.restoreFocus('')
  }
  const velocity = useRef({ y: 0, at: 0 })
  const settling = useRef<number | undefined>(undefined)
  const [rushing, setRushing] = useState(false)
  // A breakpoint or a sidebar transition moves the viewport in large
  // steps. Those jumps are not a fling: changing back from placeholder
  // keys after focus has been restored would unmount the focused row.
  useLayoutEffect(() => {
    velocity.current = { y: 0, at: 0 }
    settling.current = undefined
    setRushing(false)
    return () => clearTimeout(settling.current)
  }, [query, s.filter, s.viewID, columns, rowHeight, width, height, folders])
  const demand = useRef({ y: 0, at: 0 })
  function onScroll() {
    const now = performance.now(),
      y = container.current?.scrollTop || 0
    const sample = velocity.current
    const distance = Math.abs(y - sample.y)
    const elapsed = Math.max(1, now - sample.at)
    if (sample.at && distance > Math.max(60, 5 * elapsed)) s.session.media.pool.fling()
    // A card crossing the entire viewport in under 55 ms cannot stay
    // visible for a decode. Keep warm tiles, labels and exact key handling.
    if (
      sample.at &&
      !s.prefs.list &&
      !s.viewID &&
      distance > Math.max(110, 12 * elapsed, (height * elapsed) / 55)
    ) {
      if (settling.current === undefined) setRushing(true)
      clearTimeout(settling.current)
      settling.current = window.setTimeout(() => {
        settling.current = undefined
        setRushing(false)
      }, 75)
    }
    velocity.current = { y, at: now }
    remember()
  }
  function remember() {
    const canvas = container.current
    if (!canvas || !ready || entry.current) return
    const scroll = canvas.scrollTop
    const row = Math.max(0, Math.floor((scroll - 8) / rowHeight))
    const index = Math.min(Math.max(0, total - 1), Math.max(0, row * columns - folders))
    const item = assets.at(index)
    assets.position({
      id: item?.id || '',
      index,
      top: scroll,
      columns,
      height: rowHeight,
      inset: Math.floor((index + folders) / columns) * rowHeight + 8 - scroll,
    })
  }
  function jump(index: number, inset: number, center = false) {
    const canvas = container.current
    if (!canvas || index < 0) return
    const row = Math.floor((index + folders) / columns)
    const next = center ? row * rowHeight + 8 - (height - rowHeight) / 2 : row * rowHeight + 8 - inset
    velocity.current = { y: 0, at: 0 }
    canvas.scrollTop = Math.max(0, next)
  }
  function restore(cursor: Cursor) {
    const canvas = container.current
    if (!canvas) return
    const index = assets.index(cursor.id)
    if (!cursor.top) canvas.scrollTop = 0
    else if (index >= 0) jump(index, cursor.inset)
    else canvas.scrollTop = cursor.top
  }
  useLayoutEffect(() => {
    entry.current = true
    moved.current = undefined
    wanted.current = ''
    release()
  }, [query, s.filter])
  useLayoutEffect(() => {
    if (s.ids.length !== 1 || s.ids[0] !== landing.current) landing.current = ''
  }, [s.ids])
  useLayoutEffect(() => {
    if (!ready || !container.current) return
    const canvas = container.current
    const old = layout.current
    const changed = old && (old.columns !== columns || old.rowHeight !== rowHeight || old.folders !== folders)
    // A breakpoint can unmount the focused slot, including when only the
    // viewport height (and hence the number of virtual slots) changes.
    const resizing = old && (changed || old.width !== width || old.height !== height)
    const active = document.activeElement
    const recover =
      resizing &&
      !s.viewID &&
      !entry.current &&
      lastFocused.current &&
      (active === document.body || canvas.contains(active))
        ? lastFocused.current
        : ''
    const cursor = assets.cursor()
    const move = assets.data?.move
    const newlyMoved = move && move !== moved.current
    const requested = s.anchor || s.returning
    const target = requested || recover || landing.current
    const index = assets.index(target)
    if (requested && index < 0) {
      if (move && move.index < 0 && move.anchor === requested) {
        s.scrollAnchor('')
        s.restoreFocus('')
        s.setIDs(s.ids.filter((id) => id !== requested))
        const page = assets.data?.pages[0]
        const next =
          page && Math.min(page.offset + page.items.length - 1, Math.max(page.offset, cursor?.index ?? 0))
        if (next !== undefined && next >= 0) {
          jump(next, 0, true)
          focus.current = assets.at(next)?.id || ''
        }
        notify(tr('原素材已不在这里，已返回当前位置'))
        wanted.current = ''
      } else if (assets.ready && wanted.current !== requested) {
        wanted.current = requested
        void assets.locate(requested)
      }
    } else if (target && index >= 0 && (requested || changed || recover)) {
      const row = Math.floor((index + folders) / columns)
      const start = row * rowHeight + 8
      if (
        s.anchor ||
        changed ||
        start + rowHeight - 40 <= canvas.scrollTop ||
        start >= canvas.scrollTop + height
      )
        jump(index, 0, true)
      if (s.anchor) {
        landing.current = s.anchor
        s.scrollAnchor('')
      }
      if (s.returning || recover) focus.current = s.returning || recover
      wanted.current = ''
    } else if (entry.current) {
      if (s.resume) restore(s.resume)
      else if (newlyMoved && move.index >= 0) jump(move.index, move.inset)
      else canvas.scrollTop = 0
    } else if (newlyMoved && move.index >= 0) {
      jump(move.index, move.inset, move.focus)
      if (move.focus) focus.current = move.anchor
    } else if (changed && cursor) {
      restore(cursor)
    }
    layout.current = grid
    moved.current = move
    entry.current = false
    remember()
    if (focus.current && !s.viewID) {
      const item = canvas.querySelector<HTMLElement>('[data-asset="' + CSS.escape(focus.current) + '"]')
      if (item) {
        item.focus({ preventScroll: true })
        focus.current = ''
        if (s.returning) s.restoreFocus('')
      }
    }
  }, [
    ready,
    assets.ready,
    s.filter,
    query,
    s.anchor,
    s.returning,
    s.viewID,
    assets.data,
    columns,
    rowHeight,
    width,
    height,
    folders,
    first,
    last,
  ])
  useLayoutEffect(() => {
    if (!ready || s.viewID || !total) return
    const start = first * columns - folders,
      end = (last + 1) * columns - folders - 1
    const center = Math.max(0, Math.floor((top + height / 2) / rowHeight) * columns - folders)
    const t = performance.now(),
      lastDemand = demand.current
    const fast =
      virtual.isScrolling &&
      lastDemand.at > 0 &&
      Math.abs(top - lastDemand.y) > Math.max(60, (t - lastDemand.at) * 12)
    demand.current = { y: top, at: t }
    assets.ensure(nearbyPages(start, end, total, forward), center, fast)
  }, [
    ready,
    assets.ready,
    assets.data,
    assets.failed,
    s.viewID,
    first,
    last,
    columns,
    folders,
    total,
    forward,
  ])
  return { visible, top, forward, rushing, onScroll, release, onFocus }
}
