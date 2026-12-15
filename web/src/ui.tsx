import { useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import * as Pop from '@radix-ui/react-dropdown-menu'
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
import { API, ext, initials, statuses, url, useNotice, type Person, type Entry, type Status } from './model'

export function Icon({
  title,
  children,
  className = '',
  ...p
}: ButtonHTMLAttributes<HTMLButtonElement> & { title: string }) {
  return (
    <button title={title} aria-label={title} type="button" className={'icon ' + className} {...p}>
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
  const previous = useRef(document.activeElement)
  return (
    <Dialog.Root open onOpenChange={(v) => !v && close()}>
      <Dialog.Portal>
        <Dialog.Overlay className="shade" />
        <Dialog.Content
          onCloseAutoFocus={(e) => {
            const node = previous.current
            if (node instanceof HTMLElement && node.isConnected) {
              e.preventDefault()
              node.focus({ preventScroll: true })
            }
          }}
          onEscapeKeyDown={(e) => {
            if (e.isComposing || e.keyCode === 229) e.preventDefault()
          }}
          aria-describedby={undefined}
          className={'surface modal ' + className}
        >
          <Dialog.Title className="sr">{title}</Dialog.Title>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
export function Prompt({
  title,
  detail,
  children,
  close,
  submit,
  action = '确认',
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
            取消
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
  return (
    <Pop.Root modal={false}>
      <Pop.Trigger asChild>
        <button type="button" aria-label={label} title={label} className="menu-trigger">
          {trigger}
        </button>
      </Pop.Trigger>
      <Pop.Portal>
        <Pop.Content align={align} sideOffset={7} collisionPadding={12} className="menu surface">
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
                <span className="ellipsis" title={text}>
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
          <Icon title="关闭" onClick={() => useNotice.setState({ notice: null })}>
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
export function FileThumb({ file, medium = false }: { file: Entry; medium?: boolean }) {
  const kind = file.kind
  const [failed, failedAt] = useState('')
  const name = medium && file.variants?.includes('medium') ? 'medium' : 'thumb'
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
  const href = url(file.id, name)
  if (
    failed !== href &&
    kind !== 'folder' &&
    (!file.variants || file.variants.includes(name)) &&
    ['video', 'image', 'audio'].includes(kind)
  )
    return (
      <img
        className="thumb-img"
        alt=""
        draggable={false}
        loading="lazy"
        src={href}
        onError={() => failedAt(href)}
      />
    )
  return (
    <span className={'file-glyph ' + kind}>
      <Glyph size="37%" strokeWidth={1.2} />
      {kind !== 'folder' && <small>{ext(file.name)}</small>}
    </span>
  )
}
