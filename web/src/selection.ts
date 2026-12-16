import { tr } from './i18n/locale'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api, currentSession, notify, RequestError, type Picked, type Asset, type User } from './model'
import { pageSize, type Delta } from './pageBook'

type Group = Pick<Picked, 'folder' | 'kind' | 'status' | 'favorite' | 'tags'> & { reason?: string }
export type Projection = {
  selection: string
  total: number
  ttl: number
  members: [string, number, number, number][]
  groups: Group[]
  captions: Record<string, [string, string]>
}
export type Picks = { ids: string[]; rows: Map<string, Picked>; expires?: number }

const empty = (): Picks => ({ ids: [], rows: new Map() })
export function unpack(data: Projection, started: number): Picks {
  if (!data.selection || data.total !== data.members.length) throw Error(tr('未能固定全部选择，请重试'))
  const ids: string[] = [],
    rows = new Map<string, Picked>()
  for (const [id, revision, bytes, group] of data.members) {
    const profile = data.groups[group]
    if (!profile || rows.has(id)) throw Error(tr('选择范围已变更，请重新选择'))
    const [name, reason] = data.captions[id] || ['', profile.reason || '']
    rows.set(id, { id, revision, bytes, selection: data.selection, ...profile, name, reason })
    ids.push(id)
  }
  return { ids, rows, expires: started + data.ttl * 1000 }
}

export function compactPick(a: Picked): Picked {
  const {
    id,
    revision,
    folder,
    tags,
    status,
    reason,
    kind,
    bytes,
    favorite,
    name,
    selection,
    variants,
    media,
  } = a
  return {
    id,
    revision,
    folder,
    tags,
    status,
    reason,
    kind,
    bytes,
    favorite,
    name,
    selection,
    variants,
    media,
  }
}

export function keepPicks(prev: Picks, ids: string[], known: Map<string, Asset>): Picks {
  if (!ids.length) return empty()
  const rows = new Map<string, Picked>()
  let frozen = false
  const unique = [...new Set(ids)]
  for (const id of unique) {
    const row: Picked | undefined = prev.rows.get(id) || known.get(id)
    if (!row) continue
    if (row.selection) frozen = true
    rows.set(id, prev.rows.get(id) ?? compactPick(row))
  }
  return { ids: unique, rows, expires: frozen ? prev.expires : undefined }
}

export function rangePicks(
  range: Picks,
  start: number,
  includes: (i: number) => boolean,
  base?: Picks,
): Picks {
  const ids = base?.ids.slice() || []
  const rows = new Map(base?.rows)
  for (const [offset, id] of range.ids.entries()) {
    if (rows.has(id) || !includes(start + offset)) continue
    const item = range.rows.get(id)
    if (item) {
      rows.set(id, item)
      ids.push(id)
    }
  }
  if (ids.length === (base?.ids.length || 0)) return base ?? empty()
  const expires = base?.expires ? Math.min(base.expires, range.expires ?? Infinity) : range.expires
  return { ids, rows, expires }
}

export function changePicks(prev: Picks, delta: Delta) {
  if (!prev.ids.length) return prev
  const gone = new Set(delta.removed)
  const patches = new Map([...(delta.patch || []), ...(delta.page?.items || [])].map((a) => [a.id, a]))
  const starred = delta.favorites ? new Set(delta.favorites) : null
  const status = new Map<string, Pick<Picked, 'status' | 'reason'>>()
  for (const change of delta.statuses || []) {
    for (const id of change.ids) if (prev.rows.has(id)) status.set(id, change)
  }
  let rows: Map<string, Picked> | undefined
  for (const id of prev.ids) {
    const old = prev.rows.get(id),
      next = patches.get(id)
    if (gone.has(id)) {
      ;(rows ??= new Map(prev.rows)).delete(id)
      continue
    }
    let live = old
    if (next && (!old || next.revision >= old.revision)) {
      live = compactPick(next)
      if (old?.selection) {
        live.selection = old.selection
        live.revision = old.revision
      }
    }
    const state = status.get(id)
    if (live && state && (live.status !== state.status || live.reason !== state.reason))
      live = { ...live, status: state.status, reason: state.reason }
    if (live && starred && live.favorite !== starred.has(id)) live = { ...live, favorite: starred.has(id) }
    if (live && live !== old) (rows ??= new Map(prev.rows)).set(id, live)
  }
  if (!rows) return prev
  const ids = gone.size ? prev.ids.filter((id) => !gone.has(id)) : prev.ids
  return ids.length ? { ...prev, ids, rows } : empty()
}

// Scrolling through a large frozen range must not rebuild all of its
// members every time the next 100 descriptions arrive. Live permission
// and revision changes still win, as do single-item details.
export function selectionWindow(picks: Picks, known: Map<string, Asset>) {
  if (!picks.expires || picks.ids.length <= pageSize || picks.ids.length !== picks.rows.size) return known
  for (const [id, live] of known) {
    const row = picks.rows.get(id)
    if (
      row &&
      (row.revision !== live.revision ||
        row.status !== live.status ||
        row.favorite !== live.favorite ||
        row.folder !== live.folder ||
        (row.reason !== live.reason && live.status === 'blocked'))
    )
      return known
  }
}

export function selectionSummary(rows: Picked[]) {
  const banned: Picked[] = []
  const byKind = new Map<Picked['kind'], number>()
  const tags = new Set(rows[0]?.tags)
  let status: Picked['status'] | undefined = rows[0]?.status
  let bytes = 0,
    favorite = !!rows.length
  for (const item of rows) {
    if (item.status === 'blocked') banned.push(item)
    if (item.status !== status) status = undefined
    if (!item.favorite) favorite = false
    byKind.set(item.kind, (byKind.get(item.kind) || 0) + 1)
    bytes += item.bytes
    for (const tag of tags) if (!item.tags.includes(tag)) tags.delete(tag)
  }
  return { banned, byKind, bytes, tags, status, favorite }
}

export function usePicks(
  user: User,
  query: string,
  items: Asset[],
  view: string | undefined,
  linked?: Asset,
) {
  const [picks, save] = useState<Picks>(empty)
  const pending = useRef<AbortController | undefined>(undefined)
  const incoming = useRef<Delta[]>([])
  const [issues, showIssues] = useState<BatchIssues>()
  const active = useRef(picks)
  active.current = picks
  const [selecting, setSelecting] = useState(false)
  function cancel() {
    pending.current?.abort()
    pending.current = undefined
    incoming.current = []
    setSelecting(false)
  }
  useLayoutEffect(() => {
    cancel()
    showIssues(undefined)
    function receive(event: Event) {
      const value = (event as CustomEvent<BatchIssues>).detail
      if (!active.current.ids.some((id) => active.current.rows.get(id)?.selection === value.selection)) return
      if (value.expired) {
        cancel()
        save(empty())
        showIssues(undefined)
        notify(tr('选择已过期，请重新选择素材'))
      } else showIssues(value)
    }
    window.addEventListener('folio:batch-issues', receive)
    return () => {
      pending.current?.abort()
      window.removeEventListener('folio:batch-issues', receive)
    }
  }, [query])
  useEffect(() => {
    if (!picks.expires) return
    const timer = setTimeout(
      () => {
        save(empty())
        notify(tr('选择已过期，请重新选择素材'))
      },
      Math.max(0, picks.expires - Date.now()),
    )
    return () => clearTimeout(timer)
  }, [picks.expires])
  const known = useMemo(() => {
    const v = new Map(items.map((a) => [a.id, a]))
    if (linked && !v.has(linked.id)) v.set(linked.id, linked)
    return v
  }, [items, linked])
  const id = picks.ids.length === 1 ? picks.ids[0] : ''
  const details = useQuery({
    queryKey: ['library', user.id, user.role, 'pin', id],
    enabled: !!(id && !known.has(id) && view),
    gcTime: 0,
    queryFn: ({ signal }) => api<Asset>('/assets/' + id, 'GET', undefined, signal),
  })
  const primary = id ? known.get(id) || details.data : undefined // Only hydrate details while this row is selected.
  const windowRows = useMemo(() => selectionWindow(picks, known), [picks, known])
  const selected = useMemo(() => {
    const all: Picked[] = []
    for (const id of picks.ids) {
      const pick = picks.rows.get(id)
      const current = windowRows?.get(id) || (primary?.id === id ? primary : undefined)
      const row = pick?.selection
        ? current
          ? { ...compactPick(current), revision: pick.revision, selection: pick.selection }
          : pick
        : current || pick
      if (row) all.push(row)
    }
    return all
  }, [picks, windowRows, primary])
  const summary = useMemo(() => selectionSummary(selected), [selected])
  function choose(ids: string[]) {
    cancel()
    save((prev) => keepPicks(prev, ids, known))
  }
  async function freeze(
    start?: number,
    end?: number,
    sweep?: { includes: (i: number) => boolean; append: boolean },
  ) {
    if (!view || !navigator.onLine) return
    cancel()
    const started = Date.now()
    const control = new AbortController()
    pending.current = control
    setSelecting(true)
    try {
      const data = await api<Projection>('/selections', 'POST', { view, start, end }, control.signal)
      if (pending.current !== control || control.signal.aborted) return
      const range = unpack(data, started)
      // Apply removals after calculating the original drag offsets. Late
      // changes may shrink the selection but cannot add a new member.
      const changes = incoming.current
      const merged = (prev: Picks) =>
        changes.reduce(
          changePicks,
          sweep ? rangePicks(range, start ?? 0, sweep.includes, sweep.append ? prev : undefined) : range,
        )
      if (sweep) save(merged)
      else {
        const result = merged(empty())
        save(result)
        if (start === undefined)
          notify(
            result.ids.length ? tr('已固定选择') + ' ' + result.ids.length + ' ' + tr('项，可逐项取消') : tr('选中的素材已不可用'),
          )
      }
    } catch (e) {
      if (!control.signal.aborted && !(e instanceof DOMException && e.name === 'AbortError')) notify(e)
    } finally {
      if (pending.current === control) {
        pending.current = undefined
        incoming.current = []
        setSelecting(false)
      }
    }
  }
  return {
    picks,
    choose,
    cancel,
    freeze,
    selecting,
    selected,
    primary,
    summary,
    issues,
    dismissIssues: () => showIssues(undefined),
    restore: (value: Picks) => {
      cancel()
      save(value)
    },
    sync: (delta: Delta) => {
      if (pending.current) incoming.current.push(delta)
      if (delta.removed.length) showIssues(undefined)
      save((prev) => changePicks(prev, delta))
    },
  }
}

// A batch may include explicit additions, but never treat them as members of
// a previously frozen range. Keep execution order and a ceiling of 300.
export function* batches<T extends Pick<Picked, 'selection'>>(rows: T[]) {
  for (let offset = 0; offset < rows.length; ) {
    let end = offset + 1
    while (end < rows.length && end - offset < 300 && rows[end].selection === rows[offset].selection) end++
    yield rows.slice(offset, end)
    offset = end
  }
}
type BatchRow = Pick<Picked, 'id' | 'selection'>
type CheckResult = {
  missing: string[]
  conflicts: string[]
  restricted: string[]
  names?: Record<string, string>
}
export type BatchIssues = {
  selection: string
  expired?: boolean
  summary: string
  rows: { number: number; name: string; problem: string }[]
}
export function describeIssues(rows: BatchRow[], result: CheckResult): BatchIssues {
  const { missing, conflicts, restricted, names } = result
  const counts = [
    missing.length && missing.length + ' ' + tr('项不可用'),
    conflicts.length && conflicts.length + ' ' + tr('项已更改'),
    restricted.length && restricted.length + ' ' + tr('项禁止使用'),
  ].filter(Boolean)
  return {
    selection: rows[0].selection!,
    summary: counts.join('、'),
    rows: rows.flatMap(({ id }, i) => {
      const unavailable = missing.includes(id)
      const problem = unavailable
        ? tr('不可用')
        : [conflicts.includes(id) && tr('已更改'), restricted.includes(id) && tr('禁止使用')]
            .filter(Boolean)
            .join('、')
      return problem ? [{ number: i + 1, name: unavailable ? '' : names?.[id] || '', problem }] : []
    }),
  }
}
function report(issues: BatchIssues) {
  window.dispatchEvent(new CustomEvent<BatchIssues>('folio:batch-issues', { detail: issues }))
}
function checkExpired(e: unknown, selection: string) {
  if (e instanceof RequestError && e.code === 410)
    report({ selection, summary: e.message, rows: [], expired: true })
}
export async function restrictedCaptions(rows: BatchRow[], signal: AbortSignal) {
  const names: Record<string, string> = {}
  for (const part of batches(rows)) {
    const selection = part[0].selection
    if (!selection) continue
    const check = await api<CheckResult>(
      '/selections/check',
      'POST',
      { selection, ids: part.map((a) => a.id) },
      signal,
    )
    Object.assign(names, check.names)
  }
  return names
}
export async function checkBatch(rows: BatchRow[], signal?: AbortSignal) {
  const selection = rows[0]?.selection
  if (!selection) return
  const ids = rows.map((a) => a.id)
  let result: CheckResult
  try {
    result = await api<CheckResult>('/selections/check', 'POST', { selection, ids }, signal)
  } catch (e) {
    checkExpired(e, selection)
    throw e
  }
  if (result.missing.length || result.conflicts.length) {
    const issues = describeIssues(rows, result)
    report(issues)
    throw new RequestError(issues.summary + tr('，请核对后重新选择'), 409)
  }
  return result
}

export async function checkDownload(ids: string[], ranges?: Map<string, string>, signal?: AbortSignal) {
  if (!ranges?.size) return
  const session = currentSession()
  for (const part of batches(ids.map((id) => ({ id, selection: ranges.get(id) })))) {
    signal?.throwIfAborted()
    if (session !== currentSession()) throw new DOMException(tr('请求已取消'), 'AbortError')
    await checkBatch(part, signal)
  }
}

export async function submitRows<T = Record<string, never>>(path: string, rows: Picked[], data: object) {
  const session = currentSession()
  const groups = new Map<string, Picked[]>()
  for (const row of rows) {
    if (!row.selection) continue
    const group = groups.get(row.selection) ?? []
    group.push(row)
    groups.set(row.selection, group)
  }
  const selection = groups.keys().next().value
  const mixed = !!selection && groups.get(selection)!.length !== rows.length
  if (mixed && path !== '/batch/names') throw Error(tr('选择范围不一致，请重新选择'))
  const verify = async () => {
    for (const part of groups.values()) {
      if (currentSession() !== session) throw new DOMException(tr('请求已取消'), 'AbortError')
      await checkBatch(part)
    }
  }
  if (selection) await verify()
  if (currentSession() !== session) throw new DOMException(tr('请求已取消'), 'AbortError')
  const body = {
    ...data,
    ids: rows.map((a) => a.id),
    ...(mixed ? { selections: rows.map((a) => a.selection || '') } : {}),
  }
  if (!selection) return api<T>(path, 'POST', body)
  const preview = path === '/batch/names' && 'apply' in data && data.apply === false
  const scope = {
    'X-Folio-Selection': selection,
    ...(!preview ? { 'X-Folio-Operation': crypto.randomUUID().replaceAll('-', '') } : {}),
  }
  try {
    return await api<T>(path, 'POST', body, undefined, scope)
  } catch (e) {
    if (currentSession() !== session) throw e
    checkExpired(e, selection)
    if (e instanceof RequestError && (e.code === 404 || e.code === 409)) await verify()
    if (preview || !(e instanceof TypeError)) throw e
    // Never resubmit a write whose outcome is unknown. Only ask for its receipt.
    return api<T>(path, 'POST', body, undefined, { ...scope, 'X-Folio-Receipt': 'only' })
  }
}
