import { tr } from './i18n/locale'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { acknowledged, justUploaded } from './transfer'
import { api, client, currentSession, notify, RequestError, type User } from './model'
import {
  PageDelay,
  failedPage,
  getAsset,
  getIndex,
  insertPage,
  openBook,
  pageFor,
  patchBook,
  type Book,
  type Cursor,
  type Delta,
  type WindowPage,
} from './pageBook'

type Inputs = {
  user: User
  query: string
  enabled: boolean
  anchor: string
  resume?: Cursor
  watch: string[]
  ready: boolean
  checkDensity: () => void
  changed: (data: Delta) => void
  lost: () => void
}
let epoch = 0
function fingerprint(query: string) {
  const q = new URLSearchParams(query)
  q.delete('sort')
  q.sort()
  return q.toString()
}
export function onlySorting(a: string, b: string) {
  return a !== b && fingerprint(a) === fingerprint(b)
}
function scopeFor(user: User, query: string) {
  const key = ['library', user.id, user.role, 'assets', query] as const
  return {
    key,
    epoch: ++epoch,
    session: currentSession(),
    query,
    read: () => client.getQueryData<Book>(key),
    requests: new Map<number, AbortController>(),
    delay: new PageDelay(),
    errors: new Set<number>(),
    visible: new Set<number>(),
    active: false,
    center: 0,
    accepting: false,
    force: false,
    recover: false,
    cursor: undefined as Cursor | undefined,
    jump: undefined as AbortController | undefined,
  }
}
function trimHistory(active: Book) {
  let size = 0
  let count = 0
  const cache = client.getQueryCache()
  const history = cache
    .getAll()
    .filter((q) => q.queryKey[3] === 'assets' && q.state.data)
    .sort((a, b) => b.state.dataUpdatedAt - a.state.dataUpdatedAt)
  for (const q of history) {
    const data = q.state.data as Book
    if (data === active || q.getObserversCount()) continue
    size += data.pages.reduce((bytes, p) => bytes + p.weight, 0)
    if (++count > 9 || size > 6 * 1024 * 1024) cache.remove(q)
  }
  const counts = cache
    .getAll()
    .filter((q) => q.queryKey[3] === 'count' && !q.getObserversCount())
    .sort((a, b) => b.state.dataUpdatedAt - a.state.dataUpdatedAt)
  for (const q of counts.slice(9)) cache.remove(q)
}

function fetchPage(query: string, offset: number, around: string, view: string, signal: AbortSignal) {
  const params = new URLSearchParams(query)
  params.set('window', '1')
  params.set('offset', String(offset))
  if (around) params.set('around', around)
  return api<WindowPage>(
    '/assets?' + params,
    'GET',
    undefined,
    signal,
    view ? { 'X-Folio-View': view } : undefined,
  )
}
const refused = (e: unknown) => e instanceof RequestError && [401, 403, 404].includes(e.code)
const gone = (e: unknown) => e instanceof RequestError && [409, 410].includes(e.code)

export function useAssetWindow(options: Inputs) {
  const { user, query, enabled, ready } = options
  const previous = useRef<ReturnType<typeof scopeFor> | undefined>(undefined)
  const state = useMemo(() => scopeFor(user, query), [user.id, user.role, query, enabled])
  const callbacks = useRef(options)
  callbacks.current = options
  const [failed, fail] = useState(0)
  const [accepting, setAccepting] = useState(false)
  const [retry, setRetry] = useState(false)
  const current = () => state.active && state.session === currentSession()
  const cancel = () => {
    for (const controller of state.requests.values()) controller.abort()
    state.requests.clear()
    state.delay.retain()
    state.errors.clear()
    state.jump?.abort()
    state.jump = undefined
  }
  useLayoutEffect(() => {
    state.active = true
    state.cursor = options.resume
    setAccepting(false)
    setRetry(false)
    return () => {
      state.active = false
      cancel()
      previous.current = state
    }
  }, [state])
  function retryPage(index: number) {
    if (state.errors.delete(pageFor(index))) fail((n) => n + 1)
  }
  const record = useQuery({
    queryKey: state.key,
    enabled,
    retry: false,
    gcTime: 120000,
    // A key change reuses the observer. Revalidate a warm scope without
    // waiting for the next changes interval.
    staleTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    refetchOnMount: 'always',
    refetchInterval: () => (ready && enabled && !document.hidden ? 2500 : false),
    // Successful no-op checks don't repaint the workspace.
    notifyOnChangeProps: ['data', 'error', 'isPending', 'isSuccess', 'isError'],
    queryFn: async ({ signal }): Promise<Book> => {
      callbacks.current.checkDensity()
      const old = state.read()
      const entering = old?.owner !== state.epoch
      const prior = previous.current
      const sortOnly = entering && prior && onlySorting(prior.query, query)
      const before = sortOnly ? prior.read() : old
      const cursor = state.cursor
      // While preview is open its page can be far outside the grid.
      const anchor = callbacks.current.watch[0] || callbacks.current.anchor || cursor?.id || ''
      const start = pageFor(cursor?.index || 0)
      const accept = state.accepting
      const live = () => current() && !signal.aborted
      const fresh = async (missed = false) => {
        const page = await fetchPage(query, start, anchor, '', signal)
        if (!live()) throw new DOMException(tr('请求已取消'), 'AbortError')
        cancel()
        return {
          ...openBook(
            page,
            state.epoch,
            anchor
              ? {
                  index: page.index,
                  anchor,
                  inset: cursor?.inset || 0,
                  focus: false,
                }
              : undefined,
          ),
          missed,
        }
      }
      try {
        if (!before || (entering && !sortOnly && before.incoming)) return await fresh()
        const watched = new Set(callbacks.current.watch.filter(Boolean))
        const watch: Record<string, string> = {}
        for (const p of before.pages)
          for (const a of p.items) if (a.state === 'queued' || watched.has(a.id)) watch[a.id] = a.media || ''
        const confirmed = justUploaded()
        const body = {
          view: before.view,
          offsets: before.pages.map((p) => p.offset),
          watch,
          confirmed,
          anchor,
          offset: start,
          accept,
          force: state.force || state.recover || (before.missed && accept),
          sort: sortOnly ? new URLSearchParams(query).get('sort') || '' : undefined,
        }
        const delta = await api<Delta>('/changes', 'POST', body, signal)
        if (!live()) throw new DOMException(tr('请求已取消'), 'AbortError')
        const latest = state.read()
        const base = latest?.view === before.view ? latest : before
        let next = patchBook(base, delta, state.epoch, cursor)
        if (
          entering &&
          !delta.page &&
          ((anchor && getIndex(next, anchor) < 0) || (!anchor && !getAsset(next, start) && next.total))
        ) {
          const page = await fetchPage(query, start, anchor, next.view, signal)
          next = insertPage(next, page, page.offset)
          if (anchor)
            next = { ...next, move: { index: page.index, anchor, inset: cursor?.inset || 0, focus: false } }
        }
        if (!live()) throw new DOMException(tr('请求已取消'), 'AbortError')
        if (next.view !== before.view || delta.page) cancel()
        acknowledged(confirmed)
        state.force = state.recover = false
        if (accept) next = { ...next, missed: false }
        if (delta.catalog || delta.removed.length || delta.patch?.length || delta.page || delta.favorites)
          callbacks.current.changed(delta)
        return next
      } catch (error) {
        if (live() && refused(error)) {
          cancel()
          callbacks.current.lost()
        }
        if (live() && error instanceof RequestError && error.code === 410 && !accept) {
          const resulting = await fresh(!entering)
          if (!entering) {
            const page = resulting.pages[0]
            callbacks.current.changed({
              view: resulting.view,
              total: resulting.total,
              incoming: 0,
              removed: anchor && resulting.move?.index === -1 ? [anchor] : [],
              patch: page.items,
              catalog: true,
            })
          }
          return resulting
        }
        throw error
      }
    },
  })
  const data =
    enabled && record.data?.owner === state.epoch && !refused(record.error) ? record.data : undefined
  const pages = data?.pages
  const items = useMemo(() => pages?.flatMap((p) => p.items) ?? [], [pages])
  useEffect(() => {
    if (data) trimHistory(data)
  }, [data])
  useEffect(() => {
    if (!enabled) return
    const caughtUp = () => {
      if (!document.hidden && navigator.onLine) void record.refetch()
    }
    window.addEventListener('folio:transferred', caughtUp)
    return () => window.removeEventListener('folio:transferred', caughtUp)
  }, [state, enabled])
  useEffect(() => {
    if (ready && justUploaded().length && state.read()) void record.refetch()
  }, [state, ready])
  function commit(page: WindowPage, center: number, requested = '') {
    const old = state.read()
    if (!current() || !old || old.view !== page.view || old.owner !== state.epoch) return
    const next = insertPage(old, page, center)
    if (requested) next.move = { index: page.index, anchor: requested, focus: true, inset: 0 }
    client.setQueryData(state.key, next)
  }
  // Demand is a short, absolute list from the grid or from the preview.
  // A page far outside the window is just one request, in either direction.
  function ensure(offsets: number[], center: number, fast = false) {
    state.center = center
    state.visible = new Set(offsets)
    state.delay.retain(state.visible)
    for (const offset of state.errors) if (!state.visible.has(offset)) state.errors.delete(offset)
    for (const [offset, controller] of state.requests)
      if (!state.visible.has(offset)) {
        controller.abort()
        state.requests.delete(offset)
      }
    const now = state.read()
    if (!ready || !current() || !now || now.owner !== state.epoch || !data) return
    for (const offset of offsets) {
      if (
        offset < 0 ||
        offset >= now.total ||
        getAsset(now, offset) ||
        state.requests.has(offset) ||
        state.errors.has(offset)
      )
        continue
      state.delay.start(offset, fast, () => {
        if (!current() || !callbacks.current.ready || !state.visible.has(offset)) return
        const live = state.read()
        if (!live || live.view !== now.view || getAsset(live, offset) || state.requests.has(offset)) return
        read(offset, live.view)
      })
    }
  }
  function read(offset: number, view: string) {
    const owner = new AbortController()
    state.requests.set(offset, owner)
    void fetchPage(query, offset, '', view, owner.signal)
      .then((page) => {
        if (!owner.signal.aborted) commit(page, state.center)
      })
      .catch((error) => {
        if (!current() || owner.signal.aborted) return
        if (refused(error)) {
          callbacks.current.lost()
          return
        }
        if (gone(error) && !state.recover) {
          state.recover = true
          void record.refetch()
          return
        }
        state.errors.add(offset)
        fail((n) => n + 1)
      })
      .finally(() => {
        if (state.requests.get(offset) === owner) state.requests.delete(offset)
      })
  }
  async function locate(id: string) {
    const now = state.read()
    if (!current() || !now || !id || !ready || getIndex(now, id) >= 0) return
    state.jump?.abort()
    const owner = new AbortController()
    state.jump = owner
    try {
      const page = await fetchPage(query, pageFor(state.center), id, now.view, owner.signal)
      if (!owner.signal.aborted) commit(page, page.offset, id)
    } catch (error) {
      if (current() && !owner.signal.aborted) {
        if (gone(error)) void record.refetch()
        else if (refused(error)) callbacks.current.lost()
        else notify(tr('定位失败，请重试'), () => void locate(id), tr('重试'))
      }
    } finally {
      if (state.jump === owner) state.jump = undefined
    }
  }

  async function accept() {
    if (!current() || !ready || state.accepting) return
    state.accepting = true
    setAccepting(true)
    try {
      const result = await record.refetch()
      if (current()) setRetry(result.isError)
    } finally {
      state.accepting = false
      if (current()) setAccepting(false)
    }
  }
  return {
    data,
    items,
    ready,
    failed,
    ensure,
    locate,
    accept,
    accepting,
    retry,
    isSuccess: !!data,
    isError: !data && record.isError,
    isLoading: !data && !record.isError,
    pageError: (first: number, last = first) => failedPage(state.errors, first, last),
    error: record.error,
    refetch: record.refetch,
    retryPage,
    position: (cursor: Cursor) => {
      state.cursor = cursor
    },
    cursor: () => state.cursor,
    at: (index: number) => getAsset(data, index),
    index: (id: string) => getIndex(data, id),
  }
}
