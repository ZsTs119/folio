import { useEffect, useRef, useState, lazy, Suspense } from 'react'
import { motion } from 'motion/react'
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Heart,
  Info,
  Maximize,
  Minimize,
  Scan,
  X,
  ZoomIn,
  ZoomOut,
  FileQuestion,
  LoaderCircle,
  File,
  Copy,
  PanelLeft,
} from 'lucide-react'
import { api, clock, download, ext, human, run, notify, url, type Asset } from './model'
import { share } from './links'
import { Link } from 'lucide-react'
import { useLib } from './Workspace'
import { FileThumb, Icon } from './ui'
import './viewer.css'
const Media = lazy(() => import('./Media'))
const PDF = lazy(() => import('./PDF'))
function Picture({ file: a, restricted }: { file: Asset; restricted: boolean }) {
  const [zoom, set] = useState(1)
  const [offset, at] = useState({ x: 0, y: 0 })
  const last = useRef({ x: 0, y: 0 })
  const [fit, change] = useState<0 | 1 | 2>(0)
  const pic = useRef<HTMLImageElement>(null)
  const size = (n: number) => {
    const v = Math.min(6, Math.max(1, n))
    set(v)
    if (v === 1) at({ x: 0, y: 0 })
  }
  const useOriginal = !restricted && a.mime.startsWith('image/') && a.bytes < 60e6
  const variant = fit === 0 && useOriginal ? 'source' : restricted ? 'medium' : 'preview'
  if (fit === 2) return <Missing file={a} />
  return (
    <div
      className="photo-view"
      onWheel={(e) => size(zoom * Math.exp(-e.deltaY * 0.0025))}
      onPointerDown={(e) => {
        if (zoom <= 1) return
        last.current = { x: e.clientX - offset.x, y: e.clientY - offset.y }
        e.currentTarget.setPointerCapture(e.pointerId)
      }}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId))
          at({ x: e.clientX - last.current.x, y: e.clientY - last.current.y })
      }}
      onDoubleClick={() =>
        size(
          zoom > 1 ? 1 : Math.max(1.75, (pic.current?.naturalWidth || 1) / (pic.current?.clientWidth || 1)),
        )
      }
    >
      <img
        draggable={false}
        ref={pic}
        src={url(a.id, variant)}
        alt={a.name}
        style={{
          transform: 'translate(' + offset.x + 'px,' + offset.y + 'px) scale(' + zoom + ')',
          cursor: zoom > 1 ? 'grab' : 'zoom-in',
        }}
        onError={() => change(variant === 'source' ? 1 : 2)}
      />
      <div
        className="surface preview-controls"
        onDoubleClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
      >
        <Icon title="缩小" onClick={() => size(zoom / 1.28)}>
          <ZoomOut />
        </Icon>
        <input
          aria-label="缩放"
          type="range"
          value={zoom}
          min="1"
          max="6"
          step=".05"
          onChange={(e) => size(Number(e.target.value))}
        />
        <Icon title="放大" onClick={() => size(zoom * 1.28)}>
          <ZoomIn />
        </Icon>
        <i />
        <Icon title="适应窗口" onClick={() => size(1)}>
          <Scan />
        </Icon>
      </div>
    </div>
  )
}
function Missing({ file: a }: { file: Asset }) {
  const s = useLib()
  const can = s.admin || a.status !== 'blocked'
  return (
    <div className="center-state">
      <FileQuestion size={54} />
      <h2>{a.name}</h2>
      <p>
        {ext(a.name)} · {human(a.bytes)} · {can ? '此文件暂无预览' : '此文件仅允许受限预览'}
      </p>
      {can ? (
        <button className="pill" onClick={() => run(download([a], s.admin))}>
          <Download size={18} />
          下载原件
        </button>
      ) : (
        <span>{a.reason}</span>
      )}
    </div>
  )
}
interface ZipItem {
  name: string
  index: number
  readable: boolean
  bytes: number
}
function TextPreview({ file: a, side, restricted }: { file: Asset; side: boolean; restricted: boolean }) {
  const [list, setList] = useState<ZipItem[]>([])
  const [entry, open] = useState<ZipItem>()
  const [err, setError] = useState('')
  const [body, setText] = useState<{ text: string; truncated: boolean }>()
  const zip = a.kind === 'zip'
  useEffect(() => {
    const ac = new AbortController()
    async function load() {
      const base = '/assets/' + a.id
      if (!zip) {
        setText(
          await api(base + (restricted ? '/view/excerpt' : '/view/source'), 'GET', undefined, ac.signal),
        )
        return
      }
      if (!entry) {
        const rows = await api<ZipItem[]>(base + '/archive', 'GET', undefined, ac.signal)
        setList(rows)
        open(rows.find((f) => f.readable) || rows[0])
        return
      }
      if (entry.readable)
        setText(await api(base + '/archive?index=' + entry.index, 'GET', undefined, ac.signal))
    }
    setError('')
    setText(undefined)
    load().catch((e) => {
      if (!ac.signal.aborted) setError(e.message)
    })
    return () => ac.abort()
  }, [entry, a.id, zip, restricted])
  return (
    <div className="reader">
      {zip && side && (
        <div className="toc glass">
          <h3>压缩包内容</h3>
          {list.map((f) => (
            <button
              className={'choice ' + (entry === f ? 'chosen' : '')}
              onClick={() => open(f)}
              key={f.index}
              title={f.name}
            >
              <File size={19} />
              <span className="ellipsis">{f.name}</span>
            </button>
          ))}
          <div className="muted">{human(a.bytes)}</div>
        </div>
      )}
      <div className="paper">
        <div className="row">
          <File size={20} />
          <b className="grow ellipsis">{entry?.name || a.name}</b>
          {body && !restricted && (
            <button
              onClick={() => run(navigator.clipboard.writeText(body.text).then(() => notify('已复制文本')))}
            >
              <Copy size={18} />
              复制文本
            </button>
          )}
        </div>
        {err ? (
          <p>{err}</p>
        ) : body ? (
          <pre>
            {body.text}
            {restricted ? '…' : body.truncated ? '\n…仅显示前 2 MiB' : ''}
          </pre>
        ) : entry ? (
          <div className="center-state">
            <FileThumb file={{ id: '', name: entry.name, kind: 'other' }} />
            {human(entry.bytes)} · {restricted ? '仅可查看目录' : '请下载压缩包查看完整内容'}
          </div>
        ) : (
          <span className="muted">暂无内容</span>
        )}
        {body && <small className="muted">{restricted ? '受限预览 · 仅展示摘要' : '纯文本 · UTF-8'}</small>}
      </div>
    </div>
  )
}
export default function Viewer() {
  const s = useLib()
  const i = s.items.findIndex((v) => v.id === s.viewID)
  const a = s.visibleItem
  const ref = useRef<HTMLDivElement>(null)
  const player = useRef<HTMLMediaElement | null>(null)
  const strip = useRef<HTMLDivElement>(null)
  const [idle, hide] = useState(false)
  const [info, show] = useState(false)
  const [side, toggle] = useState(innerWidth > 650)
  const [full, setFull] = useState(false)
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => {
    const active = s.returnFocus.current || document.activeElement
    ref.current?.focus({ preventScroll: true })
    return () => {
      if (active instanceof HTMLElement && active.isConnected) active.focus({ preventScroll: true })
    }
  }, [])
  const [origin] = useState(() => {
    const el = Array.from(document.querySelectorAll<HTMLElement>('.file')).find(
      (x) => x.dataset.asset === a?.id,
    )
    if (!el) return '50% 50%'
    const r = el.getBoundingClientRect()
    return r.left + r.width / 2 + 'px ' + (r.top + r.height / 2) + 'px'
  })
  const doc = ['text', 'zip', 'pdf'].includes(a?.kind || '')
  const av = ['audio', 'video'].includes(a?.kind || '')
  const blocked = a?.status === 'blocked' && !s.admin
  function wake() {
    hide(false)
    clearTimeout(timer.current)
    if (!s.mobile && (a?.kind === 'video' || a?.kind === 'image'))
      timer.current = window.setTimeout(() => hide(true), 3000)
  }
  function close() {
    s.view('')
    if (location.hash.startsWith('#/asset/')) history.replaceState(null, '', location.pathname)
  }
  function go(n: number) {
    if (i < 0) return
    const f = s.items[n]
    if (f) {
      s.seek(null)
      s.view(f.id)
      show(false)
      wake()
    }
  }
  useEffect(() => {
    if (!a) {
      close()
      return
    }
    wake()
    if (s.items.length - i < 6 && s.assets.hasNextPage && !s.assets.isFetchingNextPage)
      void s.assets.fetchNextPage()
    strip.current?.querySelector('.chosen')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    return () => window.clearTimeout(timer.current)
  }, [a?.id])
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        e.isComposing ||
        e.defaultPrevented ||
        e.keyCode === 229 ||
        s.dialog ||
        document.querySelector('[role=menu],.modal[role=dialog]')
      )
        return
      if (e.key === 'Tab') {
        const controls = Array.from(
          ref.current?.querySelectorAll<HTMLElement>('button:enabled,input:not(:disabled),select') ?? [],
        )
        const first = controls[0],
          last = controls.at(-1)
        if (e.shiftKey && (document.activeElement === first || document.activeElement === ref.current)) {
          e.preventDefault()
          last?.focus()
        }
        if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault()
          first?.focus()
        }
        wake()
        return
      }
      if (e.key !== 'Escape' && (e.target as Element).matches('input,textarea,select')) return
      wake()
      if (e.key === 'Escape' && !document.fullscreenElement) {
        e.preventDefault()
        if (info) show(false)
        else close()
      }
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault()
        go(i + (e.key === 'ArrowLeft' ? -1 : 1))
      }
      if (e.key === ' ') {
        e.preventDefault()
        const v = player.current
        if (v) v.paused ? run(v.play()) : v.pause()
        else close()
      }
    }
    const update = () => setFull(!!document.fullscreenElement)
    window.addEventListener('keydown', key)
    document.addEventListener('fullscreenchange', update)
    return () => {
      window.removeEventListener('keydown', key)
      document.removeEventListener('fullscreenchange', update)
    }
  })
  if (!a) return null
  function content() {
    if (!a) return null
    if (blocked && a.kind === 'pdf') return <Missing file={a} />
    if (a.kind === 'image' && (!blocked || a.variants.includes('medium')))
      return <Picture file={a} restricted={blocked} />
    if (av && a.variants.includes('preview')) return <Media file={a} target={player} start={s.previewTime} />
    if ((av && a.state === 'queued') || (blocked && a.state === 'queued'))
      return (
        <div className="center-state">
          <LoaderCircle className="spinner" />
          正在生成预览…
        </div>
      )
    if (a.kind === 'pdf') return <PDF file={a} side={side} />
    if (a.kind === 'text' || a.kind === 'zip')
      return <TextPreview file={a} side={side} restricted={blocked} />
    return <Missing file={a} />
  }
  return (
    <motion.div
      ref={ref}
      className={
        'viewer ' + (av ? 'cinema ' : '') + (idle && !info ? 'idle ' : '') + (doc ? 'document-view' : '')
      }
      style={{ transformOrigin: origin }}
      role="dialog"
      aria-modal="true"
      tabIndex={-1}
      aria-label="快速查看"
      initial={{ opacity: 0, scale: 0.8 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.87 }}
      transition={{ duration: 0.28, ease: [0.21, 0.75, 0.18, 1] }}
      onPointerMove={wake}
      onPointerDown={wake}
    >
      <header>
        <div className="row">
          <Icon title="关闭" onClick={close}>
            <X />
          </Icon>
          {doc && a.kind !== 'text' ? (
            <Icon title="目录" onClick={() => toggle(!side)}>
              <PanelLeft />
            </Icon>
          ) : (
            <span>{i >= 0 ? i + 1 + ' / ' + s.total : '定位中…'}</span>
          )}
        </div>
        <b className="ellipsis">{a.name}</b>
        <div className="row">
          <Icon
            title={a.favorite ? '取消收藏' : '收藏'}
            onClick={() => run(s.batch([a], 'favorite', '', !a.favorite))}
          >
            <Heart fill={a.favorite ? 'currentColor' : 'none'} />
          </Icon>
          <Icon
            title={a.kind === 'video' ? '复制当前时间链接' : '复制站内链接'}
            data-explore-tip={a.kind === 'video' ? 'time' : undefined}
            onClick={() => {
              if (a.kind === 'video' && player.current) s.guide.used('time')
              run(
                share(
                  'asset',
                  a.id,
                  a.kind === 'video' && player.current
                    ? Math.min(player.current.currentTime, Math.max(0, a.duration / 1000 - 0.001))
                    : undefined,
                ),
              )
            }}
          >
            <Link size={20} />
          </Icon>
          <Icon title="信息" onClick={() => show(!info)}>
            <Info />
          </Icon>
          <Icon title="下载原件" disabled={blocked} onClick={() => run(download([a], s.admin))}>
            <Download />
          </Icon>
          {document.fullscreenEnabled && (
            <Icon
              title={full ? '退出全屏' : '全屏'}
              onClick={() => run(full ? document.exitFullscreen() : ref.current!.requestFullscreen())}
            >
              {full ? <Minimize /> : <Maximize />}
            </Icon>
          )}
        </div>
      </header>
      {info && (
        <div className="info-float surface">
          <b>{a.name}</b>
          <p>
            {ext(a.name)}　{human(a.bytes)}
          </p>
          <p>
            {a.width > 0 && a.width + ' × ' + a.height} {a.duration > 0 && clock(a.duration / 1000)}
          </p>
          <p>{a.note}</p>
          {a.reason && <p>{a.reason}</p>}
        </div>
      )}
      {blocked && (
        <div className="restriction-banner surface" role="status">
          <strong>禁止使用</strong>
          <span className="ellipsis">{a.reason}</span>
        </div>
      )}
      <div key={a.id + String(blocked) + a.state} className="stage">
        <Suspense
          fallback={
            <div className="center-state">
              <LoaderCircle className="spinner" />
            </div>
          }
        >
          {content()}
        </Suspense>
      </div>
      {!doc && (
        <>
          <Icon className="prev" title="上一项" disabled={i <= 0} onClick={() => go(i - 1)}>
            <ChevronLeft size={30} />
          </Icon>
          <Icon
            className="next"
            title="下一项"
            disabled={i < 0 || i === s.items.length - 1}
            onClick={() => go(i + 1)}
          >
            <ChevronRight size={30} />
          </Icon>
          <div ref={strip} className="film">
            {s.items.slice(Math.max(0, i - 12), i + 13).map((item) => (
              <button
                key={item.id}
                onClick={() => go(s.items.indexOf(item))}
                className={item.id === a.id ? 'chosen' : ''}
                title={item.name}
                aria-label={'查看 ' + item.name}
              >
                <FileThumb file={item} />
              </button>
            ))}
          </div>
        </>
      )}
    </motion.div>
  )
}
