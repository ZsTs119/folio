import { tr, quantity } from './i18n/locale'
import { useLayoutEffect, useRef } from 'react'
import { ArrowUp, RefreshCw, CloudOff, LoaderCircle } from 'lucide-react'
import { useLib } from './Workspace'
import { run } from './model'
import { placeNotice } from './names'

function UpdateButton({
  text,
  up,
  busy,
  offline,
  action,
}: {
  text: string
  up: boolean
  busy: boolean
  offline: boolean
  action: () => void
}) {
  const ref = useRef<HTMLButtonElement>(null)
  const s = useLib()
  const avoidChecks = !s.prefs.list && s.selected.length > 1
  useLayoutEffect(() => {
    const button = ref.current!
    const parent = button.parentElement!
    const canvas = parent.querySelector<HTMLElement>('.canvas')!
    const bar = parent.querySelector<HTMLElement>('.results-bar')
    function align() {
      // Use the gap above the grid. On a compact filter bar, float below
      // the controls. Neither state changes the scroll height or card boxes.
      const room = canvas.offsetTop
      const left = bar?.querySelector<HTMLElement>('.grow')?.getBoundingClientRect()
      const center = parent.getBoundingClientRect().left + parent.clientWidth / 2
      const half = button.offsetWidth / 2 + 8
      const inside = left && left.left < center - half && left.right > center + half
      const top = bar
        ? inside
          ? bar.offsetTop + (bar.offsetHeight - button.offsetHeight) / 2
          : room - 6
        : Math.max(innerWidth <= 800 ? -5 : -15, room - button.offsetHeight - 4)
      button.style.top = Math.round(top) + 'px'
      const markers: number[] = []
      if (avoidChecks && top + button.offsetHeight > room) {
        const start = parent.getBoundingClientRect().left
        const row = canvas.querySelector('.grid-row:has([data-asset])')
        for (const cell of row?.querySelectorAll('.file') || []) {
          markers.push(cell.getBoundingClientRect().right - start - 21.5)
        }
      }
      button.style.left = placeNotice(parent.clientWidth, button.offsetWidth, markers) + 'px'
    }
    const observer = new ResizeObserver(align)
    observer.observe(canvas)
    observer.observe(button)
    if (bar) observer.observe(bar)
    align()
    return () => observer.disconnect()
  }, [text, avoidChecks, s.prefs.zoom, s.width])
  const Symbol = busy ? LoaderCircle : offline ? CloudOff : up ? ArrowUp : RefreshCw
  return (
    <button
      ref={ref}
      type="button"
      className="incoming-notice"
      aria-live="polite"
      aria-atomic="true"
      aria-busy={busy}
      disabled={busy}
      onClick={action}
    >
      <Symbol size={15} className={busy ? 'spinner' : ''} aria-hidden />
      {text}
    </button>
  )
}

export function Incoming({ boxing }: { boxing: boolean }) {
  const s = useLib()
  const { data, retry, accept, accepting } = s.assets
  const offline = !s.session.online
  if (
    !s.session.visible ||
    s.session.resuming ||
    s.viewID ||
    s.dialog ||
    s.settings ||
    s.popup ||
    s.ime ||
    s.searchOpen ||
    s.guide.page ||
    s.reviewing ||
    s.rules ||
    s.uploadOpen ||
    s.drop !== null ||
    s.selection.selecting ||
    boxing ||
    (s.mobile && s.left) ||
    (s.compact && s.right)
  )
    return null
  if (!data || (!s.total && offline)) return null
  if (offline)
    return (
      <UpdateButton
        text={tr('网络已断开，重新连接')}
        offline
        busy={false}
        up={false}
        action={() => s.session.reconnect()}
      />
    )
  if (!data.incoming && !data.missed) {
    if (!s.assets.error) return null
    return (
      <UpdateButton
        text={tr('暂时无法更新，重试')}
        up={false}
        busy={false}
        offline={false}
        action={s.session.reconnect}
      />
    )
  }
  const text = accepting
    ? tr('正在更新…')
    : retry
      ? tr('更新失败，重试')
      : data.missed
        ? tr('素材已更新')
        : quantity(data.incoming, '份新素材')
  const up = !retry && !data.missed && (s.filter.sort === 'new' || (!s.filter.sort && !s.collection))
  return <UpdateButton text={text} up={up} busy={accepting} offline={false} action={() => run(accept())} />
}
