import { tr, language } from './i18n/locale'
import { useState, useRef, type KeyboardEvent } from 'react'
import { Check, ChevronDown, ChevronLeft, ChevronRight, Folder, LayoutGrid, Search } from 'lucide-react'
import { Avatar, Dropdown, Icon, Modal } from './ui'
import { dayInput, folderLabel, locationPath, recall, save, type Person } from './model'
import { useLib } from './Workspace'

export function Choice({
  label,
  options,
  value,
  set,
  people = [],
  className = '',
}: {
  label: string
  options: Record<string, string>
  value: string
  set: (n: string) => void
  people?: Person[]
  className?: string
}) {
  const icon = (k: string) => {
    const p = people.find((a) => a.id === k)
    return p ? <Avatar person={p} size={22} /> : undefined
  }
  return (
    <span className={'choice-field ' + className}>
      <Dropdown
        label={label}
        trigger={
          <>
            {icon(value)}
            <span className="ellipsis">{options[value] || label}</span>
            <ChevronDown size={16} />
          </>
        }
        options={Object.entries(options).map(([id, text]) => ({
          text,
          on: value === id,
          icon: icon(id),
          do: () => set(id),
        }))}
      />
    </span>
  )
}
export function Segment<T extends string>({
  label,
  options,
  value,
  set,
}: {
  label: string
  options: Record<T, string>
  value: T
  set: (key: T) => void
}) {
  return (
    <div className="segment" role="group" aria-label={label}>
      {(Object.keys(options) as T[]).map((k) => (
        <button key={k} type="button" aria-pressed={value === k} onClick={() => set(k)}>
          {options[k]}
        </button>
      ))}
    </div>
  )
}
type DirectoryProps = {
  value: string
  set: (id: string, deep?: boolean) => void
  root?: string
  exclude?: string
  omit?: string
  id?: string
  deep?: boolean
  original?: boolean
  title?: string
}
export function Directory({
  value,
  set,
  root = tr('待整理'),
  exclude,
  omit,
  deep,
  original,
  title = tr('选择文件夹'),
  back,
}: DirectoryProps & { back: () => void }) {
  const s = useLib()
  const [id, pick] = useState(value)
  const [sub, include] = useState(deep ?? true)
  const [q, find] = useState('')
  const folders = s.tree.folders.filter(
    (f) => !exclude || !locationPath(s.tree.folders, f.id).some((p) => p.id === exclude),
  )
  const [expanded, expand] = useState(() => [...s.openNodes, ...locationPath(folders, id).map((f) => f.id)])
  const recentKey = 'places-' + s.user.id
  const recent = recall<string[]>(recentKey, [])
    .filter((x) => folders.some((f) => f.id === x))
    .slice(0, 3)
  const toggle = (k: string, open: boolean) =>
    expand((old) => (open ? [...new Set([...old, k])] : old.filter((v) => v !== k)))
  const special = (k: string) => (k === '__original' ? tr('恢复到原位置') : root)
  const path = (k: string) => (!k || k === '__original' ? special(k) : folderLabel(folders, k))
  const list = useRef<HTMLDivElement>(null)
  const valid = id !== omit && (!id || (id === '__original' && original) || folders.some((x) => x.id === id))
  function keys(e: KeyboardEvent) {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return
    if (e.key === 'Escape') {
      e.stopPropagation()
      e.preventDefault()
      back()
      return
    }
    if (e.key === 'Enter' && e.target instanceof HTMLInputElement && e.target.type === 'text') {
      e.preventDefault()
      list.current?.querySelector<HTMLButtonElement>('[data-choice]:not(:disabled)')?.click()
      return
    }
    const nodes = Array.from(
      list.current?.querySelectorAll<HTMLButtonElement>('[data-choice]:not(:disabled)') || [],
    )
    const index = nodes.indexOf(e.target as HTMLButtonElement)
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      nodes[Math.max(0, Math.min(nodes.length - 1, index + (e.key === 'ArrowDown' ? 1 : -1)))]?.focus()
    } else if (index >= 0 && ['ArrowLeft', 'ArrowRight'].includes(e.key)) {
      e.preventDefault()
      toggle(nodes[index].dataset.choice!, e.key === 'ArrowRight')
    }
  }
  function row(k: string, level = 0, short = false) {
    const f = folders.find((p) => p.id === k)
    const branch = !short && !!f && folders.some((p) => p.parent === k)
    const open = expanded.includes(k)
    return (
      <div key={k} className="place-node">
        <div
          className={'place-row ' + (k === id ? 'on' : '')}
          style={{ marginLeft: Math.min(18 * level, 100) }}
        >
          {branch ? (
            <Icon title={(open ? tr('收起') : tr('展开')) + ' ' + f.name} onClick={() => toggle(k, !open)}>
              {open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
            </Icon>
          ) : (
            <i />
          )}
          <button
            data-choice={k}
            type="button"
            className="grow"
            disabled={k === omit}
            aria-pressed={k === id}
            onClick={() => {
              pick(k)
              expand((old) => [...new Set([...old, ...locationPath(folders, k).map((v) => v.id)])])
            }}
          >
            {k ? <Folder size={19} /> : <LayoutGrid size={19} />}
            <span className="grow ellipsis" data-full={path(k)}>
              {q ? path(k) : f?.name || special(k)}
            </span>
            {k === id && <Check size={18} />}
          </button>
        </div>
        {branch && open && folders.filter((x) => x.parent === k).map((x) => row(x.id, level + 1))}
      </div>
    )
  }
  return (
    <div className="directory" onKeyDown={keys}>
      <header className="row">
        <button type="button" className="blue" onClick={back}>
          <ChevronLeft size={18} />
          {deep !== undefined ? tr('筛选') : tr('返回')}
        </button>
        <h2 className="grow">{title}</h2>
        <button
          type="button"
          disabled={!valid}
          className="blue"
          onClick={() => {
            if (id && id !== '__original') save(recentKey, [...new Set([id, ...recent])])
            set(id, sub)
          }}
        >
          {tr('完成')}
        </button>
      </header>
      <label className="inner-search">
        <Search size={18} />
        <input
          type="text"
          autoFocus
          data-initial-focus
          placeholder={tr('搜索文件夹')}
          value={q}
          onChange={(e) => find(e.target.value)}
        />
      </label>
      <div className="place-list" ref={list}>
        {q ? (
          <>
            {folders
              .filter((f) => path(f.id).toLowerCase().includes(q.trim().toLowerCase()))
              .map((x) => row(x.id, 0, true))}
            {!folders.some((f) => path(f.id).toLowerCase().includes(q.trim().toLowerCase())) && (
              <p className="muted">{tr('没有匹配的文件夹')}</p>
            )}
          </>
        ) : (
          <>
            {recent.length > 0 && (
              <>
                <p>{tr('最近使用')}</p>
                {recent.map((k) => row(k, 0, true))}
                <div className="rule" />
              </>
            )}
            <p>{tr('文件夹')}</p>
            {original && row('__original')}
            {row('')}
            {folders.filter((f) => !f.parent).map((f) => row(f.id))}
          </>
        )}
      </div>
      <footer>
        <div className="ellipsis muted">{valid ? path(id) : tr('请选择其他位置')}</div>
        {deep !== undefined && (
          <label className="row">
            <input type="checkbox" checked={sub} onChange={(e) => include(e.target.checked)} />
            {tr('包含子文件夹')}
          </label>
        )}
      </footer>
    </div>
  )
}
export function FolderSelect(p: DirectoryProps) {
  const [open, show] = useState(false)
  const s = useLib()
  const name =
    p.value === '__original'
      ? tr('恢复到原位置')
      : p.value
        ? folderLabel(s.tree.folders, p.value)
        : p.root || tr('待整理')
  return (
    <>
      <button
        className="place-trigger"
        type="button"
        id={p.id || 'folder-picker'}
        aria-label={p.title || tr('选择文件夹')}
        onClick={() => show(true)}
      >
        <Folder size={18} />
        <span className="grow ellipsis" data-full={name}>
          {name}
        </span>
        <ChevronRight size={16} />
      </button>
      {open && (
        <Modal className="directory-modal" title={p.title || tr('选择文件夹')} close={() => show(false)}>
          <Directory
            {...p}
            set={(k) => {
              p.set(k)
              show(false)
            }}
            back={() => show(false)}
          />
        </Modal>
      )}
    </>
  )
}
export function Calendar({
  start,
  end,
  set,
}: {
  start: string
  end: string
  set: (from: string, to: string) => void
}) {
  const [cursor, move] = useState(() => new Date((start || dayInput(new Date())) + 'T12:00:00'))
  const [first, from] = useState(true)
  const y = cursor.getFullYear(),
    m = cursor.getMonth()
  return (
    <section className="calendar">
      <header className="row">
        <Icon title={tr('上个月')} onClick={() => move(new Date(y, m - 1, 1))}>
          <ChevronLeft size={16} />
        </Icon>
        <strong className="grow">
          {new Date(y, m, 1).toLocaleDateString(language(), { month: 'long', year: 'numeric' })}
        </strong>
        <Icon title={tr('下个月')} onClick={() => move(new Date(y, m + 1, 1))}>
          <ChevronRight size={16} />
        </Icon>
      </header>
      <div>
        {[...tr('一二三四五六日')].map((d, index) => (
          <small key={index}>{d}</small>
        ))}
        {Array.from({ length: new Date(y, m + 1, 0).getDate() }, (_, i) => {
          const date = new Date(y, m, i + 1),
            day = dayInput(date)
          return (
            <button
              type="button"
              key={day}
              style={i === 0 ? { gridColumn: ((date.getDay() + 6) % 7) + 1 } : undefined}
              aria-label={day}
              aria-pressed={day === start || day === end}
              className={day > start && day < end ? 'between' : ''}
              onClick={() => {
                if (first) {
                  set(day, day)
                } else {
                  set(day < start ? day : start, day > start ? day : start)
                }
                from(!first)
              }}
            >
              {i + 1}
            </button>
          )
        })}
      </div>
      <p className="muted">{first ? start + ' ' + tr('至') + ' ' + end : tr('已选') + ' ' + start + tr('，请选择结束日期')}</p>
    </section>
  )
}
