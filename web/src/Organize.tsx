import { tr, quantity } from './i18n/locale'
import { useState } from 'react'
import { GroupDialog, GroupTags, TagPicker } from './Tags'
import { Choice } from './Choices'
import { MetadataEditor } from './Metadata'
import { ArchiveRestore, Check, RotateCcw, Trash2 } from 'lucide-react'
import { api, day, human, notify, post, refresh, run, type Trashed } from './model'
import { Prompt, FileThumb } from './ui'
import { useLib, type Ask } from './Workspace'
import { FolderSelect } from './Navigation'
import { transfers } from './transfer'

const colors = ['#4393f4', '#efac42', '#58b886', '#d47b70', '#9a86c0', '#888f9d', '#c8829a', '#679dbe']
export function LibraryDialogs() {
  const s = useLib()
  return s.dialog ? <Form d={s.dialog} key={s.dialog.type} /> : null
}
function Form({ d }: { d: Ask }) {
  const s = useLib()
  const name =
    'items' in d ? d.items?.[0]?.name : 'folder' in d ? d.folder?.name : 'tag' in d ? d.tag?.name : ''
  const [text, write] = useState(
    d.type === 'block'
      ? d.items[0].reason
      : d.type === 'rename' || d.type === 'renameFolder' || d.type === 'editTag'
        ? name || ''
        : '',
  )
  const [group, groupBy] = useState('tag' in d ? d.tag?.group || '' : '')
  const [position, order] = useState('tag' in d ? d.tag?.position || 0 : 0)
  const [color, pick] = useState(
    'tag' in d && d.tag ? d.tag.color : colors[s.tree.tags.length % colors.length],
  )
  const [place, to] = useState(
    d.type === 'recover'
      ? '__original'
      : d.type === 'uploadTarget'
        ? (s.target ?? s.filter.folder)
        : d.type === 'moveFolder'
          ? d.folder?.parent || ''
          : d.type === 'create'
            ? d.parent || ''
            : d.type === 'move'
              ? d.items[0].folder
              : '',
  )
  const [busy, setBusy] = useState(false)
  const [createdTag, created] = useState<{ id: string }>()
  const [error, setError] = useState('')
  function done() {
    s.ask(null)
  }
  async function action() {
    if (busy) return
    setBusy(true)
    try {
      const value = text.trim()
      switch (d.type) {
        case 'uploadTarget':
          transfers.setState({ destination: place })
          s.setPopup('upload')
          break
        case 'create': {
          const out = await post<{ id: string }>('/folders', { name: value, parent: place })
          if (place) s.expand(place, true)
          s.folderGo(out.id)
          break
        }
        case 'renameFolder':
          await api('/folders/' + d.folder!.id, 'PATCH', { name: value, revision: d.folder!.revision })
          break
        case 'moveFolder':
          await s.moveFolder(d.folder!, place)
          break
        case 'deleteFolder':
          await post('/batch', { type: 'folder', ids: [d.folder!.id], action: 'trash' })
          if (s.fpath.some((f) => f.id === d.folder!.id)) s.folderGo(d.folder!.parent)
          notify(tr('文件夹已移到回收站'))
          break
        case 'delete':
          await s.batch(d.items, 'trash')
          s.setIDs([])
          notify(tr('已移到回收站'), () =>
            run(post('/trash', { action: 'restore', ids: d.items.map((x) => x.id) }).then(refresh)),
          )
          break
        case 'move':
          await s.moveFiles(d.items, place)
          break
        case 'rename':
          await s.batch(d.items, 'rename', value)
          break
        case 'newTag': {
          const tag =
            createdTag ??
            (await post<{ id: string }>('/tags', {
              name: value,
              color,
              ...(s.admin ? { group, position } : {}),
            }))
          created(tag)
          if (d.items?.length) await s.batch(d.items, 'tag', tag.id, true)
          break
        }
        case 'removeTag':
          await api('/tags/' + d.tag!.id, 'DELETE')
          s.goto({ ...s.filter, tags: s.filter.tags.filter((x) => x !== d.tag!.id) })
          break
        case 'editTag':
          await api('/tags/' + d.tag!.id, 'PATCH', {
            name: value,
            color,
            group,
            position,
            revision: d.tag!.revision,
          })
          break
        case 'block':
          await s.batch(d.items, 'status', 'blocked', false, value)
          break
        case 'unblock':
          await s.batch(d.items, 'status', d.value, true)
          break
        case 'purge':
        case 'recover':
          await post('/trash', {
            action: d.type === 'purge' ? 'purge' : 'restore',
            ids: d.trash.map((t) => t.id),
            confirm: true,
            parent: place === '__original' ? undefined : place,
          })
          notify(d.type === 'purge' ? tr('已彻底删除') : tr('已恢复'))
          s.selectTrash([])
          break
      }
      done()
      refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : tr('操作失败'))
      setBusy(false)
    }
  }
  const msg = error && (
    <small className="red" role="alert">
      {error}
    </small>
  )
  const controls = { close: done, submit: action }
  const input = (
    <input
      className="field"
      placeholder={tr('名称')}
      aria-label={tr('名称')}
      value={text}
      required
      autoFocus
      data-initial-focus
      maxLength={120}
      onChange={(e) => write(e.target.value)}
      onFocus={(e) =>
        e.currentTarget.setSelectionRange(
          0,
          d.type === 'rename' && text.includes('.') ? text.lastIndexOf('.') : text.length,
        )
      }
    />
  )
  switch (d.type) {
    case 'create':
    case 'renameFolder':
    case 'rename':
      return (
        <Prompt title={d.type === 'create' ? tr('新建文件夹') : tr('重命名')} {...controls}>
          {input}
          {d.type === 'create' && <FolderSelect root={tr('根目录')} value={place} set={to} />}
          {msg}
        </Prompt>
      )
    case 'move':
    case 'moveFolder':
    case 'uploadTarget':
      return (
        <Prompt title={d.type === 'uploadTarget' ? tr('选择上传位置') : tr('移动到')} {...controls}>
          <FolderSelect
            value={place}
            set={to}
            exclude={d.type === 'moveFolder' ? d.folder?.id : ''}
            omit={d.type === 'moveFolder' ? d.folder?.parent : undefined}
            root={d.type === 'moveFolder' ? tr('根目录') : tr('待整理')}
          />
          {msg}
        </Prompt>
      )
    case 'newTag':
    case 'editTag':
      return (
        <Prompt title={d.type === 'newTag' ? tr('新建标签') : tr('编辑标签')} {...controls}>
          {input}
          {s.admin && (
            <div className="row">
              <Choice
                label={tr('标签分组')}
                options={{ '': tr('未分组'), ...Object.fromEntries(s.tree.groups.map((g) => [g.id, g.name])) }}
                value={group}
                set={groupBy}
              />
              <label className="row grow">
                {tr('排序')}
                <input
                  type="number"
                  className="field grow"
                  value={position}
                  onChange={(e) => order(Number(e.target.value))}
                />
              </label>
            </div>
          )}
          <div className="row swatches">
            {colors.map((c) => (
              <button key={c} type="button" aria-label={c} onClick={() => pick(c)} style={{ background: c }}>
                {color === c && <Check size={17} />}
              </button>
            ))}
          </div>
          {msg}
        </Prompt>
      )
    case 'group':
      return <GroupDialog group={d.group} />
    case 'metadata':
      return <MetadataEditor key={d.file.id} initial={d.file} close={done} />
    case 'groupTags':
      return s.admin ? <GroupTags close={done} /> : null
    case 'changeTags':
      return <TagPicker items={d.items} close={done} />
    case 'removeTag':
      return (
        <Prompt
          {...controls}
          title={tr('删除标签「') + name + tr('」？')}
          detail={tr('此标签将从所有素材上移除。')}
          danger
          action={tr('删除')}
        >
          {msg}
        </Prompt>
      )
    case 'deleteFolder':
    case 'delete':
      return (
        <Prompt
          {...controls}
          title={tr('移到回收站？')}
          detail={
            d.type === 'deleteFolder'
              ? tr('「') + name + tr('」及其下级的') + ' ' + d.folder!.total + ' ' + tr('份素材会保留 30 天。')
              : tr('选中的') + ' ' + ('items' in d ? d.items.length : 0) + ' ' + tr('份素材将保留 30 天。')
          }
          danger
          action={tr('移到回收站')}
        >
          {msg}
        </Prompt>
      )
    case 'block':
      return (
        <Prompt
          {...controls}
          title={tr('禁止使用')}
          detail={tr('相同内容的所有记录都会受限，成员只能查看预览。')}
          danger
          action={tr('禁止使用')}
        >
          <textarea
            className="field"
            autoFocus
            data-initial-focus
            required
            maxLength={380}
            value={text}
            onChange={(e) => write(e.target.value)}
            placeholder={tr('说明原因')}
          />
          {msg}
        </Prompt>
      )
    case 'unblock':
      return (
        <Prompt
          {...controls}
          title={tr('解除禁止使用？')}
          detail={tr('将同时解除其他目录中相同文件的限制。只有选中项会更新使用状态。')}
          action={tr('解除限制')}
        >
          {msg}
        </Prompt>
      )
    case 'purge':
      return (
        <Prompt
          {...controls}
          title={tr('彻底删除') + ' ' + d.trash.length + ' ' + tr('项？')}
          detail={tr('此操作无法撤销。其他仍在使用相同文件的素材会保留。')}
          danger
          action={tr('彻底删除')}
        >
          {msg}
        </Prompt>
      )
    case 'recover':
      return (
        <Prompt
          {...controls}
          title={tr('恢复') + ' ' + quantity(d.trash.length, '项')}
          detail={tr('重名文件会自动改名，保留两份。')}
          action={tr('恢复')}
        >
          <FolderSelect title={tr('选择恢复位置')} original root={tr('根目录 / 待整理')} value={place} set={to} />
          {msg}
        </Prompt>
      )
  }
}
const days = (a: Trashed) => Math.max(0, Math.ceil(30 - (Date.now() - Date.parse(a.removed)) / 86400000))
export function Trash() {
  const s = useLib()
  const [anchor, remember] = useState(0)
  const rows = s.trashList.filter((t) => s.trashIDs.includes(t.id))
  if (s.bin.isError)
    return (
      <div className="center-state">
        <p>{tr('无法载入回收站')}</p>
        <button className="pill" onClick={() => s.bin.refetch()}>
          {tr('重试')}
        </button>
      </div>
    )
  if (s.bin.isLoading) return <div className="center-state">{tr('正在载入…')}</div>
  return (
    <div className="trash">
      <p className="row muted">
        <RotateCcw size={17} />
        {tr('移入回收站的项目保留 30 天。')}
      </p>
      <div className="trash-scroll">
        {!s.trashList.length ? (
          <div className="center-state">
            <Trash2 size={52} />
            {s.q ? tr('没有匹配的项目') : tr('回收站是空的')}
          </div>
        ) : (
          <>
            <div className="trash-row heading-row">
              <span>{tr('名称')}</span>
              <span>{tr('原位置')}</span>
              <span>{tr('删除人')}</span>
              <span>{tr('剩余时间')}</span>
            </div>
            {s.trashList.map((a, i) => (
              <button
                key={a.id}
                className={'trash-row ' + (s.trashIDs.includes(a.id) ? 'active' : '')}
                onClick={(e) => {
                  const id = a.id
                  if (e.shiftKey)
                    s.selectTrash(
                      s.trashList.slice(Math.min(anchor, i), Math.max(anchor, i) + 1).map((x) => x.id),
                    )
                  else if (e.metaKey || e.ctrlKey)
                    s.selectTrash(
                      s.trashIDs.includes(id) ? s.trashIDs.filter((x) => x !== id) : [...s.trashIDs, id],
                    )
                  else s.selectTrash([id])
                  if (!e.shiftKey) remember(i)
                  if (s.compact) s.showRight(true)
                }}
              >
                <span className="row">
                  <span className="mini">
                    <FileThumb file={a} />
                  </span>
                  <span className="ellipsis">{a.name}</span>
                </span>
                <span className="ellipsis" data-full={a.path}>
                  {a.path.split(' / ').at(-1)}
                </span>
                <span className="ellipsis">{s.tree.people.find((x) => x.id === a.owner)?.name}</span>
                <span className={days(a) <= 2 ? 'red' : ''}>{days(a)} {tr('天')}</span>
              </button>
            ))}
          </>
        )}
      </div>
      {rows.length > 0 && !s.right && (
        <footer className="dialog-actions">
          <button className="pill" onClick={() => s.ask({ type: 'recover', trash: rows })}>
            {tr('恢复')} {quantity(rows.length, '项')}
          </button>
          <button className="pill red" onClick={() => s.ask({ type: 'purge', trash: rows })}>
            {tr('彻底删除…')}
          </button>
        </footer>
      )}
    </div>
  )
}
export function TrashDetails() {
  const s = useLib()
  const items = s.trashList.filter((t) => s.trashIDs.includes(t.id))
  const [a] = items
  if (!a)
    return (
      <div className="center-state">
        <Trash2 size={46} />
        <span>{tr('选择要恢复的项目')}</span>
      </div>
    )
  return (
    <div className="item-info bin-details">
      {items.length === 1 ? (
        <>
          <div className="inspector-img">
            <FileThumb file={a} medium />
          </div>
          <h2>{a.name}</h2>
          <p className="muted">{a.kind === 'folder' ? tr('文件夹') : human(a.bytes)}</p>
          <dl>
            <dt>{tr('原位置')}</dt>
            <dd>{a.path}</dd>
            <dt>{tr('删除人')}</dt>
            <dd>{s.tree.people.find((x) => x.id === a.owner)?.name}</dd>
            <dt>{tr('删除日期')}</dt>
            <dd>{day(a.removed)}</dd>
            <dt>{tr('剩余时间')}</dt>
            <dd>{days(a)} {tr('天')}</dd>
          </dl>
        </>
      ) : (
        <h2>{tr('已选')} {quantity(items.length, '项')}</h2>
      )}
      <button className="pill primary" onClick={() => s.ask({ type: 'recover', trash: items })}>
        <ArchiveRestore size={18} />
        {tr('恢复到原位置')}
      </button>
      <button className="red" onClick={() => s.ask({ type: 'purge', trash: items })}>
        {tr('彻底删除…')}
      </button>
    </div>
  )
}
