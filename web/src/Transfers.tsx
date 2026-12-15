import { drafts } from './drafts'
import { useLib } from './Workspace'
import { Choice } from './Choices'
import { useState } from 'react'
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
import { folderLabel, human, type Folder as F } from './model'
import { transfers, type Task, resolveConflicts, clear, pause, resume, revise } from './transfer'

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
  const tasks = transfers((s) => s.tasks)
  const s = useLib()
  const pending = drafts((s) => s.rows.filter((d) => !d.submitted).length)
  return (
    <div className="surface menu floating upload-menu" data-pop>
      <button className="choice" onClick={changeFolder}>
        <span className="muted">上传到</span>
        <span className="ellipsis">{folderLabel(folders, folder)}</span>
        <ChevronRight size={15} />
      </button>
      {s.lastUpload && s.lastUpload !== folder && folders.some((f) => f.id === s.lastUpload) && (
        <button className="choice" onClick={() => transfers.setState({ destination: s.lastUpload })}>
          <span className="muted">上次位置</span>
          <span className="ellipsis">{folderLabel(folders, s.lastUpload)}</span>
        </button>
      )}
      <div className="rule" />
      <button className="choice" onClick={() => choose(false)}>
        <FileUp size={18} />
        上传文件…
      </button>
      <button className="choice" onClick={() => choose(true)}>
        <FolderUp size={18} />
        上传文件夹…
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
        上传任务 {tasks.length + pending || ''}
      </button>
    </div>
  )
}
function TaskRow({ t }: { t: Task }) {
  const s = useLib()
  const asset = s.items.find((a) => a.id === t.asset)
  const live = ['waiting', 'uploading', 'checking'].includes(t.phase)
  return (
    <div className="task">
      {t.preview ? <img src={t.preview} alt="" /> : <File size={24} />}
      <div className="grow">
        <div className="ellipsis">{t.target || t.file.name}</div>
        <small className="muted">
          {
            {
              waiting: '等待上传',
              checking: '计算校验值 ' + t.percent + '%',
              failed: t.message,
              skipped: '已跳过',
              conflict: '需要确认',
              uploading: t.percent + '%  ' + (t.speed ? human(t.speed) + '/s' : ''),
              done: t.transport ? '已完成 · ' + t.transport : '已完成',
              finishing: '正在校验文件',
              paused: '已暂停',
            }[t.phase]
          }
        </small>
        {t.phase === 'done' && t.asset && (
          <small className="muted">
            原件已校验
            {asset?.state === 'queued'
              ? ' · 预览处理中'
              : asset?.state === 'failed'
                ? ' · 预览失败，可在详情重试'
                : asset?.state === 'ready'
                  ? ' · 预览就绪'
                  : ''}
          </small>
        )}
        {t.phase === 'uploading' && <progress max={100} value={t.percent} />}
      </div>
      {live && (
        <Icon title="暂停" onClick={() => pause(t)}>
          <CirclePause size={20} />
        </Icon>
      )}
      {t.phase === 'paused' && (
        <Icon title="继续" onClick={() => resume(t)}>
          <CirclePlay size={20} />
        </Icon>
      )}
      {t.phase === 'failed' && (
        <button className="blue" onClick={() => (t.revise ? revise(t) : resume(t))}>
          <RotateCw size={16} />
          {t.revise ? '重新整理' : '重试'}
        </button>
      )}
      {t.phase === 'conflict' && (
        <button className="blue" onClick={() => transfers.setState({ showConflicts: true })}>
          处理
        </button>
      )}
      {t.phase === 'done' ? (
        <CheckCircle2 size={19} className="muted" />
      ) : (
        t.phase !== 'finishing' && (
          <Icon title="取消上传" onClick={() => clear(t)}>
            <X size={15} />
          </Icon>
        )
      )}
    </div>
  )
}
export function Progress({ folders }: { folders: F[] }) {
  const tasks = transfers((s) => s.tasks)
  const pending = drafts((s) => s.rows).filter((d) => !d.submitted)
  const done = tasks.filter((t) => ['done', 'skipped'].includes(t.phase))
  const current = tasks.find((t) => !done.includes(t)) || tasks.at(-1)
  return (
    <div className="surface floating progress-panel" data-pop>
      <header className="row">
        <h3>上传任务</h3>
        <span className="muted">
          {done.length} / {tasks.length}
        </span>
        <span className="grow" />
        <Icon title="收起" onClick={() => transfers.setState({ open: false })}>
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
          继续整理 · {pending.filter((d) => d.input.batchKey === k).length} 项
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
          {pending.length ? '待整理草稿尚未提交' : '没有上传任务'}
        </div>
      )}
      <div className="task-list">
        {[...new Set(tasks.map((t) => t.batch))].map((k) => {
          const rows = tasks.filter((t) => t.batch === k)
          const n = (phase: Task['phase']) => rows.filter((t) => t.phase === phase).length
          return (
            <details key={k} open>
              <summary>
                {uploadPath(folders, rows[0])} · 共 {rows.length} 项<br />
                <small className="muted">
                  完成 {n('done')}　失败 {n('failed')}　冲突 {n('conflict')}　跳过 {n('skipped')}
                </small>
              </summary>
              {rows.map((t) => (
                <TaskRow t={t} key={t.key} />
              ))}
            </details>
          )
        })}
      </div>
      {done.length > 0 && (
        <button className="subtle" onClick={() => done.forEach(clear)}>
          清除已完成任务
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
    <Modal title="处理上传冲突" close={close} className="conflicts">
      <h1>有 {tasks.length} 个文件需要确认</h1>
      <div className="row muted">
        <Folder size={18} />
        {new Set(tasks.map((v) => uploadPath(folders, v))).size > 1
          ? '多个文件夹'
          : uploadPath(folders, tasks[0])}
      </div>
      <div className="task-list">
        {tasks.map((t) => {
          const same = t.conflict === 'same',
            v = values[t.key] || (same ? 'skip' : 'keep')
          return (
            <div key={t.key} className="task">
              {t.preview ? <img src={t.preview} alt="" /> : <File size={27} />}
              <div className="grow">
                <h3 className="ellipsis">{t.file.name}</h3>
                <p className="muted">{same ? '文件内容相同' : '同名，内容不同'}</p>
                <p className="muted ellipsis">
                  {same
                    ? '已有位置：' + t.path + ' / ' + t.existingName
                    : v === 'keep'
                      ? '将保存为 ' + t.next
                      : '不上传此文件'}
                </p>
              </div>
              <Choice
                label="解决冲突"
                value={v}
                options={{ keep: same ? '复用原件' : '保留两份', skip: '跳过' }}
                set={(choice) => {
                  const next = { ...values }
                  for (const x of tasks)
                    if (t === x || (all && x.conflict === t.conflict)) next[x.key] = choice
                  set(next)
                }}
              />
            </div>
          )
        })}
      </div>
      <footer className="dialog-actions">
        <label className="row">
          <input type="checkbox" checked={all} onChange={(e) => apply(e.target.checked)} />
          应用到同类冲突
        </label>
        <span className="grow" />
        <button className="pill" onClick={close}>
          稍后处理
        </button>
        <button className="pill primary" onClick={() => resolveConflicts(values)}>
          确认
        </button>
      </footer>
    </Modal>
  )
}
