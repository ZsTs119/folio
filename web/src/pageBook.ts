import { tr } from './i18n/locale'
import type { Asset } from './model'

export const pageSize = 100
export const pageLimit = 6
export const byteLimit = 6 * 1024 * 1024
export type Cursor = {
  id: string
  index: number
  inset: number
  top: number
  columns: number
  height: number
}
export type Page = { items: Asset[]; offset: number; weight: number }
export type WindowInfo = { view: string; total: number; incoming: number }
export type WindowPage = WindowInfo & { items: Asset[]; offset: number; index: number }
export type Move = { index: number; anchor: string; inset: number; focus: boolean }
export type Delta = WindowInfo & {
  catalog: boolean
  patch?: Asset[]
  removed: string[]
  favorites?: string[]
  statuses?: { status: Asset['status']; reason: string; ids: string[] }[]
  first?: string
  page?: WindowPage
}
export type Book = WindowInfo & {
  owner: number
  pages: Page[]
  move?: Move
  missed?: boolean
}

export function pageFor(index: number) {
  return Math.floor(Math.max(0, index) / pageSize) * pageSize
}

// A failed overscan request only warrants an inline retry when that
// page intersects the actual viewport, or when a preview needs its item.
export function failedPage(errors: ReadonlySet<number>, first: number, last: number) {
  if (last < 0 || first > last || !errors.size) return
  for (let offset = pageFor(first); offset <= last; offset += pageSize) {
    if (errors.has(offset)) return offset
  }
}

export function pageOf(offset: number, items: Asset[]): Page {
  return { offset, items, weight: JSON.stringify(items).length * 2 + items.length * 256 }
}

export function openBook(page: WindowPage, owner: number, move?: Move): Book {
  if (
    !page.view ||
    !Number.isSafeInteger(page.offset) ||
    page.offset < 0 ||
    !Number.isSafeInteger(page.total)
  )
    throw Error(tr('请重新载入 Folio 后重试'))
  const { view, total, incoming } = page
  return { owner, view, total, incoming, pages: [pageOf(page.offset, page.items)], move }
}

export function insertPage(book: Book, page: WindowPage, center: number) {
  if (page.view !== book.view || page.total !== book.total) return book
  const pages = [pageOf(page.offset, page.items), ...book.pages.filter((p) => p.offset !== page.offset)]
  const focus = pageFor(center)
  pages.sort((a, b) => Math.abs(focus - a.offset) - Math.abs(focus - b.offset))
  let weight = 0
  let keep = 0
  for (const p of pages) {
    if (keep >= pageLimit || (keep >= 2 && weight + p.weight > byteLimit)) break
    keep++
    weight += p.weight
  }
  return { ...book, pages: pages.slice(0, keep).sort((a, b) => a.offset - b.offset) }
}

export function getAsset(book: Book | undefined, index: number) {
  const p = book?.pages.find((p) => p.offset === pageFor(index))
  return p?.items[index - p.offset]
}

export function getIndex(book: Book | undefined, id: string) {
  if (!id || !book) return -1
  for (const p of book.pages) {
    const i = p.items.findIndex((a) => a.id === id)
    if (i >= 0) return p.offset + i
  }
  return -1
}

export function replaceAsset(old: Asset, next: Asset | undefined, favs?: ReadonlySet<string>) {
  const row = next && next.revision >= old.revision ? next : old
  if (favs && row.favorite !== favs.has(row.id)) return { ...row, favorite: favs.has(row.id) }
  return row
}

export function patchBook(book: Book, d: Delta, owner: number, cursor?: Cursor): Book {
  if (d.page) {
    const page = d.page
    const index =
      page.index >= 0 ? page.index : Math.max(0, Math.min(page.total - 1, cursor?.index ?? page.offset))
    const move = {
      index,
      anchor: page.items[index - page.offset]?.id || '',
      inset: d.first ? 0 : cursor?.inset || 0,
      focus: !!d.first,
    }
    return openBook(page, owner, move)
  }
  const favs = d.favorites ? new Set(d.favorites) : undefined
  const patch = new Map(d.patch?.map((a) => [a.id, a]))
  const pages =
    patch.size || favs
      ? book.pages.map((p) => {
          const rows = p.items.map((a) => replaceAsset(a, patch.get(a.id), favs))
          return rows.every((a, i) => a === p.items[i]) ? p : pageOf(p.offset, rows)
        })
      : book.pages
  if (owner === book.owner && d.view === book.view && d.incoming === book.incoming && pages === book.pages)
    return book
  return { ...book, owner, view: d.view, total: d.total, incoming: d.incoming, pages }
}

export function nearbyPages(lo: number, hi: number, total: number, forward: boolean) {
  if (total <= 0 || lo >= total || hi < 0) return []
  const first = pageFor(lo),
    last = pageFor(Math.min(hi, total - 1))
  const pages: number[] = []
  for (let p = first; p <= last; p += pageSize) pages.push(p)
  if (!forward) pages.reverse()
  return pages
}

// During a fast scrollbar drag an entire page can pass between two paints.
// Keep a deadline per page, not per scroll event; a page that stays in view
// must load even if the user keeps scrolling across rows in that page.
export class PageDelay {
  private timers = new Map<number, ReturnType<typeof setTimeout>>()

  retain(wanted?: ReadonlySet<number>) {
    for (const [offset, timer] of this.timers) {
      if (wanted?.has(offset)) continue
      clearTimeout(timer)
      this.timers.delete(offset)
    }
  }

  start(offset: number, fast: boolean, read: () => void) {
    const pending = this.timers.get(offset)
    if (!fast) {
      clearTimeout(pending)
      this.timers.delete(offset)
      read()
    } else if (pending === undefined) {
      this.timers.set(
        offset,
        setTimeout(() => {
          this.timers.delete(offset)
          read()
        }, 48),
      )
    }
  }
}
