import { tr, quantity } from './i18n/locale'
import { useState } from 'react'
import * as Context from '@radix-ui/react-context-menu'
import {
  CloudUpload,
  Folder,
  FolderOpen,
  FolderPlus,
  Info,
  Pencil,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react'
import { api, folderLabel, notify, refresh, run, url, type Folder as Directory } from './model'
import { useLib } from './Workspace'
import { startMove } from './drag'
import { share } from './links'
import { RulesPanel } from './Rules'
import { ScopeSwitch } from './Search'
import { Segment } from './Choices'
import { transfers } from './transfer'

export function FolderSymbol({ folder: f, classic = false }: { folder: Directory; classic?: boolean }) {
  const [broken, hide] = useState<string[]>([])
  const photos = classic ? [] : f.covers.filter((id) => !broken.includes(id))
  const docs = !classic && !photos.length && !!f.documents
  return (
    <span className={'folder-symbol ' + (photos.length || docs ? 'filled' : 'plain')} aria-hidden>
      <svg className="folder-back" viewBox="0 0 160 130" preserveAspectRatio="none">
        <path
          fill="currentColor"
          d="M2 18 Q2 2 18 2 H47 Q55 2 61 9 L65 12 Q69 16 78 16 H142 Q158 16 158 32 V112 Q158 127 143 127 H17 Q2 127 2 112Z"
        />
      </svg>
      <i className="sheets" />
      {docs && <i className="document-sheet" />}
      {photos
        .slice(0, 3)
        .reverse()
        .map((k) => (
          <img
            key={k}
            loading="lazy"
            draggable={false}
            alt=""
            src={url(k, 'thumb')}
            onError={() => hide((prev) => [...prev, k])}
          />
        ))}
      <i className="folder-front" />
    </span>
  )
}
export function FolderMenu({ folder: f }: { folder: Directory }) {
  const s = useLib()
  return (
    <Context.Content className="menu surface" collisionPadding={10}>
      <Context.Item className="choice" onSelect={() => s.folderGo(f.id)}>
        <FolderOpen size={17} />
        {tr('打开')}
      </Context.Item>
      <Context.Item
        className="choice"
        onSelect={() => {
          s.selectFolder(f.id)
          s.showRight(true)
        }}
      >
        <Info size={17} />
        {tr('文件夹信息')}
      </Context.Item>
      <Context.Item className="choice" onSelect={() => s.selectFolder(f.id, true)}>
        <SlidersHorizontal size={17} />
        {tr('上传规则')}
      </Context.Item>
      <Context.Item className="choice" onSelect={() => s.ask({ type: 'create', parent: f.id })}>
        <FolderPlus size={17} />
        {tr('新建子文件夹')}
      </Context.Item>
      <Context.Item
        className="choice"
        onSelect={() => {
          transfers.setState({ destination: f.id })
          s.setPopup('upload')
        }}
      >
        <CloudUpload size={17} />
        {tr('上传到此处')}
      </Context.Item>
      <Context.Item className="choice" onSelect={() => run(share('folder', f.id))}>
        {tr('复制站内链接')}
      </Context.Item>
      <Context.Item className="choice" onSelect={() => s.ask({ type: 'download', target: { folder: f.id } })}>
        {tr('下载整个文件夹')}
      </Context.Item>
      <Context.Item
        className="choice"
        onSelect={() => s.ask({ type: 'download', target: { folder: f.id, release: true } })}
      >
        {tr('作品交付')}
      </Context.Item>
      <Context.Item className="choice" onSelect={() => s.ask({ type: 'renameFolder', folder: f })}>
        <Pencil size={17} />
        {tr('重命名')}
      </Context.Item>
      <Context.Item className="choice" onSelect={() => s.ask({ type: 'moveFolder', folder: f })}>
        <Folder size={17} />
        {tr('移动到…')}
      </Context.Item>
      {s.admin && (
        <Context.Item className="choice red" onSelect={() => s.ask({ type: 'deleteFolder', folder: f })}>
          <Trash2 size={17} />
          {tr('移到回收站')}
        </Context.Item>
      )}
    </Context.Content>
  )
}
export function FolderTile({
  folder: f,
  arrow,
}: {
  folder: Directory
  arrow: (e: React.KeyboardEvent) => void
}) {
  const s = useLib()
  const [external, outside] = useState(false)
  const selected = s.focusFolder === f.id
  return (
    <Context.Root>
      <Context.Trigger asChild>
        <div
          role="button"
          tabIndex={0}
          data-dir={f.id}
          data-move-target={f.id}
          aria-label={f.name}
          aria-pressed={selected}
          className={
            'file folder-tile ' +
            (s.prefs.list ? 'list-file' : 'folder-grid') +
            (selected ? ' selected' : '') +
            (s.drop === f.id ? ' over' : '')
          }
          onPointerDown={(e) => {
            outside(false)
            startMove(e, s, { folder: f })
          }}
          onClick={() => (s.mobile ? s.folderGo(f.id) : s.selectFolder(f.id))}
          onContextMenu={() => s.selectFolder(f.id)}
          onDoubleClick={() => s.folderGo(f.id)}
          onKeyDown={(e) => {
            if (e.key === ' ') {
              e.preventDefault()
              e.stopPropagation()
              s.selectFolder(f.id)
              s.showRight(true)
            } else if (
              (e.key === 'Enter' && !/Mac/.test(navigator.platform)) ||
              (e.metaKey && e.key === 'ArrowDown')
            ) {
              e.preventDefault()
              e.stopPropagation()
              s.folderGo(f.id)
            } else arrow(e)
          }}
          onDragOver={(e) => {
            if (s.external(e.dataTransfer)) {
              e.preventDefault()
              e.stopPropagation()
              e.dataTransfer.dropEffect = 'copy'
              outside(true)
              s.setDrop(f.id)
            }
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node)) s.setDrop(null)
          }}
          onDrop={(e) => {
            e.preventDefault()
            e.stopPropagation()
            run(s.release(e.dataTransfer, f.id))
          }}
        >
          {s.prefs.list ? (
            <Folder className="blue" size={28} />
          ) : (
            <FolderSymbol folder={f} classic={s.prefs.classic} />
          )}
          <span className="ellipsis" data-full={folderLabel(s.tree.folders, f.id)}>
            {f.name}
          </span>
          <small className="muted">{quantity(f.total, '项')}</small>
          {s.drop === f.id && (
            <span className="droplabel">
              {external ? tr('上传到') : tr('移动到')}{tr('「')}{f.name}{tr('」')}
            </span>
          )}
        </div>
      </Context.Trigger>
      <Context.Portal>
        <FolderMenu folder={f} />
      </Context.Portal>
    </Context.Root>
  )
}
export function saveFolder(f: Directory, patch: Partial<Directory>) {
  return api('/folders/' + f.id, 'PATCH', { ...patch, revision: f.revision }).then(() => {
    refresh()
    notify(tr('已保存文件夹信息'))
  })
}
function SearchRange() {
  return (
    <>
      <h3>{tr('搜索范围')}</h3>
      <ScopeSwitch />
    </>
  )
}
export function FolderDetails({ folder: f }: { folder: Directory }) {
  const s = useLib()
  const [editing, edit] = useState(false)
  const [text, write] = useState(f.description)
  const [inbox, mark] = useState(f.inbox)
  const [revision, setRev] = useState(f.revision)
  const other = f.total - f.documents - f.images - f.videos - f.audio
  const path = folderLabel(s.tree.folders, f.id)
  return (
    <section className={'folder-info ' + (s.rules ? 'editing-rules' : '')}>
      {s.rules ? (
        <h1 className="row">
          <Folder className="blue" size={32} />
          {f.name}
        </h1>
      ) : (
        <>
          <FolderSymbol folder={f} classic={s.prefs.classic} />
          <h1>{f.name}</h1>
        </>
      )}
      <p className="muted" data-full={path}>
        {path}
      </p>
      <Segment
        label={tr('文件夹检查器')}
        options={{ info: tr('文件夹信息'), rules: tr('上传规则') }}
        value={s.rules ? 'rules' : 'info'}
        set={(v) => s.showRules(v === 'rules')}
      />
      {s.rules && <RulesPanel folder={f} />}
      {!s.rules && (
        <>
          <dl>
            <dt>{tr('子文件夹')}</dt>
            <dd>{f.children} {tr('个')}</dd>
            <dt>{tr('本层素材')}</dt>
            <dd>{f.count} {tr('份')}</dd>
            <dt>{tr('素材总数')}</dt>
            <dd>{f.total} {tr('份')}</dd>
          </dl>
          <dl>
            {Object.entries({
              视频: f.videos,
              图片: f.images,
              文档: f.documents,
              音频: f.audio,
              其他: other,
            }).map(([k, n]) =>
              n > 0 ? (
                <div key={k}>
                  <dt>{tr(k)}</dt>
                  <dd>{n} {tr('份')}</dd>
                </div>
              ) : null,
            )}
          </dl>
          <small className="muted">{tr('含所有子文件夹')}</small>
          {s.filtered && s.local && <SearchRange />}
          {editing ? (
            <div className="folder-editor">
              <textarea
                className="field"
                aria-label={tr('文件夹说明')}
                autoFocus
                maxLength={1200}
                value={text}
                onChange={(e) => write(e.target.value)}
              />
              {s.admin && (
                <label className="row">
                  <input type="checkbox" checked={inbox} onChange={(e) => mark(e.target.checked)} />
                  {tr('纳入待整理')}
                </label>
              )}
              {revision !== f.revision && (
                <div className="folder-conflict" role="status">
                  <strong>{tr('文件夹信息已更新')}</strong>
                  <p>{tr('当前说明')}　{f.description || tr('无')}</p>
                  {s.admin && <p>{tr('纳入待整理')}　{f.inbox ? tr('是') : tr('否')}</p>}
                  <button className="blue" onClick={() => setRev(f.revision)}>
                    {tr('保留我的修改')}
                  </button>
                  <button
                    className="blue"
                    onClick={() => {
                      write(f.description)
                      mark(f.inbox)
                      setRev(f.revision)
                    }}
                  >
                    {tr('采用当前内容')}
                  </button>
                </div>
              )}
              <div className="folder-editor-actions">
                <button className="pill" onClick={() => edit(false)}>
                  {tr('取消')}
                </button>
                <button
                  className="pill primary"
                  disabled={revision !== f.revision}
                  onClick={() =>
                    run(
                      saveFolder(
                        { ...f, revision },
                        { description: text, ...(s.admin && inbox !== f.inbox ? { inbox } : {}) },
                      ).then(() => edit(false)),
                    )
                  }
                >
                  {tr('保存')}
                </button>
              </div>
            </div>
          ) : (
            <>
              {f.description && <p className="description">{f.description}</p>}
              <button
                className="blue"
                onClick={() => {
                  write(f.description)
                  mark(f.inbox)
                  setRev(f.revision)
                  edit(true)
                }}
              >
                {f.description ? tr('编辑说明') : tr('添加说明')}
              </button>
            </>
          )}
          <button className="pill" onClick={() => s.ask({ type: 'create', parent: f.id })}>
            <FolderPlus size={19} />
            {tr('新建子文件夹')}
          </button>
          <button className="pill" onClick={() => s.pick(false, f.id)}>
            <CloudUpload size={19} />
            {tr('上传到此处')}
          </button>
          <div className="row folder-links">
            <button className="blue" onClick={() => run(share('folder', f.id))}>
              {tr('复制链接')}
            </button>
            <button
              className="blue"
              disabled={!f.total}
              onClick={() => s.ask({ type: 'download', target: { folder: f.id } })}
            >
              {tr('下载全部')}
            </button>
            <button
              className="blue"
              onClick={() => s.ask({ type: 'download', target: { folder: f.id, release: true } })}
            >
              {tr('作品交付')}
            </button>
          </div>
          {f.cover && (
            <button className="blue" onClick={() => run(saveFolder(f, { cover: '' }))}>
              {tr('恢复自动封面')}
            </button>
          )}
        </>
      )}
    </section>
  )
}
