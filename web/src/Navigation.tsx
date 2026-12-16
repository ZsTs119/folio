import { tr, quantity } from './i18n/locale'
import { useEffect, useRef, useState } from 'react'
import {
  Archive,
  ArrowDownToLine,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CloudUpload,
  Clock3,
  FolderClosed,
  Heart,
  LayoutGrid,
  List,
  LogOut,
  PanelLeft,
  PanelRight,
  Plus,
  Settings2,
  Sparkles,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react'
import * as Context from '@radix-ui/react-context-menu'
import { useQuery } from '@tanstack/react-query'
import {
  clean,
  activeFilters,
  api,
  params,
  folderLabel,
  kinds,
  statuses,
  scopes,
  clearFilter,
  dayRange,
  download,
  run,
  type Filter as QueryFilter,
  type Folder,
  type Tag,
} from './model'
import { Avatar, Dropdown, Icon } from './ui'
import { useLib } from './Workspace'
import { startMove } from './drag'
import { transfers } from './transfer'
import { Progress, UploadMenu } from './Transfers'
import { CollectionNav } from './Collections'
import { TagSidebar, TagTokens } from './Tags'
import { FolderMenu } from './Folders'
import { SearchBox } from './Search'
import { Choice, Directory, Calendar } from './Choices'
export { FolderSelect } from './Choices'

function ResultCount() {
  const s = useLib()
  return <span className="muted">{s.assets.isSuccess || s.trash ? quantity(s.total, '项') : '…'}</span>
}

export function Toolbar() {
  const s = useLib()
  const running = transfers((a) =>
    a.tasks.some((v) => ['waiting', 'uploading', 'checking', 'finishing'].includes(v.phase)),
  )
  const failed = transfers((a) => a.tasks.some((v) => v.phase === 'failed' || v.phase === 'conflict'))
  const controls = (
    <>
      <Icon
        title={tr('侧边栏')}
        onClick={() => {
          s.showLeft(!s.left)
          if (s.mobile) s.showRight(false)
        }}
      >
        <PanelLeft size={23} />
      </Icon>
      {!s.mobile && (
        <div className="history-buttons">
          <Icon title={tr('后退')} disabled={s.nav.index === 0} onClick={() => s.back(-1)}>
            <ChevronLeft />
          </Icon>
          <Icon title={tr('前进')} disabled={s.nav.index === s.nav.stack.length - 1} onClick={() => s.back(1)}>
            <ChevronRight />
          </Icon>
        </div>
      )}
    </>
  )
  const first = s.selected[0]
  const starred = s.selection.summary.favorite
  return (
    <header className="toolbar">
      <div className="top-left">{controls}</div>
      <div className="top-center">
        <div className="heading">
          <h1 className="ellipsis" data-full={s.folder ? s.fpath.map((f) => f.name).join(' / ') : s.title}>
            {s.title}
          </h1>
          {(!s.folder || s.filtered || s.filter.deep) && <ResultCount />}
        </div>
        <SearchBox />
        {!s.trash && (
          <div data-pop className="tools">
            <div className="tool-group">
              <Dropdown
                label={tr('显示与排序')}
                trigger={s.prefs.list ? <List size={22} /> : <LayoutGrid size={22} />}
                options={[
                  {
                    text: tr('网格'),
                    icon: <LayoutGrid size={17} />,
                    on: !s.prefs.list,
                    do: () => s.layout({ list: false }),
                  },
                  {
                    text: tr('列表'),
                    icon: <List size={17} />,
                    on: s.prefs.list,
                    do: () => s.layout({ list: true }),
                  },
                  {
                    text: tr('原始比例'),
                    line: true,
                    on: s.prefs.aspect,
                    do: () => s.layout({ aspect: !s.prefs.aspect }),
                  },
                  {
                    text: tr('经典文件夹'),
                    on: s.prefs.classic,
                    do: () => s.layout({ classic: !s.prefs.classic }),
                  },
                  ...Object.entries({
                    '': s.collection ? tr('手动排序') : tr('最新上传'),
                    ...(s.collection ? { new: tr('最新上传') } : {}),
                    old: tr('最早上传'),
                    name: tr('名称'),
                    size: tr('大小'),
                  }).map(([sort, text], i) => ({
                    text,
                    on: s.filter.sort === sort,
                    line: i === 0,
                    do: () => {
                      if (sort !== s.filter.sort) s.goto({ ...s.filter, sort })
                    },
                  })),
                ]}
              />
              <Icon
                title={tr('筛选')}
                className={
                  s.popup === 'filter' || activeFilters({ ...s.filter, q: '', tags: [] }) ? 'active blue' : ''
                }
                onClick={() => s.panel('filter')}
              >
                <SlidersHorizontal size={21} />
              </Icon>
              <i />
              <Icon
                title={tr('上传')}
                data-explore-tip="upload"
                className={'cloud ' + (s.popup === 'upload' || s.uploadOpen ? 'active' : '')}
                onClick={() => s.panel('upload')}
              >
                <CloudUpload size={23} />
                {(running || failed) && <span className={'transfer-dot ' + (failed ? 'error' : '')} />}
              </Icon>
            </div>
            {s.popup === 'filter' && <Filters />}
            {s.popup === 'upload' && (
              <UploadMenu
                folders={s.tree.folders}
                folder={s.target ?? s.filter.folder}
                changeFolder={() => {
                  s.setPopup(null)
                  s.ask({ type: 'uploadTarget' })
                }}
                choose={(directory) => s.pick(directory, s.target ?? s.filter.folder)}
                close={s.dismiss}
              />
            )}
            {s.uploadOpen && <Progress folders={s.tree.folders} />}
          </div>
        )}
      </div>
      <div className="top-right">
        {!s.trash && !s.compact && (
          <>
            <Icon
              title={starred ? tr('取消收藏') : tr('添加到收藏')}
              disabled={!first}
              onClick={() => run(s.batch(s.selected, 'favorite', '', !starred))}
            >
              <Heart size={24} fill={starred ? 'currentColor' : 'none'} />
            </Icon>
            <Icon
              title={tr('下载')}
              disabled={!first || (!s.admin && s.selection.summary.banned.length === s.selected.length)}
              onClick={() => run(download(s.selected, s.admin))}
            >
              <ArrowDownToLine size={24} />
            </Icon>
          </>
        )}
        <Icon
          title={tr('详细信息')}
          onClick={() => {
            s.showRight(!s.right)
            if (s.mobile) s.showLeft(false)
          }}
        >
          <PanelRight size={23} />
        </Icon>
      </div>
    </header>
  )
}

export function TagName({ tag: t }: { tag: Tag }) {
  return (
    <>
      <i className="dot" style={{ background: t.color }} />
      <span className="ellipsis" data-full={t.name}>
        {t.name}
      </span>
    </>
  )
}

function Filters() {
  const s = useLib()
  const [v, set] = useState<QueryFilter>({ ...s.current })
  const [choosing, choose] = useState(false)
  const wrap = useRef<HTMLFormElement>(null)
  useEffect(() => {
    const trigger = document.querySelector<HTMLButtonElement>('[aria-label="' + tr('筛选') + '"]')
    wrap.current?.querySelector<HTMLElement>('button')?.focus()
    return () => trigger?.focus({ preventScroll: true })
  }, [])
  const goBack = () => {
    choose(false)
    requestAnimationFrame(() => wrap.current?.querySelector<HTMLButtonElement>('.place-trigger')?.focus())
  }
  const change = (q: Partial<QueryFilter>) => set((prev) => ({ ...prev, ...q }))
  const query = params(v)
  const { data, isError } = useQuery({
    queryKey: ['library', s.user.id, s.user.role, 'count', query],
    queryFn: ({ signal }) => api<{ total: number }>('/assets?limit=1&' + query, 'GET', undefined, signal),
  })
  const valid = !v.before || !v.after || v.after <= v.before
  return (
    <form
      ref={wrap}
      role="dialog"
      aria-label={tr('筛选')}
      onKeyDown={(e) => {
        if (!e.currentTarget.contains(e.target as Node) || e.nativeEvent.isComposing || e.keyCode === 229)
          return
        if (e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          if (choosing) goBack()
          else s.dismiss()
        }
        if (e.key === 'Tab') {
          const all = Array.from(
            e.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled)'),
          )
          if (e.target === (e.shiftKey ? all[0] : all.at(-1))) {
            e.preventDefault()
            ;(e.shiftKey ? all.at(-1) : all[0])?.focus()
          }
        }
      }}
      className={'surface floating filters ' + (choosing ? 'pick-place' : '')}
      onSubmit={(e) => {
        e.preventDefault()
        if (!choosing && valid && data) s.goto(v)
      }}
    >
      {choosing ? (
        <Directory
          title={tr('选择范围')}
          value={v.global ? '' : v.folder}
          root={tr('全部素材')}
          deep={!v.shallow}
          set={(folder, sub) => {
            change({
              folder,
              shallow: !sub,
              global: false,
              collection: '',
              scope: 'all',
              deep: !!folder && !!sub,
            })
            goBack()
          }}
          back={goBack}
        />
      ) : (
        <>
          <header className="row">
            <h2 className="grow">{tr('筛选')}</h2>
            <button className="blue" type="button" onClick={() => set(clearFilter(s.filter))}>
              {tr('重置')}
            </button>
          </header>
          <div>
            <span>{tr('范围')}</span>
            <button type="button" className="place-trigger" onClick={() => choose(true)}>
              <span className="ellipsis">
                {v.global
                  ? tr('全部素材')
                  : v.folder
                    ? folderLabel(s.tree.folders, v.folder)
                    : v.collection
                      ? s.collection?.name
                      : scopes[v.scope]}
              </span>
              <ChevronRight size={16} />
            </button>
          </div>
          <div>
            <span>{tr('类型')}</span>
            <Choice
              label={tr('类型')}
              options={{ '': tr('不限'), ...kinds }}
              value={v.type}
              set={(type) => change({ type })}
            />
          </div>
          <div>
            <span>{tr('标签')}</span>
            <TagTokens value={v.tags} set={(tags) => change({ tags })} label={tr('选择标签')} />
          </div>
          {v.tags.length > 1 && (
            <div>
              <span>{tr('匹配模式')}</span>
              <Choice
                label={tr('匹配模式')}
                options={{ all: tr('全部满足'), any: tr('满足任意') }}
                value={v.any ? 'any' : 'all'}
                set={(val) => change({ any: val === 'any' })}
              />
            </div>
          )}
          <div>
            <span>{tr('使用状态')}</span>
            <Choice
              label={tr('使用状态')}
              options={{ '': tr('不限'), ...statuses }}
              value={v.status}
              set={(status) => change({ status })}
            />
          </div>
          <div>
            <span>{tr('上传人')}</span>
            <Choice
              label={tr('上传人')}
              options={{ '': tr('不限'), ...Object.fromEntries(s.tree.people.map((p) => [p.id, p.name])) }}
              value={v.owner}
              set={(owner) => change({ owner })}
              people={s.tree.people}
            />
          </div>
          <div>
            <span>{tr('上传时间')}</span>
            <Choice
              label={tr('上传时间')}
              options={{ '': tr('不限'), '1': tr('今天'), '7': tr('近 7 天'), '30': tr('近 30 天'), range: tr('自定义日期') }}
              value={v.dateMode || ''}
              set={(mode) => change(dayRange(mode))}
            />
          </div>
          {v.dateMode === 'range' && (
            <Calendar start={v.after} end={v.before} set={(after, before) => change({ after, before })} />
          )}
          <button className="pill primary" disabled={!valid || isError || !data}>
            {!valid
              ? tr('请检查日期')
              : isError
                ? tr('筛选暂不可用')
                : data
                  ? tr('显示') + ' ' + quantity(data.total, '项结果')
                  : tr('正在查找…')}
          </button>
        </>
      )}
    </form>
  )
}
function Tree({ parent = '', level = 0 }: { parent?: string; level?: number }) {
  const s = useLib()
  return (
    <>
      {s.tree.folders
        .filter((f) => f.parent === parent)
        .map((f) => (
          <Branch key={f.id} f={f} level={level} />
        ))}
    </>
  )
}
function Branch({ f, level }: { f: Folder; level: number }) {
  const [outside, setOutside] = useState(false)
  const s = useLib(),
    open = s.openNodes.includes(f.id),
    sub = s.tree.folders.some((v) => v.parent === f.id)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const row = useRef<HTMLDivElement>(null)
  const current = !s.filter.global && s.filter.folder === f.id
  useEffect(() => {
    if (!current) return
    const frame = requestAnimationFrame(() =>
      row.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' }),
    )
    return () => cancelAnimationFrame(frame)
  }, [current])
  function stop() {
    clearTimeout(timer.current)
    timer.current = undefined
  }
  useEffect(() => () => stop(), [])
  useEffect(() => {
    if (s.drop !== f.id) stop()
  }, [s.drop, f.id])
  return (
    <>
      <Context.Root>
        <Context.Trigger asChild>
          <div
            ref={row}
            data-move-target={f.id}
            draggable={false}
            className={
              'nav-row branch ' +
              (!s.filter.global && s.folder?.id === f.id ? 'current ' : '') +
              (s.drop === f.id ? 'over' : '')
            }
            data-deep={level >= 3 ? '' : undefined}
            style={{ '--folder-depth': Math.min(5, level) } as React.CSSProperties}
            onPointerDown={(e) => {
              setOutside(false)
              startMove(e, s, { folder: f })
            }}
            onDragOver={(e) => {
              if (!s.external(e.dataTransfer)) return
              e.preventDefault()
              e.dataTransfer.dropEffect = 'copy'
              setOutside(true)
              s.setDrop(f.id)
              if (sub && !open && !timer.current) timer.current = setTimeout(() => s.expand(f.id, true), 580)
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                stop()
                s.setDrop(null)
              }
            }}
            onDrop={(e) => {
              e.preventDefault()
              e.stopPropagation()
              stop()
              run(s.release(e.dataTransfer, f.id))
            }}
          >
            <button
              className="disclosure"
              disabled={!sub}
              aria-hidden={!sub}
              aria-expanded={sub ? open : undefined}
              data-tip={sub ? (open ? tr('收起') : tr('展开')) + ' ' + f.name : undefined}
              aria-label={(open ? tr('收起') : tr('展开')) + ' ' + f.name}
              onClick={() => sub && s.expand(f.id)}
            >
              {sub && (open ? <ChevronDown size={17} /> : <ChevronRight size={17} />)}
            </button>
            <button
              className="grow"
              aria-current={current ? 'location' : undefined}
              onClick={() => s.folderGo(f.id)}
              onDoubleClick={() => s.expand(f.id)}
            >
              <FolderClosed size={21} />
              <span className="ellipsis" data-full={folderLabel(s.tree.folders, f.id)}>
                {f.name}
              </span>
            </button>
            {s.drop === f.id && (
              <span className="droplabel">
                {outside && !document.body.classList.contains('moving-items') ? tr('上传到') : tr('移到')}{tr('「')}{f.name}{tr('」')}
              </span>
            )}
          </div>
        </Context.Trigger>
        <Context.Portal>
          <FolderMenu folder={f} />
        </Context.Portal>
      </Context.Root>
      {open && <Tree parent={f.id} level={level + 1} />}
    </>
  )
}
export function Sidebar() {
  const s = useLib()
  const { foldersOpen: openFolders, showFolders: toggle } = s
  const item = (id: keyof typeof scopes, icon: React.ReactNode) => (
    <button
      data-move-target={
        id === 'unfiled' ? '' : id === 'favorites' ? 'favorite' : id === 'trash' ? 'trash' : undefined
      }
      className={
        'nav-row ' +
        ((s.filter.global ? id === 'all' : s.filter.scope === id && !s.filter.folder && !s.filter.collection)
          ? 'current '
          : '') +
        ((s.drop === '' && id === 'unfiled') ||
        (s.drop === 'favorite' && id === 'favorites') ||
        (s.drop === 'trash' && id === 'trash')
          ? 'over'
          : '')
      }
      onClick={() =>
        id === 'all' && s.local && s.filtered
          ? s.changeScope(true)
          : s.goto({ ...clean, scope: id, sort: s.filter.sort })
      }
      onDragOver={(e) => {
        if (id === 'unfiled' && !s.trash && s.external(e.dataTransfer)) {
          e.preventDefault()
          e.dataTransfer.dropEffect = 'copy'
          s.setDrop('')
        }
      }}
      onDragLeave={() => {
        if (s.drop === '') s.setDrop(null)
      }}
      onDrop={(e) => {
        if (id === 'unfiled' && !s.trash && s.external(e.dataTransfer)) {
          e.preventDefault()
          run(s.release(e.dataTransfer, '', true))
        }
      }}
    >
      {icon}
      {scopes[id]}
      {id === 'unfiled' && <small className="muted">{s.tree.pending}</small>}
    </button>
  )
  return (
    <aside className="sidebar">
      <nav>
        <div className="nav-main">
          {item('all', <LayoutGrid />)}
          {item('recent', <Clock3 />)}
          {item('favorites', <Heart />)}
          <div className="nav-heading">
            <button className="grow" aria-expanded={openFolders} onClick={() => toggle(!openFolders)}>
              {tr('文件夹')}{!openFolders && <ChevronRight size={16} />}
            </button>
            <Icon title={tr('新建文件夹')} onClick={() => s.ask({ type: 'create', parent: s.filter.folder })}>
              <Plus size={18} />
            </Icon>
          </div>
          {openFolders && <Tree />}
          <CollectionNav />
          <TagSidebar />
        </div>
        <div className="sidebar-bottom">
          {item('unfiled', <Archive />)}
          {s.admin && item('trash', <Trash2 />)}
        </div>
      </nav>
      <div className="profile">
        <Dropdown
          label={tr('账号设置')}
          align="start"
          trigger={
            <>
              <Avatar person={s.user} size={39} />
              <span className="grow ellipsis">{s.user.name}</span>
              <ChevronDown size={16} />
            </>
          }
          options={[
            {
              text: tr('探索 Folio'),
              icon: <Sparkles size={18} />,
              do: () => {
                s.dismiss()
                s.guide.open()
              },
            },
            { text: tr('设置'), icon: <Settings2 size={18} />, do: () => s.setSettings(true) },
            { text: tr('退出登录'), icon: <LogOut size={18} />, line: true, do: () => run(s.logout()) },
          ]}
        />
      </div>
      {!s.mobile && <Resizer side="left" />}
    </aside>
  )
}
export function Resizer({ side }: { side: 'left' | 'right' }) {
  const s = useLib()
  return (
    <div
      className={'resizer ' + side}
      onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
      onPointerMove={(e) => {
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
        const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
        s.layout(
          side === 'left'
            ? { sidebar: clamp(e.clientX - 16, 184, 330) }
            : { details: clamp(innerWidth - e.clientX, 265, 440) },
        )
      }}
      onDoubleClick={() => s.layout(side === 'left' ? { sidebar: 226 } : { details: 350 })}
    />
  )
}
