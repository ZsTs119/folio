import { useLayoutEffect, useRef } from 'react'
import { placeTip } from './names'

const ownerSelector = 'button,[role=button],[role=menuitem],input,[tabindex]'
const labelSelector = '[data-full],.ellipsis'
const tipID = 'folio-hover-text'
type Target = {
  anchor: HTMLElement
  owner: HTMLElement
  keyboard: boolean
  value: string
  subtitle: string
  identity: string
}

function labelFor(start: Element, keyboard: boolean): Target | undefined {
  const control = start.closest<HTMLElement>(ownerSelector)
  const explicit = start.closest<HTMLElement>('[data-tip]')
  const icon =
    control?.matches('button[aria-label]') && !control.textContent?.trim() && control.querySelector('svg')
  const action = explicit || (icon ? control : null)
  const label = keyboard
    ? start.matches(labelSelector)
      ? (start as HTMLElement)
      : start.querySelector<HTMLElement>(labelSelector)
    : start.closest<HTMLElement>(labelSelector)
  const anchor = action || label?.querySelector<HTMLElement>('[data-full]') || label
  if (
    !anchor ||
    (!keyboard && !anchor.contains(start)) ||
    anchor.closest('[inert],[hidden],[aria-hidden=true]')
  )
    return
  if (!action && anchor.closest('.tile,.file-glyph')) return
  const owner = control || anchor
  const full = anchor.dataset.full || anchor.closest<HTMLElement>('[data-full]')?.dataset.full
  const value = action ? action.dataset.tip || action.getAttribute('aria-label') : full || anchor.textContent
  if (!value?.trim()) return
  const identity = anchor.closest<HTMLElement>('[data-asset],[data-dir]')?.dataset.asset || ''
  return { anchor, owner, keyboard, value, subtitle: anchor.dataset.subtitle || '', identity }
}
function eligible(t: Target) {
  const { anchor, owner, keyboard } = t
  if (
    !anchor.isConnected ||
    !owner.isConnected ||
    document.hidden ||
    document.body.classList.contains('moving-items')
  )
    return false
  if (keyboard ? document.activeElement !== owner : !anchor.matches(':hover')) return false
  if (anchor.closest('[inert],[hidden],[aria-hidden=true]') || !anchor.getClientRects().length) return false
  if (!anchor.closest('[role=menu]') && document.querySelector('[role=menu]')) return false
  if (
    anchor.hasAttribute('data-tip') ||
    (anchor.matches('button[aria-label]') && !anchor.textContent?.trim())
  )
    return true
  return (
    anchor.hasAttribute('data-short') ||
    anchor.scrollWidth > anchor.clientWidth ||
    anchor.scrollHeight > anchor.clientHeight + 1
  )
}

// The shared tooltip owns the delay and the description relationship. It
// observes the anchor only while visible, never all the virtualized cells.
export function HoverText() {
  const host = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = host.current!
    const line = el.querySelector('span')!,
      secondary = el.querySelector('small')!
    const ctrl = new AbortController()
    const { signal } = ctrl
    const capturing = { capture: true, signal }
    let target: Target | undefined, task: number | undefined, observer: MutationObserver | undefined
    let x = -1,
      y = -1
    const close = () => {
      if (!target) return
      clearTimeout(task)
      observer?.disconnect()
      const owner = target?.owner
      if (owner?.hasAttribute('aria-describedby')) {
        const rest = owner
          .getAttribute('aria-describedby')!
          .split(/\s+/)
          .filter((v) => v && v !== tipID)
        if (rest.length) owner.setAttribute('aria-describedby', rest.join(' '))
        else owner.removeAttribute('aria-describedby')
      }
      el.hidden = true
      target = undefined
      line.textContent = secondary.textContent = ''
    }
    const show = (t: Target) => {
      if (target !== t) return
      const { anchor, owner, value, subtitle, keyboard } = t
      const valid = () => {
        const now = labelFor(keyboard ? owner : anchor, keyboard)
        return (
          now?.anchor === anchor &&
          now.value === value &&
          now.subtitle === subtitle &&
          now.identity === t.identity &&
          eligible(t)
        )
      }
      if (!valid()) return close()
      const rect = anchor.getBoundingClientRect()
      if (rect.bottom <= 0 || rect.right <= 0 || rect.top >= innerHeight || rect.left >= innerWidth)
        return close()
      const modal = anchor.closest('[role=dialog],[role=menu]')
      el.dataset.raised = modal ? '1' : '0'
      el.hidden = false
      el.style.left = el.style.top = '0px'
      line.textContent = value
      secondary.hidden = !subtitle
      secondary.textContent = subtitle
      const canvas = anchor.closest('.canvas')
      const floor = canvas?.getBoundingClientRect().bottom ?? innerHeight
      const bounds = el.getBoundingClientRect()
      const { left, top } = placeTip(
        rect,
        bounds.width,
        bounds.height,
        innerWidth,
        Math.min(innerHeight, floor),
      )
      el.style.left = left + 'px'
      el.style.top = top + 'px'
      const prior = owner.getAttribute('aria-describedby')
      owner.setAttribute('aria-describedby', prior ? prior + ' ' + tipID : tipID)
      observer = new MutationObserver(() => {
        if (!valid() || (!modal && document.querySelector('[role=dialog]'))) close()
      })
      observer.observe(document.body, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: [
          'data-asset',
          'data-full',
          'data-tip',
          'data-short',
          'data-subtitle',
          'inert',
          'hidden',
        ],
      })
    }
    function schedule(next: Target | undefined) {
      if (!target && !next) return
      if (
        next &&
        target?.anchor === next.anchor &&
        target.value === next.value &&
        target.keyboard === next.keyboard
      )
        return
      close()
      if (!next) return
      target = next
      if (next.keyboard) show(next)
      else task = window.setTimeout(() => show(next), 500)
    }
    document.addEventListener(
      'pointermove',
      (e) => {
        if (e.pointerType !== 'mouse' || e.buttons || !(e.target instanceof Element)) return
        if (e.clientX === x && e.clientY === y) return
        x = e.clientX
        y = e.clientY
        if (target && !target.keyboard && target.anchor.contains(e.target)) return
        schedule(labelFor(e.target, false))
      },
      { ...capturing, passive: true },
    )
    document.addEventListener(
      'pointerout',
      (e) => {
        if (
          target &&
          !target.keyboard &&
          (!(e.relatedTarget instanceof Node) || !target.anchor.contains(e.relatedTarget))
        )
          close()
      },
      capturing,
    )
    document.addEventListener(
      'focusin',
      (e) => {
        if (e.target instanceof HTMLElement && e.target.matches(':focus-visible'))
          schedule(labelFor(e.target, true))
      },
      capturing,
    )
    document.addEventListener(
      'focusout',
      (e) => {
        if (target?.owner === e.target) close()
      },
      capturing,
    )
    window.addEventListener(
      'keydown',
      (e) => {
        if (!target || e.isComposing || e.keyCode === 229) return
        if (e.key === 'Escape' && !el.hidden) {
          e.preventDefault()
          e.stopImmediatePropagation()
        }
        close()
      },
      capturing,
    )
    for (const event of [
      'pointerdown',
      'pointercancel',
      'scroll',
      'contextmenu',
      'dragstart',
      'visibilitychange',
    ])
      document.addEventListener(event, close, capturing)
    for (const event of ['blur', 'resize', 'pagehide', 'hashchange'])
      window.addEventListener(event, close, { signal })
    return () => {
      ctrl.abort()
      close()
    }
  }, [])
  return (
    <div ref={host} className="hover-text" id={tipID} role="tooltip" hidden>
      <span dir="auto" />
      <small dir="auto" hidden />
    </div>
  )
}
