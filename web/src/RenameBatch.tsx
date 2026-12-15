import { useState } from 'react'
import { type Asset, post, refresh, notify } from './model'
import { useLib } from './Workspace'
import { Prompt } from './ui'
export function RenameBatch({ items }: { items: Asset[] }) {
  const s = useLib()
  const [text, write] = useState('')
  const [start, number] = useState(1)
  const [names, preview] = useState<Record<string, string>>({})
  const [error, report] = useState('')
  const [busy, working] = useState(false)
  const [completed, finish] = useState(0)
  const apply = Object.keys(names).length > 0
  const reset = () => {
    preview({})
    report('')
  }
  async function submit() {
    if (busy) return
    working(true)
    let done = completed
    const result: Record<string, string> = {}
    try {
      let first = start + completed
      for (let i = completed; i < items.length; i += 300) {
        const part = items.slice(i, i + 300)
        const response = await post<{ names: Record<string, string> }>('/batch/names', {
          ids: part.map((a) => a.id),
          title: text.trim(),
          start: first,
          apply,
          revisions: Object.fromEntries(part.map((a) => [a.id, a.revision])),
          expected: apply ? Object.fromEntries(part.map((a) => [a.id, names[a.id]])) : undefined,
        })
        Object.assign(result, response.names)
        first =
          Number(/_(\d+)(?:\.[^.]*)?$/.exec(result[part.at(-1)!.id])?.[1] || first + part.length - 1) + 1
        if (apply) done += part.length
      }
      if (!apply) preview(result)
      else {
        notify('已重命名 ' + done + ' 项')
        s.setIDs([])
        s.ask(null)
      }
    } catch (e) {
      finish(done)
      preview({})
      report((done ? '已完成 ' + done + ' 项。' : '') + (e as Error).message)
    } finally {
      if (apply) refresh()
      working(false)
    }
  }
  return (
    <Prompt
      title={'批量重命名 · ' + (items.length - completed) + ' 项'}
      detail="保留原扩展名和来源文件名。重名会顺延编号。"
      close={() => s.ask(null)}
      action={busy ? '处理中…' : apply ? '确认重命名' : '预览名称'}
      submit={submit}
    >
      <input
        autoFocus
        required
        className="field"
        placeholder="内容描述"
        disabled={busy}
        value={text}
        onChange={(e) => {
          write(e.target.value)
          reset()
        }}
      />
      <label className="row">
        起始序号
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
        <div className="rename-list">
          {items.slice(completed).map((a) => (
            <p key={a.id}>
              {a.name} → {names[a.id]}
            </p>
          ))}
        </div>
      )}
      {error && <p className="red">{error}</p>}
    </Prompt>
  )
}
