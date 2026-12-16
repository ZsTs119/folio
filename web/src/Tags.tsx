import { tr, quantity } from './i18n/locale'
import { useState } from 'react'
import * as Context from '@radix-ui/react-context-menu'
import {
  Check,
  ChevronDown,
  ChevronRight,
  FolderPlus,
  Minus,
  Pencil,
  Plus,
  Search,
  Star,
  Trash2,
  X,
} from 'lucide-react'
import { api, notify, recall, refresh, run, save, type Picked, type Group, type Tag } from './model'
import { Choice } from './Choices'
import { Icon, Modal, Prompt } from './ui'
import { useLib } from './Workspace'
import { TagName } from './Navigation'

function matchTags(tags: Tag[], query: string) {
  const term = query.trim().toLowerCase()
  return term ? tags.filter((t) => t.name.toLowerCase().includes(term)) : tags
}
function EmptyTags({ query }: { query: string }) {
  return (
    <p role="status" className="list-empty muted">
      {query.trim() ? tr('没有找到匹配的标签') : tr('暂无标签')}
    </p>
  )
}
export function TagSidebar() {
  const s = useLib()
  const [q, find] = useState('')
  const matches = matchTags(s.tree.tags, q)
  const key = 'closed-tags-' + s.user.id
  const [closed, collapse] = useState(() => recall<string[]>(key, []))
  function toggle(id: string) {
    const v = closed.includes(id) ? closed.filter((k) => k !== id) : [...closed, id]
    save(key, v)
    collapse(v)
  }
  function item(t: Tag) {
    const on = s.filter.tags.includes(t.id)
    return (
      <Context.Root key={t.id}>
        <Context.Trigger asChild>
          <button
            data-move-target={'tag:' + t.id}
            aria-pressed={on}
            className={'nav-row tag-row ' + (on ? 'current ' : '') + (s.drop === 'tag:' + t.id ? 'over' : '')}
            onClick={() => s.toggleTag(t.id)}
          >
            <TagName tag={t} />
            {on && <Check size={17} />}
          </button>
        </Context.Trigger>
        <Context.Portal>
          <Context.Content className="menu surface" collisionPadding={8}>
            <Context.Item className="choice" onSelect={() => s.pinTag(t.id)}>
              <Star size={16} />
              {s.stars.includes(t.id) ? tr('移出常用') : tr('添加到常用')}
            </Context.Item>
            {s.admin && (
              <>
                <Context.Item className="choice" onSelect={() => s.ask({ type: 'editTag', tag: t })}>
                  <Pencil size={16} />
                  {tr('编辑标签')}
                </Context.Item>
                <Context.Item className="choice red" onSelect={() => s.ask({ type: 'removeTag', tag: t })}>
                  <Trash2 size={16} />
                  {tr('删除标签')}
                </Context.Item>
              </>
            )}
          </Context.Content>
        </Context.Portal>
      </Context.Root>
    )
  }
  const findTags = (ids: string[]) => ids.flatMap((id) => s.tree.tags.filter((t) => t.id === id))
  const groups = [
    { id: 'pinned', name: tr('常用'), tags: findTags(s.stars) },
    { id: 'recent', name: tr('最近使用'), tags: findTags(s.recentTags) },
    ...[...s.tree.groups, { id: '', name: tr('未分组') }].map((g) => ({
      id: g.id,
      name: g.name,
      tags: s.tree.tags.filter((t) => t.group === g.id),
    })),
  ]
  return (
    <div className="tag-section">
      <div className="nav-heading">
        <button className="grow" aria-expanded={!closed.includes('all')} onClick={() => toggle('all')}>
          {tr('标签')}{closed.includes('all') && <ChevronRight size={16} />}
        </button>
        {s.admin && !!s.tree.tags.length && (
          <Icon title={tr('批量维护标签')} onClick={() => s.ask({ type: 'groupTags' })}>
            <Pencil size={15} />
          </Icon>
        )}
        {s.admin && (
          <Icon title={tr('新建标签分组')} onClick={() => s.ask({ type: 'group' })}>
            <FolderPlus size={17} />
          </Icon>
        )}
        <Icon title={tr('新建标签')} onClick={() => s.ask({ type: 'newTag' })}>
          <Plus size={18} />
        </Icon>
      </div>
      {!closed.includes('all') && (
        <>
          <label className="inner-search">
            <Search size={17} />
            <input placeholder={tr('查找标签')} value={q} onChange={(e) => find(e.target.value)} />
          </label>
          {q.trim() ? (
            matches.length ? (
              matches.map(item)
            ) : (
              <EmptyTags query={q} />
            )
          ) : (
            groups.map((g) => {
              const real = s.tree.groups.find((v) => v.id === g.id)
              if (!g.tags.length && !(real && s.admin)) return null
              return (
                <section key={g.id} className="tag-group">
                  <div className="row">
                    <button
                      aria-expanded={!closed.includes(g.id)}
                      className="grow"
                      onClick={() => toggle(g.id)}
                    >
                      {closed.includes(g.id) ? <ChevronRight size={15} /> : <ChevronDown size={15} />}
                      <span className="ellipsis">{g.name}</span>
                    </button>
                    {real && s.admin && (
                      <Icon
                        title={tr('编辑分组') + ' ' + g.name}
                        onClick={() => s.ask({ type: 'group', group: real })}
                      >
                        <Pencil size={14} />
                      </Icon>
                    )}
                  </div>
                  {!closed.includes(g.id) && g.tags.map(item)}
                </section>
              )
            })
          )}
        </>
      )}
    </div>
  )
}
export function GroupTags({ close }: { close: () => void }) {
  const s = useLib()
  const [selected, select] = useState<Tag[]>([])
  const [group, to] = useState('')
  const [q, find] = useState('')
  const [error, report] = useState('')
  const [busy, working] = useState(false)
  const rows = matchTags(s.tree.tags, q)
  async function submit() {
    if (busy) return
    if (!selected.length) {
      report(tr('请先选择标签'))
      return
    }
    working(true)
    try {
      await api('/tags/group', 'PATCH', {
        group,
        ids: selected.map((t) => t.id),
        revisions: Object.fromEntries(selected.map((t) => [t.id, t.revision])),
      })
      refresh()
      notify(tr('已移动') + ' ' + selected.length + ' ' + tr('个标签'))
      close()
    } catch (e) {
      report((e as Error).message)
    } finally {
      working(false)
    }
  }
  return (
    <Prompt
      title={tr('批量维护标签')}
      scrollBody
      detail={tr('按勾选顺序移到目标分组末尾。保留素材标签关联。')}
      close={close}
      submit={submit}
      action={tr('移动') + ' ' + selected.length + ' ' + tr('个标签')}
    >
      <Choice
        label={tr('目标分组')}
        value={group}
        set={to}
        options={{ '': tr('未分组'), ...Object.fromEntries(s.tree.groups.map((g) => [g.id, g.name])) }}
      />
      <label className="inner-search">
        <Search size={16} />
        <input
          placeholder={tr('查找标签')}
          aria-label={tr('查找标签')}
          value={q}
          onChange={(e) => find(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.preventDefault()
          }}
        />
      </label>
      <div
        className="collaborators group-tag-options"
        style={{ '--tag-count': Math.min(7, Math.max(2, s.tree.tags.length)) } as React.CSSProperties}
      >
        {!rows.length && <EmptyTags query={q} />}
        {rows.map((t) => {
          const idx = selected.findIndex((a) => a.id === t.id)
          return (
            <button
              className="choice"
              type="button"
              key={t.id}
              aria-pressed={idx >= 0}
              onClick={() => select(idx >= 0 ? selected.filter((a) => a.id !== t.id) : [...selected, t])}
            >
              <TagName tag={t} />
              {idx >= 0 && <span>{idx + 1} ✓</span>}
            </button>
          )
        })}
      </div>
      {error && <p className="red">{error}</p>}
    </Prompt>
  )
}
export function GroupDialog({ group: g }: { group?: Group }) {
  const s = useLib()
  const [name, write] = useState(g?.name || '')
  const [position, order] = useState(g?.position ?? s.tree.groups.length + 1)
  const [deleting, remove] = useState(false)
  const close = () => s.ask(null)
  async function submit() {
    await api('/groups' + (g ? '/' + g.id : ''), deleting ? 'DELETE' : g ? 'PATCH' : 'POST', {
      name: name.trim(),
      position,
      revision: g?.revision,
    })
    close()
    refresh()
  }
  return (
    <Prompt
      title={deleting ? tr('删除这个分组？') : g ? tr('编辑标签分组') : tr('新建标签分组')}
      detail={deleting ? tr('保留组内标签，移到未分组。') : undefined}
      close={close}
      submit={() => run(submit())}
      danger={deleting}
      action={deleting ? tr('删除') : tr('保存')}
    >
      {!deleting && (
        <>
          <input
            className="field"
            required
            autoFocus
            data-initial-focus
            maxLength={32}
            value={name}
            placeholder={tr('分组名称')}
            onChange={(e) => write(e.target.value)}
          />
          <label className="row">
            {tr('排序')}
            <input
              type="number"
              className="field grow"
              value={position}
              onChange={(e) => order(Number(e.target.value))}
            />
          </label>
          {g && (
            <button className="red" type="button" onClick={() => remove(true)}>
              {tr('删除分组')}
            </button>
          )}
        </>
      )}
    </Prompt>
  )
}
export function TagPicker({
  items,
  chosen = [],
  change,
  close,
}: {
  items?: Picked[]
  chosen?: string[]
  change?: (ids: string[]) => void
  close: () => void
}) {
  const s = useLib()
  const [toggles, set] = useState<Record<string, boolean>>({})
  const [q, find] = useState('')
  const [busy, working] = useState(false)
  const [error, report] = useState('')
  const rows = items?.map((a) => a.tags) || [chosen]
  const matching = matchTags(s.tree.tags, q)
  const states = new Map(s.tree.tags.map((t) => [t.id, rows.filter((ids) => ids.includes(t.id)).length]))
  const add = Object.keys(toggles).filter((id) => toggles[id]),
    remove = Object.keys(toggles).filter((id) => !toggles[id])
  async function submit() {
    if (busy) return
    working(true)
    try {
      if (items && Object.keys(toggles).length) await s.batch(items, 'tags', '', false, '', { add, remove })
      change?.([...new Set([...chosen.filter((k) => !remove.includes(k)), ...add])])
      s.rememberTags(add)
      close()
      if (items) notify(tr('已更新') + ' ' + items.length + ' ' + tr('项的标签'))
    } catch (e) {
      report((e as Error).message)
    } finally {
      working(false)
    }
  }
  return (
    <Modal title={tr('选择标签')} className="tag-picker prompt" close={close}>
      <header className="row">
        <h2 className="grow">{items ? tr('编辑标签 ·') + ' ' + quantity(items.length, '项') : tr('选择标签')}</h2>
        <Icon title={tr('关闭')} onClick={close}>
          <X size={19} />
        </Icon>
      </header>
      <label className="inner-search">
        <Search size={17} />
        <input
          autoFocus
          data-initial-focus
          placeholder={tr('查找标签')}
          aria-label={tr('查找标签')}
          value={q}
          onChange={(e) => find(e.target.value)}
        />
      </label>
      <div
        className="tag-checks"
        style={
          {
            '--tag-count': Math.min(9, Math.max(2, s.tree.tags.length + s.tree.groups.length)),
          } as React.CSSProperties
        }
      >
        {!matching.length && <EmptyTags query={q} />}
        {[...s.tree.groups, { name: tr('未分组'), id: '' }].map((group) => {
          const tags = matching.filter((t) => t.group === group.id)
          return tags.length ? (
            <section key={group.id}>
              <h3>{group.name}</h3>
              {tags.map((t) => {
                const n = states.get(t.id) ?? 0,
                  checked = toggles[t.id] ?? n === rows.length,
                  mixed = toggles[t.id] === undefined && n > 0 && n < rows.length
                return (
                  <button
                    key={t.id}
                    className="choice"
                    role="checkbox"
                    aria-checked={mixed ? 'mixed' : checked}
                    onClick={() => set({ ...toggles, [t.id]: !checked })}
                  >
                    <TagName tag={t} />
                    {mixed ? <Minus size={16} /> : checked ? <Check size={16} /> : null}
                  </button>
                )
              })}
            </section>
          ) : null
        })}
      </div>
      {error && (
        <p role="alert" className="red">
          {error}
        </p>
      )}
      <footer className="dialog-actions">
        {items && (
          <button className="blue" onClick={() => s.ask({ type: 'newTag', items })}>
            <Plus size={16} />
            {tr('新建标签')}
          </button>
        )}
        <span className="grow" />
        <button className="pill" onClick={close}>
          {tr('取消')}
        </button>
        <button className="pill primary" disabled={busy} onClick={() => run(submit())}>
          {tr('完成')}
        </button>
      </footer>
    </Modal>
  )
}
export function TagTokens({
  value,
  set,
  label,
}: {
  value: string[]
  set: (ids: string[]) => void
  label: string
}) {
  const s = useLib()
  const [open, show] = useState(false)
  return (
    <div className="tag-line">
      {value.map((id) => {
        const t = s.tree.tags.find((v) => v.id === id)
        return (
          <button type="button" key={id} className="token" onClick={() => set(value.filter((k) => k !== id))}>
            {t ? <TagName tag={t} /> : tr('标签已失效')}
            <X size={13} />
          </button>
        )
      })}
      <Icon title={label} onClick={() => show(true)}>
        <Plus size={18} />
      </Icon>
      {open && <TagPicker chosen={value} change={set} close={() => show(false)} />}
    </div>
  )
}
