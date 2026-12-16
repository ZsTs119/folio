import { tr, quantity } from './i18n/locale'
import {
  createContext,
  lazy,
  Suspense,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useMemo,
} from 'react'
import { useQuery } from '@tanstack/react-query'
import { onlySorting, useAssetWindow } from './useAssetWindow'
import { type Cursor, type Delta } from './pageBook'
import { usePicks, batches, submitRows, type BatchIssues } from './selection'
import { useWorkspaceSession } from './useWorkspaceSession'
import { MediaContext } from './PooledImage'
import { Scrubber } from './scrub'
import { AnimatePresence, motion } from 'motion/react'
import { UploadCloud } from 'lucide-react'
import {
  type Asset,
  type Picked,
  type Catalog,
  type Filter,
  type User,
  type Tag,
  type Group,
  RequestError,
  type Collection,
  type Folder,
  type Trashed,
  clean,
  client,
  currentSession,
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
import { transfers, dropped, closeSession, followPreviews } from './transfer'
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
import Viewer from './Viewer'
import { AddCollection, CollectionForm, DeleteCollection } from './Collections'
import { RenameBatch } from './RenameBatch'
const Explore = lazy(() => import('./explore/Explore'))
const Settings = lazy(() => import('./Settings'))
export type Ask =
  | { type: 'create' | 'renameFolder' | 'moveFolder' | 'deleteFolder'; folder?: Folder; parent?: string }
  | {
      type: 'rename' | 'move' | 'delete' | 'block' | 'unblock' | 'changeTags'
      items: Picked[]
      value?: string
    }
  | { type: 'newTag' | 'editTag' | 'removeTag'; tag?: Tag; items?: Picked[] }
  | { type: 'uploadTarget' }
  | { type: 'logout' }
  | { type: 'collection'; collection?: Collection; items?: Picked[]; team?: boolean }
  | { type: 'deleteCollection'; collection: Collection }
  | { type: 'addCollection' | 'renameBatch'; items: Picked[] }
  | { type: 'copy'; text: string; what: string }
  | { type: 'invalidLink'; offline?: boolean }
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
  const positions = useRef(new WeakMap<Filter, Cursor>())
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
  const [previewTime, setTime] = useState<number | null>(null)
  const [pausedStart, setPausedStart] = useState(false)
  const [scrub] = useState(() => new Scrubber())
  function seek(time: number | null, paused = false) {
    setTime(time)
    setPausedStart(paused)
  }
  useEffect(() => {
    const stop = () => scrub.end()
    const ctrl = new AbortController()
    const options = { signal: ctrl.signal, capture: true }
    document.addEventListener(
      'scroll',
      (e) => {
        if (e.target === document || (e.target instanceof Element && e.target.matches('.canvas'))) stop()
      },
      options,
    )
    document.addEventListener('visibilitychange', stop, options)
    document.addEventListener('contextmenu', stop, options)
    // Capturing descendant events would treat the video's initial intrinsic
    // resize and the first click's focus change as losing the window.
    window.addEventListener('blur', stop, { signal: ctrl.signal })
    window.addEventListener('resize', stop, { signal: ctrl.signal })
    window.addEventListener('keydown', stop, options)
    return () => {
      ctrl.abort()
      stop()
    }
  }, [scrub])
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
  const [resolvingLink, resolveLink] = useState(() => !!location.hash)
  const [previewOrigin, origin] = useState('')
  const [returning, restoreFocus] = useState('')
  function setIDs(ids: string[]) {
    focusDir('')
    showRules(false)
    selection.choose(ids)
  }
  function selectFolder(id: string, rule = false) {
    selection.choose([])
    focusDir(id)
    showRules(rule)
    if (rule) showRight(true)
  }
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
  const session = useWorkspaceSession(user, width <= 800)
  useEffect(() => (session.ready ? followPreviews() : undefined), [session.ready])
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
  const cancelMove = useRef<((restore?: boolean) => void) | undefined>(undefined)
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
    refetchOnWindowFocus: false,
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
  useLayoutEffect(() => () => cancelMove.current?.(false), [filter, query])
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
    if (!catalog.data || catalog.isFetching) return
    const collections = new Set(tree.collections.map((c) => c.id)),
      folders = new Set(tree.folders.map((f) => f.id))
    // Never keep an inaccessible page alive until the normal history TTL.
    // Do this after the active observer has moved to a safe location.
    client.removeQueries({
      predicate: (q) => {
        if (
          q.getObserversCount() ||
          q.queryKey[0] !== 'library' ||
          !['assets', 'count'].includes(String(q.queryKey[3]))
        )
          return false
        const p = new URLSearchParams(String(q.queryKey[4]))
        const c = p.get('collection'),
          f = p.get('folder')
        return !!((c && !collections.has(c)) || (f && !folders.has(f)))
      },
    })
  }, [query, catalog.data, catalog.isFetching])
  useEffect(() => {
    if (!catalog.data || catalog.isFetching || location.hash || opening.current) return
    if (
      (filter.folder && !tree.folders.some((f) => f.id === filter.folder)) ||
      (filter.collection && !collection)
    ) {
      notify(tr('位置已失效，已返回全部素材'))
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
  const resume = draft.tag || draft.text ? undefined : positions.current.get(filter)
  function lost() {
    cancelMove.current?.(false)
    session.media.pool.invalidate()
    selection.choose([])
    selection.dismissIssues()
    dismiss()
    view('')
    locate(undefined)
    ask(null)
    scrollAnchor('')
    restoreFocus('')
    if (location.hash) history.replaceState(null, '', location.pathname)
    if (filter.folder || filter.collection) {
      goto({ ...clean, sort: filter.sort })
      setNav((n) => {
        const stack = n.stack.filter((f) =>
          filter.collection ? f.collection !== filter.collection : f.folder !== filter.folder,
        )
        return { stack, index: stack.length - 1 }
      })
    }
    client.removeQueries({ predicate: (q) => q.queryKey[3] === 'assets' && !q.getObserversCount() })
    void catalog.refetch()
    notify(tr('当前内容已不可访问，请重新选择'))
  }
  function changed(delta: Delta) {
    const removed = new Set(delta.removed)
    const changed = [...(delta.patch || []), ...(delta.page?.items || [])]
    const invalid = new Set(removed)
    const prior = new Map(items.map((a) => [a.id, a]))
    let mediaReady = false
    for (const a of changed) {
      const old = prior.get(a.id)
      if (old && (old.media !== a.media || (old.status === 'blocked') !== (a.status === 'blocked'))) {
        invalid.add(a.id)
        if (old.state === 'queued' && a.state !== 'queued') mediaReady = true
      }
    }
    for (const batch of delta.statuses || []) for (const id of batch.ids) invalid.add(id)
    if (invalid.size || delta.page || delta.catalog) cancelMove.current?.()
    const pin = ids.length === 1 ? ids[0] : ''
    if (pin && (invalid.has(pin) || delta.catalog) && !removed.has(pin)) {
      void client.invalidateQueries({ queryKey: ['library', ...keyScope, 'pin', pin] })
    }
    if (dialog?.type === 'download' && (invalid.size || delta.catalog)) {
      void client.invalidateQueries({ queryKey: ['library', ...keyScope, 'delivery'] })
    }
    if (invalid.size) session.media.pool.invalidate(invalid)
    if (delta.catalog || mediaReady) void catalog.refetch({ cancelRefetch: false })
    if (dialog?.type === 'metadata' && removed.has(dialog.file.id)) {
      ask(null)
      notify(tr('该素材已不在当前范围，编辑已关闭'))
    }
    if (linked) {
      const update = changed.find((a) => a.id === linked.id)
      if (update) locate(update)
    }
    if (removed.has(viewID)) {
      view('')
      locate(undefined)
      if (location.hash) history.replaceState(null, '', location.pathname)
    }
    if (removed.size && ids.some((i) => removed.has(i))) notify(tr('部分素材已离开当前范围，已从选择中移除'))
    selection.sync(delta)
    if (linked && removed.has(linked.id)) locate(undefined)
  }
  const assets = useAssetWindow({
    user,
    query,
    enabled: !trash && !resolvingLink,
    anchor,
    resume,
    watch: [viewID],
    ready: session.ready,
    checkDensity: session.checkDensity,
    changed,
    lost,
  })
  const { items } = assets
  const selection = usePicks(user, query, items, assets.data?.view, linked)
  const { ids } = selection.picks
  const { selected } = selection
  const fixed = !!selection.picks.expires
  useLayoutEffect(() => {
    if (!fixed && dialog?.type === 'download' && dialog.target.ranges?.size) ask(null)
  }, [fixed, dialog])
  const selectedIDs = useMemo(() => new Set(ids), [ids])
  const total = trash ? trashList.length : assets.data?.total || 0
  async function selectAll() {
    if (!total) return
    focusDir('')
    showRules(false)
    await selection.freeze()
  }
  function selectRange(start: number, end: number) {
    const from = Math.min(start, end),
      to = Math.max(start, end)
    const rows: string[] = []
    for (let i = from; i <= to; i++) {
      const row = assets.at(i)
      if (!row) {
        focusDir('')
        showRules(false)
        void selection.freeze(from, to)
        return
      }
      rows.push(row.id)
    }
    setIDs(rows)
  }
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
  useEffect(() => {
    if (
      guide.page ||
      viewID ||
      dialog ||
      settings ||
      popup ||
      reviewing ||
      uploadOpen ||
      !session.ready ||
      drop
    )
      scrub.end()
  }, [guide.page, viewID, dialog, settings, popup, reviewing, uploadOpen, session.ready, drop, scrub])
  const [guideLoaded, enableGuide] = useState(false)
  useEffect(() => {
    if (guide.page) enableGuide(true)
  }, [guide.page])
  const visibleItem = items.find((a) => a.id === viewID) || (linked?.id === viewID ? linked : undefined)
  useEffect(() => {
    if (linked && items.some((a) => a.id === linked.id)) locate(undefined)
  }, [linked, items])
  const folder = fpath.at(-1)
  const title = trash
    ? tr('回收站')
    : filtered
      ? tr('搜索结果')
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
      notify(tr('最多同时筛选 48 个标签'))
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
    const cursor = assets.cursor()
    if (container.current && !draft.tag && !draft.text) {
      positions.current.set(filter, {
        id: '',
        index: 0,
        inset: 0,
        columns: 0,
        height: 0,
        ...cursor,
        top: container.current.scrollTop,
      })
    }
  }
  function goto(v: Filter) {
    savePosition()
    expandLink(opening.current ? v.folder : '')
    if (v.folder && v.deep && !filter.deep) guide.used('folder')
    if (v.global && !activeFilters(v)) v = { ...v, global: false }
    if (location.hash && !opening.current) history.replaceState(null, '', location.pathname)
    previewScroll.current = null
    locate(undefined)
    dismiss()
    setQ('')
    highlight(0)
    searching(false)
    previewQuery({})
    scrollAnchor('')
    restoreFocus('')
    origin('')
    if (!onlySorting(query, params(v))) setIDs([])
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
    restoreFocus('')
    origin('')
    if (!onlySorting(query, params(v))) setIDs([])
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
  function retainUnfinished(rows: Picked[], completed: number) {
    const remaining = rows.slice(completed)
    setIDs(remaining.map((a) => a.id))
    ask((old) => (old && 'items' in old && old.items === rows ? { ...old, items: remaining } : old))
  }
  async function batch(
    rows: Picked[],
    action: string,
    value = '',
    enabled = false,
    reason = '',
    extra: Record<string, unknown> = {},
  ) {
    let completed = 0
    try {
      const epoch = currentSession()
      for (const part of batches(rows)) {
        if (epoch !== currentSession()) throw new DOMException(tr('请求已取消'), 'AbortError')
        await submitRows('/batch', part, {
          action,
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
        retainUnfinished(rows, completed)
        throw Error(
          tr('已完成') + ' ' +
            completed +
            ' ' + tr('项，剩余') + ' ' +
            (rows.length - completed) +
            ' ' + tr('项已选中。') +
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
  async function moveFiles(rows: Picked[], to: string) {
    if (!rows.some((a) => a.folder !== to)) throw Error(tr('已在此位置'))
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
        conflicts.push(...res.skipped.map((v) => moves.find((m) => m.id === v.id)?.name + ' · ' + tr(v.reason)))
      }
      notify(
        tr('已撤销') + ' ' +
          restored +
          ' ' + tr('项') +
          (conflicts.length
            ? tr('，跳过') + ' ' + conflicts.length + ' ' + tr('项 ·') + ' ' + conflicts.slice(0, 3).join('、')
            : ''),
      )
    }
    let done = 0
    try {
      const epoch = currentSession()
      for (const part of batches(rows)) {
        if (epoch !== currentSession()) throw new DOMException(tr('请求已取消'), 'AbortError')
        const res = await submitRows<{ moves: typeof moves }>('/batch', part, {
          action: 'move',
          value: to,
          revisions: Object.fromEntries(part.map((a) => [a.id, a.revision])),
        })
        moves.push(...res.moves)
        done += part.length
      }
      setIDs([])
      setDrop(null)
      reversible(tr('已移到「') + folderLabel(tree.folders, to) + tr('」'), restore)
    } catch (e) {
      if (!done) throw e
      retainUnfinished(rows, done)
      reversible(
        tr('已完成') + ' ' + done + ' ' + tr('项，剩余') + ' ' + (rows.length - done) + ' ' + tr('项未移动。') + (e as Error).message,
        restore,
      )
    } finally {
      refresh()
    }
  }
  function mark(rows: Picked[], value: string) {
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
    if (folder.parent === to) throw Error(tr('已在此位置'))
    const path = '/folders/' + folder.id
    const { revision } = await api<{ revision: number }>(path, 'PATCH', {
      parent: to,
      revision: folder.revision,
    })
    refresh()
    if (to) expand(to, true)
    reversible(tr('已移动文件夹'), async () => {
      await api(path, 'PATCH', { parent: folder.parent, revision })
      notify(tr('已恢复原位置'))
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
  function reveal(item: Asset, time: number | null = null, paused = false) {
    scrub.end()
    if (!session.ready) {
      if (!session.online) notify(tr('网络已断开，连接后可重新打开'))
      return
    }
    origin(item.id)
    if (container.current) previewScroll.current = container.current.scrollTop
    if (!ids.includes(item.id)) setIDs([item.id])
    if (!items.some((a) => a.id === item.id)) {
      locate(item)
      scrollAnchor(item.id)
    }
    seek(time, paused)
    view(item.id)
    dismiss()
  }
  async function openPicked(item: Picked) {
    if (!session.ready) {
      if (!session.online) notify(tr('网络已断开，连接后可重新打开'))
      return
    }
    const row = items.find((a) => a.id === item.id)
    if (row) {
      reveal(row)
      return
    }
    const entry = await api<Asset>('/assets/' + item.id)
    if (queryRef.current === query) reveal(entry)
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
          origin(item.id)
          void catalog.refetch({ cancelRefetch: false })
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
      } catch (error) {
        if (!owner.signal.aborted && generation === pending && location.hash === hash) {
          goto(clean)
          const offline = error instanceof TypeError || (error instanceof RequestError && error.code >= 500)
          ask({ type: 'invalidLink', offline })
        }
      } finally {
        if (generation === pending) {
          opening.current = false
          resolveLink(false)
        }
      }
    }
    const go = () => {
      if (!location.hash) {
        pending++
        opening.current = false
        resolveLink(false)
        view('')
        return
      }
      void follow()
    }
    go()
    window.addEventListener('hashchange', go)
    window.addEventListener('folio:retry-link', go, { signal: owner.signal })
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
    if (ime) return
    if (trash || !q.trim()) {
      if (draft.tag || draft.text) {
        setIDs([])
        previewQuery({})
      }
      return
    }
    // Blurring the suggestion popover must not schedule a second query
    // which would clear the selection just made in the grid.
    const timer = setTimeout(() => {
      const next = suggestion ? { tag: suggestion.id } : { text: q.trim() }
      if (next.tag === draft.tag && next.text === draft.text) return
      savePosition()
      setIDs([])
      previewQuery(next)
    }, 160)
    return () => clearTimeout(timer)
  }, [q, ime, suggestion?.id, trash, draft.tag, draft.text])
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
      if ((e.target as Element).closest('button,summary,a[href]') && [' ', 'Enter'].includes(e.key)) return
      if (e.key === 'Escape') {
        if (selection.selecting) {
          selection.cancel()
          return
        }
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
        run(openPicked(selected.at(-1)!))
        return
      }
      if (selected.length === 1) {
        if (e.key === ' ' || (!mac && e.key === 'Enter')) {
          e.preventDefault()
          run(openPicked(selected[0]))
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
    session,
    previewOrigin,
    returning,
    restoreFocus,
    resume,
    selection,
    selectedIDs,
    selectRange,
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
    pausedStart,
    scrub,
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
    cancelMove,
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
    retainUnfinished,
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
function SelectionIssues({ issues, close }: { issues: BatchIssues; close: () => void }) {
  return (
    <Modal title={tr('核对本批素材')} className="prompt selection-issues" close={close}>
      <h2 aria-hidden>{tr('核对本批素材')}</h2>
      <p>{issues.summary}</p>
      <p className="muted">{tr('本批未提交。请核对变化后重新选择，已完成的批次无需重做。')}</p>
      <div className="issue-list">
        {issues.rows.map((row) => (
          <div key={row.number} className="row">
            <span className="muted">{tr('第')} {quantity(row.number, '项')}</span>
            <span className="grow ellipsis" data-full={row.name}>
              {row.name}
            </span>
            <small className="red">{row.problem}</small>
          </div>
        ))}
      </div>
      <footer>
        <button className="pill primary" onClick={close}>
          {tr('返回核对')}
        </button>
      </footer>
    </Modal>
  )
}
function editing(t: EventTarget | null) {
  return t instanceof Element && !!t.closest('input,textarea,select,[contenteditable=true]')
}
export default function Workspace({ user }: { user: User }) {
  const s = useWorkspace(user)
  const { width, left, right, showLeft, showRight, prefs, compact, mobile } = s
  const haveConflicts = transfers((v) => v.showConflicts)
  const previewWasOpen = useRef(false)
  useLayoutEffect(() => {
    const returning = previewWasOpen.current && !s.viewID
    previewWasOpen.current = !!s.viewID
    if (!returning) return
    const canvas = s.container.current
    const top = s.previewScroll.current
    s.previewScroll.current = null
    if (!s.previewOrigin) return
    if (canvas && top !== null && canvas.scrollTop !== top) canvas.scrollTop = top
    // A virtual slot can change identity, or be unmounted entirely.
    // Reacquire it by ID instead of pinning the old grid DOM. When
    // it is still visible, avoid two extra workspace renders.
    const card = canvas?.querySelector<HTMLElement>('[data-asset="' + CSS.escape(s.previewOrigin) + '"]')
    if (card && canvas) {
      const r = card.getBoundingClientRect(),
        bounds = canvas.getBoundingClientRect()
      if (r.top < bounds.bottom && r.bottom > bounds.top && r.width && r.height) {
        card.focus({ preventScroll: true })
        if (document.activeElement === card) return
      }
    }
    s.restoreFocus(s.previewOrigin)
  }, [s.viewID])
  const wide = (s.rules || (s.collection && !s.filter.global)) && !compact
  const sizes = panels(width, prefs.sidebar, prefs.details, wide)
  const l = mobile || !left ? 0 : sizes.left
  const r = compact || !right ? 0 : sizes.right
  const cover = (mobile && left) || (compact && right)
  const dest = folderLabel(s.tree.folders, s.filter.folder)
  return (
    <MediaContext.Provider value={s.session.media}>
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
                      {tr('松开以上传到「')}{dest}{tr('」')}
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
              title={s.dialog.offline ? tr('链接暂时无法打开') : tr('链接失效')}
              className="prompt"
              close={() => {
                s.ask(null)
                s.folderGo('')
              }}
            >
              {s.dialog.offline ? (
                <>
                  <h2>{tr('暂时无法打开链接')}</h2>
                  <p>{tr('请检查网络连接后重试。')}</p>
                  <button
                    className="pill"
                    onClick={() => {
                      s.ask(null)
                      window.dispatchEvent(new Event('folio:retry-link'))
                    }}
                  >
                    {tr('重新打开')}
                  </button>
                </>
              ) : (
                <>
                  <h2>{tr('该链接不可用')}</h2>
                  <p>{tr('目标已移除、时间无效或你没有访问权限。')}</p>
                </>
              )}
              <button
                className="pill primary"
                onClick={() => {
                  s.ask(null)
                  s.folderGo('')
                }}
              >
                {tr('返回素材库')}
              </button>
            </Modal>
          ) : s.dialog?.type === 'copy' ? (
            <Modal title={tr('手动复制')} className="prompt" close={() => s.ask(null)}>
              <h2>{tr('手动复制')}{s.dialog.what}</h2>
              <textarea
                className="field"
                readOnly
                autoFocus
                data-initial-focus
                onFocus={(e) => e.target.select()}
                value={s.dialog.text}
              />
              <button className="pill" onClick={() => s.ask(null)}>
                {tr('完成')}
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
              title={tr('退出登录？')}
              detail={tr('上传尚未完成。重新登录后，需重选同一文件才能续传。')}
              action={tr('退出登录')}
              close={() => s.ask(null)}
              submit={() => run(s.logout(true))}
            />
          ) : (
            <LibraryDialogs />
          )}
          {s.selection.issues && (
            <SelectionIssues issues={s.selection.issues} close={s.selection.dismissIssues} />
          )}
          {s.reviewing && <UploadReview key={s.reviewing} batch={s.reviewing} />}
          {!s.reviewing && haveConflicts && <Conflicts folders={s.tree.folders} />}
          <Suspense fallback={null}>
            {s.settings && <Settings />}
            <AnimatePresence>{s.viewID && <Viewer />}</AnimatePresence>
          </Suspense>
        </motion.main>
      </ctx.Provider>
    </MediaContext.Provider>
  )
}
