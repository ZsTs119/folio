import { tr, quantity, useLanguage } from './i18n/locale'
import { memo, useLayoutEffect, useRef, useState, type MouseEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import * as Context from '@radix-ui/react-context-menu'
import { useVirtualizer } from '@tanstack/react-virtual'
import { AnimatePresence, motion } from 'motion/react'
import {
  Ban,
  Check,
  ChevronDown,
  ChevronRight,
  CloudOff,
  CloudUpload,
  Download,
  Eye,
  Folder,
  FolderOpen,
  FolderPlus,
  Heart,
  Image,
  Info,
  LoaderCircle,
  Layers,
  MoreHorizontal,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
  Tag,
  Trash2,
  X,
} from 'lucide-react'
import {
  RequestError,
  locationPath,
  clock,
  day,
  download,
  ext,
  folderLabel,
  human,
  kinds,
  run,
  statuses,
  type Asset,
  type Status,
  type Picked,
} from './model'
import { FileThumb, StatusGlyph, Dropdown, Icon } from './ui'
import { useLib } from './Workspace'
import { startMove } from './drag'
import { TagName, Resizer } from './Navigation'
import { Metadata } from './Metadata'
import { TrashDetails } from './Organize'
import { gridMetrics } from './layout'
import { useGridWindow } from './useGridWindow'
import type { Priority } from './mediaPool'
import { restrictedCaptions, type Picks } from './selection'
import type { Presented } from './scrub'
import { FolderTile, FolderDetails, saveFolder } from './Folders'
import { CollectionMenu, CollectionDetails, changeItems } from './Collections'
import { ResultsBar } from './Search'
import { AssetName } from './AssetName'
import { Incoming } from './Incoming'
import { useMarquee } from './marquee'

const Tile = memo(function Tile({
  file: a,
  width,
  height,
  priority,
}: {
  file: Asset
  width: number
  height: number
  priority: Priority
}) {
  useLanguage()
  const s = useLib()
  const layer = useRef<HTMLSpanElement>(null)
  const [shown, display] = useState<Presented>()
  const video = a.kind === 'video'
  const canScrub = video && a.duration > 0 && a.variants.includes('preview')
  useLayoutEffect(() => () => s.scrub.end(a.id), [a.id, a.media, s.scrub])
  return (
    <div
      className={'tile ' + (s.prefs.aspect ? 'aspect' : '')}
      data-explore-tip={canScrub ? 'scrub' : undefined}
      onPointerMove={(e) => {
        if (
          !canScrub ||
          !layer.current ||
          e.pointerType !== 'mouse' ||
          e.buttons ||
          !s.session.ready ||
          s.viewID ||
          s.guide.page ||
          s.dialog ||
          s.settings ||
          s.popup ||
          s.uploadOpen ||
          s.reviewing ||
          s.drop
        )
          return
        s.scrub.move(a.id, layer.current, e.clientX, a.duration / 1000, display, () => s.guide.used('scrub'))
      }}
      onPointerLeave={() => s.scrub.end(a.id)}
    >
      <FileThumb
        file={a}
        priority={priority}
        box={{ width, height, contain: s.prefs.aspect, dpr: s.session.dpr }}
      />
      {video && <VideoTiming layer={layer} active={canScrub} file={a} shown={shown} width={width} />}
      {a.state === 'queued' && <LoaderCircle size={16} className="processing spinner" />}
      {a.status === 'blocked' && (
        <span className="blocked">
          <Ban size={13} />
          {tr('禁止使用')}
        </span>
      )}
    </div>
  )
})
function VideoTiming({
  file,
  layer,
  active,
  shown,
  width,
}: {
  file: Asset
  layer: React.RefObject<HTMLSpanElement | null>
  active: boolean
  shown?: Presented
  width: number
}) {
  const total = file.duration ? clock(file.duration / 1000) : ext(file.name)
  const stamped = shown ? clock(shown.at) + ' / ' + clock(shown.duration) : total
  return (
    <>
      {active && (
        <span
          ref={layer}
          className="scrub-layer"
          aria-hidden
          style={
            shown
              ? ({ '--progress': (100 * shown.at) / shown.duration + '%' } as React.CSSProperties)
              : undefined
          }
        />
      )}
      <span className={'timing' + (shown ? ' reading' : '')} aria-label={stamped}>
        <Play fill="white" size={12} aria-hidden />
        <span>{shown && width < stamped.length * 7.4 + 28 ? clock(shown.at) : stamped}</span>
      </span>
    </>
  )
}
const Row = memo(function Row({ asset: a, priority }: { asset: Asset; priority: Priority }) {
  useLanguage()
  const s = useLib()
  const author = s.tree.people.find((x) => x.id === a.owner)
  return (
    <>
      <FileThumb
        file={a}
        priority={priority}
        box={{ width: 51, height: 38, contain: false, dpr: s.session.dpr }}
      />
      <AssetName list name={a.name} title={a.title} />
      <span className="ellipsis muted">{kinds[a.kind]}</span>
      <span className="ellipsis muted">{human(a.bytes)}</span>
      <span className="ellipsis muted">{author?.name}</span>
      <span className="ellipsis muted">{day(a.created)}</span>
      {a.status !== 'none' && <StatusGlyph status={a.status} />}
    </>
  )
})
function contextFiles(s: ReturnType<typeof useLib>, item: Asset) {
  return s.selectedIDs.has(item.id) ? s.selected : [item]
}
function GalleryState({ cols }: { cols: number }) {
  const s = useLib()
  const { assets, filtered } = s
  if (!s.session.online)
    return (
      <div className="center-state" role="status">
        <CloudOff size={46} />
        <strong>{tr('网络已断开')}</strong>
        <span>{tr('连接恢复后会自动更新当前位置')}</span>
        <button className="pill" onClick={s.session.reconnect}>
          <RefreshCw size={16} />
          {tr('重新连接')}
        </button>
      </div>
    )
  if (assets.isLoading || s.catalog.isLoading)
    return (
      <div className="skeleton" style={{ gridTemplateColumns: 'repeat(' + cols + ',1fr)' }}>
        {Array.from({ length: Math.min(cols * 3, 24) }, (_, i) => (
          <i key={i} />
        ))}
      </div>
    )
  if (assets.error instanceof RequestError && [403, 404].includes(assets.error.code))
    return (
      <div className="center-state">
        <strong>{tr('无法访问此位置')}</strong>
        <button className="blue" onClick={() => s.folderGo('')}>
          {tr('返回素材库')}
        </button>
      </div>
    )
  if (assets.isError || (s.catalog.isError && !s.catalog.data))
    return (
      <div className="center-state">
        <CloudOff size={50} />
        <strong>{tr('未能载入素材')}</strong>
        <span>{tr('请检查网络连接后重试')}</span>
        <button
          className="pill"
          onClick={() => {
            assets.refetch()
            s.catalog.refetch()
          }}
        >
          <RefreshCw size={16} />
          {tr('重新载入')}
        </button>
      </div>
    )
  if (filtered)
    return (
      <div className="center-state">
        <Search size={47} />
        <strong>
          {s.local && !s.filter.global
            ? (s.collection ? tr('当前选集') : s.folder ? tr('当前文件夹') : tr('当前位置')) + tr('没有匹配项')
            : tr('没有匹配的素材')}
        </strong>
        {s.local && !s.filter.global && s.globalCount.data?.total ? (
          <button className="blue" onClick={() => s.changeScope(true)}>
            {tr('在全部素材中查看')} {quantity(s.globalCount.data.total, '项')} <ChevronRight size={18} />
          </button>
        ) : (
          <button className="pill" onClick={s.clearSearch}>
            {tr('清除筛选条件')}
          </button>
        )}
        {s.local && !s.filter.global && s.globalCount.isError && (
          <button onClick={() => s.globalCount.refetch()}>{tr('重新查询全库数量')}</button>
        )}
      </div>
    )
  if (s.collection)
    return (
      <div className="center-state">
        <strong>{tr('选集里还没有素材')}</strong>
        <button className="blue" onClick={() => s.folderGo('')}>
          {tr('浏览全部素材')}
        </button>
      </div>
    )
  if (s.folder && s.filter.deep && s.folder.children)
    return (
      <div className="center-state">
        <strong>{tr('此目录树还没有素材')}</strong>
        <button className="blue" onClick={() => s.goto({ ...s.filter, deep: false })}>
          {tr('查看')} {quantity(s.folder.children, '个子文件夹')}
        </button>
      </div>
    )
  if (s.filter.scope === 'favorites')
    return (
      <div className="center-state">
        <Heart size={48} />
        <strong>{tr('还没有收藏')}</strong>
        <button className="pill" onClick={() => s.folderGo('')}>
          {tr('浏览全部素材')}
        </button>
      </div>
    )
  return (
    <div className="center-state">
      <Folder size={56} />
      <strong>
        {s.filter.scope === 'recent' ? tr('最近 30 天没有新素材') : s.folder ? tr('文件夹是空的') : tr('还没有素材')}
      </strong>
      <span>{tr('将文件或文件夹拖到这里')}</span>
      <button className="pill" onClick={() => s.pick(false)}>
        {tr('选择文件')}
      </button>
    </div>
  )
}

// Give replaceable trees their own lifetime. The outer canvas and scroll
// observer stay mounted when the page, skeleton or empty state goes away.
function PassingTile({ file }: { file: Asset }) {
  return (
    <>
      <div className="tile in-transit">
        {file.kind === 'video' && (
          <span className="timing">
            <Play fill="white" size={12} aria-hidden />
            {file.duration ? clock(file.duration / 1000) : ext(file.name)}
          </span>
        )}
        {file.status === 'blocked' && (
          <span className="blocked">
            <Ban size={13} />
            {tr('禁止使用')}
          </span>
        )}
      </div>
      <span className="filename ellipsis" data-full={file.title || file.name}>
        {file.title || file.name}
      </span>
    </>
  )
}
function PendingCell({ list }: { list: boolean }) {
  return (
    <div aria-hidden className={'file page-placeholder ' + (list ? 'list-file' : 'grid-file')}>
      <div className="tile" />
    </div>
  )
}
function SelectedBadge() {
  return (
    <span className="check">
      <Check size={15} />
    </span>
  )
}
function WindowRows({ height, children }: { height: number; children: React.ReactNode }) {
  return (
    <div className="virtual" style={{ height }}>
      {children}
    </div>
  )
}
function WindowRow({ style, children }: { style: React.CSSProperties; children: React.ReactNode }) {
  return (
    <div className="grid-row" style={style}>
      {children}
    </div>
  )
}
function AssetCell(props: React.ComponentPropsWithoutRef<'div'> & { 'data-asset': string }) {
  const ref = useRef<HTMLDivElement>(null)
  const previous = useRef(props['data-asset'])
  useLayoutEffect(() => {
    // React restores focus during the commit. Release it after that restore
    // if a virtual slot now represents a different asset.
    if (previous.current !== props['data-asset'] && ref.current === document.activeElement)
      ref.current?.blur()
    previous.current = props['data-asset']
  }, [props['data-asset']])
  return <div ref={ref} {...props} />
}
export function Gallery() {
  const s = useLib()
  const [{ w, h }, setSize] = useState({ w: 0, h: 0 })
  const container = s.container
  const last = useRef(0)
  const pendingArrow = useRef<{ index: number; range: boolean } | undefined>(undefined)
  const focusFrame = useRef(0)
  const blockUntil = useRef(0)
  const clickTimer = useRef<number | undefined>(undefined)
  const target = useRef('')
  const [menu, setMenu] = useState('')
  const activeFile = menu ? s.items.find((a) => a.id === menu) : undefined
  const beforeClick = useRef<Picks | undefined>(undefined)
  const { assets, total, prefs, selectedIDs } = s
  const count = s.children.length
  const folderGrid = !!count && !total && !prefs.list && s.width >= 1240
  const grid = gridMetrics(
    s.width,
    folderGrid ? w * 0.836 : w,
    (count || s.rules || (s.collection && !s.filter.global)) && !s.mobile ? prefs.zoom * 1.32 : prefs.zoom,
    prefs.list,
  )
  const { gap: g, cols, tileW } = grid
  const wide = !s.mobile && !prefs.list && (s.rules || (s.collection && !s.filter.global)) && !count
  const height =
    count && !total && !prefs.list
      ? Math.round(Math.max(121, Math.min(235, tileW * 0.79 + 35)))
      : wide
        ? Math.round(tileW / 1.44 + 73)
        : grid.height
  const { drag, start: startBox } = useMarquee(s, {
    columns: cols,
    gap: g,
    tileWidth: tileW,
    rowHeight: height,
    folders: count,
    total,
    list: prefs.list,
  })
  const box = drag?.box
  const entries = total + count
  const rowCount = Math.ceil(entries / cols)
  const at = (i: number) => (i < count ? s.children[i] : assets.at(i - count))
  const virtual = useVirtualizer({
    count: rowCount,
    getScrollElement: () => container.current,
    estimateSize: () => height,
    overscan: 3,
  })
  useLayoutEffect(() => {
    const el = container.current
    if (!el) return
    const resize = () => setSize({ w: Math.max(1, el.clientWidth - 20), h: el.clientHeight })
    resize()
    const obs = new ResizeObserver(resize)
    obs.observe(el)
    return () => obs.disconnect()
  }, [container])
  useLayoutEffect(() => {
    virtual.measure()
  }, [height])
  const {
    visible,
    top,
    forward,
    rushing,
    onScroll,
    onFocus,
    release: releaseLanding,
  } = useGridWindow(s, virtual, { columns: cols, rowHeight: height, width: w, height: h, folders: count })
  const retry = assets.pageError(
    Math.floor(Math.max(0, top - 8) / height) * cols - count,
    Math.ceil((top + h - 8) / height) * cols - count - 1,
  )
  const slots = Math.max(visible.length, Math.ceil(h / Math.max(1, height)) + 7)
  useLayoutEffect(() => {
    last.current = 0
    beforeClick.current = undefined
    target.current = ''
    pendingArrow.current = undefined
    return () => {
      clearTimeout(clickTimer.current)
      cancelAnimationFrame(focusFrame.current)
    }
  }, [s.filter, s.query])
  function pick(e: MouseEvent, a: Asset, k: number) {
    const mod = e.ctrlKey || e.metaKey
    if (e.detail === 1) {
      clearTimeout(clickTimer.current)
      beforeClick.current = selectedIDs.has(a.id) && s.ids.length > 1 ? s.selection.picks : undefined
      if (beforeClick.current)
        clickTimer.current = window.setTimeout(() => {
          beforeClick.current = undefined
        }, 600)
    }
    let ids = [a.id]
    if (e.shiftKey) {
      s.selectRange(last.current, k)
      return
    } else {
      last.current = k
      if (mod) ids = s.ids.includes(a.id) ? s.ids.filter((i) => i !== a.id) : [...s.ids, a.id]
    }
    s.setIDs(ids)
    if (s.mobile && !mod && !e.shiftKey) s.reveal(a)
  }
  function keyboard(e: React.KeyboardEvent, index: number) {
    if (e.nativeEvent.isComposing || e.defaultPrevented || s.dialog || s.viewID) return
    const entry = at(index)
    if (!entry) return
    if ('kind' in entry && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault()
      e.stopPropagation()
      if (e.key === 'Enter' && /Mac/.test(navigator.platform)) s.ask({ type: 'rename', items: [entry] })
      else s.reveal(entry)
      return
    }
    const direction: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -cols,
      ArrowDown: cols,
    }
    if (!(e.key in direction) || e.altKey || e.metaKey || e.ctrlKey) return
    e.preventDefault()
    const next = Math.max(0, Math.min(index + direction[e.key], entries - 1))
    focusAt(next, e.shiftKey)
  }
  function focusAt(next: number, range: boolean) {
    const file = at(next)
    virtual.scrollToIndex(Math.floor(next / cols), { align: 'auto' })
    if (!file) {
      pendingArrow.current = { index: next, range }
      return
    }
    pendingArrow.current = undefined
    if ('kind' in file) {
      const k = next - count
      if (range) s.selectRange(last.current, k)
      else {
        last.current = k
        s.setIDs([file.id])
      }
    } else s.selectFolder(file.id)
    cancelAnimationFrame(focusFrame.current)
    focusFrame.current = requestAnimationFrame(() =>
      container.current
        ?.querySelector<HTMLElement>('[data-asset="' + file.id + '"],[data-dir="' + file.id + '"]')
        ?.focus({ preventScroll: true }),
    )
  }
  useLayoutEffect(() => {
    const pending = pendingArrow.current
    if (!pending) return
    if (s.viewID || pending.index >= entries) {
      pendingArrow.current = undefined
      return
    }
    if (at(pending.index)) focusAt(pending.index, pending.range)
  }, [assets.data, s.viewID, entries])
  return (
    <>
      <ResultsBar />
      <Context.Root
        onOpenChange={(open) => {
          const id = open ? target.current : ''
          setMenu(id)
          if (!id) return
          s.scrub.end()
          if (!selectedIDs.has(id)) {
            last.current = assets.index(id)
            s.setIDs([id])
          }
          if (s.mobile) blockUntil.current = performance.now() + 500
        }}
      >
        <Context.Trigger asChild>
          <div
            className={'canvas' + (wide ? ' spacious' : '') + (folderGrid ? ' folder-view' : '')}
            ref={container}
            onScroll={onScroll}
            onFocusCapture={(e) => onFocus(e.target)}
            onWheelCapture={() => {
              pendingArrow.current = undefined
              releaseLanding()
            }}
            onPointerDownCapture={(e) => {
              pendingArrow.current = undefined
              releaseLanding()
              target.current = (e.target as Element).closest<HTMLElement>('[data-asset]')?.dataset.asset || ''
            }}
            onContextMenuCapture={(e) => {
              target.current = (e.target as Element).closest<HTMLElement>('[data-asset]')?.dataset.asset || ''
            }}
            onKeyDownCapture={releaseLanding}
            style={{ '--gutter': g + 'px' } as React.CSSProperties}
            onPointerDown={startBox}
          >
            {!entries || (s.catalog.isError && !s.catalog.data) || assets.isError ? (
              <GalleryState key={assets.isLoading || s.catalog.isLoading ? 'loading' : 'empty'} cols={cols} />
            ) : (
              <WindowRows height={virtual.getTotalSize() + 8}>
                {visible.map((row) => (
                  <WindowRow
                    // In a rapid reverse scan React would move every existing
                    // sibling to recycle the last row as the first. Keep
                    // decoded rows in reading order and recycle empty slots.
                    key={rushing && !forward && at(row.index * cols) ? row.index : row.index % slots}
                    style={{
                      transform: 'translateY(' + (row.start + 8) + 'px)',
                      gridTemplateColumns: 'repeat(' + cols + ',minmax(0,1fr))',
                      gap: g + 'px',
                    }}
                  >
                    {Array.from({ length: Math.min(cols, entries - row.index * cols) }, (_, i) => {
                      const pos = row.index * cols + i
                      const a = at(pos)
                      if (!a) return <PendingCell key={'empty-' + i} list={prefs.list} />
                      const priority: Priority =
                        row.start + row.size > top && row.start < top + h
                          ? 1
                          : row.start > top === forward
                            ? 2
                            : 3
                      if (!('kind' in a))
                        return <FolderTile key={a.id} folder={a} arrow={(e) => keyboard(e, pos)} />
                      const k = pos - count,
                        selected = drag
                          ? drag.range.includes(k) || (drag.append && selectedIDs.has(a.id))
                          : selectedIDs.has(a.id)
                      return (
                        <AssetCell
                          key={i}
                          data-asset={a.id}
                          data-move-target={
                            s.collection?.edit && !s.filtered && !s.filter.sort ? 'sort:' + a.id : undefined
                          }
                          className={
                            'file ' +
                            (prefs.list ? 'list-file' : 'grid-file') +
                            (selected ? ' selected' : '') +
                            (s.drop === 'sort:' + a.id ? ' insert-before' : '')
                          }
                          role="button"
                          tabIndex={0}
                          aria-label={a.name}
                          aria-description={a.title || undefined}
                          aria-pressed={selected}
                          draggable={false}
                          onPointerDown={(e) => startMove(e, s, { assets: contextFiles(s, a) })}
                          onClick={(e) => {
                            if (performance.now() >= blockUntil.current) pick(e, a, k)
                          }}
                          onKeyDown={(e) => keyboard(e, pos)}
                          onDoubleClick={(e) => {
                            const time = (e.target as Element).closest('.tile') ? s.scrub.take(a.id) : null
                            s.reveal(a, time, time !== null)
                            if (beforeClick.current?.ids.includes(a.id) && beforeClick.current.ids.length > 1)
                              s.selection.restore(beforeClick.current)
                            beforeClick.current = undefined
                          }}
                        >
                          {prefs.list ? (
                            <Row asset={a} priority={priority} />
                          ) : (
                            <>
                              {rushing && !s.session.media.pool.hasThumbnail(a) ? (
                                <PassingTile file={a} />
                              ) : (
                                <>
                                  <Tile
                                    file={a}
                                    width={tileW}
                                    height={tileW / (wide ? 1.44 : 1.196)}
                                    priority={priority}
                                  />
                                  <AssetName name={a.name} title={a.title} />
                                </>
                              )}
                              {selected && (drag ? drag.range.size > 1 : s.selected.length > 1) && (
                                <SelectedBadge />
                              )}
                            </>
                          )}
                        </AssetCell>
                      )
                    })}
                  </WindowRow>
                ))}
                {box && drag && (
                  <div
                    className="rubber"
                    aria-hidden
                    style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
                  >
                    {drag.range.size > 0 && <span>{drag.range.size}</span>}
                  </div>
                )}
                {retry !== undefined && s.session.ready && !s.viewID && (
                  <button
                    className="surface page-retry"
                    style={{
                      top: Math.min(
                        top + h - 24,
                        Math.max(top + 24, (Math.floor((retry + count) / cols) + 0.5) * height + 8),
                      ),
                    }}
                    onClick={() => assets.retryPage(retry)}
                  >
                    <RefreshCw size={15} aria-hidden />
                    {tr('重新载入此页')}
                  </button>
                )}
              </WindowRows>
            )}
          </div>
        </Context.Trigger>
        <Incoming boxing={!!box} />
        <Context.Portal>
          {activeFile ? (
            <FileMenu file={activeFile} />
          ) : (
            <Context.Content className="menu surface" collisionPadding={8}>
              <Context.Item
                className="choice"
                onSelect={() => s.ask({ type: 'create', parent: s.filter.folder })}
              >
                <FolderPlus size={18} />
                {tr('新建文件夹')}
              </Context.Item>
              <Context.Item className="choice" onSelect={() => s.pick(false)}>
                <CloudUpload size={18} />
                {tr('上传文件…')}
              </Context.Item>
              <Context.Item className="choice" onSelect={() => s.pick(true)}>
                <FolderOpen size={18} />
                {tr('上传文件夹…')}
              </Context.Item>
              <Context.Item className="choice" onSelect={() => s.layout({ list: !prefs.list })}>
                {prefs.list ? tr('网格显示') : tr('列表显示')}
              </Context.Item>
              <Context.Item className="choice" onSelect={() => s.panel('filter')}>
                {tr('筛选…')}
              </Context.Item>
            </Context.Content>
          )}
        </Context.Portal>
      </Context.Root>
    </>
  )
}

function FileMenu({ file: a }: { file: Asset }) {
  const s = useLib(),
    rows = contextFiles(s, a)
  const one = rows.length === 1,
    starred = rows.every((x) => x.favorite)
  return (
    <Context.Content className="menu surface" collisionPadding={8}>
      {one && (
        <Context.Item className="choice" onSelect={() => s.reveal(a)}>
          <Eye size={18} />
          <span className="ellipsis">{tr('快速查看')}</span>
          <kbd>{tr('空格')}</kbd>
        </Context.Item>
      )}
      <Context.Item
        className="choice"
        disabled={!rows.some((x) => s.admin || x.status !== 'blocked')}
        onSelect={() => run(download(rows, s.admin))}
      >
        <Download size={18} />
        {one ? tr('下载原件') : tr('批量下载')}
      </Context.Item>
      <CollectionMenu rows={rows} file={a} />
      <div className="rule" />
      <Context.Item className="choice" onSelect={() => run(s.batch(rows, 'favorite', '', !starred))}>
        <Heart size={18} />
        {starred ? tr('取消收藏') : tr('添加到收藏')}
      </Context.Item>
      {s.width < 600 ? (
        <Context.Item className="choice" onSelect={() => s.ask({ type: 'changeTags', items: rows })}>
          <Tag size={17} />
          <span className="ellipsis">{tr('标签…')}</span>
        </Context.Item>
      ) : (
        <Context.Sub>
          <Context.SubTrigger className="choice">
            <Tag size={17} />
            <span className="ellipsis">{tr('标签')}</span>
            <ChevronRight size={16} />
          </Context.SubTrigger>
          <Context.Portal>
            <Context.SubContent className="menu surface tag-submenu" collisionPadding={8} sideOffset={8}>
              {s.tree.tags.map((t) => {
                const on = rows.every((x) => x.tags.includes(t.id))
                return (
                  <Context.Item
                    className="choice"
                    key={t.id}
                    onSelect={() => run(s.batch(rows, 'tag', t.id, !on))}
                  >
                    <TagName tag={t} />
                    {on && <Check size={16} />}
                  </Context.Item>
                )
              })}
              <div className="rule" />
              <Context.Item className="choice" onSelect={() => s.ask({ type: 'newTag', items: rows })}>
                <Plus size={16} />
                {tr('新建标签…')}
              </Context.Item>
            </Context.SubContent>
          </Context.Portal>
        </Context.Sub>
      )}
      {one && (
        <Context.Item className="choice" onSelect={() => s.ask({ type: 'rename', items: rows })}>
          <Pencil size={17} />
          {tr('重命名')}
        </Context.Item>
      )}
      {!one && (
        <Context.Item className="choice" onSelect={() => s.ask({ type: 'renameBatch', items: rows })}>
          <Pencil size={17} />
          {tr('批量重命名')}
        </Context.Item>
      )}
      <Context.Item className="choice" onSelect={() => s.ask({ type: 'move', items: rows })}>
        <Folder size={17} />
        {tr('移动到…')}
      </Context.Item>
      <div className="rule" />
      {one && (
        <Context.Item className="choice" onSelect={() => s.openInFolder(a)}>
          <FolderOpen size={17} />
          {tr('在文件夹中显示')}
        </Context.Item>
      )}
      {one &&
        a.status !== 'blocked' &&
        a.variants.includes('thumb') &&
        locationPath(s.tree.folders, a.folder).map((f) => (
          <Context.Item key={f.id} className="choice" onSelect={() => run(saveFolder(f, { cover: a.id }))}>
            <span className="ellipsis" data-full={tr('用作「') + f.name + tr('」封面')}>
              {tr('用作「')}{f.name}{tr('」封面')}
            </span>
          </Context.Item>
        ))}
      <Context.Item className="choice" onSelect={() => s.showRight(true)}>
        <Info size={17} />
        {tr('详细信息')}
      </Context.Item>
      {s.admin && (
        <Context.Item className="choice red" onSelect={() => s.ask({ type: 'delete', items: rows })}>
          <Trash2 size={17} />
          {tr('移到回收站')}
        </Context.Item>
      )}
    </Context.Content>
  )
}
function PathButton(props: React.ComponentPropsWithoutRef<'button'>) {
  return <button type="button" {...props} />
}
export function SelectionBar() {
  const s = useLib(),
    rows = s.selected,
    count = rows.length - (s.admin ? 0 : s.selection.summary.banned.length)
  const fav = s.selection.summary.favorite
  const more = s.total > s.items.length
  const shortPath = s.fpath.length > (s.mobile ? (more ? 1 : 2) : s.compact ? 4 : 6)
  const loadLabel = tr('已载入') + ' ' + s.items.length + ' ' + tr('项 / 全部结果') + ' ' + quantity(s.total, '项')
  return (
    <div className="bottom-bar">
      {s.selection.selecting && (
        <button className="selecting pill surface" onClick={s.selection.cancel}>
          {tr('正在选择，取消')}
        </button>
      )}
      <AnimatePresence mode="wait">
        {rows.length > 1 ? (
          <motion.div
            key="multiple"
            className="surface selected-bar"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
          >
            <div className="selection-status">
              <span>
                {tr('已选')} {quantity(rows.length, '项')}{s.fixed && <small className="muted fixed-label">{tr('已固定范围')}</small>}
              </span>
              {more && (
                <button className="blue" aria-label={loadLabel} onClick={() => run(s.selectAll())}>
                  <span>{tr('已载入')} {quantity(s.items.length, '项')}</span>
                  <span aria-hidden>/</span>
                  <span>{tr('全部结果')} {quantity(s.total, '项')}</span>
                </button>
              )}
            </div>
            <div className="selection-actions">
              <i />
              <button data-explore-tip="multi" onClick={() => s.ask({ type: 'addCollection', items: rows })}>
                <Layers size={19} />
                {tr('加入选集')}
              </button>
              <button onClick={() => s.ask({ type: 'changeTags', items: rows })}>
                <Tag size={20} />
                {tr('标签')}
              </button>
              <button onClick={() => s.ask({ type: 'move', items: rows })}>
                <Folder size={20} />
                {tr('移动')}
              </button>
              <i />
              <button onClick={() => s.ask({ type: 'renameBatch', items: rows })}>
                <Pencil size={18} />
                {tr('重命名')}
              </button>
              <button disabled={!count} onClick={() => run(download(rows, s.admin))}>
                <Download size={20} />
                {tr('下载')} {quantity(count, '项')}
              </button>
            </div>
            <div className="selection-tools">
              <Dropdown
                label={tr('更多操作')}
                trigger={<MoreHorizontal size={19} />}
                options={[
                  { text: fav ? tr('取消收藏') : tr('添加到收藏'), do: () => run(s.batch(rows, 'favorite', '', !fav)) },
                  ...(s.collection?.edit && !s.filter.global
                    ? [
                        {
                          text: tr('移出选集'),
                          do: () =>
                            run(
                              changeItems(s.collection!, 'remove', rows, '', s.retainUnfinished).then(() =>
                                s.setIDs([]),
                              ),
                            ),
                        },
                      ]
                    : []),
                  { text: tr('全选所有结果'), do: () => run(s.selectAll()) },
                ]}
              />
              {s.admin && (
                <Icon title={tr('移到回收站')} onClick={() => s.ask({ type: 'delete', items: rows })}>
                  <Trash2 size={20} />
                </Icon>
              )}
              <Icon title={tr('取消选择')} onClick={() => s.setIDs([])}>
                <X size={19} />
              </Icon>
            </div>
          </motion.div>
        ) : (
          <motion.div key="normal" className="zoom-row" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
            <span className="crumbs ellipsis">
              {more && (
                <PathButton
                  className="blue ellipsis"
                  data-full={loadLabel}
                  aria-label={loadLabel}
                  onClick={() => run(s.selectAll())}
                >
                  {s.mobile && s.fpath.length ? (
                    s.items.length + ' / ' + s.total
                  ) : s.mobile && !s.prefs.list && s.width < 425 ? (
                    <>
                      <span>{tr('已载入')} {quantity(s.items.length, '项')}</span>
                      <span>{tr('全部结果')} {quantity(s.total, '项')}</span>
                    </>
                  ) : (
                    loadLabel
                  )}
                </PathButton>
              )}
              {shortPath && (
                <Dropdown
                  label={tr('查看文件夹路径')}
                  align="start"
                  trigger={<MoreHorizontal size={18} />}
                  options={s.fpath.map((f) => ({
                    text: f.name,
                    on: f.id === s.filter.folder,
                    do: () => s.folderGo(f.id),
                  }))}
                />
              )}
              {(shortPath ? s.fpath.slice(-1) : s.fpath).map((f, i) => (
                <PathButton
                  className="ellipsis"
                  key={f.id}
                  data-full={f.name}
                  onClick={() => s.folderGo(f.id)}
                >
                  {i > 0 || shortPath ? '›  ' : ''}
                  {f.name}
                </PathButton>
              ))}
            </span>
            {!s.prefs.list && (
              <>
                <Image size={19} />
                <input
                  data-tip={tr('缩略图大小')}
                  aria-label={tr('缩略图大小')}
                  type="range"
                  min="116"
                  max="340"
                  value={s.prefs.zoom}
                  onChange={(e) => s.layout({ zoom: Number(e.target.value) })}
                />
                <Image size={22} />
              </>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

function LocationInfo({ children, busy = false }: { children: React.ReactNode; busy?: boolean }) {
  return (
    <div className="location" role={busy ? 'status' : undefined}>
      {children}
    </div>
  )
}
function ItemInfo({ children }: { children: React.ReactNode }) {
  return <div className="item-info">{children}</div>
}
function Restrictions({ rows }: { rows: Picked[] }) {
  const s = useLib()
  const [page, change] = useState(0)
  const current = Math.min(page, Math.floor((rows.length - 1) / 20))
  const chunk = rows.slice(current * 20, (current + 1) * 20)
  const missing = chunk.filter((r) => !r.name && r.selection)
  const { data: captions } = useQuery({
    queryKey: ['library', s.user.id, s.user.role, 'restrictions', missing.map((r) => [r.id, r.selection])],
    queryFn: ({ signal }) => restrictedCaptions(missing, signal),
    enabled: !!missing.length && s.session.ready,
    gcTime: 0,
    refetchOnWindowFocus: false,
  })
  return (
    <section className="banned">
      <h3 className="row">
        <Ban size={18} className="red" />
        {rows.length} {tr('项禁止使用')}
      </h3>
      {chunk.map((b, i) => (
        <button key={b.id} className="row" onClick={() => s.setIDs([b.id])}>
          <span>
            <FileThumb file={b} />
          </span>
          <div className="grow">
            <div className="ellipsis" data-full={b.name || captions?.[b.id]}>
              {b.name || captions?.[b.id] || tr('受限素材') + ' ' + (current * 20 + i + 1)}
            </div>
            <small className="muted">{b.reason}</small>
          </div>
        </button>
      ))}
      {rows.length > 20 && (
        <nav className="row batch-pages" aria-label={tr('受限素材分页')}>
          <button className="blue" disabled={!current} onClick={() => change(current - 1)}>
            {tr('上一页')}
          </button>
          <small className="muted">
            {current + 1} / {Math.ceil(rows.length / 20)}
          </small>
          <button
            className="blue"
            disabled={(current + 1) * 20 >= rows.length}
            onClick={() => change(current + 1)}
          >
            {tr('下一页')}
          </button>
        </nav>
      )}
    </section>
  )
}
export function Inspector() {
  const s = useLib()
  const a = s.selection.primary
  const first = s.selected[0]
  const collection = !first && !s.filter.global ? s.collection : undefined
  const folder = !s.trash && !first && !collection ? s.inspected : undefined
  // Switching to a drawer must not discard the current folder's description or rule edits.
  if (!s.right && !folder) return null
  const { banned, byKind, bytes: size, tags, status } = s.selection.summary
  const one = s.selected.length === 1
  const account = s.tree.people.find((p) => p.id === a?.owner)
  const values: Status[] = s.admin ? ['none', 'candidate', 'approved', 'retired', 'blocked'] : ['candidate']
  const canStatus = s.admin || status === 'none'
  const currentTags = s.tree.tags.filter((t) => tags.has(t.id))
  const pickStatus = first && (
    <div className="status-block">
      <div className="row">
        <span className="muted grow">{tr('使用状态')}</span>
        {canStatus ? (
          <Dropdown
            label={tr('设置状态')}
            options={values.map((st) => ({
              text: statuses[st],
              icon: <StatusGlyph status={st} />,
              on: status === st,
              line: st === 'blocked',
              do: () => s.mark(s.selected, st),
            }))}
            trigger={
              <span className="token">
                <StatusGlyph status={first.status} />
                {status ? statuses[status] : tr('多种状态')}
                <ChevronDown size={15} />
              </span>
            }
          />
        ) : (
          <span className="token">
            <StatusGlyph status={first.status} />
            {one ? statuses[first.status] : tr('不可更改')}
          </span>
        )}
      </div>
      {one && first.reason && <p className="muted reason">{tr('原因')}　{first.reason}</p>}
    </div>
  )
  const tagArea = first && (
    <div className="tag-area">
      <header className="row">
        <h3 className="grow">{one ? tr('标签') : tr('共同标签')}</h3>
        <Icon title={tr('编辑标签')} onClick={() => s.ask({ type: 'changeTags', items: s.selected })}>
          <Plus size={18} />
        </Icon>
      </header>
      <div className="tag-line">
        {currentTags.map((t) => (
          <button key={t.id} className="token" onClick={() => s.toggleTag(t.id)}>
            <TagName tag={t} />
          </button>
        ))}
      </div>
    </div>
  )
  return (
    <aside className="inspector" hidden={!s.right}>
      {!s.compact && <Resizer side="right" />}
      <div className="details-body">
        {s.trash ? (
          <TrashDetails />
        ) : collection ? (
          <CollectionDetails collection={collection} />
        ) : folder ? (
          <FolderDetails key={folder.id} folder={folder} />
        ) : !first ? (
          <LocationInfo>
            <Folder size={60} strokeWidth={1.1} />
            <h2>{s.title}</h2>
            {s.folder && <p className="muted">{folderLabel(s.tree.folders, s.folder.id)}</p>}
            <span className="muted">{quantity(s.total, '项')}</span>
            {s.folder && (
              <button className="pill" onClick={() => s.ask({ type: 'create', parent: s.folder?.id })}>
                <FolderPlus size={17} />
                {tr('新建子文件夹')}
              </button>
            )}
          </LocationInfo>
        ) : one && !a ? (
          <LocationInfo busy>{tr('正在读取素材…')}</LocationInfo>
        ) : one && a ? (
          <ItemInfo key={a.id}>
            <button className="inspector-img" aria-label={tr('快速查看') + ' ' + a.name} onClick={() => s.reveal(a)}>
              <FileThumb file={a} medium />
              {['video', 'audio'].includes(a.kind) && (
                <span className="play">
                  <Play fill="white" />
                </span>
              )}
            </button>
            <h2>{a.title || a.name}</h2>
            {a.title && <p className="muted">{a.name}</p>}
            <button className="muted path" onClick={() => s.openInFolder(a)}>
              {folderLabel(s.tree.folders, a.folder)}
            </button>
            <dl>
              <dt>{tr('格式')}</dt>
              <dd>{ext(a.name)}</dd>
              {!!a.width && (
                <>
                  <dt>{tr('尺寸')}</dt>
                  <dd>
                    {a.width} × {a.height}
                  </dd>
                </>
              )}
              {!!a.duration && (
                <>
                  <dt>{tr('时长')}</dt>
                  <dd>{clock(a.duration / 1000)}</dd>
                </>
              )}
              <dt>{tr('大小')}</dt>
              <dd>{human(size)}</dd>
              <dt>{tr('上传人')}</dt>
              <dd>{account?.name}</dd>
              <dt>{tr('上传日期')}</dt>
              <dd>{day(a.created)}</dd>
            </dl>
            {pickStatus}
            {tagArea}
            <Metadata file={a} />
            {s.compact && (
              <div className="row">
                <button
                  className="pill"
                  disabled={!s.admin && !!banned.length}
                  onClick={() => run(download(s.selected, s.admin))}
                >
                  {tr('下载')}
                </button>
                <button
                  className="pill"
                  onClick={() => run(s.batch(s.selected, 'favorite', '', !a.favorite))}
                >
                  {a.favorite ? tr('取消收藏') : tr('添加到收藏')}
                </button>
              </div>
            )}
          </ItemInfo>
        ) : (
          <>
            <div className="stack">
              {s.selected
                .slice(0, 3)
                .reverse()
                .map((v) => (
                  <div key={v.id}>
                    <FileThumb file={s.items.find((item) => item.id === v.id) ?? v} />
                  </div>
                ))}
            </div>
            <div className="multi-summary">
              <h1>{tr('已选')} {quantity(s.selected.length, '项')}</h1>
              <p className="muted">
                {Array.from(byKind.entries())
                  .map(([k, n]) => kinds[k] + ' ' + n)
                  .join(' · ')}{' '}
                · {human(size)}
              </p>
            </div>
            {!!banned.length && <Restrictions rows={banned} />}
            {canStatus && pickStatus}
            {tagArea}
          </>
        )}
      </div>
    </aside>
  )
}
