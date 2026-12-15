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
  type Group,
  type Collection,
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
  clearFilter,
  suggestions,
  type DownloadTarget,
  locationPath,
} from './model'
import { addFiles, drafts, openDrafts } from './drafts'
import { UploadReview } from './UploadReview'
import { transfers, dropped, closeSession } from './transfer'
import { Conflicts } from './Transfers'
import { Sidebar, Toolbar } from './Navigation'
import { Inspector, Gallery, SelectionBar } from './Gallery'
import { LibraryDialogs, Trash } from './Organize'
import { panels } from './layout'
import './library.css'
import './workspace.css'
import { Modal, Prompt } from './ui'
import { useExplore } from './explore/useExplore'
import { Hints } from './explore/Hints'
import { route } from './links'
import { DownloadPanel } from './Downloads'
import { AddCollection, CollectionForm, DeleteCollection } from './Collections'
import { RenameBatch } from './RenameBatch'
const Explore = lazy(() => import('./explore/Explore'))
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
  | { type: 'logout' }
  | { type: 'collection'; collection?: Collection; items?: Asset[]; team?: boolean }
  | { type: 'deleteCollection'; collection: Collection }
  | { type: 'addCollection' | 'renameBatch'; items: Asset[] }
  | { type: 'copy'; text: string; what: string }
  | { type: 'invalidLink' }
  | { type: 'group'; group?: Group }
  | { type: 'groupTags' }
  | { type: 'metadata'; file: Asset }
  | { type: 'download'; target: DownloadTarget }
  | { type: 'purge' | 'recover'; trash: Trashed[] }

const empty: Catalog = {
  people: [],
  folders: [],
  groups: [],
  pending: 0,
  collections: [],
  tags: [],
  maxBytes: 0,
  direct: false,
}
type Popup = 'upload' | 'filter' | null
type Nav = { stack: Filter[]; index: number }
const ctx = createContext<ReturnType<typeof useWorkspace> | null>(null)
export function useLib() {
  return useContext(ctx)!
}
function useWorkspace(user: User) {
  const admin = user.role === 'admin'
  const [savedLocation] = useState(() => recall('position-' + user.id, { folder: '', sort: '' }))
  const [nav, setNav] = useState<Nav>({ stack: [{ ...clean, ...savedLocation }], index: 0 })
  const filter = nav.stack[nav.index]
  // Each history entry has its own position, even when two entries use the same query.
  const positions = useRef(new WeakMap<Filter, number>())
  const [q, setQ] = useState('')
  const [searchOpen, searching] = useState(false)
  const [ime, composing] = useState(false)
  const [index, highlight] = useState(0)
  const [draft, previewQuery] = useState<{ tag?: string; text?: string }>({})
  const [focusFolder, focusDir] = useState('')
  const [rules, showRules] = useState(false)
  const [recentTags, tagHistory] = useState(() => recall<string[]>('recent-tags-' + user.id, []))
  const [stars, starTags] = useState(() => recall<string[]>('stars-' + user.id, []))
  const [linkedFolder, expandLink] = useState('')
  const [anchor, scrollAnchor] = useState('')
  const [previewTime, seek] = useState<number | null>(null)
  function rememberTags(tags: string[]) {
    tagHistory((old) => {
      const next = [...new Set([...tags, ...old])].slice(0, 10)
      save('recent-tags-' + user.id, next)
      return next
    })
  }
  function pinTag(id: string) {
    const next = stars.includes(id) ? stars.filter((x) => x !== id) : [...stars, id]
    starTags(next)
    save('stars-' + user.id, next)
  }
  const keyScope = [user.id, user.role] as const
  const [ids, selectIDs] = useState<string[]>([])
  function setIDs(ids: string[]) {
    focusDir('')
    showRules(false)
    selectIDs(ids)
  }
  function selectFolder(id: string, rule = false) {
    selectIDs([])
    focusDir(id)
    showRules(rule)
    if (rule) showRight(true)
  }
  const [snapshot, lock] = useState<{ query: string; items: Asset[] }>()
  const [popup, setPopup] = useState<Popup>(null)
  const [foldersOpen, setFoldersOpen] = useState(() => recall('folder-section-' + user.id, true))
  function showFolders(open: boolean) {
    save('folder-section-' + user.id, open)
    setFoldersOpen(open)
  }
  const [dialog, ask] = useState<Ask | null>(null)
  const [settings, setSettings] = useState(false)
  const [viewID, view] = useState('')
  const [linked, locate] = useState<Asset>()
  const onUndo = useRef<(() => Promise<void>) | null>(null)
  const opening = useRef(false)
  const returnFocus = useRef<HTMLElement | null>(null)
  const previewScroll = useRef<number | null>(null)
  function undo() {
    if (!onUndo.current) return
    const reverse = onUndo.current
    onUndo.current = null
    run(reverse().finally(refresh))
  }
  function reversible(msg: string, reverse: () => Promise<void>) {
    onUndo.current = reverse
    notify(msg, () => {
      if (onUndo.current === reverse) undo()
    })
  }
  const [desktopLeft, setDesktopLeft] = useState(() => recall('show-left-' + user.id, true))
  const [desktopRight, setDesktopRight] = useState(() => recall('show-right-' + user.id, true))
  const [overlayLeft, setOverlayLeft] = useState(false)
  const [overlayRight, setOverlayRight] = useState(false)
  const [width, setWidth] = useState(innerWidth)
  const [prefs, changePrefs] = useState(() =>
    recall('layout-' + user.id, {
      list: false,
      zoom: 220,
      aspect: false,
      classic: false,
      sidebar: 226,
      details: 350,
    }),
  )
  const [drop, setDrop] = useState<string | null>(null)
  const [openNodes, setNodes] = useState<string[]>(() => recall('tree-' + user.id, []))
  const uploadOpen = transfers((s) => s.open)
  useEffect(() => openDrafts(user.id), [user.id])
  const activeUpload = drafts((v) => v.rows.length > 0)
  const reviewing = drafts((v) => v.active)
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
  const matches = useMemo(() => suggestions(tree.tags, filter.tags, q), [tree.tags, filter.tags, q])
  const suggestion = matches[index] || matches[0]
  const current: Filter = draft.tag
    ? { ...filter, tags: [...filter.tags, draft.tag] }
    : draft.text
      ? { ...filter, q: draft.text }
      : { ...filter }
  if (!activeFilters(current) && current.global) current.global = false
  const query = params(current)
  const queryRef = useRef(query)
  queryRef.current = query
  const filtered = activeFilters(current)
  const local = !!(filter.folder || filter.collection || (filter.scope !== 'all' && filter.scope !== 'trash'))
  const children =
    filter.folder && !filter.deep && !filter.global && !filtered
      ? tree.folders.filter((f) => f.parent === filter.folder)
      : []
  const inspected = tree.folders.find((f) => f.id === focusFolder) || fpath.at(-1)
  const collection = tree.collections?.find((c) => c.id === filter.collection)
  useEffect(() => {
    if (!catalog.data || catalog.isFetching || location.hash || opening.current) return
    if (
      (filter.folder && !tree.folders.some((f) => f.id === filter.folder)) ||
      (filter.collection && !collection)
    ) {
      notify('位置已失效，已返回全部素材')
      goto({ ...clean, sort: filter.sort })
    }
  }, [catalog.data, catalog.isFetching])
  useEffect(() => {
    if (!catalog.data || location.hash || opening.current) return
    if (!filter.folder || tree.folders.some((f) => f.id === filter.folder))
      save('position-' + user.id, { folder: filter.folder, sort: filter.sort })
  }, [catalog.data, filter.folder, filter.sort])
  useEffect(() => {
    save('show-left-' + user.id, desktopLeft)
    save('show-right-' + user.id, desktopRight)
  }, [desktopLeft, desktopRight])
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
  const guide = useExplore(
    user,
    catalog.isSuccess && assets.isSuccess,
    !!(
      dialog ||
      settings ||
      popup ||
      viewID ||
      reviewing ||
      activeUpload ||
      uploadOpen ||
      searchOpen ||
      drop ||
      trash
    ),
  )
  const [guideLoaded, enableGuide] = useState(false)
  useEffect(() => {
    if (guide.page) enableGuide(true)
  }, [guide.page])
  const queued = useRef(new Set<string>())
  useEffect(() => {
    if (items.some((a) => a.state !== 'queued' && queued.current.has(a.id))) void catalog.refetch()
    queued.current = new Set(items.filter((a) => a.state === 'queued').map((a) => a.id))
  }, [items])
  const visibleItem = items.find((a) => a.id === viewID) || (linked?.id === viewID ? linked : undefined)
  useEffect(() => {
    if (linked && items.some((a) => a.id === linked.id)) locate(undefined)
  }, [linked, items])
  const fixed = snapshot?.query === query ? snapshot.items : undefined
  async function selectAll() {
    if (!items.length) return
    const rows = assets.hasNextPage
      ? (await api<{ items: Asset[] }>('/assets?snapshot=1&' + query)).items
      : items
    if (queryRef.current !== query) return
    lock({ query, items: rows })
    setIDs(rows.map((a) => a.id))
    notify('已固定选择 ' + rows.length + ' 项，可逐项取消')
  }
  const selected = useMemo(() => {
    const s = new Set(ids)
    return (fixed || items).filter((a) => s.has(a.id))
  }, [ids, items, fixed])
  useEffect(() => {
    if (!ids.length) lock(undefined)
  }, [ids.length])
  const total = trash ? trashList.length : assets.data?.pages[0]?.total || 0
  const folder = fpath.at(-1)
  const title = trash
    ? '回收站'
    : filtered
      ? '搜索结果'
      : collection?.name || folder?.name || scopes[filter.scope]
  const world = params({ ...current, global: true })
  const globalCount = useQuery({
    queryKey: ['library', ...keyScope, 'count', world],
    queryFn: ({ signal }) => api<{ total: number }>('/assets?limit=1&' + world, 'GET', undefined, signal),
    enabled: !!(local && !filter.global && filtered && !total && assets.isSuccess),
  })
  function changeScope(global: boolean) {
    goto({ ...current, global })
  }
  function clearSearch() {
    goto(clearFilter(filter))
  }
  function toggleTag(id: string) {
    const adding = !filter.tags.includes(id)
    if (adding && filter.tags.length >= 48) {
      notify('最多同时筛选 48 个标签')
      return
    }
    if (adding) rememberTags([id])
    goto({ ...filter, tags: adding ? [...filter.tags, id] : filter.tags.filter((k) => k !== id) })
  }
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
  // A cold share can resolve before /catalog. Expand once, as soon as
  // the actual path of the current asset/folder becomes available.
  useEffect(() => {
    if (!linkedFolder || linkedFolder !== filter.folder || !tree.folders.some((f) => f.id === linkedFolder))
      return
    const path = locationPath(tree.folders, linkedFolder)
    showFolders(true)
    setNodes((old) => {
      const next = [...new Set([...old, ...path.map((f) => f.id)])]
      save('tree-' + user.id, next)
      return next
    })
    expandLink('')
  }, [linkedFolder, tree.folders, filter.folder, user.id])
  function savePosition() {
    if (container.current && !draft.tag && !draft.text)
      positions.current.set(filter, container.current.scrollTop)
  }
  function goto(v: Filter) {
    savePosition()
    expandLink(opening.current ? v.folder : '')
    if (v.folder && v.deep && !filter.deep) guide.used('folder')
    if (v.global && !activeFilters(v)) v = { ...v, global: false }
    if (location.hash && !opening.current) history.replaceState(null, '', location.pathname)
    previewScroll.current = null
    returnFocus.current = null
    locate(undefined)
    dismiss()
    setQ('')
    highlight(0)
    searching(false)
    previewQuery({})
    scrollAnchor('')
    lock(undefined)
    setIDs([])
    selectTrash([])
    view('')
    if (mobile) showLeft(false)
    if (compact) showRight(false)
    if (v.folder && v.folder !== filter.folder && !v.global) showFolders(true)
    for (const node of locationPath(tree.folders, v.folder)) expand(node.id, true)
    setNav((n) => {
      const stack = [...n.stack.slice(0, n.index + 1), { ...v }].slice(-60)
      return { stack, index: stack.length - 1 }
    })
  }
  function back(d: number) {
    if (location.hash) history.replaceState(null, '', location.pathname)
    locate(undefined)
    const idx = nav.index + d
    const v = nav.stack[idx]
    if (!v) return
    savePosition()
    setQ('')
    highlight(0)
    searching(false)
    previewQuery({})
    scrollAnchor('')
    lock(undefined)
    setIDs([])
    selectTrash([])
    dismiss()
    setNav({ ...nav, index: idx })
  }
  function folderGo(id: string) {
    goto({ ...clean, folder: id, sort: filter.sort })
  }
  const pendingTarget = useRef('')
  const lastUpload = recall('last-upload-' + user.id, '')
  function pick(folder: boolean, destination = filter.folder) {
    pendingTarget.current = destination
    dismiss()
    ;(folder ? directory : picker).current?.click()
  }
  function queue(files: File[], to = filter.folder, inbox = false) {
    if (trash || drafts.getState().owner !== user.id) return
    setPopup(null)
    if (mobile) showLeft(false)
    if (compact) showRight(false)
    dismiss()
    addFiles(files, to, user.maxBytes, !to && (inbox || filter.scope === 'unfiled' || target === ''))
  }
  async function batch(
    rows: Asset[],
    action: string,
    value = '',
    enabled = false,
    reason = '',
    extra: Record<string, unknown> = {},
  ) {
    let completed = 0
    try {
      for (let i = 0; i < rows.length; i += 300) {
        const part = rows.slice(i, i + 300)
        await post('/batch', {
          action,
          ids: part.map((a) => a.id),
          value,
          enabled,
          reason,
          ...extra,
          revisions:
            action === 'favorite' ? undefined : Object.fromEntries(part.map((a) => [a.id, a.revision])),
        })
        completed += part.length
      }
      if (action === 'tag' && enabled) rememberTags([value])
    } catch (e) {
      if (completed) {
        setIDs(rows.slice(completed).map((a) => a.id))
        throw Error(
          '已完成 ' +
            completed +
            ' 项，剩余 ' +
            (rows.length - completed) +
            ' 项已选中。' +
            (e as Error).message,
        )
      }
      throw e
    } finally {
      if (completed) {
        if (completed === rows.length && fixed) setIDs([])
        refresh()
      }
    }
  }
  async function moveFiles(rows: Asset[], to: string) {
    if (!rows.some((a) => a.folder !== to)) throw Error('已在此位置')
    const moves: { id: string; name: string }[] = []
    async function restore() {
      const conflicts: string[] = []
      let restored = 0
      for (let i = 0; i < moves.length; i += 300) {
        const res = await post<{ restored: number; skipped: { id: string; reason: string }[] }>(
          '/batch/undo',
          { moves: moves.slice(i, i + 300) },
        )
        restored += res.restored
        conflicts.push(...res.skipped.map((v) => moves.find((m) => m.id === v.id)?.name + '：' + v.reason))
      }
      notify(
        '已撤销 ' +
          restored +
          ' 项' +
          (conflicts.length
            ? '，跳过 ' + conflicts.length + ' 项 · ' + conflicts.slice(0, 3).join('、')
            : ''),
      )
    }
    let done = 0
    try {
      for (let i = 0; i < rows.length; i += 300) {
        const part = rows.slice(i, i + 300)
        const res = await post<{ moves: typeof moves }>('/batch', {
          action: 'move',
          ids: part.map((a) => a.id),
          value: to,
          revisions: Object.fromEntries(part.map((a) => [a.id, a.revision])),
        })
        moves.push(...res.moves)
        done += part.length
      }
      setIDs([])
      setDrop(null)
      reversible('已移到「' + folderLabel(tree.folders, to) + '」', restore)
    } catch (e) {
      if (!done) throw e
      setIDs(rows.slice(done).map((a) => a.id))
      reversible(
        '已完成 ' + done + ' 项，剩余 ' + (rows.length - done) + ' 项未移动。' + (e as Error).message,
        restore,
      )
    } finally {
      refresh()
    }
  }
  function mark(rows: Asset[], value: string) {
    if (value === 'blocked') ask({ type: 'block', items: rows })
    else if (rows.some((x) => x.status === 'blocked')) ask({ type: 'unblock', items: rows, value })
    else run(batch(rows, 'status', value))
  }
  function external(dt: DataTransfer) {
    return dt.types.includes('Files')
  }
  async function release(dt: DataTransfer, to: string, inbox = false) {
    setDrop(null)
    if (external(dt)) {
      queue(await dropped(dt), to, inbox)
      return
    }
  }
  async function moveFolder(folder: Folder, to: string) {
    if (folder.parent === to) throw Error('已在此位置')
    const path = '/folders/' + folder.id
    const { revision } = await api<{ revision: number }>(path, 'PATCH', {
      parent: to,
      revision: folder.revision,
    })
    refresh()
    if (to) expand(to, true)
    reversible('已移动文件夹', async () => {
      await api(path, 'PATCH', { parent: folder.parent, revision })
      notify('已恢复原位置')
    })
  }
  async function logout(confirmed = false) {
    if (activeUpload && !confirmed) {
      ask({ type: 'logout' })
      return
    }
    await post('/logout')
    closeSession()
    setSession(null)
    accountChanged()
  }
  function reveal(item: Asset, time: number | null = null) {
    returnFocus.current = document.activeElement as HTMLElement | null
    if (container.current) previewScroll.current = container.current.scrollTop
    if (!ids.includes(item.id)) setIDs([item.id])
    if (!items.some((a) => a.id === item.id)) {
      locate(item)
      scrollAnchor(item.id)
    }
    seek(time)
    view(item.id)
    dismiss()
  }
  function openInFolder(item: Asset) {
    goto({ ...clean, scope: item.folder ? 'all' : 'unfiled', folder: item.folder })
    setIDs([item.id])
    scrollAnchor(item.id)
  }
  useEffect(() => {
    const owner = new AbortController()
    let pending = 0
    async function follow() {
      const hash = location.hash
      if (!hash) return
      const generation = ++pending
      const entry = route(hash)
      opening.current = true
      try {
        if (!entry) throw Error()
        const signal = owner.signal
        const active = () => !signal.aborted && generation === pending && location.hash === hash
        if (entry.kind === 'asset') {
          const item = await api<Asset>('/assets/' + entry.id, 'GET', undefined, signal)
          if (!active()) return
          if (
            entry.time !== undefined &&
            (item.kind !== 'video' || !item.duration || entry.time >= item.duration / 1000)
          )
            throw Error()
          openInFolder(item)
          if (item.folder) refresh()
          locate(item)
          seek(entry.time ?? null)
          view(item.id)
        } else {
          const tree = await api<Catalog>('/catalog', 'GET', undefined, signal)
          if (!active()) return
          if (entry.kind === 'folder' && tree.folders.some((f) => f.id === entry.id)) folderGo(entry.id)
          else if (entry.kind === 'collection' && tree.collections.some((c) => c.id === entry.id))
            goto({ ...clean, collection: entry.id })
          else throw Error()
          refresh()
        }
      } catch {
        if (!owner.signal.aborted && generation === pending && location.hash === hash) {
          goto(clean)
          ask({ type: 'invalidLink' })
        }
      } finally {
        if (generation === pending) opening.current = false
      }
    }
    const go = () => void follow()
    go()
    window.addEventListener('hashchange', go)
    return () => {
      window.removeEventListener('hashchange', go)
      owner.abort()
    }
  }, [])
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
    if (ime || trash || !q.trim()) {
      previewQuery({})
      return
    }
    const timer = setTimeout(() => {
      savePosition()
      setIDs([])
      previewQuery(searchOpen && suggestion ? { tag: suggestion.id } : { text: q.trim() })
    }, 160)
    return () => clearTimeout(timer)
  }, [q, ime, searchOpen, suggestion?.id, trash])
  useEffect(() => {
    const copy = (e: Event) => ask({ type: 'copy', ...(e as CustomEvent).detail })
    window.addEventListener('folio:copy', copy)
    const open = (e: Event) => ask({ type: 'download', target: (e as CustomEvent<DownloadTarget>).detail })
    window.addEventListener('folio:download', open)
    return () => {
      window.removeEventListener('folio:download', open)
      window.removeEventListener('folio:copy', copy)
    }
  }, [])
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
      if (
        guide.page ||
        viewID ||
        dialog ||
        reviewing ||
        settings ||
        trash ||
        editing(e.target) ||
        document.querySelector('[role=dialog]')
      )
        return
      const files = Array.from(e.clipboardData?.files || [])
      if (files.length) {
        e.preventDefault()
        queue(files)
      }
    }
    function keyboard(e: KeyboardEvent) {
      if (
        guide.page ||
        e.defaultPrevented ||
        e.isComposing ||
        e.keyCode === 229 ||
        document.body.classList.contains('moving-items')
      )
        return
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
      if (trash || popup || uploadOpen) return
      if (e.key.toLowerCase() === 'z' && (e.ctrlKey || e.metaKey) && !e.shiftKey && onUndo.current) {
        e.preventDefault()
        undo()
        return
      }
      const mac = /Mac/.test(navigator.platform)
      if (((mac && e.metaKey) || e.altKey) && e.key === 'ArrowUp') {
        e.preventDefault()
        const previous = nav.stack[nav.index - 1]
        if (
          folder &&
          previous?.folder === folder.parent &&
          previous.scope === 'all' &&
          !previous.collection &&
          !activeFilters(previous)
        )
          back(-1)
        else folderGo(folder?.parent || '')
        return
      }
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'n') {
        e.preventDefault()
        ask({ type: 'create', parent: filter.folder })
        return
      }
      if (focusFolder && inspected && (e.key === 'F2' || (mac && e.key === 'Enter'))) {
        e.preventDefault()
        ask({ type: 'renameFolder', folder: inspected })
        return
      }
      if (focusFolder && (e.key === 'Enter' || (e.metaKey && e.key === 'ArrowDown'))) {
        e.preventDefault()
        folderGo(focusFolder)
        return
      }
      if (e.key === 'a' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault()
        run(selectAll())
        return
      }
      if (focusFolder && inspected && e.key === 'Delete' && admin) {
        e.preventDefault()
        ask({ type: 'deleteFolder', folder: inspected })
        return
      }
      if (e.key === ' ' && selected.length > 1) {
        e.preventDefault()
        reveal(selected.at(-1)!)
        return
      }
      if (selected.length === 1) {
        if (e.key === ' ' || (!mac && e.key === 'Enter')) {
          e.preventDefault()
          reveal(selected[0])
        }
        if (e.key === 'F2' || (mac && e.key === 'Enter')) {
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
    guide,
    guideLoaded,
    nav,
    returnOffset: draft.tag || draft.text ? 0 : positions.current.get(filter) || 0,
    filter,
    current,
    filtered,
    queryRef,
    local,
    globalCount,
    changeScope,
    clearSearch,
    toggleTag,
    rememberTags,
    recentTags,
    stars,
    pinTag,
    foldersOpen,
    showFolders,
    ime,
    composing,
    searchOpen,
    searching,
    index,
    highlight,
    matches,
    suggestion,
    inspected,
    children,
    collection,
    rules,
    showRules,
    selectFolder,
    focusFolder,
    anchor,
    scrollAnchor,
    previewTime,
    seek,
    selectAll,
    fixed,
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
    visibleItem,
    returnFocus,
    previewScroll,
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
    reviewing,
    target,
    picker,
    directory,
    pendingTarget,
    lastUpload,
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
  const wide = (s.rules || (s.collection && !s.filter.global)) && !compact
  const sizes = panels(width, prefs.sidebar, prefs.details, wide)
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
        <Hints />
        {(s.guide.page > 0 || s.guideLoaded) && (
          <Suspense fallback={null}>
            <Explore />
          </Suspense>
        )}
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
            <Inspector />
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
        {s.dialog?.type === 'invalidLink' ? (
          <Modal
            title="链接失效"
            className="prompt"
            close={() => {
              s.ask(null)
              s.folderGo('')
            }}
          >
            <h2>该链接不可用</h2>
            <p>目标已移除、时间无效或你没有访问权限。</p>
            <button
              className="pill primary"
              onClick={() => {
                s.ask(null)
                s.folderGo('')
              }}
            >
              返回素材库
            </button>
          </Modal>
        ) : s.dialog?.type === 'copy' ? (
          <Modal title="手动复制" className="prompt" close={() => s.ask(null)}>
            <h2>手动复制{s.dialog.what}</h2>
            <textarea
              className="field"
              readOnly
              autoFocus
              onFocus={(e) => e.target.select()}
              value={s.dialog.text}
            />
            <button className="pill" onClick={() => s.ask(null)}>
              完成
            </button>
          </Modal>
        ) : s.dialog?.type === 'collection' ? (
          <CollectionForm collection={s.dialog.collection} team={s.dialog.team} items={s.dialog.items} />
        ) : s.dialog?.type === 'deleteCollection' ? (
          <DeleteCollection collection={s.dialog.collection} />
        ) : s.dialog?.type === 'addCollection' ? (
          <AddCollection items={s.dialog.items} />
        ) : s.dialog?.type === 'renameBatch' ? (
          <RenameBatch items={s.dialog.items} />
        ) : s.dialog?.type === 'download' ? (
          <DownloadPanel target={s.dialog.target} />
        ) : s.dialog?.type === 'logout' ? (
          <Prompt
            title="退出登录？"
            detail="上传尚未完成。重新登录后，需重选同一文件才能续传。"
            action="退出登录"
            close={() => s.ask(null)}
            submit={() => run(s.logout(true))}
          />
        ) : (
          <LibraryDialogs />
        )}
        {s.reviewing && <UploadReview key={s.reviewing} batch={s.reviewing} />}
        {!s.reviewing && haveConflicts && <Conflicts folders={s.tree.folders} />}
        <Suspense fallback={null}>
          {s.settings && <Settings />}
          <AnimatePresence
            onExitComplete={() => {
              if (s.returnFocus.current?.isConnected) s.returnFocus.current.focus({ preventScroll: true })
              if (s.previewScroll.current !== null && s.container.current)
                s.container.current.scrollTop = s.previewScroll.current
              s.previewScroll.current = null
              s.returnFocus.current = null
            }}
          >
            {s.viewID && <Viewer />}
          </AnimatePresence>
        </Suspense>
      </motion.main>
    </ctx.Provider>
  )
}
