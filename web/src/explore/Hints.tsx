import { tr } from '../i18n/locale'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { useLib } from '../Workspace'
import { transfers } from '../transfer'
import { contextualHint, hints, type Hint } from './guide'
import './hints.css'

type Bubble = { tip: Hint; left: number; top: number; above: boolean; arrow: number }
function anchor(tip: Hint) {
  const selector =
    tip === 'folder'
      ? '.results-bar [aria-label="' + tr('目录视图') + '"] button:last-child'
      : tip === 'search'
        ? '#find'
        : '[data-explore-tip="' + tip + '"]'
  return Array.from(document.querySelectorAll<HTMLElement>(selector)).find((el) => {
    const box = el.getBoundingClientRect()
    if (!box.width || box.top < 0 || box.bottom > innerHeight || box.left < 0 || box.right > innerWidth)
      return false
    const at = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
    return at && el.contains(at)
  })
}
function atTarget(tip: Hint, el: HTMLElement): Bubble {
  const b = el.getBoundingClientRect()
  const width = Math.min(282, innerWidth - 24)
  const x = b.left + b.width / 2
  const left = Math.max(12, Math.min(innerWidth - width - 12, x - width / 2))
  const above = b.bottom > innerHeight - 115 && b.top >= 112
  return {
    tip,
    left,
    top: above ? b.top - 11 : b.bottom + 11,
    above,
    arrow: Math.max(18, Math.min(width - 18, x - left)),
  }
}

export function Hints() {
  const s = useLib()
  const [bubble, display] = useState<Bubble>()
  const { guide } = s
  const known = s.user.preferences.exploreV11?.tips
  const finished = transfers((st) => st.tasks.some((t) => t.phase === 'done' && !!t.asset))
  const muted = !!(
    s.user.preferences.hideTips ||
    guide.page ||
    s.settings ||
    s.dialog ||
    s.popup ||
    s.uploadOpen ||
    s.reviewing ||
    s.trash ||
    s.drop ||
    (s.mobile && s.left) ||
    (s.compact && s.right)
  )
  const acknowledge = guide.acknowledge
  const afterDialog = useRef(0)
  useEffect(() => {
    if (guide.page)
      return () => {
        afterDialog.current = Date.now() + 2600
      }
  }, [guide.page])
  const candidate = contextualHint({
    blocked: muted,
    linked: !!location.hash,
    viewing: !!s.viewID,
    video: s.visibleItem?.kind === 'video',
    searchOpen: s.searchOpen,
    emptySearch: !s.q && !s.ime,
    multi: s.selected.length > 1,
    uploaded: finished && (!known?.includes('upload') || bubble?.tip === 'upload'),
    folder: !!s.folder?.children && !s.filtered && !s.filter.deep,
    scrub:
      !s.mobile && !s.prefs.list && s.items.some((a) => a.kind === 'video' && a.variants.includes('preview')),
  })
  const scope = s.viewID || s.query
  const recent = useRef(0)
  // Re-check the anchor when virtualized cells enter the viewport. A tip is
  // consumed only for a visible target, never while a menu covers it.
  useEffect(() => {
    if (!candidate || known?.includes(candidate)) return
    let generation = 0
    let timer = 0
    let done = false
    let hide = 0
    const dismiss = () => {
      generation++
      clearTimeout(timer)
      clearTimeout(hide)
      display(undefined)
    }
    const eligible = () =>
      !document.hidden &&
      !location.hash &&
      !document.querySelector('[role=menu],.dialog-layer[open],.explore-window,.moving-items')
    const attempt = async () => {
      if (done || !eligible()) return
      const el = anchor(candidate)
      if (!el) return
      const id = generation
      done = true
      if (!(await acknowledge(candidate)) || id !== generation || !eligible() || !el.isConnected) return
      const current = anchor(candidate)
      if (!current) return
      recent.current = Date.now() + 3500
      display(atTarget(candidate, current))
      hide = window.setTimeout(dismiss, 5200)
    }
    const schedule = () => {
      dismiss()
      if (!done)
        timer = window.setTimeout(
          attempt,
          Math.max(
            candidate === 'search' ? 450 : 950,
            Math.max(recent.current, afterDialog.current) - Date.now(),
          ),
        )
    }
    function action(e: Event) {
      if ((e.target as Element)?.closest?.('.explore-hint')) return
      dismiss()
    }
    schedule()
    window.addEventListener('resize', schedule)
    document.addEventListener('scroll', schedule, true)
    document.addEventListener('visibilitychange', schedule)
    document.addEventListener('keydown', action, true)
    document.addEventListener('pointerdown', action, true)
    return () => {
      dismiss()
      window.removeEventListener('resize', schedule)
      document.removeEventListener('scroll', schedule, true)
      document.removeEventListener('visibilitychange', schedule)
      document.removeEventListener('keydown', action, true)
      document.removeEventListener('pointerdown', action, true)
    }
  }, [candidate, scope, acknowledge])
  if (!bubble || muted) return null
  return createPortal(
    <aside
      role="status"
      data-tip={bubble.tip}
      className={'surface explore-hint' + (bubble.above ? ' above' : '')}
      style={{ left: bubble.left, top: bubble.top }}
    >
      <i style={{ left: bubble.arrow }} />
      {hints[bubble.tip]}
      <button aria-label={tr('关闭使用提示')} onClick={() => display(undefined)}>
        <X size={15} />
      </button>
    </aside>,
    document.fullscreenElement ?? document.body,
  )
}
