import { useRef } from 'react'
import { ArrowDown, ArrowUp, CornerDownLeft, Search, X } from 'lucide-react'
import { useLib } from './Workspace'
import { TagName } from './Navigation'
import { Icon, Dropdown } from './ui'
import { Segment, Choice } from './Choices'

export function SearchBox() {
  const s = useLib()
  const input = useRef<HTMLInputElement>(null)
  const { filter: f, q, suggestion } = s
  function commit(tag?: string) {
    if (tag) {
      s.toggleTag(tag)
      s.guide.used('search')
    } else if (q.trim()) {
      s.goto({ ...f, q: q.trim() })
    }
    input.current?.focus()
  }
  const open = s.searchOpen && !!q.trim() && !s.trash && !s.ime
  return (
    <div className="search" data-pop>
      <Search size={20} />
      {f.tags.slice(0, s.mobile ? 1 : 2).map((id) => {
        const t = s.tree.tags.find((a) => a.id === id)
        return (
          t && (
            <button
              key={id}
              aria-label={'移除 ' + t.name}
              title={'移除 ' + t.name}
              className="token"
              onClick={() => s.toggleTag(id)}
            >
              <TagName tag={t} />
              <X size={14} />
            </button>
          )
        )
      })}
      {f.tags.length > (s.mobile ? 1 : 2) && (
        <Dropdown
          label="更多搜索标签"
          trigger={'+' + (f.tags.length - (s.mobile ? 1 : 2))}
          options={f.tags.slice(s.mobile ? 1 : 2).map((id) => ({
            text: '移除 ' + s.tree.tags.find((t) => t.id === id)?.name,
            do: () => s.toggleTag(id),
          }))}
        />
      )}
      {!!f.q && !s.trash && (
        <button
          className="token text-search"
          aria-label={'移除文字 ' + f.q}
          title={'移除文字搜索 ' + f.q}
          onClick={() => s.goto({ ...f, q: '' })}
        >
          <span className="ellipsis">{f.q}</span>
          <X size={13} />
        </button>
      )}
      <input
        id="find"
        ref={input}
        aria-label="搜索素材"
        role="combobox"
        autoComplete="off"
        aria-expanded={open}
        aria-controls="suggestions"
        aria-autocomplete="list"
        aria-activedescendant={open && suggestion ? 'match-' + suggestion.id : undefined}
        placeholder={
          s.trash
            ? '搜索回收站'
            : f.tags.length || f.q
              ? ''
              : s.collection && !f.global
                ? '搜索选集'
                : '搜索素材'
        }
        value={q}
        onFocus={() => {
          s.dismiss()
          s.searching(true)
        }}
        onBlur={() => s.searching(false)}
        onCompositionStart={() => s.composing(true)}
        onCompositionEnd={(e) => {
          s.composing(false)
          s.setQ(e.currentTarget.value)
          s.highlight(0)
          s.searching(true)
        }}
        onChange={(e) => {
          s.setQ(e.target.value)
          s.highlight(0)
          s.searching(true)
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229 || s.ime) return
          if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            if (open) s.searching(false)
            else e.currentTarget.blur()
            return
          }
          if (s.trash) return
          if (e.key === 'Backspace' && !q && f.tags.length) {
            e.preventDefault()
            s.toggleTag(f.tags.at(-1)!)
          }
          if (['ArrowUp', 'ArrowDown'].includes(e.key) && s.matches.length) {
            e.preventDefault()
            s.searching(true)
            const n = (s.index + (e.key === 'ArrowDown' ? 1 : -1) + s.matches.length) % s.matches.length
            s.highlight(n)
            document.getElementById('match-' + s.matches[n].id)?.scrollIntoView({ block: 'nearest' })
          }
          if (e.key === 'Enter') {
            e.preventDefault()
            commit(!e.shiftKey && open ? suggestion?.id : undefined)
          }
        }}
      />
      {(q || s.filtered) && (
        <Icon title="清除搜索" onClick={() => s.clearSearch()}>
          <X size={16} />
        </Icon>
      )}
      {open && (
        <div className="menu surface search-suggest" onMouseDown={(e) => e.preventDefault()}>
          {!!s.matches.length && <small className="muted">标签</small>}
          <div id="suggestions" role="listbox" className="match-scroll">
            {s.matches.map((t) => (
              <button
                type="button"
                key={t.id}
                tabIndex={-1}
                id={'match-' + t.id}
                role="option"
                aria-selected={t.id === suggestion?.id}
                className="choice"
                onClick={() => commit(t.id)}
              >
                <TagName tag={t} />
                {suggestion === t && (
                  <kbd>
                    <CornerDownLeft size={15} />
                  </kbd>
                )}
              </button>
            ))}
          </div>
          <button className="choice text-option" tabIndex={-1} onClick={() => commit()}>
            <Search size={19} />
            <span className="ellipsis">按文字搜索“{q}”</span>
            <kbd>{suggestion ? '⇧ + ' : ''}↵</kbd>
          </button>
          <footer className="muted">
            <kbd>
              <ArrowUp size={13} />
              <ArrowDown size={13} />
            </kbd>
            选择 <kbd>↵</kbd>
            {suggestion ? '添加标签' : '搜索'} <kbd>Esc</kbd>收起
          </footer>
        </div>
      )}
    </div>
  )
}
export function ScopeSwitch() {
  const s = useLib()
  return (
    <Segment
      label="搜索范围"
      options={{
        local: s.collection
          ? '当前选集'
          : s.folder
            ? '当前文件夹'
            : s.title === '搜索结果'
              ? '当前位置'
              : s.title,
        global: '全部素材',
      }}
      value={s.filter.global ? 'global' : 'local'}
      set={(v) => s.changeScope(v === 'global')}
    />
  )
}
export function ResultsBar() {
  const s = useLib(),
    f = s.filter
  if (s.trash) return null
  return (s.folder && s.folder.children) || s.filtered || (s.folder && f.deep) ? (
    <div className="results-bar row">
      {!s.filtered && s.folder && (
        <Segment
          label="目录视图"
          options={{ layer: '本层', tree: '含子文件夹' }}
          value={f.deep ? 'tree' : 'layer'}
          set={(v) => s.goto({ ...f, deep: v === 'tree' })}
        />
      )}
      {s.filtered && s.local && <ScopeSwitch />}
      {f.tags.length > 1 && (
        <Choice
          label="标签匹配"
          options={{ all: '全部满足', any: '满足任意' }}
          value={f.any ? 'any' : 'all'}
          set={(v) => s.goto({ ...f, any: v === 'any' })}
        />
      )}
      <span className="grow" />
      {s.filtered ? (
        <button className="blue" onClick={s.clearSearch}>
          清除筛选
        </button>
      ) : s.folder && !f.deep ? (
        <span className="muted">
          {s.children.length} 个文件夹{s.total ? ' · ' + s.total + ' 份素材' : ''}
        </span>
      ) : null}
    </div>
  ) : null
}
