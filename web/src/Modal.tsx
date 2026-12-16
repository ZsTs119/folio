import { tr } from './i18n/locale'
import {
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type KeyboardEvent,
} from 'react'
import { createPortal } from 'react-dom'

// A native modal is in the browser's top layer. Popovers and the one shared
// tooltip/toast surface belong to the foremost dialog until that layer closes.
const stack: HTMLDialogElement[] = []
const observers = new Set<() => void>()
function subscribe(notify: () => void) {
  observers.add(notify)
  return () => {
    observers.delete(notify)
  }
}
function current() {
  return stack.at(-1)
}
function publish() {
  for (const listener of observers) listener()
}
export function useDialogLayer() {
  return useSyncExternalStore(subscribe, current)
}
export function Notices({ children }: { children: ReactNode }) {
  const layer = useDialogLayer()
  return layer ? createPortal(children, layer) : children
}
function keyboard(e: KeyboardEvent<HTMLDialogElement>) {
  if (e.defaultPrevented || e.currentTarget !== current()) return
  if (e.nativeEvent.isComposing || e.keyCode === 229) {
    if (e.key === 'Escape') e.preventDefault()
    return
  }
  if (e.key !== 'Tab' || e.currentTarget.querySelector('[role="menu"]')) return
  const stops = Array.from(
    e.currentTarget.querySelectorAll<HTMLElement>(
      'button:enabled,input:enabled,textarea:enabled,select:enabled,a[href],[tabindex]',
    ),
  ).filter((node) => node.tabIndex >= 0 && node.getClientRects().length && !node.closest('[hidden],[inert]'))
  const from = e.shiftKey ? stops.at(0) : stops.at(-1)
  if (!from || document.activeElement === from || document.activeElement === e.currentTarget) {
    e.preventDefault()
    const target = e.shiftKey ? stops.at(-1) : stops.at(0)
    target?.focus()
  }
}

function opener() {
  const node = document.activeElement
  if (!(node instanceof HTMLElement) || node === document.body) return null
  const menu = node.closest('[role="menu"]')
  if (!menu) return node
  // Menu items are removed as the command opens the new layer.
  return menu.id ? document.querySelector<HTMLElement>('[aria-controls="' + CSS.escape(menu.id) + '"]') : null
}

export function Modal({
  title,
  children,
  close,
  className = '',
}: {
  title: string
  children: ReactNode
  close: () => void
  className?: string
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [previous] = useState(opener)
  const outside = useRef(false)
  useLayoutEffect(() => {
    const root = dialog.current!
    const workspace = document.querySelector<HTMLElement>('.workspace')
    root.showModal()
    stack.push(root)
    for (const lower of stack.slice(0, -1)) lower.inert = true
    publish()
    const first = root.querySelector<HTMLElement>('[data-initial-focus]:enabled')
    first?.focus({ preventScroll: true })
    return () => {
      const index = stack.indexOf(root)
      if (index !== -1) stack.splice(index, 1)
      const next = current()
      if (next) next.inert = false
      root.close()
      publish()
      const account = root.querySelector('.settings')
      const upload = root.querySelector('.review,.conflicts')
      // Wait until React has removed the closing layer. Do not steal focus
      // from a replacement dialog, a new workspace or another command.
      queueMicrotask(() => {
        if (current() !== next || !workspace?.isConnected) return
        const active = document.activeElement
        if (active && active !== document.body && active.isConnected && !root.contains(active)) return
        const scope = next ?? workspace
        const candidates = [
          previous,
          account && scope.querySelector<HTMLElement>('.profile .menu-trigger'),
          (account || previous?.closest('.sidebar')) &&
            scope.querySelector<HTMLElement>('.toolbar button[aria-label="' + tr('侧边栏') + '"]'),
          upload && scope.querySelector<HTMLElement>('.toolbar button[aria-label="' + tr('上传') + '"]'),
          scope.querySelector<HTMLElement>('.viewer, .canvas .file[aria-pressed=true]'),
          scope.querySelector<HTMLElement>(next ? 'button:enabled' : '.toolbar button:enabled'),
        ]
        for (const el of candidates) {
          if (!el || !scope.contains(el) || el.closest('[inert],[hidden]') || !el.getClientRects().length)
            continue
          el.focus({ preventScroll: true })
          if (el === document.activeElement) break
        }
      })
    }
  }, [])
  return createPortal(
    <dialog
      className="dialog-layer"
      ref={dialog}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onKeyDown={keyboard}
      onCancel={(e) => {
        e.preventDefault()
        if (current() === e.currentTarget && !e.currentTarget.querySelector('[role="menu"]')) close()
      }}
      onPointerDownCapture={(e) => {
        outside.current =
          e.button === 0 && e.target instanceof HTMLElement && e.target.classList.contains('shade')
      }}
    >
      <div
        className="shade"
        aria-hidden="true"
        onClick={() => {
          if (outside.current && dialog.current === current()) close()
        }}
      />
      <div className={'surface modal ' + className}>{children}</div>
    </dialog>,
    document.body,
  )
}
