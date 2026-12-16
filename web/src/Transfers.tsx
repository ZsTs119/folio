import { tr, quantity, useLanguage } from './i18n/locale'
import { drafts } from './drafts'
import { useLib } from './Workspace'
import { Choice } from './Choices'
import { memo, useRef, useState, useLayoutEffect, type ReactNode } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import {
  ArrowUpFromLine,
  CheckCircle2,
  ChevronRight,
  CirclePause,
  CirclePlay,
  File,
  FileUp,
  Folder,
  FolderUp,
  ListChecks,
  Minus,
  RotateCw,
  X,
} from 'lucide-react'
import { Icon, Modal } from './ui'
import { folderLabel, human, run, type Folder as F } from './model'
import {
  transfers,
  type Task,
  resolveConflicts,
  clear,
  clearCompleted,
  retryTaskPreview,
  pause,
  resume,
  revise,
} from './transfer'

function uploadPath(folders: F[], task: Task) {
  if (!task.relative) return folderLabel(folders, task.folder)
  return [task.folder ? folderLabel(folders, task.folder) : '', ...task.relative.split('/')]
    .filter(Boolean)
    .join(' › ')
}

export function UploadMenu({
  folders,
  folder,
  changeFolder,
  choose,
  close,
}: {
  folders: F[]
  folder: string
  changeFolder: () => void
  choose: (folder: boolean) => void
  close: () => void
}) {
  const taskCount = transfers((s) => s.tasks.length)
  const s = useLib()
  const pending = drafts((s) => s.rows.filter((d) => !d.submitted).length)
  return (
    <div className="surface menu floating upload-menu" data-pop>
      <button className="choice" onClick={changeFolder}>
        <span className="muted">{tr('上传到')}</span>
        <span className="ellipsis">{folderLabel(folders, folder)}</span>
        <ChevronRight size={15} />
      </button>
      {s.lastUpload && s.lastUpload !== folder && folders.some((f) => f.id === s.lastUpload) && (
        <button className="choice" onClick={() => transfers.setState({ destination: s.lastUpload })}>
          <span className="muted">{tr('上次位置')}</span>
          <span className="ellipsis">{folderLabel(folders, s.lastUpload)}</span>
        </button>
      )}
      <div className="rule" />
      <button className="choice" onClick={() => choose(false)}>
        <FileUp size={18} />
        {tr('上传文件…')}
      </button>
      <button className="choice" onClick={() => choose(true)}>
        <FolderUp size={18} />
        {tr('上传文件夹…')}
      </button>
      <div className="rule" />
      <button
        className="choice"
        onClick={() => {
          close()
          transfers.setState({ open: true })
        }}
      >
        <ListChecks size={18} />
        {tr('上传任务')} {taskCount + pending || ''}
      </button>
    </div>
  )
}
function LocalTaskImage({ file }: { file: File }) {
  const image = useRef<HTMLImageElement>(null)
  useLayoutEffect(() => {
    const url = URL.createObjectURL(file)
    image.current!.src = url
    return () => URL.revokeObjectURL(url)
  }, [file])
  return <img ref={image} alt="" />
}
function TaskIcon({ t, size }: { t: Task; size: number }) {
  const file = t.file
  return file?.type.startsWith('image/') && file.size < 15e6 ? (
    <LocalTaskImage file={file} />
  ) : (
    <File size={size} />
  )
}
function TaskProgress({ value }: { value: number }) {
  return <progress aria-label={tr('上传进度')} max={100} value={value} />
}
const TaskRow = memo(function TaskRow({ t }: { t: Task }) {
  useLanguage()
  const live = ['waiting', 'uploading', 'checking'].includes(t.phase)
  return (
    <div className="task">
      <TaskIcon t={t} size={24} />
      <div className="grow">
        <div className="ellipsis">{t.target || t.name}</div>
        <small className="muted">
          {
            {
              waiting: tr('等待上传'),
              checking: tr('计算校验值') + ' ' + t.percent + '%',
              failed: t.message,
              skipped: tr('已跳过'),
              conflict: tr('需要确认'),
              uploading: t.percent + '%  ' + (t.speed ? human(t.speed) + '/s' : ''),
              done: t.transport ? tr('已完成 ·') + ' ' + tr(t.transport) : tr('已完成'),
              finishing: tr('正在校验文件'),
              paused: tr('已暂停'),
            }[t.phase]
          }
        </small>
        {t.phase === 'done' && t.asset && (
          <small className="muted">
            {tr('原件已校验')}
            {t.mediaState === 'queued'
              ? (' ' + tr('· 预览处理中'))
              : t.mediaState === 'failed'
                ? (' ' + tr('· 预览失败'))
                : t.mediaState === 'ready'
                  ? (' ' + tr('· 预览就绪'))
                  : ''}
          </small>
        )}
        {t.phase === 'uploading' && <TaskProgress value={t.percent} />}
      </div>
      {live && (
        <Icon title={tr('暂停')} onClick={() => pause(t)}>
          <CirclePause size={20} />
        </Icon>
      )}
      {t.phase === 'paused' && (
        <Icon title={tr('继续')} onClick={() => resume(t)}>
          <CirclePlay size={20} />
        </Icon>
      )}
      {t.phase === 'failed' && (
        <button className="blue" onClick={() => (t.revise ? revise(t) : resume(t))}>
          <RotateCw size={16} />
          {t.revise ? tr('重新整理') : tr('重试')}
        </button>
      )}
      {t.phase === 'conflict' && (
        <button className="blue" onClick={() => transfers.setState({ showConflicts: true })}>
          {tr('处理')}
        </button>
      )}
      {t.phase === 'done' && t.mediaState === 'failed' && (
        <button className="blue" onClick={() => run(retryTaskPreview(t))}>
          {tr('重试预览')}
        </button>
      )}
      {t.phase === 'done' ? (
        <CheckCircle2 size={19} className="muted" />
      ) : (
        t.phase !== 'finishing' && (
          <Icon title={tr('取消上传')} onClick={() => clear(t)}>
            <X size={15} />
          </Icon>
        )
      )}
    </div>
  )
})
// Long queues remain in the store. Only the rows in and around the scroll
// window own controls, previews and DOM listeners. Small batches keep the
// native flow, including the keyboard behavior of the summary.
function TaskRows({
  items,
  conflicts = false,
  render,
}: {
  items: Task[]
  conflicts?: boolean
  render: (t: Task) => ReactNode
}) {
  if (items.length <= 40) return <>{items.map(render)}</>
  return <TaskWindow items={items} conflicts={conflicts} render={render} />
}
function TaskSlot(props: React.ComponentPropsWithRef<'div'>) {
  return <div {...props} />
}
function TaskWindow({
  items,
  conflicts,
  render,
}: {
  items: Task[]
  conflicts: boolean
  render: (t: Task) => ReactNode
}) {
  const scroll = useRef<HTMLDivElement>(null)
  const virtual = useVirtualizer({
    count: items.length,
    getScrollElement: () => scroll.current,
    estimateSize: () => (conflicts ? 105 : 92),
    getItemKey: (i) => items[i].key,
    overscan: 3,
  })
  return (
    <div
      className="task-window"
      role="list"
      aria-label={conflicts ? tr('冲突文件') : tr('传输文件')}
      tabIndex={0}
      ref={scroll}
      onKeyDown={(e) => {
        if (e.target !== scroll.current || !['End', 'Home'].includes(e.key)) return
        e.preventDefault()
        virtual.scrollToIndex(e.key === 'Home' ? 0 : items.length - 1, {
          align: e.key === 'Home' ? 'start' : 'end',
        })
      }}
    >
      <div className="task-spacer" style={{ height: virtual.getTotalSize() }}>
        {virtual.getVirtualItems().map((row) => (
          <TaskSlot
            key={row.key}
            data-index={row.index}
            ref={virtual.measureElement}
            className="task-slot"
            role="listitem"
            aria-setsize={items.length}
            aria-posinset={row.index + 1}
            style={{ transform: 'translateY(' + row.start + 'px)' }}
          >
            {render(items[row.index])}
          </TaskSlot>
        ))}
      </div>
    </div>
  )
}
function TaskBatch({ rows, folders }: { rows: Task[]; folders: F[] }) {
  const [open, toggle] = useState(true)
  const n = (phase: Task['phase']) => rows.filter((t) => t.phase === phase).length
  return (
    <details open={open} onToggle={(e) => toggle(e.currentTarget.open)}>
      <summary>
        {uploadPath(folders, rows[0])} {tr('· 共')} {quantity(rows.length, '项')}<br />
        <small className="muted">
          {tr('完成')} {n('done')}　{tr('失败')} {n('failed')}　{tr('冲突')} {n('conflict')}　{tr('跳过')} {n('skipped')}
        </small>
      </summary>
      {open && <TaskRows items={rows} render={(t) => <TaskRow key={t.key} t={t} />} />}
    </details>
  )
}
export function Progress({ folders }: { folders: F[] }) {
  const tasks = transfers((s) => s.tasks)
  const pending = drafts((s) => s.rows).filter((d) => !d.submitted)
  const done = tasks.filter((t) => ['done', 'skipped'].includes(t.phase))
  const current = tasks.find((t) => t.phase !== 'done' && t.phase !== 'skipped') || tasks.at(-1)
  return (
    <div className="surface floating progress-panel" data-pop>
      <header className="row">
        <h3>{tr('上传任务')}</h3>
        <span className="muted">
          {done.length} / {tasks.length}
        </span>
        <span className="grow" />
        <Icon title={tr('收起')} onClick={() => transfers.setState({ open: false })}>
          <Minus size={20} />
        </Icon>
      </header>
      {[...new Set(pending.map((d) => d.input.batchKey))].map((k) => (
        <button
          className="choice blue"
          key={k}
          onClick={() => {
            transfers.setState({ open: false })
            drafts.setState({ active: k })
          }}
        >
          {tr('继续整理 ·')} {pending.filter((d) => d.input.batchKey === k).length} {tr('项')}
        </button>
      ))}
      {current ? (
        <div className="row muted">
          <Folder size={17} />
          <span className="ellipsis">{uploadPath(folders, current)}</span>
        </div>
      ) : (
        <div className="center-state">
          <ArrowUpFromLine size={26} />
          {pending.length ? tr('待整理草稿尚未提交') : tr('没有上传任务')}
        </div>
      )}
      <div className="task-list">
        {[...new Set(tasks.map((t) => t.batch))].map((k) => {
          const rows = tasks.filter((t) => t.batch === k)
          return <TaskBatch key={k} rows={rows} folders={folders} />
        })}
      </div>
      {done.length > 0 && (
        <button className="subtle" onClick={clearCompleted}>
          {tr('清除已完成任务')}
        </button>
      )}
    </div>
  )
}
export function Conflicts({ folders }: { folders: F[] }) {
  const tasks = transfers((s) => s.tasks).filter((v) => v.phase === 'conflict')
  const [values, set] = useState<Record<string, string>>({})
  const [all, apply] = useState(false)
  const close = () => transfers.setState({ showConflicts: false })
  if (!tasks.length) return null
  return (
    <Modal title={tr('处理上传冲突')} close={close} className="conflicts">
      <h1>{tr('有')} {tasks.length} {tr('个文件需要确认')}</h1>
      <div className="row muted">
        <Folder size={18} />
        {new Set(tasks.map((v) => uploadPath(folders, v))).size > 1
          ? tr('多个文件夹')
          : uploadPath(folders, tasks[0])}
      </div>
      <div className="task-list">
        <TaskRows
          items={tasks}
          conflicts
          render={(t) => {
            const same = t.conflict === 'same',
              v = values[t.key] || (same ? 'skip' : 'keep')
            return (
              <div key={t.key} className="task">
                <TaskIcon t={t} size={27} />
                <div className="grow">
                  <h3 className="ellipsis">{t.name}</h3>
                  <p className="muted">{same ? tr('文件内容相同') : tr('同名，内容不同')}</p>
                  <p className="muted ellipsis">
                    {same
                      ? tr('已有位置：') + t.path + ' / ' + t.existingName
                      : v === 'keep'
                        ? tr('将保存为') + ' ' + t.next
                        : tr('不上传此文件')}
                  </p>
                </div>
                <Choice
                  label={tr('解决冲突')}
                  value={v}
                  options={{ keep: same ? tr('复用原件') : tr('保留两份'), skip: tr('跳过') }}
                  set={(choice) => {
                    const next = { ...values }
                    for (const x of tasks)
                      if (t === x || (all && x.conflict === t.conflict)) next[x.key] = choice
                    set(next)
                  }}
                />
              </div>
            )
          }}
        />
      </div>
      <footer className="dialog-actions">
        <label className="row">
          <input type="checkbox" checked={all} onChange={(e) => apply(e.target.checked)} />
          {tr('应用到同类冲突')}
        </label>
        <span className="grow" />
        <button className="pill" onClick={close}>
          {tr('稍后处理')}
        </button>
        <button className="pill primary" onClick={() => resolveConflicts(values)}>
          {tr('确认')}
        </button>
      </footer>
    </Modal>
  )
}
