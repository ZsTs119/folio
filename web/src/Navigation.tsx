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
  FolderOpen,
  FolderPlus,
  Heart,
  LayoutGrid,
  List,
  LogOut,
  PanelLeft,
  PanelRight,
  Pencil,
  Plus,
  Search,
  Settings2,
  SlidersHorizontal,
  Trash2,
  X,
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
  locationPath,
  dayInput,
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

export function Toolbar() {
  const s = useLib()
  const tasks = transfers((a) => a.tasks)
  const running = tasks.find(
    (v) => v.phase === 'uploading' || v.phase === 'checking' || v.phase === 'finishing',
  )
  const failed = tasks.some((v) => v.phase === 'failed' || v.phase === 'conflict')
  const [focus, setFocus] = useState(false)
  const matches = s.tree.tags.filter(
    (t) =>
      !s.filter.tags.includes(t.id) && t.name.toLocaleLowerCase().includes(s.q.trim().toLocaleLowerCase()),
  )
  function toggleTag(id: string) {
    s.goto({ ...s.filter, tags: [...s.filter.tags, id], q: '' })
  }
  const controls = (
    <>
      <Icon
        title="侧边栏"
        onClick={() => {
          s.showLeft(!s.left)
          if (s.mobile) s.showRight(false)
        }}
      >
        <PanelLeft size={23} />
      </Icon>
      {!s.mobile && (
        <div className="history-buttons">
          <Icon title="后退" disabled={s.nav.index === 0} onClick={() => s.back(-1)}>
            <ChevronLeft />
          </Icon>
          <Icon title="前进" disabled={s.nav.index === s.nav.stack.length - 1} onClick={() => s.back(1)}>
            <ChevronRight />
          </Icon>
        </div>
      )}
    </>
  )
  const first = s.selected[0]
  const starred = !!first && s.selected.every((a) => a.favorite)
  return (
    <header className="toolbar">
      <div className="top-left">{controls}</div>
      <div className="top-center">
        <div className="heading">
          <h1 className="ellipsis" title={s.folder ? s.fpath.map((f) => f.name).join(' / ') : s.title}>
            {s.title}
          </h1>
          <span className="muted">{s.total} 项</span>
        </div>
        <div className="search">
          <Search size={20} />
          {s.filter.tags.slice(0, 2).map((id) => {
            const t = s.tree.tags.find((t) => t.id === id)
            return (
              t && (
                <button
                  className="token"
                  key={id}
                  onClick={() => s.goto({ ...s.filter, tags: s.filter.tags.filter((i) => i !== id) })}
                >
                  <TagName tag={t} />
                  <X size={14} />
                </button>
              )
            )
          })}
          {s.filter.tags.length > 2 && (
            <button onClick={() => s.panel('filter')}>+{s.filter.tags.length - 2}</button>
          )}
          <input
            id="find"
            aria-label="搜索素材"
            value={s.q}
            placeholder={
              s.trash
                ? '搜索回收站'
                : s.mobile && s.filter.tags.length
                  ? s.tree.tags
                      .filter((t) => s.filter.tags.includes(t.id))
                      .map((t) => t.name)
                      .join('、')
                  : s.filter.tags.length
                    ? ''
                    : '搜索素材'
            }
            onFocus={() => setFocus(true)}
            onBlur={() => setFocus(false)}
            onChange={(e) => s.setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Backspace' && !s.q && s.filter.tags.length)
                s.goto({ ...s.filter, tags: s.filter.tags.slice(0, -1) })
              if (e.key === 'Escape') {
                s.setQ('')
                e.currentTarget.blur()
              }
              if (e.key === 'Enter') {
                s.goto({ ...s.filter, q: s.q })
                e.currentTarget.blur()
              }
            }}
          />
          {(s.q || activeFilters(s.filter)) && (
            <Icon
              title="清除搜索"
              onClick={() => s.goto({ ...clean, scope: s.filter.scope, folder: s.filter.folder })}
            >
              <X size={16} />
            </Icon>
          )}
          {focus && s.q && !s.trash && matches.length > 0 && (
            <div className="menu surface search-suggest">
              <small>标签</small>
              {matches.slice(0, 6).map((t) => (
                <button
                  key={t.id}
                  className="choice"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => toggleTag(t.id)}
                >
                  <TagName tag={t} />
                </button>
              ))}
            </div>
          )}
        </div>
        {!s.trash && (
          <div data-pop className="tools">
            <div className="tool-group">
              <Dropdown
                label="显示与排序"
                trigger={s.prefs.list ? <List size={22} /> : <LayoutGrid size={22} />}
                options={[
                  {
                    text: '网格',
                    icon: <LayoutGrid size={17} />,
                    on: !s.prefs.list,
                    do: () => s.layout({ list: false }),
                  },
                  {
                    text: '列表',
                    icon: <List size={17} />,
                    on: s.prefs.list,
                    do: () => s.layout({ list: true }),
                  },
                  {
                    text: '原始比例',
                    line: true,
                    on: s.prefs.aspect,
                    do: () => s.layout({ aspect: !s.prefs.aspect }),
                  },
                  ...Object.entries({ '': '最新上传', old: '最早上传', name: '名称', size: '大小' }).map(
                    ([sort, text], i) => ({
                      text,
                      on: s.filter.sort === sort,
                      line: i === 0,
                      do: () => s.goto({ ...s.filter, sort }),
                    }),
                  ),
                ]}
              />
              <Icon
                title="筛选"
                className={
                  s.popup === 'filter' || activeFilters({ ...s.filter, q: '', tags: [] }) ? 'active blue' : ''
                }
                onClick={() => s.panel('filter')}
              >
                <SlidersHorizontal size={21} />
              </Icon>
              <i />
              <Icon
                title="上传"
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
              title={starred ? '取消收藏' : '收藏'}
              disabled={!first}
              onClick={() => run(s.batch(s.selected, 'favorite', '', !s.selected.every((v) => v.favorite)))}
            >
              <Heart size={24} fill={starred ? 'currentColor' : 'none'} />
            </Icon>
            <Icon
              title="下载"
              disabled={!s.selected.some((a) => s.admin || a.status !== 'blocked')}
              onClick={() => run(download(s.selected, s.admin))}
            >
              <ArrowDownToLine size={24} />
            </Icon>
          </>
        )}
        <Icon
          title="详细信息"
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
      <span className="ellipsis">{t.name}</span>
    </>
  )
}

export function FolderSelect({
  value,
  set,
  root = '未分类',
  exclude = '',
  id = 'folder-picker',
}: {
  value: string
  set: (v: string) => void
  root?: string
  exclude?: string
  id?: string
}) {
  const s = useLib()
  return (
    <select
      className="native"
      id={id}
      aria-label="选择文件夹"
      value={value}
      onChange={(e) => set(e.target.value)}
    >
      <option value="">{root}</option>
      {s.tree.folders
        .filter((x) => !exclude || !locationPath(s.tree.folders, x.id).some((a) => a.id === exclude))
        .map((f) => (
          <option key={f.id} value={f.id}>
            {folderLabel(s.tree.folders, f.id)}
          </option>
        ))}
    </select>
  )
}

function Filters() {
  const s = useLib()
  const [v, set] = useState<QueryFilter>({ ...s.filter, q: s.q })
  const change = (q: Partial<QueryFilter>) => set((prev) => ({ ...prev, ...q }))
  const query = params(v)
  const { data, isError } = useQuery({
    queryKey: ['library', s.user.id, s.user.role, 'count', query],
    queryFn: ({ signal }) => api<{ total: number }>('/assets?limit=1&' + query, 'GET', undefined, signal),
  })
  const valid = !v.before || !v.after || v.after <= v.before
  return (
    <form
      className="surface floating filters"
      onSubmit={(e) => {
        e.preventDefault()
        s.goto(v)
      }}
    >
      <header className="row">
        <h2 className="grow">筛选</h2>
        <button className="blue" type="button" onClick={() => set({ ...clean })}>
          重置
        </button>
      </header>
      <div>
        <span>范围</span>
        <FolderSelect
          value={v.folder}
          root={v.scope === 'all' ? '全部素材' : scopes[v.scope]}
          set={(folder) => change({ scope: folder ? 'all' : v.scope, folder, deep: !!folder })}
        />
      </div>
      {v.folder && (
        <label>
          <input type="checkbox" checked={v.deep} onChange={(e) => change({ deep: e.target.checked })} />
          包含子文件夹
        </label>
      )}
      <div>
        <span>类型</span>
        <select aria-label="类型" value={v.type} onChange={(e) => change({ type: e.target.value })}>
          <option value="">不限</option>
          {Object.entries(kinds).map(([id, n]) => (
            <option key={id} value={id}>
              {n}
            </option>
          ))}
        </select>
      </div>
      <div>
        <span>标签</span>
        <div className="tag-line">
          {v.tags.map((id) => {
            const t = s.tree.tags.find((t) => t.id === id)
            return (
              t && (
                <button
                  className="token"
                  type="button"
                  key={id}
                  onClick={() => change({ tags: v.tags.filter((i) => i !== id) })}
                >
                  <TagName tag={t} />
                  <X size={13} />
                </button>
              )
            )
          })}
          <Dropdown
            trigger={<Plus size={18} />}
            label="选择标签"
            options={
              s.tree.tags.length
                ? s.tree.tags.map((t) => ({
                    text: t.name,
                    on: v.tags.includes(t.id),
                    do: () =>
                      change({
                        tags: v.tags.includes(t.id) ? v.tags.filter((k) => k !== t.id) : [...v.tags, t.id],
                      }),
                  }))
                : [{ text: '暂无标签', disabled: true }]
            }
          />
        </div>
      </div>
      {v.tags.length > 1 && (
        <div>
          <span>匹配模式</span>
          <select
            aria-label="匹配模式"
            value={v.any ? 'any' : 'all'}
            onChange={(e) => change({ any: e.target.value === 'any' })}
          >
            <option value="all">全部满足</option>
            <option value="any">满足任意</option>
          </select>
        </div>
      )}
      <div>
        <span>使用状态</span>
        <select aria-label="使用状态" value={v.status} onChange={(e) => change({ status: e.target.value })}>
          <option value="">不限</option>
          {Object.entries(statuses).map(([id, n]) => (
            <option key={id} value={id}>
              {n}
            </option>
          ))}
        </select>
      </div>
      <div>
        <span>上传人</span>
        <select aria-label="上传人" value={v.owner} onChange={(e) => change({ owner: e.target.value })}>
          <option value="">不限</option>
          {s.tree.people.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </div>
      <div>
        <span>上传时间</span>
        <select
          aria-label="上传时间"
          value={v.after || v.before ? 'range' : ''}
          onChange={(e) => {
            const d = new Date()
            const n = e.target.value
            if (n && n !== 'range') d.setDate(d.getDate() - Number(n) + 1)
            change({ after: n ? dayInput(d) : '', before: n && n !== 'range' ? dayInput(new Date()) : '' })
          }}
        >
          <option value="">不限</option>
          <option value="1">今天</option>
          <option value="7">近 7 天</option>
          <option value="30">近 30 天</option>
          <option value="range">自定义日期</option>
        </select>
      </div>
      {(v.after || v.before) && (
        <div className="dates">
          <input
            type="date"
            aria-label="起始日期"
            value={v.after}
            onChange={(e) => change({ after: e.target.value })}
          />
          <span>至</span>
          <input
            type="date"
            aria-label="结束日期"
            value={v.before}
            onChange={(e) => change({ before: e.target.value })}
          />
        </div>
      )}
      <button className="pill primary" disabled={!valid || isError || !data}>
        {!valid
          ? '请检查日期'
          : isError
            ? '筛选暂不可用'
            : data
              ? '显示 ' + data.total + ' 项结果'
              : '正在查找…'}
      </button>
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
  function stop() {
    clearTimeout(timer.current)
    timer.current = undefined
  }
  useEffect(() => () => stop(), [])
  return (
    <>
      <Context.Root>
        <Context.Trigger asChild>
          <div
            data-move-target={f.id}
            draggable={false}
            className={
              'nav-row branch ' + (s.folder?.id === f.id ? 'current ' : '') + (s.drop === f.id ? 'over' : '')
            }
            style={{ paddingLeft: Math.min(16 + level * 17, 92) }}
            title={folderLabel(s.tree.folders, f.id)}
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
              aria-label={(open ? '收起' : '展开') + f.name}
              onClick={() => sub && s.expand(f.id)}
            >
              {sub && (open ? <ChevronDown size={17} /> : <ChevronRight size={17} />)}
            </button>
            <button className="grow" onClick={() => s.folderGo(f.id)} onDoubleClick={() => s.expand(f.id)}>
              <FolderClosed size={21} />
              <span className="ellipsis">{f.name}</span>
            </button>
            {s.drop === f.id && (
              <span className="droplabel">
                {outside && !document.body.classList.contains('moving-items') ? '上传到' : '移到'}「{f.name}」
              </span>
            )}
          </div>
        </Context.Trigger>
        <Context.Portal>
          <Context.Content className="menu surface">
            <Context.Item className="choice" onSelect={() => s.folderGo(f.id)}>
              <FolderOpen size={17} />
              打开
            </Context.Item>
            <Context.Item className="choice" onSelect={() => s.ask({ type: 'create', parent: f.id })}>
              <FolderPlus size={17} />
              新建子文件夹
            </Context.Item>
            <Context.Item
              className="choice"
              onSelect={() => {
                transfers.setState({ destination: f.id })
                s.setPopup('upload')
              }}
            >
              <CloudUpload size={17} />
              上传到此处
            </Context.Item>
            <Context.Item className="choice" onSelect={() => s.ask({ type: 'renameFolder', folder: f })}>
              <Pencil size={17} />
              重命名
            </Context.Item>
            <Context.Item className="choice" onSelect={() => s.ask({ type: 'moveFolder', folder: f })}>
              <FolderClosed size={17} />
              移动到…
            </Context.Item>
            {s.admin && (
              <Context.Item
                className="choice red"
                onSelect={() => s.ask({ type: 'deleteFolder', folder: f })}
              >
                <Trash2 size={17} />
                移到回收站
              </Context.Item>
            )}
          </Context.Content>
        </Context.Portal>
      </Context.Root>
      {open && <Tree parent={f.id} level={level + 1} />}
    </>
  )
}
export function Sidebar() {
  const s = useLib()
  const item = (id: keyof typeof scopes, icon: React.ReactNode) => (
    <button
      data-move-target={id === 'unfiled' ? '' : undefined}
      className={
        'nav-row ' +
        (s.filter.scope === id && !s.filter.folder ? 'current ' : '') +
        (s.drop === '' && id === 'unfiled' ? 'over' : '')
      }
      onClick={() => s.goto({ ...clean, scope: id })}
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
          run(s.release(e.dataTransfer, ''))
        }
      }}
    >
      {icon}
      {scopes[id]}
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
            文件夹
            <Icon title="新建文件夹" onClick={() => s.ask({ type: 'create', parent: s.filter.folder })}>
              <Plus size={18} />
            </Icon>
          </div>
          <Tree />
          <div className="nav-heading">
            标签
            <Icon title="新建标签" onClick={() => s.ask({ type: 'newTag' })}>
              <Plus size={18} />
            </Icon>
          </div>
          {s.tree.tags.map((t) => (
            <Context.Root key={t.id}>
              <Context.Trigger asChild>
                <button
                  className={'nav-row ' + (s.filter.tags.includes(t.id) ? 'current' : '')}
                  onClick={(e) => {
                    if (e.ctrlKey || e.metaKey || e.shiftKey)
                      s.goto({
                        ...s.filter,
                        tags: s.filter.tags.includes(t.id)
                          ? s.filter.tags.filter((v) => v !== t.id)
                          : [...s.filter.tags, t.id],
                      })
                    else s.goto({ ...clean, tags: [t.id] })
                  }}
                >
                  <TagName tag={t} />
                </button>
              </Context.Trigger>
              {s.admin && (
                <Context.Portal>
                  <Context.Content className="menu surface">
                    <Context.Item className="choice" onSelect={() => s.ask({ type: 'editTag', tag: t })}>
                      编辑标签
                    </Context.Item>
                    <Context.Item
                      className="choice red"
                      onSelect={() => s.ask({ type: 'removeTag', tag: t })}
                    >
                      删除标签
                    </Context.Item>
                  </Context.Content>
                </Context.Portal>
              )}
            </Context.Root>
          ))}
        </div>
        <div className="sidebar-bottom">
          {item('unfiled', <Archive />)}
          {s.admin && item('trash', <Trash2 />)}
        </div>
      </nav>
      <div className="profile">
        <Dropdown
          label="账号设置"
          align="start"
          trigger={
            <>
              <Avatar person={s.user} size={39} />
              <span className="grow ellipsis">{s.user.name}</span>
              <ChevronDown size={16} />
            </>
          }
          options={[
            { text: '设置', icon: <Settings2 size={18} />, do: () => s.setSettings(true) },
            { text: '退出登录', icon: <LogOut size={18} />, line: true, do: () => run(s.logout()) },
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
