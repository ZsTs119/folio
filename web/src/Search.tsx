import { tr, quantity } from './i18n/locale'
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
  // Leave a usable text field even when tags and a committed text search
  // coexist. On narrow screens every collapsed term remains removable.
  const compact = s.width <= 540
  const inline = compact ? 0 : s.width < 1450 ? 1 : 2
  const foldText = !!f.q && !s.trash && f.tags.length >= inline
  function removeTerm(id?: string) {
    if (id) s.toggleTag(id)
    else s.goto({ ...f, q: '' })
    input.current?.focus({ preventScroll: true })
  }
  function clear() {
    s.clearSearch()
    input.current?.focus({ preventScroll: true })
  }
  const extra = f.tags.slice(inline).map((id) => ({
    text: tr('移除') + ' ' + (s.tree.tags.find((t) => t.id === id)?.name || tr('标签')),
    do: () => removeTerm(id),
  }))
  if (foldText) extra.push({ text: tr('移除文字') + ' ' + f.q, do: () => removeTerm() })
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
      {f.tags.slice(0, inline).map((id) => {
        const t = s.tree.tags.find((a) => a.id === id)
        return (
          t && (
            <button key={id} aria-label={tr('移除') + ' ' + t.name} className="token" onClick={() => removeTerm(id)}>
              <TagName tag={t} />
              <X size={14} />
            </button>
          )
        )
      })}
      {extra.length > 0 && (
        <Dropdown
          label={compact || foldText ? tr('搜索条件') : tr('更多搜索标签')}
          trigger={compact ? <span className="term-count">{extra.length}</span> : '+' + extra.length}
          options={compact ? [...extra, { text: tr('清除搜索'), line: true, do: clear }] : extra}
        />
      )}
      {!!f.q && !s.trash && !foldText && (
        <button className="token text-search" aria-label={tr('移除文字') + ' ' + f.q} onClick={() => removeTerm()}>
          <span className="ellipsis">{f.q}</span>
          <X size={13} />
        </button>
      )}
      <input
        id="find"
        ref={input}
        aria-label={tr('搜索素材')}
        role="combobox"
        autoComplete="off"
        aria-expanded={open}
        aria-controls="suggestions"
        aria-autocomplete="list"
        aria-activedescendant={open && suggestion ? 'match-' + suggestion.id : undefined}
        placeholder={
          s.trash
            ? tr('搜索回收站')
            : compact
              ? extra.length && s.width < 360 && !s.searchOpen
                ? tr('搜索 ·') + ' ' + extra.length
                : tr('搜索')
              : f.tags.length || f.q
                ? ''
                : s.collection && !f.global
                  ? tr('搜索选集')
                  : tr('搜索素材')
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
      {(q || s.filtered) && !(compact && extra.length) && (
        <Icon title={tr('清除搜索')} onClick={clear}>
          <X size={16} />
        </Icon>
      )}
      {compact && (
        <button
          className="close-search"
          aria-label={tr('收起搜索栏')}
          onClick={(e) => {
            s.searching(false)
            e.currentTarget.blur()
          }}
        >
          {tr('收起')}
        </button>
      )}
      {open && <Suggestions commit={commit} />}
    </div>
  )
}
function Suggestions({ commit }: { commit: (tag?: string) => void }) {
  const s = useLib()
  const { q, suggestion } = s
  return (
    <div className="menu surface search-suggest" onMouseDown={(e) => e.preventDefault()}>
      {!!s.matches.length && <small className="muted">{tr('标签')}</small>}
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
        <span className="ellipsis">{tr('按文字搜索“')}{q}”</span>
        <kbd>{suggestion ? '⇧ + ' : ''}↵</kbd>
      </button>
      <footer className="muted">
        <kbd>
          <ArrowUp size={13} />
          <ArrowDown size={13} />
        </kbd>
        {tr('选择')} <kbd>↵</kbd>
        {suggestion ? tr('添加标签') : tr('搜索')} <kbd>Esc</kbd>{tr('收起')}
      </footer>
    </div>
  )
}

export function ScopeSwitch() {
  const s = useLib()
  return (
    <Segment
      label={tr('搜索范围')}
      options={{
        local: s.collection
          ? tr('当前选集')
          : s.folder
            ? tr('当前文件夹')
            : s.filtered
              ? tr('当前位置')
              : s.title,
        global: tr('全部素材'),
      }}
      value={s.filter.global ? 'global' : 'local'}
      set={(v) => s.changeScope(v === 'global')}
    />
  )
}
export function ResultsBar() {
  const s = useLib(),
    f = s.filter
  if (s.trash || !(s.folder?.children || s.filtered || (s.folder && f.deep))) return null
  return <Results />
}

function Results() {
  const s = useLib(),
    f = s.filter
  return (
    <div className="results-bar row">
      {!s.filtered && s.folder && (
        <Segment
          label={tr('目录视图')}
          options={{ layer: tr('本层'), tree: tr('含子文件夹') }}
          value={f.deep ? 'tree' : 'layer'}
          set={(v) => s.goto({ ...f, deep: v === 'tree' })}
        />
      )}
      {s.filtered && s.local && <ScopeSwitch />}
      {f.tags.length > 1 && (
        <Choice
          label={tr('标签匹配')}
          options={{ all: tr('全部满足'), any: tr('满足任意') }}
          value={f.any ? 'any' : 'all'}
          set={(v) => s.goto({ ...f, any: v === 'any' })}
        />
      )}
      <span className="grow" />
      {s.filtered ? (
        <button className="blue" onClick={s.clearSearch}>
          {tr('清除筛选')}
        </button>
      ) : s.folder && !f.deep ? (
        <span className="muted">
          {quantity(s.children.length, '个文件夹')}{s.total ? ' · ' + quantity(s.total, '份素材') : ''}
        </span>
      ) : null}
    </div>
  )
}
