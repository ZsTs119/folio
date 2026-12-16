import { tr } from './i18n/locale'
import {
  useId,
  useRef,
  useState,
  useContext,
  useEffect,
  type ButtonHTMLAttributes,
  type ReactNode,
} from 'react'
import { Modal, useDialogLayer } from './Modal'
export { Modal } from './Modal'
import * as Pop from '@radix-ui/react-menu'
import { AnimatePresence, motion } from 'motion/react'
import {
  Archive,
  Ban,
  Check,
  CheckCircle2,
  Circle,
  File,
  FileText,
  FileType,
  FolderClosed,
  Image as Photo,
  Music2,
  Sheet,
  Star,
  Video,
  X,
} from 'lucide-react'
import { MediaContext, PooledImage } from './PooledImage'
import { thumbnailSize, versionOf, type Priority } from './mediaPool'
import { API, ext, initials, statuses, useNotice, type Person, type Entry, type Status } from './model'

export function Icon({
  title,
  children,
  className = '',
  ...p
}: ButtonHTMLAttributes<HTMLButtonElement> & { title: string }) {
  return (
    <button data-tip={title} aria-label={title} type="button" className={'icon ' + className} {...p}>
      {children}
    </button>
  )
}
export function Avatar({ person: p, size = 32, photo }: { person: Person; size?: number; photo?: string }) {
  const source =
    photo ||
    (p.avatar ? API + '/avatars/' + p.id + '?v=' + encodeURIComponent(p.avatar.split('/').at(-1) || '') : '')
  return (
    <span
      className={'avatar hue' + p.color + (source ? ' has-photo' : '')}
      style={{
        width: size,
        height: size,
        fontSize: size * (String(initials(p.name)).length > 1 ? 0.35 : 0.46),
      }}
    >
      {source ? <img alt="" src={source} /> : <b>{initials(p.name)}</b>}
    </span>
  )
}
export function Prompt({
  title,
  detail,
  children,
  close,
  submit,
  action = tr('确认'),
  danger = false,
  scrollBody = false,
}: {
  title: string
  detail?: string
  children?: ReactNode
  close: () => void
  submit: () => void
  action?: string
  danger?: boolean
  scrollBody?: boolean
}) {
  const body = (
    <>
      {detail && <p className="muted">{detail}</p>}
      {children}
    </>
  )
  return (
    <Modal title={title} close={close} className={scrollBody ? 'prompt picker-form' : 'prompt'}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <h2 aria-hidden>{title}</h2>
        {scrollBody ? <div className="picker-fields">{body}</div> : body}
        <footer>
          <button type="button" className="pill" onClick={close}>
            {tr('取消')}
          </button>
          <button className={'pill primary ' + (danger ? 'warn' : '')}>{action}</button>
        </footer>
      </form>
    </Modal>
  )
}
export type Option = {
  text: string
  icon?: ReactNode
  do?: () => void
  red?: boolean
  on?: boolean
  line?: boolean
  disabled?: boolean
}
export function Dropdown({
  trigger,
  options,
  label,
  align = 'end',
}: {
  trigger: ReactNode
  options: Option[]
  label: string
  align?: 'start' | 'end' | 'center'
}) {
  const layer = useDialogLayer()
  const [open, show] = useState(false)
  const id = useId()
  const button = useRef<HTMLButtonElement>(null)
  const restore = useRef(true)
  // A real element as the positioning reference can keep the entire
  // workspace alive after logout. Supply its bounds and let React clear the
  // only reference to the trigger on unmount.
  const anchor = useRef({
    getBoundingClientRect: () => button.current?.getBoundingClientRect() ?? new DOMRect(),
  })
  function toggle(value: boolean) {
    if (value) restore.current = true
    show(value)
  }
  return (
    <Pop.Root modal={false} open={open} onOpenChange={toggle}>
      <Pop.Anchor virtualRef={anchor} />
      <button
        type="button"
        aria-label={label}
        className="menu-trigger"
        ref={button}
        aria-haspopup="menu"
        aria-controls={open ? id : undefined}
        aria-expanded={open}
        data-state={open ? 'open' : 'closed'}
        onClick={() => toggle(!open)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' && !e.nativeEvent.isComposing) {
            e.preventDefault()
            toggle(true)
          }
        }}
      >
        {trigger}
      </button>
      <Pop.Portal container={layer}>
        <Pop.Content
          id={id}
          aria-label={label}
          align={align}
          sideOffset={7}
          collisionPadding={12}
          className="menu surface"
          hideWhenDetached
          onInteractOutside={(e) => {
            if (e.target instanceof Node && button.current?.contains(e.target)) e.preventDefault()
            else restore.current = false
          }}
          onCloseAutoFocus={(e) => {
            e.preventDefault()
            if (restore.current && button.current?.isConnected) button.current.focus({ preventScroll: true })
          }}
        >
          {options.map(({ text, icon, red, on, do: act, disabled, line }, i) => (
            <div key={text + i}>
              {line && <Pop.Separator className="rule" />}
              <Pop.Item
                aria-label={text}
                className={'choice ' + (red ? 'red' : '')}
                disabled={disabled}
                onSelect={() => act?.()}
              >
                {icon}
                <span className="ellipsis" data-full={text}>
                  {text}
                </span>
                {on && <Check size={16} />}
              </Pop.Item>
            </div>
          ))}
        </Pop.Content>
      </Pop.Portal>
    </Pop.Root>
  )
}
export function Toast() {
  const notice = useNotice((s) => s.notice)
  return (
    <AnimatePresence>
      {notice && (
        <motion.div
          className="toast surface"
          key={notice.key}
          role="status"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 6 }}
        >
          {notice.text}
          {notice.action && (
            <button
              className="blue"
              onClick={() => {
                useNotice.setState({ notice: null })
                notice.action?.()
              }}
            >
              {notice.label}
            </button>
          )}
          <Icon title={tr('关闭')} onClick={() => useNotice.setState({ notice: null })}>
            <X size={15} />
          </Icon>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
export function StatusGlyph({ status }: { status: Status }) {
  const S = { none: Circle, candidate: Star, approved: CheckCircle2, retired: Archive, blocked: Ban }[status]
  return <S size={17} className={'status-' + status} aria-label={statuses[status]} />
}
function FallbackIcon({ kind, extension }: { kind: Entry['kind']; extension: string }) {
  const Glyph = {
    image: Photo,
    video: Video,
    audio: Music2,
    folder: FolderClosed,
    zip: Archive,
    office: Sheet,
    pdf: FileType,
    text: FileText,
    other: File,
  }[kind]
  return (
    <span className={'file-glyph ' + kind}>
      <Glyph size="37%" strokeWidth={1.2} />
      {kind !== 'folder' && <small>{extension}</small>}
    </span>
  )
}
export function FileThumb({
  file,
  medium = false,
  box,
  priority = 1,
}: {
  file: Entry
  medium?: boolean
  priority?: Priority
  box?: { width: number; height: number; contain: boolean; dpr: number }
}) {
  const kind = file.kind
  const [failed, failedAt] = useState('')
  const name = box
    ? thumbnailSize(file, box.width, box.height, box.contain, box.dpr)
    : medium && file.variants?.includes('medium')
      ? 'medium'
      : 'thumb'
  const stamp = versionOf(file)
  const href = stamp + '/' + name
  const pool = useContext(MediaContext)?.pool
  useEffect(() => {
    if (!pool || failed !== href) return
    return pool.onRecovery(file.id, () => failedAt(''))
  }, [pool, file.id, href, failed])
  if (
    failed !== href &&
    kind !== 'folder' &&
    (!file.variants || file.variants.includes(name)) &&
    ['video', 'image', 'audio'].includes(kind)
  )
    return (
      <PooledImage
        className="thumb-img"
        id={file.id}
        version={stamp}
        variant={name}
        priority={priority}
        onFailure={() => failedAt(href)}
      />
    )
  return <FallbackIcon kind={kind} extension={ext(file.name)} />
}
