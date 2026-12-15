import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from 'react'
import * as Context from '@radix-ui/react-context-menu'
import { useVirtualizer } from '@tanstack/react-virtual'
import { AnimatePresence, motion } from 'motion/react'
import {
  Ban,
  Check,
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
  url,
  type Asset,
  type Status,
} from './model'
import { FileThumb, StatusGlyph, Dropdown, Icon } from './ui'
import { useLib } from './Workspace'
import { startMove } from './drag'
import { TagName, Resizer } from './Navigation'
import { TrashDetails } from './Organize'
import { gridMetrics } from './layout'
import { FolderTile, FolderDetails, saveFolder } from './Folders'
import { CollectionMenu, CollectionDetails, changeItems } from './Collections'
import { ResultsBar } from './Search'

function Tile({ file: a }: { file: Asset }) {
  const [hover, change] = useState(false)
  const timer = useRef<number | undefined>(undefined)
  const movie = useRef<HTMLVideoElement>(null)
  const ratio = useRef(0)
  const scrubStart = useRef<number | undefined>(undefined)
  const line = useRef<HTMLSpanElement>(null)
  const s = useLib()
  useEffect(() => () => window.clearTimeout(timer.current), [])
  function scrub() {
    const v = movie.current
    if (v?.duration && !v.seeking && Math.abs(v.currentTime - v.duration * ratio.current) > 0.04)
      v.currentTime = v.duration * ratio.current
    if (line.current) line.current.style.width = ratio.current * 100 + '%'
  }
  return (
    <div
      className={'tile ' + (s.prefs.aspect ? 'aspect' : '')}
      data-explore-tip={a.kind === 'video' && a.variants.includes('preview') ? 'scrub' : undefined}
      onPointerEnter={(e) => {
        if (
          !s.viewID &&
          !s.guide.page &&
          !s.dialog &&
          a.kind === 'video' &&
          a.variants.includes('preview') &&
          e.pointerType === 'mouse'
        )
          timer.current = window.setTimeout(() => {
            scrubStart.current = ratio.current
            change(true)
          }, 450)
      }}
      onPointerLeave={() => {
        window.clearTimeout(timer.current)
        change(false)
      }}
      onPointerMove={(e) => {
        const r = e.currentTarget.getBoundingClientRect()
        ratio.current = Math.max(0, Math.min(0.999, (e.clientX - r.left) / r.width))
        if (
          movie.current?.duration &&
          scrubStart.current !== undefined &&
          Math.abs(ratio.current - scrubStart.current) * r.width >= 8
        ) {
          scrubStart.current = undefined
          s.guide.used('scrub')
        }
        scrub()
      }}
    >
      <FileThumb file={a} medium={s.prefs.zoom > 215} />
      {hover && !s.viewID && !s.dialog && !s.guide.page && (
        <>
          <video
            ref={movie}
            muted
            preload="metadata"
            onLoadedMetadata={scrub}
            onSeeked={scrub}
            src={url(a.id, 'preview')}
          />
          <span ref={line} className="scrub-line" />
        </>
      )}
      {a.kind === 'video' && (
        <span className="timing">
          <Play fill="white" size={12} />
          {a.duration ? clock(a.duration / 1000) : ext(a.name)}
        </span>
      )}
      {a.state === 'queued' && <LoaderCircle size={16} className="processing spinner" />}
      {a.status === 'blocked' && (
        <span className="blocked">
          <Ban size={13} />
          禁止使用
        </span>
      )}
    </div>
  )
}
function Row({ asset: a }: { asset: Asset }) {
  const s = useLib()
  const author = s.tree.people.find((x) => x.id === a.owner)
  return (
    <>
      <FileThumb file={a} />
      <span className="ellipsis">{a.title || a.name}</span>
      <span className="ellipsis muted">{kinds[a.kind]}</span>
      <span className="ellipsis muted">{human(a.bytes)}</span>
      <span className="ellipsis muted">{author?.name}</span>
      <span className="ellipsis muted">{day(a.created)}</span>
      {a.status !== 'none' && <StatusGlyph status={a.status} />}
    </>
  )
}
function contextFiles(s: ReturnType<typeof useLib>, item: Asset) {
  return s.ids.includes(item.id) ? s.selected : [item]
}
export function Gallery() {
  const s = useLib()
  const [{ w, h }, setSize] = useState({ w: 0, h: 0 })
  const container = s.container
  const last = useRef(0)
  const [box, showBox] = useState<{ x: number; y: number; w: number; h: number }>()
  const from = useRef<{ x: number; y: number; initial: string[] } | null>(null)
  const blockClick = useRef(false)
  const selectedIDs = new Set(s.ids)
  const beforeClick = useRef<string[]>([])
  const { assets, items, prefs } = s
  const count = s.children.length
  const folderGrid = !!count && !items.length && !prefs.list && s.width >= 1240
  const grid = gridMetrics(
    s.width,
    folderGrid ? w * 0.836 : w,
    (count || s.rules || (s.collection && !s.filter.global)) && !s.mobile ? prefs.zoom * 1.32 : prefs.zoom,
    prefs.list,
  )
  const { gap: g, cols, tileW } = grid
  const wide = !s.mobile && !prefs.list && (s.rules || (s.collection && !s.filter.global)) && !count
  const height =
    count && !items.length && !prefs.list
      ? Math.round(Math.max(121, Math.min(235, tileW * 0.79 + 35)))
      : wide
        ? Math.round(tileW / 1.44 + 73)
        : grid.height
  const rowCount = Math.ceil((items.length + count) / cols)
  const entries = [...s.children, ...items]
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
  const visible = virtual.getVirtualItems()
  const lastIndex = visible.at(-1)?.index || 0
  useEffect(() => {
    if (
      lastIndex >= rowCount - 2 &&
      assets.hasNextPage &&
      !assets.isFetchingNextPage &&
      !assets.isFetchNextPageError
    )
      void assets.fetchNextPage({ cancelRefetch: false })
  }, [lastIndex, rowCount, assets.hasNextPage, assets.isFetchingNextPage, assets.isFetchNextPageError])
  const pendingOffset = useRef<number | null>(null)
  useLayoutEffect(() => {
    last.current = 0
    pendingOffset.current = s.returnOffset
  }, [s.filter, s.query])
  useLayoutEffect(() => {
    const el = container.current,
      top = pendingOffset.current
    if (!el || top === null || !w) return
    if (s.anchor) {
      pendingOffset.current = null
      return
    }
    if (top && (s.catalog.isPending || assets.isPending)) return
    if (top > el.scrollHeight - el.clientHeight && assets.hasNextPage && !assets.isFetchNextPageError) {
      if (!assets.isFetching) void assets.fetchNextPage({ cancelRefetch: false })
      return
    }
    el.scrollTop = top
    pendingOffset.current = null
  }, [
    s.filter,
    s.query,
    s.anchor,
    s.catalog.isPending,
    assets.isPending,
    assets.isFetching,
    assets.hasNextPage,
    assets.isFetchNextPageError,
    items.length,
    w,
    height,
  ])
  // A linked item should survive a rotation or a panel resize. Once the user
  // browses the grid, stop following it and respect their scroll position.
  const landing = useRef('')
  const releaseLanding = () => {
    landing.current = ''
  }
  useLayoutEffect(() => {
    if (s.ids.length !== 1 || s.ids[0] !== landing.current) releaseLanding()
  }, [s.ids])
  useEffect(() => {
    const target = s.anchor || landing.current
    if (!target || !w || !h || !height || s.catalog.isPending) return
    const idx = entries.findIndex((a) => a.id === target)
    if (idx >= 0) {
      virtual.scrollToIndex(Math.floor(idx / cols), { align: 'center' })
      if (s.anchor) {
        landing.current = s.anchor
        s.scrollAnchor('')
      }
    } else if (s.anchor && assets.hasNextPage && !assets.isFetching && !assets.isFetchNextPageError)
      void assets.fetchNextPage({ cancelRefetch: false })
  }, [
    s.anchor,
    entries.length,
    cols,
    w,
    h,
    height,
    s.catalog.isPending,
    assets.hasNextPage,
    assets.isFetching,
    assets.isFetchNextPageError,
  ])
  function pick(e: MouseEvent, a: Asset, k: number) {
    const mod = e.ctrlKey || e.metaKey
    if (e.detail === 1) beforeClick.current = s.ids
    let ids = [a.id]
    if (e.shiftKey)
      ids = items.slice(Math.min(k, last.current), Math.max(k, last.current) + 1).map((i) => i.id)
    else {
      last.current = k
      if (mod) ids = s.ids.includes(a.id) ? s.ids.filter((i) => i !== a.id) : [...s.ids, a.id]
    }
    s.setIDs(ids)
    if (s.mobile && !mod && !e.shiftKey) s.reveal(a)
  }
  function keyboard(e: React.KeyboardEvent, index: number) {
    if (e.nativeEvent.isComposing || e.defaultPrevented || s.dialog || s.viewID) return
    const entry = entries[index]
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
    const next = Math.max(0, Math.min(index + direction[e.key], entries.length - 1))
    const file = entries[next]
    if ('kind' in file) {
      const k = next - count
      if (e.shiftKey)
        s.setIDs(items.slice(Math.min(last.current, k), Math.max(last.current, k) + 1).map((a) => a.id))
      else {
        last.current = k
        s.setIDs([file.id])
      }
    } else s.selectFolder(file.id)
    virtual.scrollToIndex(Math.floor(next / cols), { align: 'auto' })
    requestAnimationFrame(() =>
      container.current
        ?.querySelector<HTMLElement>('[data-asset="' + file.id + '"],[data-dir="' + file.id + '"]')
        ?.focus({ preventScroll: true }),
    )
  }
  useEffect(() => {
    if (!box) return
    function cancel(e: KeyboardEvent) {
      if (e.key === 'Escape' && from.current) {
        e.stopImmediatePropagation()
        s.setIDs(from.current.initial)
        from.current = null
        showBox(undefined)
      }
    }
    window.addEventListener('keydown', cancel, true)
    return () => window.removeEventListener('keydown', cancel, true)
  }, [box])
  const filtered = s.filtered
  function msg() {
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
          <strong>无法访问此位置</strong>
          <button className="blue" onClick={() => s.folderGo('')}>
            返回素材库
          </button>
        </div>
      )
    if (assets.isError || s.catalog.isError)
      return (
        <div className="center-state">
          <CloudOff size={50} />
          <strong>未能载入素材</strong>
          <span>请检查网络连接后重试</span>
          <button
            className="pill"
            onClick={() => {
              assets.refetch()
              s.catalog.refetch()
            }}
          >
            <RefreshCw size={16} />
            重新载入
          </button>
        </div>
      )
    if (filtered)
      return (
        <div className="center-state">
          <Search size={47} />
          <strong>
            {s.local && !s.filter.global
              ? (s.collection ? '当前选集' : s.folder ? '当前文件夹' : '当前位置') + '没有匹配项'
              : '没有匹配的素材'}
          </strong>
          {s.local && !s.filter.global && s.globalCount.data?.total ? (
            <button className="blue" onClick={() => s.changeScope(true)}>
              在全部素材中查看 {s.globalCount.data.total} 项 <ChevronRight size={18} />
            </button>
          ) : (
            <button className="pill" onClick={s.clearSearch}>
              清除筛选条件
            </button>
          )}
          {s.local && !s.filter.global && s.globalCount.isError && (
            <button onClick={() => s.globalCount.refetch()}>重新查询全库数量</button>
          )}
        </div>
      )
    if (s.collection)
      return (
        <div className="center-state">
          <strong>选集里还没有素材</strong>
          <button className="blue" onClick={() => s.folderGo('')}>
            浏览全部素材
          </button>
        </div>
      )
    if (s.folder && s.filter.deep && s.folder.children)
      return (
        <div className="center-state">
          <strong>此目录树还没有素材</strong>
          <button className="blue" onClick={() => s.goto({ ...s.filter, deep: false })}>
            查看 {s.folder.children} 个子文件夹
          </button>
        </div>
      )
    if (s.filter.scope === 'favorites')
      return (
        <div className="center-state">
          <Heart size={48} />
          <strong>还没有收藏</strong>
          <button className="pill" onClick={() => s.folderGo('')}>
            浏览全部素材
          </button>
        </div>
      )
    return (
      <div className="center-state">
        <Folder size={56} />
        <strong>
          {s.filter.scope === 'recent' ? '最近 30 天没有新素材' : s.folder ? '文件夹是空的' : '还没有素材'}
        </strong>
        <span>将文件或文件夹拖到这里</span>
        <button className="pill" onClick={() => s.pick(false)}>
          选择文件
        </button>
      </div>
    )
  }
  return (
    <>
      <ResultsBar />
      <Context.Root>
        <Context.Trigger asChild>
          <div
            className={'canvas' + (wide ? ' spacious' : '') + (folderGrid ? ' folder-view' : '')}
            ref={container}
            onWheelCapture={releaseLanding}
            onPointerDownCapture={releaseLanding}
            onKeyDownCapture={releaseLanding}
            style={{ '--gutter': g + 'px' } as React.CSSProperties}
            onPointerDown={(e) => {
              // A portalled menu is a React child, but never a physical drag origin.
              if (
                !e.currentTarget.contains(e.target as Node) ||
                (e.target as Element).closest('.file,button,input,video,[role=menu]') ||
                e.button !== 0 ||
                e.pointerType !== 'mouse'
              )
                return
              const r = e.currentTarget.getBoundingClientRect()
              if (e.clientX >= r.left + e.currentTarget.clientWidth) return
              from.current = {
                x: e.clientX - r.left,
                y: e.clientY - r.top + e.currentTarget.scrollTop,
                initial: e.metaKey || e.ctrlKey ? s.ids : [],
              }
              e.currentTarget.setPointerCapture(e.pointerId)
              s.setIDs(from.current.initial)
            }}
            onPointerMove={(e) => {
              if (!from.current || !e.currentTarget.hasPointerCapture(e.pointerId)) return
              const el = e.currentTarget,
                r = el.getBoundingClientRect()
              if (e.clientY >= r.bottom - 28) el.scrollTop += 16
              if (e.clientY <= r.top + 28) el.scrollTop -= 16
              const a = from.current,
                x = e.clientX - r.left,
                y = e.clientY - r.top + el.scrollTop
              const b = {
                x: Math.min(a.x, x),
                y: Math.min(a.y, y),
                w: Math.abs(x - a.x),
                h: Math.abs(y - a.y),
              }
              showBox(b)
              const ids = [...a.initial]
              for (
                let i = Math.floor(Math.max(0, b.y - 8) / height) * cols;
                i < Math.min(entries.length, (Math.floor((b.y + b.h) / height) + 1) * cols);
                i++
              ) {
                const left = 10 + (folderGrid ? w * 0.111 : 0) + (i % cols) * (tileW + g),
                  top = Math.floor(i / cols) * height + 8
                if (
                  left < b.x + b.w &&
                  left + tileW > b.x &&
                  top < b.y + b.h &&
                  top + height - (prefs.list ? 0 : 42) > b.y
                )
                  if (i >= count) ids.push(entries[i].id)
              }
              s.setIDs(Array.from(new Set(ids)))
            }}
            onLostPointerCapture={() => {
              from.current = null
              showBox(undefined)
            }}
          >
            {!entries.length || s.catalog.isError || (assets.isError && !assets.isFetchNextPageError) ? (
              msg()
            ) : (
              <div className="virtual" style={{ height: virtual.getTotalSize() + 8 }}>
                {visible.map((row) => (
                  <div
                    key={row.index}
                    className="grid-row"
                    style={{
                      transform: 'translateY(' + (row.start + 8) + 'px)',
                      gridTemplateColumns: 'repeat(' + cols + ',minmax(0,1fr))',
                      gap: g + 'px',
                    }}
                  >
                    {entries.slice(row.index * cols, (row.index + 1) * cols).map((a, i) => {
                      const pos = row.index * cols + i
                      if (!('kind' in a))
                        return <FolderTile key={a.id} folder={a} arrow={(e) => keyboard(e, pos)} />
                      const k = pos - count,
                        selected = selectedIDs.has(a.id)
                      return (
                        <Context.Root key={a.id}>
                          <Context.Trigger asChild>
                            <div
                              data-asset={a.id}
                              data-move-target={
                                s.collection?.edit && !s.filtered && !s.filter.sort
                                  ? 'sort:' + a.id
                                  : undefined
                              }
                              className={
                                'file ' +
                                (prefs.list ? 'list-file' : 'grid-file') +
                                (selected ? ' selected' : '') +
                                (s.drop === 'sort:' + a.id ? ' insert-before' : '')
                              }
                              title={a.title ? a.title + ' · ' + a.name : a.name}
                              role="button"
                              tabIndex={0}
                              aria-label={a.name}
                              aria-pressed={selected}
                              draggable={false}
                              onPointerDown={(e) => startMove(e, s, { assets: contextFiles(s, a) })}
                              onClick={(e) => {
                                if (!blockClick.current) pick(e, a, k)
                              }}
                              onKeyDown={(e) => keyboard(e, pos)}
                              onDoubleClick={() => {
                                s.reveal(a)
                                if (beforeClick.current.includes(a.id) && beforeClick.current.length > 1)
                                  s.setIDs(beforeClick.current)
                              }}
                              onContextMenu={() => {
                                if (!selected) {
                                  last.current = k
                                  s.setIDs([a.id])
                                }
                                if (s.mobile) {
                                  blockClick.current = true
                                  setTimeout(() => (blockClick.current = false), 500)
                                }
                              }}
                            >
                              {prefs.list ? (
                                <Row asset={a} />
                              ) : (
                                <>
                                  <Tile file={a} />
                                  <div className="filename ellipsis">{a.title || a.name}</div>
                                  {selected && s.selected.length > 1 && (
                                    <span className="check">
                                      <Check size={15} />
                                    </span>
                                  )}
                                </>
                              )}
                            </div>
                          </Context.Trigger>
                          <Context.Portal>
                            <FileMenu file={a} />
                          </Context.Portal>
                        </Context.Root>
                      )
                    })}
                  </div>
                ))}
                {box && (
                  <div className="rubber" style={{ left: box.x, top: box.y, width: box.w, height: box.h }} />
                )}
                {assets.isFetchNextPageError && (
                  <button
                    className="pill"
                    style={{ position: 'absolute', bottom: 0 }}
                    onClick={() => assets.fetchNextPage()}
                  >
                    重新载入下一页
                  </button>
                )}
              </div>
            )}
          </div>
        </Context.Trigger>
        <Context.Portal>
          <Context.Content className="menu surface" collisionPadding={8}>
            <Context.Item
              className="choice"
              onSelect={() => s.ask({ type: 'create', parent: s.filter.folder })}
            >
              <FolderPlus size={18} />
              新建文件夹
            </Context.Item>
            <Context.Item className="choice" onSelect={() => s.pick(false)}>
              <CloudUpload size={18} />
              上传文件…
            </Context.Item>
            <Context.Item className="choice" onSelect={() => s.pick(true)}>
              <FolderOpen size={18} />
              上传文件夹…
            </Context.Item>
            <Context.Item className="choice" onSelect={() => s.layout({ list: !prefs.list })}>
              {prefs.list ? '网格显示' : '列表显示'}
            </Context.Item>
            <Context.Item className="choice" onSelect={() => s.panel('filter')}>
              筛选…
            </Context.Item>
          </Context.Content>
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
          <span className="ellipsis">快速查看</span>
          <kbd>空格</kbd>
        </Context.Item>
      )}
      <Context.Item
        className="choice"
        disabled={!rows.some((x) => s.admin || x.status !== 'blocked')}
        onSelect={() => run(download(rows, s.admin))}
      >
        <Download size={18} />
        {one ? '下载原件' : '批量下载'}
      </Context.Item>
      <CollectionMenu rows={rows} file={a} />
      <div className="rule" />
      <Context.Item className="choice" onSelect={() => run(s.batch(rows, 'favorite', '', !starred))}>
        <Heart size={18} />
        {starred ? '取消收藏' : '收藏'}
      </Context.Item>
      {s.width < 600 ? (
        <Context.Item className="choice" onSelect={() => s.ask({ type: 'changeTags', items: rows })}>
          <Tag size={17} />
          <span className="ellipsis">标签…</span>
        </Context.Item>
      ) : (
        <Context.Sub>
          <Context.SubTrigger className="choice">
            <Tag size={17} />
            <span className="ellipsis">标签</span>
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
                新建标签…
              </Context.Item>
            </Context.SubContent>
          </Context.Portal>
        </Context.Sub>
      )}
      {one && (
        <Context.Item className="choice" onSelect={() => s.ask({ type: 'rename', items: rows })}>
          <Pencil size={17} />
          重命名
        </Context.Item>
      )}
      {!one && (
        <Context.Item className="choice" onSelect={() => s.ask({ type: 'renameBatch', items: rows })}>
          <Pencil size={17} />
          批量重命名
        </Context.Item>
      )}
      <Context.Item className="choice" onSelect={() => s.ask({ type: 'move', items: rows })}>
        <Folder size={17} />
        移动到…
      </Context.Item>
      <div className="rule" />
      {one && (
        <Context.Item className="choice" onSelect={() => s.openInFolder(a)}>
          <FolderOpen size={17} />
          在文件夹中显示
        </Context.Item>
      )}
      {one &&
        a.status !== 'blocked' &&
        a.variants.includes('thumb') &&
        locationPath(s.tree.folders, a.folder).map((f) => (
          <Context.Item key={f.id} className="choice" onSelect={() => run(saveFolder(f, { cover: a.id }))}>
            <span className="ellipsis" title={'用作「' + f.name + '」封面'}>
              用作「{f.name}」封面
            </span>
          </Context.Item>
        ))}
      <Context.Item className="choice" onSelect={() => s.showRight(true)}>
        <Info size={17} />
        详细信息
      </Context.Item>
      {s.admin && (
        <Context.Item className="choice red" onSelect={() => s.ask({ type: 'delete', items: rows })}>
          <Trash2 size={17} />
          移到回收站
        </Context.Item>
      )}
    </Context.Content>
  )
}
export function SelectionBar() {
  const s = useLib(),
    rows = s.selected,
    count = rows.filter((a) => s.admin || a.status !== 'blocked').length
  const fav = rows.every((a) => a.favorite)
  const more = s.total > s.items.length
  const shortPath = s.fpath.length > (s.mobile ? (more ? 1 : 2) : s.compact ? 4 : 6)
  const loadLabel = '已载入 ' + s.items.length + ' 项 / 全部结果 ' + s.total + ' 项'
  return (
    <div className="bottom-bar">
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
              <span>已选 {rows.length} 项</span>
              {more && (
                <button className="blue" aria-label={loadLabel} onClick={() => run(s.selectAll())}>
                  <span>已载入 {s.items.length} 项</span>
                  <span aria-hidden>/</span>
                  <span>全部结果 {s.total} 项</span>
                </button>
              )}
            </div>
            <div className="selection-actions">
              <i />
              <button data-explore-tip="multi" onClick={() => s.ask({ type: 'addCollection', items: rows })}>
                <Layers size={19} />
                加入选集
              </button>
              <button onClick={() => s.ask({ type: 'changeTags', items: rows })}>
                <Tag size={20} />
                标签
              </button>
              <button onClick={() => s.ask({ type: 'move', items: rows })}>
                <Folder size={20} />
                移动
              </button>
              <i />
              <button onClick={() => s.ask({ type: 'renameBatch', items: rows })}>
                <Pencil size={18} />
                重命名
              </button>
              <button disabled={!count} onClick={() => run(download(rows, s.admin))}>
                <Download size={20} />
                下载 {count} 项
              </button>
            </div>
            <div className="selection-tools">
              <Dropdown
                label="更多操作"
                trigger={<MoreHorizontal size={19} />}
                options={[
                  { text: fav ? '取消收藏' : '收藏', do: () => run(s.batch(rows, 'favorite', '', !fav)) },
                  ...(s.collection?.edit && !s.filter.global
                    ? [
                        {
                          text: '移出选集',
                          do: () =>
                            run(
                              changeItems(
                                s.collection!,
                                'remove',
                                rows.map((a) => a.id),
                              ).then(() => s.setIDs([])),
                            ),
                        },
                      ]
                    : []),
                  { text: '全选所有结果', do: () => run(s.selectAll()) },
                ]}
              />
              {s.admin && (
                <Icon title="移到回收站" onClick={() => s.ask({ type: 'delete', items: rows })}>
                  <Trash2 size={20} />
                </Icon>
              )}
              <Icon title="取消选择" onClick={() => s.setIDs([])}>
                <X size={19} />
              </Icon>
            </div>
          </motion.div>
        ) : (
          <motion.div key="normal" className="zoom-row" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
            <span className="crumbs ellipsis">
              {more && (
                <button
                  className="blue ellipsis"
                  title={loadLabel}
                  aria-label={loadLabel}
                  onClick={() => run(s.selectAll())}
                >
                  {s.mobile && s.fpath.length ? (
                    s.items.length + ' / ' + s.total
                  ) : s.mobile && !s.prefs.list && s.width < 425 ? (
                    <>
                      <span>已载入 {s.items.length} 项</span>
                      <span>全部结果 {s.total} 项</span>
                    </>
                  ) : (
                    loadLabel
                  )}
                </button>
              )}
              {shortPath && (
                <Dropdown
                  label="查看文件夹路径"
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
                <button className="ellipsis" key={f.id} title={f.name} onClick={() => s.folderGo(f.id)}>
                  {i > 0 || shortPath ? '›  ' : ''}
                  {f.name}
                </button>
              ))}
            </span>
            {!s.prefs.list && (
              <>
                <Image size={19} />
                <input
                  title="缩略图大小"
                  aria-label="缩略图大小"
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

import { ChevronDown } from 'lucide-react'
import { Metadata } from './Metadata'
export function Inspector() {
  const s = useLib()
  const [a] = s.selected
  const collection = !a && !s.filter.global ? s.collection : undefined
  const folder = !s.trash && !a && !collection ? s.inspected : undefined
  // Switching to a drawer must not discard the current folder's description or rule edits.
  if (!s.right && !folder) return null
  const banned = s.selected.filter((x) => x.status === 'blocked')
  const map = new Map<string, number>()
  for (const x of s.selected) map.set(kinds[x.kind], (map.get(kinds[x.kind]) || 0) + 1)
  const one = s.selected.length === 1
  const size = s.selected.reduce((n, x) => n + x.bytes, 0)
  const account = s.tree.people.find((p) => p.id === a?.owner)
  const values: Status[] = s.admin ? ['none', 'candidate', 'approved', 'retired', 'blocked'] : ['candidate']
  const canStatus = s.admin || s.selected.every((x) => x.status === 'none')
  const currentTags = s.tree.tags.filter((t) => s.selected.every((x) => x.tags.includes(t.id)))
  const pickStatus = a && (
    <div className="status-block">
      <div className="row">
        <span className="muted grow">使用状态</span>
        {canStatus ? (
          <Dropdown
            label="设置状态"
            options={values.map((st) => ({
              text: statuses[st],
              icon: <StatusGlyph status={st} />,
              on: s.selected.every((x) => x.status === st),
              line: st === 'blocked',
              do: () => s.mark(s.selected, st),
            }))}
            trigger={
              <span className="token">
                <StatusGlyph status={a.status} />
                {s.selected.every((x) => x.status === a.status) ? statuses[a.status] : '多种状态'}
                <ChevronDown size={15} />
              </span>
            }
          />
        ) : (
          <span className="token">
            <StatusGlyph status={a.status} />
            {one ? statuses[a.status] : '不可更改'}
          </span>
        )}
      </div>
      {one && a.reason && <p className="muted reason">原因　{a.reason}</p>}
    </div>
  )
  const tagArea = a && (
    <div className="tag-area">
      <header className="row">
        <h3 className="grow">{one ? '标签' : '共同标签'}</h3>
        <Icon title="编辑标签" onClick={() => s.ask({ type: 'changeTags', items: s.selected })}>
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
        ) : !a ? (
          <div className="location">
            <Folder size={60} strokeWidth={1.1} />
            <h2>{s.title}</h2>
            {s.folder && <p className="muted">{folderLabel(s.tree.folders, s.folder.id)}</p>}
            <span className="muted">{s.total} 项</span>
            {s.folder && (
              <button className="pill" onClick={() => s.ask({ type: 'create', parent: s.folder?.id })}>
                <FolderPlus size={17} />
                新建子文件夹
              </button>
            )}
          </div>
        ) : one ? (
          <div className="item-info" key={a.id}>
            <button className="inspector-img" aria-label={'快速查看 ' + a.name} onClick={() => s.reveal(a)}>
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
              <dt>格式</dt>
              <dd>{ext(a.name)}</dd>
              {!!a.width && (
                <>
                  <dt>尺寸</dt>
                  <dd>
                    {a.width} × {a.height}
                  </dd>
                </>
              )}
              {!!a.duration && (
                <>
                  <dt>时长</dt>
                  <dd>{clock(a.duration / 1000)}</dd>
                </>
              )}
              <dt>大小</dt>
              <dd>{human(size)}</dd>
              <dt>上传人</dt>
              <dd>{account?.name}</dd>
              <dt>上传日期</dt>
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
                  onClick={() => run(download([a], s.admin))}
                >
                  下载
                </button>
                <button className="pill" onClick={() => run(s.batch([a], 'favorite', '', !a.favorite))}>
                  {a.favorite ? '取消收藏' : '收藏'}
                </button>
              </div>
            )}
          </div>
        ) : (
          <>
            <div className="stack">
              {s.selected
                .slice(0, 3)
                .reverse()
                .map((v) => (
                  <div key={v.id}>
                    <FileThumb file={v} />
                  </div>
                ))}
            </div>
            <div className="multi-summary">
              <h1>已选 {s.selected.length} 项</h1>
              <p className="muted">
                {Array.from(map.entries())
                  .map(([k, n]) => k + ' ' + n)
                  .join(' · ')}{' '}
                · {human(size)}
              </p>
            </div>
            {!!banned.length && (
              <section className="banned">
                <h3 className="row">
                  <Ban size={18} className="red" />
                  {banned.length} 项禁止使用
                </h3>
                {banned.map((b) => (
                  <button key={b.id} className="row" onClick={() => s.setIDs([b.id])}>
                    <span>
                      <FileThumb file={b} />
                    </span>
                    <div className="grow">
                      <div className="ellipsis">{b.name}</div>
                      <small className="muted">{b.reason}</small>
                    </div>
                  </button>
                ))}
              </section>
            )}
            {canStatus && pickStatus}
            {tagArea}
          </>
        )}
      </div>
    </aside>
  )
}
