import { tr } from './i18n/locale'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { changeItems } from './Collections'
import { currentSession, ext, run, locationPath, type Picked, type Folder } from './model'
import type { useLib } from './Workspace'

type Library = ReturnType<typeof useLib>
type Payload = { folder: Folder } | { assets: Picked[] }

// Native drag events are used only for files coming from the OS. For library items,
// track the pointer ourselves so that the target, count and cancellation stay in sync.
export function startMove(e: ReactPointerEvent<HTMLElement>, s: Library, payload: Payload) {
  if (!e.isPrimary || e.button !== 0 || e.pointerType === 'touch' || s.mobile || s.trash) return
  if ((e.target as HTMLElement).closest('input,textarea,.disclosure')) return
  const { currentTarget: source, clientX: x, clientY: y, pointerId } = e
  s.cancelMove.current?.()
  const epoch = currentSession()
  const group = 'folder' in payload ? payload.folder : null
  const items = 'assets' in payload ? payload.assets : []
  let active = false
  let target: string | null = null
  let timer = 0
  let frame = 0
  let note: HTMLSpanElement | undefined
  let lastEvent: PointerEvent | undefined
  function scroll() {
    frame = 0
    if (!lastEvent || !active || ctrl.signal.aborted) return
    const { clientX: x, clientY: y } = lastEvent
    const area = document.elementFromPoint(x, y)?.closest('.nav-main,.canvas')
    if (!area) return
    const rect = area.getBoundingClientRect()
    const by = y - rect.top < 32 ? -12 : rect.bottom - y < 32 ? 12 : 0
    if (!by) return
    const before = area.scrollTop
    area.scrollTop += by
    if (area.scrollTop !== before) {
      locate(lastEvent)
      frame = requestAnimationFrame(scroll)
    }
  }
  let ghost: HTMLDivElement | undefined
  const ctrl = new AbortController()
  const options = { signal: ctrl.signal, capture: true }
  function locate(ev: PointerEvent) {
    const hit = document.elementFromPoint(ev.clientX, ev.clientY)
    const dest = hit?.closest<HTMLElement>('[data-move-target]')
    let id = dest?.dataset.moveTarget ?? null
    let label = ''
    if (id !== null) {
      const [action, key] = id.split(':')
      if (action === 'trash' && s.admin) label = tr('确认移到回收站')
      else if (
        group &&
        (id === group.parent ||
          id === '' ||
          id.includes(':') ||
          id === 'favorite' ||
          locationPath(s.tree.folders, id).some((f) => f.id === group.id))
      )
        id = null
      else if (action === 'favorite') label = tr('添加到收藏')
      else if (action === 'tag') label = tr('添加标签 ·') + ' ' + s.tree.tags.find((t) => t.id === key)?.name
      else if (action === 'collection')
        label = tr('添加到选集 ·') + ' ' + s.tree.collections.find((c) => c.id === key)?.name
      else if (action === 'sort') {
        if (items.some((a) => a.id === key) || !s.collection?.edit) id = null
        else label = tr('放到此项之前')
      } else if (items.length && items.every((a) => a.folder === id)) id = null
      else label = tr('移动到 ·') + ' ' + (s.tree.folders.find((f) => f.id === id)?.name || tr('待整理'))
    }
    if (note) {
      note.textContent = label
      note.hidden = !label
    }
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
      s.scrub.end()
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
      note = document.createElement('span')
      note.className = 'move-note'
      ghost.append(note)
      if (items.length > 1) ghost.classList.add('many')
      document.body.append(ghost)
      document.body.classList.add('moving-items')
    }
    if (ghost) {
      ghost.style.left = ev.clientX + 15 + 'px'
      ghost.style.top = ev.clientY - 36 + 'px'
    }
    locate(ev)
    lastEvent = ev
    if (!frame) frame = requestAnimationFrame(scroll)
  }
  function cancel(restore = true) {
    if (ctrl.signal.aborted) return
    cleanup()
    if (restore && active && items.length && epoch === currentSession())
      s.selection.restore(s.selection.picks)
  }
  function cleanup() {
    if (s.cancelMove.current === cancel) s.cancelMove.current = undefined
    ctrl.abort()
    cancelAnimationFrame(frame)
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
    if (epoch !== currentSession()) {
      cancel(false)
      return
    }
    if (active) locate(ev)
    if (!active || target === null) {
      cancel()
      return
    }
    cleanup()
    const [kind, id] = target.split(':')
    if (kind === 'trash' && s.admin) {
      s.ask(group ? { type: 'deleteFolder', folder: group } : { type: 'delete', items })
      return
    }
    if (group) {
      run(s.moveFolder(group, target))
      return
    }
    if (!items.length) return
    if (kind === 'tag') run(s.batch(items, 'tag', id, true))
    else if (kind === 'favorite') run(s.batch(items, 'favorite', '', true))
    else if (kind === 'collection') {
      const collection = s.tree.collections.find((c) => c.id === id && c.edit)
      if (collection)
        run(changeItems(collection, 'add', items, '', s.retainUnfinished).then(() => s.guide.used('multi')))
    } else if (kind === 'sort') {
      if (s.collection?.edit) run(changeItems(s.collection, 'move', items, id, s.retainUnfinished))
    } else if (items.some((a) => a.folder !== target)) run(s.moveFiles(items, target))
  }
  s.cancelMove.current = cancel
  window.addEventListener('pointermove', move, options)
  window.addEventListener('pointerup', finish, options)
  window.addEventListener('pointercancel', () => cancel(), options)
  // A click moves focus between controls. Only leaving this window cancels a drag.
  window.addEventListener('blur', () => cancel(), { signal: ctrl.signal })
  window.addEventListener(
    'keydown',
    (ev) => {
      if (ev.key === 'Escape' && active) {
        ev.preventDefault()
        ev.stopImmediatePropagation()
        cancel()
      }
    },
    options,
  )
}
