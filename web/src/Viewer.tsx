import { tr } from './i18n/locale'
import { nearbyPages } from './pageBook'
import { useEffect, useLayoutEffect, useRef, useState, lazy, Suspense } from 'react'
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
  RefreshCw,
  File,
  Copy,
  PanelLeft,
} from 'lucide-react'
import { api, post, refresh, clock, download, ext, human, run, notify, url, type Asset } from './model'
import { share } from './links'
import { Link } from 'lucide-react'
import { useLib } from './Workspace'
import { FileThumb, Icon } from './ui'
import { PooledImage } from './PooledImage'
import { versionOf, canPrefetch, type Lease } from './mediaPool'
import './viewer.css'
// Keep primary viewing controls in the authenticated workspace. PDF and
// audio-waveform engines remain on demand. No files are fetched on import.
import Media from './Media'
const PDF = lazy(() => import('./PDF'))
function Picture({ file: a, restricted }: { file: Asset; restricted: boolean }) {
  const [zoom, set] = useState(1)
  const [offset, at] = useState({ x: 0, y: 0 })
  const last = useRef({ x: 0, y: 0 })
  const [fallback, change] = useState(false)
  const [failed, fail] = useState(false)
  const [detail, show] = useState(false)
  const [base, ready] = useState(0)
  const { session } = useLib()
  const pic = useRef<HTMLImageElement>(null)
  const size = (n: number) => {
    const v = Math.min(6, Math.max(1, n))
    set(v)
    if (v === 1) at({ x: 0, y: 0 })
  }
  const variant = restricted || fallback || !a.variants.includes('preview') ? 'medium' : 'preview'
  const useOriginal =
    !restricted &&
    a.mime.startsWith('image/') &&
    a.bytes < 60e6 &&
    zoom > 1 &&
    base > 0 &&
    Math.max(a.width, a.height) > base &&
    !!pic.current &&
    Math.max(pic.current.clientWidth, pic.current.clientHeight) * zoom * session.dpr > base
  useLayoutEffect(() => {
    if (!useOriginal || !session.online) show(false)
  }, [useOriginal, session.online])
  if (failed || !a.variants.includes(variant))
    return (
      <Missing
        file={a}
        retry={
          failed || fallback
            ? () => {
                change(false)
                fail(false)
                ready(0)
                show(false)
              }
            : undefined
        }
      />
    )
  const style = {
    transform: 'translate(' + offset.x + 'px,' + offset.y + 'px) scale(' + zoom + ')',
    cursor: zoom > 1 ? 'grab' : 'zoom-in',
  }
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
      <PooledImage
        ref={pic}
        id={a.id}
        version={versionOf(a)}
        priority={0}
        variant={variant}
        alt={a.name}
        onLoad={(e) => ready(Math.max(e.currentTarget.naturalWidth, e.currentTarget.naturalHeight))}
        style={{ ...style, opacity: useOriginal && session.online && detail ? 0 : 1 }}
        onFailure={() => {
          if (variant === 'preview') change(true)
          else fail(true)
        }}
      />
      {useOriginal && session.online && (
        <OriginalImage
          file={a}
          ready={() => show(true)}
          style={{
            ...style,
            opacity: detail ? 1 : 0,
            width: pic.current?.clientWidth,
            height: pic.current?.clientHeight,
          }}
        />
      )}
      {!base && <LoaderCircle className="spinner" aria-label={tr('正在载入图片')} />}
      <div
        className="surface preview-controls"
        onDoubleClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
      >
        <Icon title={tr('缩小')} onClick={() => size(zoom / 1.28)}>
          <ZoomOut />
        </Icon>
        <input
          aria-label={tr('缩放')}
          type="range"
          value={zoom}
          min="1"
          max="6"
          step=".05"
          onChange={(e) => size(Number(e.target.value))}
        />
        <Icon title={tr('放大')} onClick={() => size(zoom * 1.28)}>
          <ZoomIn />
        </Icon>
        <i />
        <Icon title={tr('适应窗口')} onClick={() => size(1)}>
          <Scan />
        </Icon>
        {fallback && !restricted && (
          <>
            <span role="status" className="sr">
              {tr('清晰预览载入失败，暂时显示缩略图')}
            </span>
            <Icon title={tr('重新载入清晰预览')} disabled={!session.ready} onClick={() => change(false)}>
              <RefreshCw size={19} />
            </Icon>
          </>
        )}
      </div>
    </div>
  )
}
function OriginalImage({
  file,
  style,
  ready,
}: {
  file: Asset
  style: React.CSSProperties
  ready: () => void
}) {
  const ref = useRef<HTMLImageElement>(null)
  useLayoutEffect(() => {
    const el = ref.current!
    return () => el.removeAttribute('src')
  }, [])
  return (
    <img
      ref={ref}
      src={url(file.id, 'source')}
      alt=""
      draggable={false}
      className="full-resolution"
      style={style}
      onLoad={ready}
      onError={() => notify(tr('原图暂时无法载入，已保留预览'))}
    />
  )
}
function Missing({ file: a, retry }: { file: Asset; retry?: () => void }) {
  const s = useLib()
  const can = s.admin || a.status !== 'blocked'
  const message = retry
    ? tr('未能载入预览')
    : !can
      ? tr('此文件仅允许受限预览')
      : a.state === 'failed'
        ? tr('预览生成失败')
        : tr('此文件暂无预览')
  return (
    <div className="center-state missing-preview">
      <FileQuestion size={54} />
      <h2 data-full={a.name}>{a.name}</h2>
      <p>
        {ext(a.name)} · {human(a.bytes)} · {message}
      </p>
      <div className="preview-actions">
        {retry ? (
          <button className="pill" onClick={retry}>
            {tr('重新载入')}
          </button>
        ) : (
          can &&
          a.state === 'failed' && (
            <button className="pill" onClick={() => run(post('/assets/' + a.id + '/preview').then(refresh))}>
              {tr('重试预览')}
            </button>
          )
        )}
        {can ? (
          <button className="pill" onClick={() => run(download([a], s.admin))}>
            <Download size={18} />
            {tr('下载原件')}
          </button>
        ) : (
          <span>{a.reason}</span>
        )}
      </div>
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
  const [attempt, retry] = useState(0)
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
  }, [entry, a.id, zip, restricted, attempt])
  return (
    <div className="reader">
      {zip && side && (
        <div className="toc glass">
          <h3>{tr('压缩包内容')}</h3>
          {list.map((f) => (
            <button
              className={'choice ' + (entry === f ? 'chosen' : '')}
              onClick={() => open(f)}
              key={f.index}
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
              onClick={() => run(navigator.clipboard.writeText(body.text).then(() => notify(tr('已复制文本'))))}
            >
              <Copy size={18} />
              {tr('复制文本')}
            </button>
          )}
        </div>
        {err ? (
          <div className="center-state">
            <p>{err}</p>
            <button className="pill" onClick={() => retry((n) => n + 1)}>
              {tr('重新载入')}
            </button>
          </div>
        ) : body ? (
          <pre>
            {body.text}
            {restricted ? '…' : body.truncated ? tr('…仅显示前 2 MiB') : ''}
          </pre>
        ) : entry ? (
          <div className="center-state">
            <FileThumb file={{ id: '', name: entry.name, kind: 'other' }} />
            {human(entry.bytes)} · {restricted ? tr('仅可查看目录') : tr('请下载压缩包查看完整内容')}
          </div>
        ) : (
          <span className="muted">{tr('暂无内容')}</span>
        )}
        {body && <small className="muted">{restricted ? tr('受限预览 · 仅展示摘要') : tr('纯文本 · UTF-8')}</small>}
      </div>
    </div>
  )
}
function Stage({ children }: { children: React.ReactNode }) {
  return <div className="stage">{children}</div>
}
export default function Viewer() {
  const s = useLib()
  const i = s.assets.index(s.viewID)
  // Never advance the name or count until the adjacent page is ready.
  // Track intent relative to the current ID so a simultaneous removal or
  // reorder cannot turn an old absolute index into a different destination.
  const [pending, request] = useState<{ from: string; step: number }>()
  const pendingIndex = pending?.from === s.viewID && i >= 0 ? i + pending.step : -1
  const waiting = pendingIndex >= 0 && pendingIndex < s.total && s.session.ready
  const missing = waiting && s.assets.pageError(pendingIndex) !== undefined
  const locationError = i < 0 && s.assets.isError && s.session.ready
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
    ref.current?.focus({ preventScroll: true })
  }, [])
  const [origin] = useState(() => {
    const el = Array.from(document.querySelectorAll<HTMLElement>('.file')).find(
      (x) => x.dataset.asset === a?.id,
    )
    if (!el) return '50% 50%'
    const r = el.getBoundingClientRect()
    return r.left + r.width / 2 + 'px ' + (r.top + r.height / 2) + 'px'
  })
  const left = s.assets.at(i - 1),
    right = s.assets.at(i + 1)
  useLayoutEffect(() => {
    if (!s.session.ready || a?.kind !== 'image' || i < 0 || !canPrefetch()) return
    const leases: Lease[] = []
    for (const file of [left, right]) {
      if (!file || file.kind !== 'image' || !file.variants.includes('preview') || file.status === 'blocked')
        continue
      const lease = s.session.media.pool.acquire(
        { id: file.id, version: versionOf(file), variant: 'preview' },
        2,
      )
      void lease.ready.catch(() => {})
      leases.push(lease)
    }
    return () => {
      for (const lease of leases) lease.release()
    }
  }, [a?.id, a?.kind, left, right, s.session.ready, s.session.media.pool])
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
    player.current?.pause()
    s.view('')
    if (location.hash.startsWith('#/asset/')) history.replaceState(null, '', location.pathname)
  }
  function go(n: number) {
    if (i < 0) return
    if (!s.session.ready) {
      if (!s.session.online) notify(tr('网络已断开，连接后可继续查看'))
      return
    }
    const f = s.assets.at(n)
    if (!f && n >= 0 && n < s.total) {
      if (pendingIndex === n && missing) s.assets.retryPage(n)
      request({ from: s.viewID, step: n - i })
    }
    if (f) {
      request(undefined)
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
    strip.current?.querySelector('.chosen')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    return () => window.clearTimeout(timer.current)
  }, [a?.id, s.mobile])
  useEffect(() => {
    if (i < 0 || !s.session.ready) return
    s.assets.ensure(nearbyPages(i - 12, i + 12, s.total, true), i)
    if (waiting && s.assets.at(pendingIndex)) go(pendingIndex)
    else if (pending && !waiting) request(undefined)
  }, [i, s.assets.ready, s.assets.failed, s.assets.data, s.total, pendingIndex, waiting])
  useEffect(() => {
    if (!s.session.ready) request(undefined)
  }, [s.session.ready])
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        e.isComposing ||
        e.defaultPrevented ||
        e.keyCode === 229 ||
        s.dialog ||
        document.querySelector('[role=menu],.dialog-layer[open]')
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
        if (!e.repeat || !missing) go(i + (e.key === 'ArrowLeft' ? -1 : 1))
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
    if (a.kind === 'image' && (a.variants.includes('medium') || (!blocked && a.variants.includes('preview'))))
      return <Picture file={a} restricted={blocked} />
    if (av && a.variants.includes('preview'))
      return <Media file={a} target={player} start={s.previewTime} pausedStart={s.pausedStart} />
    if ((av || a.kind === 'image' || a.kind === 'pdf' || blocked) && a.state === 'queued')
      return (
        <div className="center-state">
          <LoaderCircle className="spinner" />
          {tr('正在生成预览…')}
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
        'viewer ' +
        (av ? 'cinema ' : '') +
        (idle && !info && !waiting && !locationError ? 'idle ' : '') +
        (doc ? 'document-view' : '')
      }
      style={{ transformOrigin: origin }}
      role="dialog"
      aria-modal="true"
      tabIndex={-1}
      aria-label={tr('快速查看')}
      initial={{ opacity: 0, scale: 0.8 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.87 }}
      transition={{ duration: 0.28, ease: [0.21, 0.75, 0.18, 1] }}
      onPointerMove={wake}
      onPointerDown={wake}
    >
      <header>
        <div className="row">
          <Icon title={tr('关闭')} onClick={close}>
            <X />
          </Icon>
          {doc && a.kind !== 'text' ? (
            <Icon title={tr('目录')} onClick={() => toggle(!side)}>
              <PanelLeft />
            </Icon>
          ) : (
            <span className="viewer-count">
              {i >= 0
                ? i + 1 + (s.width <= 520 ? '/' : ' / ') + s.total
                : locationError
                  ? tr('定位失败')
                  : tr('定位中…')}
            </span>
          )}
        </div>
        <b className="ellipsis" data-full={a.name}>
          {a.name}
        </b>
        <div className="row">
          <Icon
            title={a.favorite ? tr('取消收藏') : tr('添加到收藏')}
            onClick={() => run(s.batch([a], 'favorite', '', !a.favorite))}
          >
            <Heart fill={a.favorite ? 'currentColor' : 'none'} />
          </Icon>
          <Icon
            title={a.kind === 'video' ? tr('复制当前时间链接') : tr('复制站内链接')}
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
          <Icon title={tr('信息')} onClick={() => show(!info)}>
            <Info />
          </Icon>
          <Icon title={tr('下载原件')} disabled={blocked} onClick={() => run(download([a], s.admin))}>
            <Download />
          </Icon>
          {document.fullscreenEnabled && (
            <Icon
              title={full ? tr('退出全屏') : tr('全屏')}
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
          <strong>{tr('禁止使用')}</strong>
          <span className="ellipsis">{a.reason}</span>
        </div>
      )}
      {locationError && !info && (
        <div className="adjacent-status surface" role="status">
          <button
            onClick={() => {
              ref.current?.focus({ preventScroll: true })
              void s.assets.refetch()
            }}
          >
            <RefreshCw size={15} aria-hidden />
            {tr('重新定位到文件夹')}
          </button>
        </div>
      )}
      {waiting && !info && (
        <div className="adjacent-status surface" role="status">
          {missing ? (
            <button
              onClick={() => {
                ref.current?.focus({ preventScroll: true })
                s.assets.retryPage(pendingIndex)
              }}
            >
              <RefreshCw size={15} aria-hidden />
              {pendingIndex > i ? tr('下一项') : tr('上一项')}{tr('加载失败，重试')}
            </button>
          ) : (
            <span>
              <LoaderCircle size={15} aria-hidden className="spinner" />
              {tr('正在载入')}{pendingIndex > i ? tr('下一项') : tr('上一项')}…
            </span>
          )}
        </div>
      )}
      <Stage key={a.id + String(blocked) + a.state + (a.media || '')}>
        <Suspense
          fallback={
            <div className="center-state">
              <LoaderCircle className="spinner" />
            </div>
          }
        >
          {content()}
        </Suspense>
      </Stage>
      {!doc && (
        <>
          <Icon
            className="prev"
            title={tr('上一项')}
            disabled={!s.session.ready || i <= 0}
            onClick={() => go(i - 1)}
          >
            <ChevronLeft size={30} />
          </Icon>
          <Icon
            className="next"
            title={tr('下一项')}
            disabled={!s.session.ready || i < 0 || i === s.total - 1}
            onClick={() => go(i + 1)}
          >
            <ChevronRight size={30} />
          </Icon>
          <div ref={strip} className="film">
            {Array.from({ length: i < 0 ? 0 : 25 }, (_, n) => s.assets.at(i - 12 + n)).map(
              (item, n) =>
                item && (
                  <button
                    disabled={!s.session.ready}
                    key={(i - 12 + n) % 25}
                    onClick={() => go(s.assets.index(item.id))}
                    className={item.id === a.id ? 'chosen' : ''}
                    data-tip={item.name}
                    aria-label={tr('查看') + ' ' + item.name}
                  >
                    <FileThumb file={item} />
                  </button>
                ),
            )}
          </div>
        </>
      )}
    </motion.div>
  )
}
