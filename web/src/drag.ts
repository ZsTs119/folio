import type { PointerEvent as ReactPointerEvent } from 'react'
import { ext, run, type Asset, type Folder } from './model'
import type { useLib } from './Workspace'

type Library = ReturnType<typeof useLib>
type Payload = { folder: Folder } | { assets: Asset[] }

// Native drag events are used only for files coming from the OS. For library items,
// track the pointer ourselves so that the target, count and cancellation stay in sync.
export function startMove(e: ReactPointerEvent<HTMLElement>, s: Library, payload: Payload) {
  if (!e.isPrimary || e.button !== 0 || e.pointerType === 'touch' || s.mobile || s.trash) return
  if ((e.target as HTMLElement).closest('input,textarea,.disclosure')) return
  const { currentTarget: source, clientX: x, clientY: y, pointerId } = e
  const group = 'folder' in payload ? payload.folder : null
  const items = 'assets' in payload ? payload.assets : []
  let active = false
  let target: string | null = null
  let timer = 0
  let ghost: HTMLDivElement | undefined
  const ctrl = new AbortController()
  const options = { signal: ctrl.signal, capture: true }
  function locate(ev: PointerEvent) {
    const hit = document.elementFromPoint(ev.clientX, ev.clientY)
    const nav = hit?.closest('.nav-main')
    if (nav) {
      const rect = nav.getBoundingClientRect()
      if (ev.clientY - rect.top < 26) nav.scrollTop -= 14
      if (rect.bottom - ev.clientY < 26) nav.scrollTop += 14
    }
    const dest = hit?.closest<HTMLElement>('[data-move-target]')
    const id = dest?.dataset.moveTarget ?? null
    if (id === target) return
    window.clearTimeout(timer)
    target = id
    s.setDrop(id)
    if (id && s.tree.folders.some((f) => f.parent === id) && !s.openNodes.includes(id)) {
      timer = window.setTimeout(() => s.expand(id, true), 550)
    }
  }
  function move(ev: PointerEvent) {
    if (ev.pointerId !== pointerId) return
    if (!active) {
      if (Math.hypot(ev.clientX - x, ev.clientY - y) < 6) return
      active = true
      if (source.isConnected) source.setPointerCapture(pointerId)
      if (items.length) s.setIDs(items.map((f) => f.id))
      ghost = document.createElement('div')
      ghost.className = 'drag-ghost'
      const thumb = source.querySelector('img')
      if (thumb) {
        const image = thumb.cloneNode(true) as HTMLImageElement
        image.loading = 'eager'
        ghost.append(image)
      } else ghost.textContent = group?.name || ext(items[0].name)
      if (items.length > 1) {
        const badge = document.createElement('span')
        badge.textContent = String(items.length)
        ghost.append(badge)
      }
      document.body.append(ghost)
      document.body.classList.add('moving-items')
    }
    if (ghost) {
      ghost.style.left = ev.clientX + 15 + 'px'
      ghost.style.top = ev.clientY - 36 + 'px'
    }
    locate(ev)
  }
  function cleanup() {
    ctrl.abort()
    window.clearTimeout(timer)
    if (source.hasPointerCapture(pointerId)) source.releasePointerCapture(pointerId)
    if (!active) return
    ghost?.remove()
    document.body.classList.remove('moving-items')
    s.setDrop(null)
    // A captured pointer can still produce a click on the starting item.
    const stopClick = (event: MouseEvent) => {
      event.preventDefault()
      event.stopImmediatePropagation()
    }
    document.addEventListener('click', stopClick, { capture: true, once: true })
    window.setTimeout(() => document.removeEventListener('click', stopClick, true), 0)
  }
  function finish(ev: PointerEvent) {
    if (ev.pointerId !== pointerId) return
    if (active) locate(ev)
    cleanup()
    if (!active || target === null) return
    if (group) {
      if (group.id !== target && group.parent !== target) run(s.moveFolder(group, target))
    } else if (items.some((a) => a.folder !== target)) run(s.moveFiles(items, target))
  }
  window.addEventListener('pointermove', move, options)
  window.addEventListener('pointerup', finish, options)
  window.addEventListener('pointercancel', cleanup, options)
  // A click moves focus between controls. Only leaving this window cancels a drag.
  window.addEventListener('blur', cleanup, { signal: ctrl.signal })
  window.addEventListener(
    'keydown',
    (ev) => {
      if (ev.key === 'Escape' && active) {
        ev.preventDefault()
        ev.stopImmediatePropagation()
        cleanup()
      }
    },
    options,
  )
}
