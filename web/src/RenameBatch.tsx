import { tr, quantity } from './i18n/locale'
import { useState } from 'react'
import { submitRows } from './selection'
import { type Picked, RequestError, currentSession, refresh, notify } from './model'
import { useLib } from './Workspace'
import { Prompt } from './ui'
export function RenameBatch({ items }: { items: Picked[] }) {
  const s = useLib()
  const [text, write] = useState('')
  const [start, number] = useState(1)
  const [names, preview] = useState<Record<string, string>>({})
  const [originals, restore] = useState<Record<string, string>>({})
  const [error, report] = useState('')
  const [recheck, reviewChanges] = useState(false)
  const [reviewed, keepRevisions] = useState<Record<string, number>>({})
  const [busy, working] = useState(false)
  const [page, setPage] = useState(0)
  const pageCount = Math.ceil(items.length / 100)
  const apply = Object.keys(names).length > 0
  const reset = () => {
    preview({})
    report('')
  }
  async function submit() {
    if (busy) return
    working(true)
    let done = 0
    let first = start
    const epoch = currentSession()
    const result: Record<string, string> = {}
    try {
      const captions: Record<string, string> = {}
      const revisions: Record<string, number> = { ...reviewed }
      // Preserve V1.1's 300-item transactions even when a user mixes
      // range selection with Ctrl-clicks or adds another marquee.
      for (let offset = 0; offset < items.length; offset += 300) {
        const part = items.slice(offset, offset + 300)
        if (epoch !== currentSession()) throw new DOMException(tr('请求已取消'), 'AbortError')
        const response = await submitRows<{
          names: Record<string, string>
          originals: Record<string, string>
          revisions?: Record<string, number>
        }>('/batch/names', part, {
          title: text.trim(),
          start: first,
          apply,
          revisions: Object.fromEntries(
            part.map((a) => [a.id, a.selection ? a.revision : (reviewed[a.id] ?? a.revision)]),
          ),
          refreshExplicit: !apply && recheck ? true : undefined,
          expected: apply ? Object.fromEntries(part.map((a) => [a.id, names[a.id]])) : undefined,
        })
        if (response.revisions) Object.assign(revisions, response.revisions)
        Object.assign(result, response.names)
        Object.assign(captions, response.originals)
        first =
          Number(/_(\d+)(?:\.[^.]*)?$/.exec(result[part.at(-1)!.id])?.[1] || first + part.length - 1) + 1
        if (apply) done += part.length
      }
      if (!apply) {
        preview(result)
        restore(captions)
        keepRevisions(revisions)
        reviewChanges(false)
        report('')
        setPage(0)
      } else {
        notify(tr('已重命名') + ' ' + quantity(done, '项'))
        s.setIDs([])
        s.ask(null)
      }
    } catch (e) {
      if (epoch !== currentSession()) return
      if (e instanceof RequestError && e.code === 409 && items.slice(done).some((item) => !item.selection))
        reviewChanges(true)
      if (done) {
        s.retainUnfinished(items, done)
        number(first)
      }
      preview({})
      report((done ? tr('已完成') + ' ' + done + ' ' + tr('项。') : '') + (e as Error).message)
    } finally {
      if (apply && epoch === currentSession()) refresh()
      working(false)
    }
  }
  return (
    <Prompt
      title={tr('批量重命名 ·') + ' ' + quantity(items.length, '项')}
      detail={tr('保留原扩展名和来源文件名。重名会顺延编号。')}
      close={() => s.ask(null)}
      action={busy ? tr('处理中…') : apply ? tr('确认重命名') : recheck ? tr('按最新信息预览') : tr('预览名称')}
      submit={submit}
    >
      <input
        autoFocus
        data-initial-focus
        required
        className="field"
        placeholder={tr('内容描述')}
        disabled={busy}
        value={text}
        onChange={(e) => {
          write(e.target.value)
          reset()
        }}
      />
      <label className="row">
        {tr('起始序号')}
        <input
          type="number"
          className="field grow"
          min={1}
          max={1000000}
          disabled={busy}
          value={start}
          onChange={(e) => {
            number(+e.target.value)
            reset()
          }}
        />
      </label>
      {apply && (
        <>
          {pageCount > 1 && (
            <nav className="row batch-pages" aria-label={tr('预览名称分页')}>
              <button type="button" className="blue" disabled={!page} onClick={() => setPage(page - 1)}>
                {tr('上一页')}
              </button>
              <small className="muted">
                {page + 1} / {pageCount}
              </small>
              <button
                type="button"
                className="blue"
                disabled={page + 1 >= pageCount}
                onClick={() => setPage(page + 1)}
              >
                {tr('下一页')}
              </button>
            </nav>
          )}
          <div key={page} className="rename-list">
            {items.slice(page * 100, (page + 1) * 100).map((a) => (
              <p key={a.id}>
                {originals[a.id] || a.name} → {names[a.id]}
              </p>
            ))}
          </div>
        </>
      )}
      {error && <p className="red">{error}</p>}
    </Prompt>
  )
}
