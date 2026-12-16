import { tr, quantity } from './i18n/locale'
import { useState } from 'react'
import {
  ChevronRight,
  ChevronDown,
  Plus,
  Users,
  Layers,
  Folder,
  Link,
  Lock,
  Download,
  Pencil,
  Trash2,
  ArrowUp,
  ArrowDown,
  Minus,
  Check,
  Search,
} from 'lucide-react'
import * as Context from '@radix-ui/react-context-menu'
import { useLib } from './Workspace'
import {
  clean,
  api,
  post,
  refresh,
  notify,
  run,
  url,
  save,
  recall,
  type Picked,
  type Asset,
  currentSession,
  type Collection,
} from './model'
import { Icon, Avatar, Modal, Prompt } from './ui'
import { Segment } from './Choices'
import { share } from './links'
import { batches, submitRows } from './selection'

export async function changeItems(
  c: Collection,
  action: 'add' | 'remove' | 'move',
  rows: Picked[],
  before = '',
  remaining?: (rows: Picked[], done: number) => void,
) {
  let completed = 0
  let revision = c.revision,
    total = 0
  try {
    const epoch = currentSession()
    for (const part of batches(rows)) {
      if (epoch !== currentSession()) throw new DOMException(tr('请求已取消'), 'AbortError')
      const result = await submitRows<{ revision: number; count: number }>(
        '/collections/' + c.id + '/items',
        part,
        {
          revision,
          action,
          before,
        },
      )
      completed += part.length
      revision = result.revision
      total += result.count
    }
    notify(
      action === 'move'
        ? tr('选集顺序已更新')
        : action === 'add'
          ? tr('已加入') + ' ' + quantity(total, '项') + (total < rows.length ? tr('，已跳过重复项') : '')
          : tr('已移出') + ' ' + total + ' ' + tr('个引用，原素材保留'),
    )
  } catch (e) {
    if (completed) {
      remaining?.(rows, completed)
      throw Error(
        tr('已处理') + ' ' + completed + ' ' + tr('项，剩余') + ' ' + (rows.length - completed) + ' ' + tr('项。') + (e as Error).message,
      )
    }
    throw e
  } finally {
    refresh()
  }
}
async function update(c: Collection, patch: Partial<Collection>) {
  try {
    return await api<Collection>('/collections/' + c.id, 'PATCH', { revision: c.revision, ...patch })
  } finally {
    refresh()
  }
}
export function CollectionNav() {
  const s = useLib()
  const storageKey = 'collection-section-' + s.user.id
  const [collapsed, fold] = useState(() => recall<string[]>(storageKey, []))
  const open = (k: string) => !collapsed.includes(k)
  const toggle = (k: string) => {
    const next = open(k) ? [...collapsed, k] : collapsed.filter((x) => x !== k)
    save(storageKey, next)
    fold(next)
  }
  return (
    <section className="collection-nav">
      <div className="nav-heading">
        <button className="grow" aria-expanded={open('all')} onClick={() => toggle('all')}>
          {tr('选集')}{!open('all') && <ChevronRight size={15} />}
        </button>
        <Icon title={tr('新建选集')} onClick={() => s.ask({ type: 'collection' })}>
          <Plus size={18} />
        </Icon>
      </div>
      {open('all') &&
        [false, true].map((team) => {
          const list = (s.tree.collections || []).filter((c) => c.team === team)
          const title = team ? tr('团队选集') : tr('我的选集')
          return (
            <section key={title}>
              <button
                className="nav-row"
                aria-expanded={open(title)}
                onClick={() => (list.length ? toggle(title) : s.ask({ type: 'collection', team }))}
              >
                {list.length ? open(title) ? <ChevronDown size={16} /> : <ChevronRight size={16} /> : <i />}
                <Folder size={18} />
                {title}
              </button>
              {open(title) &&
                list.map((c) => (
                  <Context.Root key={c.id}>
                    <Context.Trigger asChild>
                      <button
                        data-move-target={c.edit ? 'collection:' + c.id : undefined}
                        className={
                          'nav-row collection-node ' +
                          (s.collection?.id === c.id && !s.filter.global ? 'current ' : '') +
                          (s.drop === 'collection:' + c.id ? 'over' : '')
                        }
                        onClick={() => s.goto({ ...clean, collection: c.id })}
                      >
                        {team ? <Users size={18} /> : <Layers size={18} />}
                        <span className="ellipsis">{c.name}</span>
                      </button>
                    </Context.Trigger>
                    <Context.Portal>
                      <Context.Content className="menu surface" collisionPadding={8}>
                        <Context.Item className="choice" onSelect={() => run(share('collection', c.id))}>
                          {tr('复制站内链接')}
                        </Context.Item>
                        <Context.Item
                          className="choice"
                          onSelect={() => s.ask({ type: 'download', target: { collection: c.id } })}
                        >
                          {tr('下载全部')}
                        </Context.Item>
                        {c.edit && (
                          <Context.Item
                            className="choice"
                            onSelect={() => s.ask({ type: 'collection', collection: c })}
                          >
                            {tr('编辑选集')}
                          </Context.Item>
                        )}
                        {c.manage && (
                          <Context.Item
                            className="choice red"
                            onSelect={() => s.ask({ type: 'deleteCollection', collection: c })}
                          >
                            {tr('删除选集')}
                          </Context.Item>
                        )}
                      </Context.Content>
                    </Context.Portal>
                  </Context.Root>
                ))}
            </section>
          )
        })}
    </section>
  )
}
export function CollectionDetails({ collection: c }: { collection: Collection }) {
  const s = useLib()
  const edit = () => s.ask({ type: 'collection', collection: c })
  const people = s.tree.people.filter((p) => p.id === c.owner || c.members.includes(p.id))
  return (
    <section className="collection-info">
      {c.covers.length ? (
        <div className="stack">
          {[...c.covers].reverse().map((k) => (
            <div key={k}>
              <img alt="" src={url(k, 'thumb')} />
            </div>
          ))}
        </div>
      ) : (
        <div className="empty-set">
          <Layers size={67} />
        </div>
      )}
      <div className="row">
        <h1 className="grow">{c.name}</h1>
        {c.edit && (
          <Icon title={tr('编辑选集')} onClick={edit}>
            <Pencil size={17} />
          </Icon>
        )}
      </div>
      <p className="muted">
        {c.team ? tr('团队选集') : tr('我的选集')}　›　{quantity(c.total, '项')}
      </p>
      <p className="description">{c.description}</p>
      {c.team && (
        <section>
          <div className="row">
            <h3>{tr('协作成员')}</h3>
            <div
              className="member-faces grow"
              role="group"
              aria-label={tr('协作成员，共') + ' ' + people.length + ' ' + tr('人')}
            >
              {people.map((p) => (
                <span key={p.id} data-tip={p.name}>
                  <Avatar person={p} size={39} />
                </span>
              ))}
            </div>
            {c.manage && (
              <Icon title={tr('管理协作成员')} onClick={edit}>
                <Plus size={20} />
              </Icon>
            )}
          </div>
          <div className="row">
            <h3 className="grow">{tr('成员权限')}</h3>
            {c.manage ? (
              <Segment
                label={tr('成员权限')}
                value={c.editable ? 'edit' : 'read'}
                options={{ read: tr('仅查看'), edit: tr('共同编辑') }}
                set={(key) => run(update(c, { editable: key === 'edit' }))}
              />
            ) : (
              <span>{c.editable ? tr('共同编辑') : tr('仅查看')}</span>
            )}
          </div>
        </section>
      )}
      <button className="pill primary" onClick={() => run(share('collection', c.id))}>
        <Link size={19} />
        {tr('复制链接')}
      </button>
      <small className="muted">
        <Lock size={15} />
        {c.team ? tr('仅选集成员与管理员可访问') : tr('仅自己可访问')}
      </small>
      <button
        className="pill"
        disabled={!c.total}
        onClick={() => s.ask({ type: 'download', target: { collection: c.id } })}
      >
        <Download size={19} />
        {tr('下载全部')}
      </button>
      {c.cover && c.edit && (
        <button className="blue" onClick={() => run(update(c, { cover: '' }))}>
          {tr('恢复自动封面')}
        </button>
      )}
      {c.manage && (
        <button className="muted" onClick={() => s.ask({ type: 'deleteCollection', collection: c })}>
          <Trash2 size={16} />
          {tr('删除选集')}
        </button>
      )}
    </section>
  )
}
export function CollectionMenu({ rows, file }: { rows: Picked[]; file: Asset }) {
  const s = useLib()
  const c = s.filter.global ? undefined : s.collection
  const i = s.assets.index(file.id)
  const one = rows.length === 1
  return (
    <>
      <Context.Item className="choice" onSelect={() => s.ask({ type: 'addCollection', items: rows })}>
        <Layers size={17} />
        {tr('加入选集')}
      </Context.Item>
      {one && (
        <Context.Item className="choice" onSelect={() => run(share('asset', file.id))}>
          <Link size={17} />
          {tr('复制站内链接')}
        </Context.Item>
      )}
      {c?.edit && (
        <>
          {one && file.variants.includes('thumb') && file.status !== 'blocked' && (
            <Context.Item
              className="choice"
              onSelect={() => run(update(c, { cover: file.id }).then(() => notify(tr('选集封面已更新'))))}
            >
              {tr('设为选集封面')}
            </Context.Item>
          )}
          {!s.filtered && !s.filter.sort && one && (
            <>
              <Context.Item
                className="choice"
                disabled={i < 1 || !s.assets.at(i - 1)}
                onSelect={() => run(changeItems(c, 'move', rows, s.assets.at(i - 1)!.id))}
              >
                <ArrowUp size={17} />
                {tr('上移')}
              </Context.Item>
              <Context.Item
                className="choice"
                disabled={i >= s.total - 1 || (!s.assets.at(i + 2) && i + 2 < s.total)}
                onSelect={() => run(changeItems(c, 'move', rows, s.assets.at(i + 2)?.id))}
              >
                <ArrowDown size={17} />
                {tr('下移')}
              </Context.Item>
            </>
          )}
          <Context.Item
            className="choice"
            onSelect={() =>
              run(changeItems(c, 'remove', rows, '', s.retainUnfinished).then(() => s.setIDs([])))
            }
          >
            <Minus size={17} />
            {tr('移出选集')}
          </Context.Item>
        </>
      )}
    </>
  )
}
export function CollectionForm({
  collection: c,
  team: asTeam,
  items,
}: {
  collection?: Collection
  team?: boolean
  items?: Picked[]
}) {
  const s = useLib()
  const [name, write] = useState(c?.name || '')
  const [description, set] = useState(c?.description || '')
  const [team, shareTeam] = useState(c?.team || !!asTeam)
  const [editable, edit] = useState(!!c?.editable)
  const [members, choose] = useState(c?.members || [])
  const [q, find] = useState('')
  const [error, report] = useState('')
  const [busy, working] = useState(false)
  const manage = !c || c.manage
  const eligible = s.tree.people.filter(
    (p) => p.id !== (c?.owner || s.user.id) && (!p.disabled || members.includes(p.id)),
  )
  const matches = eligible.filter((p) => p.name.toLocaleLowerCase().includes(q.trim().toLocaleLowerCase()))
  const close = () => s.ask(null)
  const [created, remember] = useState<Collection>()
  async function submit() {
    if (busy) return
    working(true)
    try {
      const attrs = {
        name: name.trim(),
        description,
        team,
        editable: team && editable,
        members: team ? members : [],
      }
      const result = c
        ? await update(c, manage ? attrs : { description })
        : created
          ? await api<Collection>('/collections/' + created.id)
          : await post<Collection>('/collections', attrs)
      if (items) {
        if (!c) remember(result)
        await changeItems(result, 'add', items, '', s.retainUnfinished)
        s.guide.used('multi')
      }
      close()
      refresh()
      if (!c && !items) s.goto({ ...clean, collection: result.id })
    } catch (e) {
      report((e as Error).message)
    } finally {
      working(false)
    }
  }
  return (
    <Prompt
      title={created ? tr('继续加入选集') : c ? tr('编辑选集') : tr('新建选集')}
      close={close}
      submit={submit}
      action={created ? tr('重试剩余项') : tr('保存')}
      scrollBody
    >
      {created && (
        <p className="muted">
          {tr('已创建「')}{created.name}{tr('」，剩余')} {items?.length} {tr('项待加入。')}
        </p>
      )}
      {!c && !created && (
        <Segment
          label={tr('选集归属')}
          value={team ? 'team' : 'mine'}
          options={{ mine: tr('我的选集'), team: tr('团队选集') }}
          set={(k) => shareTeam(k === 'team')}
        />
      )}
      <input
        autoFocus
        data-initial-focus
        disabled={!manage || !!created}
        className="field"
        placeholder={tr('选集名称')}
        aria-label={tr('选集名称')}
        required
        maxLength={80}
        value={name}
        onChange={(e) => write(e.target.value)}
      />
      <textarea
        className="field"
        rows={3}
        placeholder={tr('添加说明')}
        aria-label={tr('选集说明')}
        value={description}
        onChange={(e) => set(e.target.value)}
      />
      {team && manage && (
        <>
          <Segment
            label={tr('成员权限')}
            value={editable ? 'edit' : 'read'}
            options={{ read: tr('仅查看'), edit: tr('共同编辑') }}
            set={(v) => edit(v === 'edit')}
          />
          <section className="member-picker" aria-label={tr('协作成员')}>
            <label className="inner-search">
              <Search size={16} />
              <input
                aria-label={tr('查找协作成员')}
                placeholder={tr('查找协作成员')}
                autoComplete="off"
                value={q}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.preventDefault()
                }}
                onChange={(e) => find(e.target.value)}
              />
              {members.length > 0 && <small className="muted">{tr('已选')} {quantity(members.length, '人')}</small>}
            </label>
            <div
              className="collaborators"
              style={{ '--people-count': Math.min(6, Math.max(2, eligible.length)) } as React.CSSProperties}
            >
              {matches.map((p) => {
                const label = p.name + (p.disabled ? tr('（停用）') : '')
                const selected = members.includes(p.id)
                return (
                  <button
                    type="button"
                    className="choice"
                    key={p.id}
                    aria-label={label}
                    aria-pressed={selected}
                    onClick={() =>
                      choose(selected ? members.filter((id) => id !== p.id) : [...members, p.id])
                    }
                  >
                    <Avatar person={p} />
                    <span className="ellipsis">{label}</span>
                    <Check className="member-check" size={17} aria-hidden />
                  </button>
                )
              })}
              {!matches.length && (
                <p role="status" className="list-empty muted">
                  {eligible.length ? tr('没有找到匹配的成员') : tr('暂无其他可选成员')}
                </p>
              )}
            </div>
          </section>
        </>
      )}
      {error && (
        <p className="red" role="alert">
          {error}
        </p>
      )}
    </Prompt>
  )
}
export function AddCollection({ items }: { items: Picked[] }) {
  const s = useLib()
  const [busy, working] = useState(false)
  const close = () => s.ask(null)
  const editable = (s.tree.collections || []).filter((c) => c.edit)
  return (
    <Modal className="prompt" close={close} title={tr('加入选集')}>
      <h2>{tr('加入选集 ·')} {quantity(items.length, '项')}</h2>
      <div className="collaborators collection-options">
        {!editable.length && <p className="list-empty muted">{tr('暂无可加入的选集')}</p>}
        {editable.map((c) => (
          <button
            key={c.id}
            className="choice"
            disabled={busy}
            onClick={() => {
              working(true)
              run(
                changeItems(c, 'add', items, '', s.retainUnfinished)
                  .then(() => {
                    s.guide.used('multi')
                    close()
                  })
                  .finally(() => working(false)),
              )
            }}
          >
            {c.team ? <Users size={18} /> : <Layers size={18} />}
            <span className="ellipsis" data-full={c.name}>
              {c.name}
            </span>
            <span className="muted">{quantity(c.total, '项')}</span>
          </button>
        ))}
      </div>
      <footer className="dialog-actions">
        <button className="blue" onClick={() => s.ask({ type: 'collection', items })}>
          <Plus size={16} />
          {tr('新建选集')}
        </button>
        <span className="grow" />
        <button className="pill" onClick={close}>
          {tr('取消')}
        </button>
      </footer>
    </Modal>
  )
}
export function DeleteCollection({ collection: c }: { collection: Collection }) {
  const s = useLib()
  return (
    <Prompt
      title={tr('删除选集「') + c.name + tr('」？')}
      detail={tr('只会移除选集与其中的引用。原素材和所在文件夹均保留。')}
      action={tr('删除选集')}
      danger
      close={() => s.ask(null)}
      submit={() =>
        run(
          api('/collections/' + c.id, 'DELETE', { revision: c.revision }).then(() => {
            s.ask(null)
            if (s.collection?.id === c.id) s.folderGo('')
            refresh()
          }),
        )
      }
    />
  )
}
