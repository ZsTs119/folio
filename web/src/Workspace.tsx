import { createContext, lazy, Suspense, useContext, useEffect, useRef, useState, useMemo } from 'react'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { AnimatePresence, motion } from 'motion/react'
import { UploadCloud } from 'lucide-react'
import {
  type Asset,
  type Catalog,
  type Filter,
  type User,
  type Tag,
  type Folder,
  type Trashed,
  clean,
  activeFilters,
  api,
  post,
  params,
  refresh,
  setSession,
  accountChanged,
  save,
  recall,
  notify,
  run,
  scopes,
  folderLabel,
  locationPath,
} from './model'
import { enqueue, transfers, dropped, closeSession } from './transfer'
import { Conflicts } from './Transfers'
import { Sidebar, Toolbar } from './Navigation'
import { Inspector, Gallery, SelectionBar } from './Gallery'
import { LibraryDialogs, Trash } from './Organize'
import { panels } from './layout'
import './library.css'
const Viewer = lazy(() => import('./Viewer'))
const Settings = lazy(() => import('./Settings'))
export type Ask =
  | { type: 'create' | 'renameFolder' | 'moveFolder' | 'deleteFolder'; folder?: Folder; parent?: string }
  | {
      type: 'rename' | 'move' | 'delete' | 'block' | 'unblock' | 'changeTags'
      items: Asset[]
      value?: string
    }
  | { type: 'newTag' | 'editTag' | 'removeTag'; tag?: Tag; items?: Asset[] }
  | { type: 'uploadTarget' }
  | { type: 'purge' | 'recover'; trash: Trashed[] }

const empty: Catalog = { people: [], folders: [], tags: [], maxBytes: 0, direct: false }
type Popup = 'upload' | 'filter' | null
type Nav = { stack: Filter[]; index: number }
const ctx = createContext<ReturnType<typeof useWorkspace> | null>(null)
export function useLib() {
  return useContext(ctx)!
}
function useWorkspace(user: User) {
  const admin = user.role === 'admin'
  const [nav, setNav] = useState<Nav>({ stack: [clean], index: 0 })
  const filter = nav.stack[nav.index]
  const [q, setQ] = useState('')
  const keyScope = [user.id, user.role] as const
  const [ids, setIDs] = useState<string[]>([])
  const [popup, setPopup] = useState<Popup>(null)
  const [dialog, ask] = useState<Ask | null>(null)
  const [settings, setSettings] = useState(false)
  const [viewID, view] = useState('')
  const [desktopLeft, setDesktopLeft] = useState(true)
  const [desktopRight, setDesktopRight] = useState(true)
  const [overlayLeft, setOverlayLeft] = useState(false)
  const [overlayRight, setOverlayRight] = useState(false)
  const [width, setWidth] = useState(innerWidth)
  const [prefs, changePrefs] = useState(() =>
    recall('layout-' + user.id, { list: false, zoom: 220, aspect: false, sidebar: 226, details: 350 }),
  )
  const [drop, setDrop] = useState<string | null>(null)
  const [openNodes, setNodes] = useState<string[]>(() => recall('tree-' + user.id, []))
  const uploadOpen = transfers((s) => s.open)
  const activeUpload = transfers((s) =>
    s.tasks.some((t) => ['checking', 'waiting', 'uploading', 'finishing'].includes(t.phase)),
  )
  useEffect(() => {
    if (!activeUpload) return
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = true
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [activeUpload])
  const target = transfers((s) => s.destination)
  const [trashIDs, selectTrash] = useState<string[]>([])

  const picker = useRef<HTMLInputElement>(null)
  const directory = useRef<HTMLInputElement>(null)
  const container = useRef<HTMLDivElement>(null)
  const catalog = useQuery({
    queryKey: ['library', ...keyScope, 'catalog'],
    queryFn: ({ signal }) => api<Catalog>('/catalog', 'GET', undefined, signal),
  })
  const tree = catalog.data || empty
  const fpath = locationPath(tree.folders, filter.folder)
  const query = params(filter)
  const trash = filter.scope === 'trash'
  const bin = useQuery({
    queryKey: ['library', ...keyScope, 'trash'],
    queryFn: () => api<Trashed[]>('/trash'),
    enabled: admin && trash,
  })
  const trashList = (bin.data || []).filter((t) => t.name.toLowerCase().includes(q.toLowerCase()))
  const assets = useInfiniteQuery({
    queryKey: ['library', ...keyScope, 'assets', query],
    enabled: !trash,
    queryFn: ({ pageParam, signal }) =>
      api<{ items: Asset[]; total: number }>(
        '/assets?' + query + '&offset=' + pageParam,
        'GET',
        undefined,
        signal,
      ),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => {
      const count = pages.reduce((a, p) => a + p.items.length, 0)
      return count < last.total && last.items.length ? count : undefined
    },
    refetchInterval: (q) =>
      q.state.data?.pages.some((p) => p.items.some((a) => a.state === 'queued')) ? 3000 : false,
  })
  const items = useMemo(
    () =>
      Array.from(new Map(assets.data?.pages.flatMap((page) => page.items).map((a) => [a.id, a])).values()),
    [assets.data],
  )
  const selected = useMemo(() => {
    const s = new Set(ids)
    return items.filter((a) => s.has(a.id))
  }, [ids, items])
  const total = trash ? trashList.length : assets.data?.pages[0]?.total || 0
  const folder = fpath.at(-1)
  const title = trash ? '回收站' : activeFilters(filter) ? '搜索结果' : folder?.name || scopes[filter.scope]
  const mobile = width <= 800
  const compact = width <= 1050
  const left = mobile ? overlayLeft : desktopLeft
  const right = compact ? overlayRight : desktopRight
  const showLeft = mobile ? setOverlayLeft : setDesktopLeft
  const showRight = compact ? setOverlayRight : setDesktopRight
  function dismiss() {
    setPopup(null)
    transfers.setState({ open: false })
  }
  function panel(p: Popup) {
    setPopup(p === popup ? null : p)
    transfers.setState({ open: false, destination: null })
  }
  function layout(opts: Partial<typeof prefs>) {
    changePrefs((prev) => {
      const next = { ...prev, ...opts }
      save('layout-' + user.id, next)
      return next
    })
  }
  function expand(id: string, open?: boolean) {
    setNodes((old) => {
      const value = (open ?? !old.includes(id)) ? [...new Set([...old, id])] : old.filter((x) => x !== id)
      save('tree-' + user.id, value)
      return value
    })
  }
  function goto(v: Filter) {
    dismiss()
    setQ(v.q)
    setIDs([])
    selectTrash([])
    view('')
    if (mobile) showLeft(false)
    for (const node of locationPath(tree.folders, v.folder)) expand(node.id, true)
    setNav((n) => {
      const stack = [...n.stack.slice(0, n.index + 1), v].slice(-60)
      return { stack, index: stack.length - 1 }
    })
  }
  function back(d: number) {
    const idx = nav.index + d
    const v = nav.stack[idx]
    if (!v) return
    setQ(v.q)
    setIDs([])
    selectTrash([])
    dismiss()
    setNav({ ...nav, index: idx })
  }
  function folderGo(id: string) {
    goto({ ...clean, folder: id, sort: filter.sort })
  }
  const pendingTarget = useRef('')
  function pick(folder: boolean, destination = filter.folder) {
    pendingTarget.current = destination
    dismiss()
    ;(folder ? directory : picker).current?.click()
  }
  function queue(files: File[], to = filter.folder) {
    if (trash) return
    setPopup(null)
    enqueue(files, to, user.maxBytes)
  }
  function batch(rows: Asset[], action: string, value = '', enabled = false, reason = '') {
    return post('/batch', { action, ids: rows.map((a) => a.id), value, enabled, reason }).then(() => {
      refresh()
    })
  }
  async function moveFiles(rows: Asset[], to: string) {
    if (!rows.length) return
    const prev = rows[0].folder
    await batch(rows, 'move', to)
    setIDs([])
    setDrop(null)
    notify(
      '已移到「' + folderLabel(tree.folders, to) + '」',
      rows.every((x) => x.folder === prev) ? () => run(batch(rows, 'move', prev)) : undefined,
    )
  }
  function mark(rows: Asset[], value: string) {
    if (value === 'blocked') ask({ type: 'block', items: rows })
    else if (rows.some((x) => x.status === 'blocked')) ask({ type: 'unblock', items: rows, value })
    else run(batch(rows, 'status', value))
  }
  function external(dt: DataTransfer) {
    return dt.types.includes('Files')
  }
  async function release(dt: DataTransfer, to: string) {
    setDrop(null)
    if (external(dt)) {
      queue(await dropped(dt), to)
      return
    }
  }
  async function moveFolder(folder: Folder, to: string) {
    await api('/folders/' + folder.id, 'PATCH', { parent: to })
    refresh()
    if (to) expand(to, true)
    notify('已移动文件夹', () =>
      run(api('/folders/' + folder.id, 'PATCH', { parent: folder.parent }).then(refresh)),
    )
  }
  async function logout() {
    if (activeUpload && !confirm('仍有文件正在上传。退出后需重新选择文件才能续传，仍要退出吗？')) return
    await post('/logout')
    closeSession()
    setSession(null)
    accountChanged()
  }
  function reveal(item: Asset) {
    setIDs([item.id])
    view(item.id)
    dismiss()
  }
  function openInFolder(item: Asset) {
    goto({ ...clean, scope: item.folder ? 'all' : 'unfiled', folder: item.folder })
    setIDs([item.id])
  }
  useEffect(() => {
    const onResize = () => {
      setWidth(innerWidth)
      if (innerWidth > 1050) setOverlayRight(false)
      if (innerWidth > 800) setOverlayLeft(false)
    }
    window.addEventListener('resize', onResize)
    const clear = () => setDrop(null)
    window.addEventListener('dragend', clear)
    window.addEventListener('drop', clear)
    return () => {
      window.removeEventListener('resize', onResize)
      window.removeEventListener('dragend', clear)
      window.removeEventListener('drop', clear)
      closeSession()
    }
  }, [])
  useEffect(() => {
    const timer = setTimeout(() => {
      if (q !== filter.q && !trash) {
        setIDs([])
        setNav((n) => ({ ...n, stack: n.stack.map((s, i) => (n.index === i ? { ...s, q } : s)) }))
      }
    }, 220)
    return () => clearTimeout(timer)
  }, [q, filter.q, trash])
  useEffect(() => {
    container.current?.scrollTo(0, 0)
  }, [query])
  useEffect(() => {
    function click(e: PointerEvent) {
      if (!(e.target as Element).closest('[data-pop],[role=dialog],[data-radix-popper-content-wrapper]'))
        dismiss()
    }
    document.addEventListener('pointerdown', click)
    return () => document.removeEventListener('pointerdown', click)
  }, [])
  useEffect(() => {
    function paste(e: ClipboardEvent) {
      if (viewID || dialog || settings || trash || editing(e.target)) return
      const files = Array.from(e.clipboardData?.files || [])
      if (files.length) {
        e.preventDefault()
        queue(files)
      }
    }
    function keyboard(e: KeyboardEvent) {
      if (
        viewID ||
        settings ||
        dialog ||
        editing(e.target) ||
        document.querySelector('[role=menu],[role=dialog]')
      )
        return
      if ((e.target as Element).closest('button') && [' ', 'Enter'].includes(e.key)) return
      if (e.key === 'Escape') {
        if (popup || uploadOpen) dismiss()
        else {
          setIDs([])
          selectTrash([])
          if (mobile) showLeft(false)
          if (compact) showRight(false)
        }
        return
      }
      if (e.key === 'f' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault()
        document.getElementById('find')?.focus()
        return
      }
      if (trash) return
      if (e.key === 'a' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault()
        setIDs(items.slice(0, 300).map((i) => i.id))
        return
      }
      if (selected.length === 1) {
        if (e.key === ' ' || e.key === 'Enter') {
          e.preventDefault()
          reveal(selected[0])
        }
        if (e.key === 'F2') {
          e.preventDefault()
          ask({ type: 'rename', items: selected })
        }
      }
      if (e.key === 'Delete' && admin && selected.length) {
        e.preventDefault()
        ask({ type: 'delete', items: selected })
      }
    }
    window.addEventListener('paste', paste)
    window.addEventListener('keydown', keyboard)
    return () => {
      window.removeEventListener('paste', paste)
      window.removeEventListener('keydown', keyboard)
    }
  })
  return {
    user,
    admin,
    nav,
    filter,
    ids,
    setIDs,
    q,
    setQ,
    popup,
    setPopup,
    dialog,
    ask,
    settings,
    setSettings,
    viewID,
    view,
    left,
    right,
    showLeft,
    showRight,
    width,
    mobile,
    compact,
    prefs,
    layout,
    drop,
    setDrop,
    openNodes,
    expand,
    uploadOpen,
    target,
    picker,
    directory,
    pendingTarget,
    container,
    catalog,
    tree,
    fpath,
    query,
    trash,
    bin,
    trashList,
    trashIDs,
    selectTrash,
    assets,
    items,
    selected,
    total,
    title,
    folder,
    dismiss,
    panel,
    goto,
    back,
    folderGo,
    pick,
    queue,
    batch,
    moveFiles,
    moveFolder,
    mark,
    external,
    release,
    logout,
    reveal,
    openInFolder,
  }
}
function editing(t: EventTarget | null) {
  return t instanceof Element && !!t.closest('input,textarea,select,[contenteditable=true]')
}
export default function Workspace({ user }: { user: User }) {
  const s = useWorkspace(user)
  const { width, left, right, showLeft, showRight, prefs, compact, mobile } = s
  const haveConflicts = transfers((v) => v.showConflicts)
  const sizes = panels(width, prefs.sidebar, prefs.details)
  const l = mobile || !left ? 0 : sizes.left
  const r = compact || !right ? 0 : sizes.right
  const cover = (mobile && left) || (compact && right)
  const dest = folderLabel(s.tree.folders, s.filter.folder)
  return (
    <ctx.Provider value={s}>
      <motion.main
        className={'workspace ' + (s.trash ? 'in-trash' : '')}
        style={{ '--left': l + 'px', '--right': r + 'px' } as React.CSSProperties}
        initial={{ opacity: 0, scale: 0.994 }}
        animate={{ opacity: 1, scale: 1 }}
        onDragOver={(e) => {
          if (s.external(e.dataTransfer)) e.preventDefault()
        }}
        onDrop={(e) => e.preventDefault()}
      >
        <div inert={!!s.viewID} className="workspace-content">
          <Toolbar />
          <section className="workspace-body">
            {cover && (
              <div
                className="panel-mask"
                onClick={() => {
                  if (mobile) showLeft(false)
                  if (compact) showRight(false)
                }}
              />
            )}
            {left && <Sidebar />}
            <section
              className="browser"
              onDragOver={(e) => {
                if (!s.trash && s.external(e.dataTransfer)) {
                  e.preventDefault()
                  e.dataTransfer.dropEffect = 'copy'
                  s.setDrop('grid')
                }
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node)) s.setDrop(null)
              }}
              onDrop={(e) => {
                e.preventDefault()
                if (!s.trash && s.external(e.dataTransfer)) run(s.release(e.dataTransfer, s.filter.folder))
              }}
            >
              {s.trash ? (
                <Trash />
              ) : (
                <>
                  <Gallery />
                  <SelectionBar />
                </>
              )}
              {s.drop === 'grid' && (
                <div className="drop-grid">
                  <div className="glass pill">
                    <UploadCloud size={28} />
                    松开以上传到「{dest}」
                  </div>
                </div>
              )}
            </section>
            {right && <Inspector />}
          </section>
        </div>
        <input
          type="file"
          ref={s.picker}
          multiple
          hidden
          onChange={(e) => {
            if (e.target.files?.length) s.queue(Array.from(e.target.files), s.pendingTarget.current)
            e.target.value = ''
          }}
        />
        <input
          type="file"
          ref={s.directory}
          multiple
          hidden
          {...{ webkitdirectory: '' }}
          onChange={(e) => {
            if (e.target.files?.length) s.queue(Array.from(e.target.files), s.pendingTarget.current)
            e.target.value = ''
          }}
        />
        <LibraryDialogs />
        {haveConflicts && <Conflicts folders={s.tree.folders} />}
        <Suspense fallback={null}>
          {s.settings && <Settings />}
          <AnimatePresence>{s.viewID && <Viewer />}</AnimatePresence>
        </Suspense>
      </motion.main>
    </ctx.Provider>
  )
}
