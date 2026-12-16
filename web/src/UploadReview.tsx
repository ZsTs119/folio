import { tr, systemMessage, language, quantity, useLanguage } from './i18n/locale'
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, Check, ChevronRight, File, Folder, LoaderCircle, Plus, X } from 'lucide-react'
import { clock, folderLabel, locationPath, notify, run, save, type Tag } from './model'
import { useLib } from './Workspace'
import { Icon, Modal, Prompt } from './ui'
import { Directory, Segment } from './Choices'
import { TagPicker } from './Tags'
import { TagName } from './Navigation'
import {
  checkFiles,
  drafts,
  pauseChecking,
  preflight,
  reattach,
  requestOf,
  updateRows,
  abandonReview,
  type Draft,
  type Plan,
} from './drafts'
import { submitFiles } from './transfer'
import { releaseMedia } from './scrub'

const LocalPreview = memo(function LocalPreview({ file, name }: { file?: File; name: string }) {
  useLanguage()
  const player = useRef<HTMLVideoElement>(null)
  const [link, set] = useState('')
  useLayoutEffect(() => {
    const media = player.current
    return () => {
      if (media) releaseMedia(media)
    }
  }, [link])
  const [duration, length] = useState(0)
  useEffect(() => {
    if (!file || !file.type.match(/^(image|video)\//)) return
    const href = URL.createObjectURL(file)
    set(href)
    return () => URL.revokeObjectURL(href)
  }, [file])
  return link && file ? (
    <>
      {file?.type.startsWith('video/') ? (
        <video
          ref={player}
          preload="metadata"
          muted
          playsInline
          src={link + '#t=0.1'}
          onLoadedMetadata={(e) => {
            length(e.currentTarget.duration)
          }}
        />
      ) : (
        <img src={link} alt="" draggable={false} />
      )}
      {duration > 0 && Number.isFinite(duration) && <small className="timing">{clock(duration)}</small>}
    </>
  ) : (
    <>
      <File size={29} />
      <small className="ellipsis">{name}</small>
    </>
  )
})

// Keep the entire keyboard / box-selection grid. Only nearby cells own a
// local media element or URL. The observer and callbacks belong to one modal.
function previewWindow() {
  const rows = new Map<Element, (visible: boolean) => void>()
  let viewport: IntersectionObserver | undefined
  return (node: HTMLButtonElement, set: (visible: boolean) => void) => {
    if (typeof IntersectionObserver === 'undefined') {
      set(true)
      return
    }
    viewport ??= new IntersectionObserver(
      (changes) => {
        for (const entry of changes) rows.get(entry.target)?.(entry.isIntersecting)
      },
      { root: node.parentElement, rootMargin: '130px 0px' },
    )
    rows.set(node, set)
    viewport.observe(node)
    return () => {
      viewport?.unobserve(node)
      rows.delete(node)
      if (!rows.size) {
        viewport?.disconnect()
        viewport = undefined
      }
    }
  }
}
function DraftCheck() {
  return (
    <i>
      <Check size={14} />
    </i>
  )
}
// Keep the full keyboard and rectangular selection surface. A hash or
// pointer update should only repaint buttons whose actual label/state changed.
const DraftTile = memo(function DraftTile({
  file,
  name,
  next,
  issue,
  incomplete,
  selected,
  id,
  observe,
}: {
  file?: File
  name: string
  next: string
  issue: string
  incomplete: boolean
  selected: boolean
  id: string
  observe?: ReturnType<typeof previewWindow>
}) {
  useLanguage()
  const button = useRef<HTMLButtonElement>(null)
  const [visible, show] = useState(false)
  useLayoutEffect(() => observe?.(button.current!, show), [observe])
  return (
    <button
      ref={button}
      data-draft={id}
      aria-label={name}
      aria-pressed={selected}
      data-tip={name + ' → ' + next + ' ' + issue}
      className={incomplete ? 'incomplete' : ''}
    >
      {(!observe || visible) && <LocalPreview file={file} name={name} />}
      {selected && <DraftCheck />}
      {incomplete && <b>{tr('待补充')}</b>}
    </button>
  )
})
export function UploadReview({ batch }: { batch: string }) {
  const s = useLib()
  const state = drafts()
  const rows = useMemo(
    () => state.rows.filter((d) => d.input.batchKey === batch && !d.submitted),
    [state.rows, batch],
  )
  const [keys, select] = useState<string[]>([])
  const [perItem, detail] = useState(false)
  const [places, locate] = useState(false)
  const [tags, showTags] = useState(false)
  const [confirm, discard] = useState(false)
  const [info, message] = useState('')
  const [error, report] = useState('')
  const [tick, reload] = useState(0)
  const [results, receive] = useState<{ signature: string; map: Map<string, Plan> }>({
    signature: '',
    map: new Map(),
  })
  const [busy, working] = useState(false)
  const [drag, rectangle] = useState<{
    x: number
    y: number
    left: number
    top: number
    width: number
    height: number
  }>()
  const [observe] = useState(previewWindow)
  const keySet = useMemo(() => new Set(keys), [keys])
  const strip = useRef<HTMLDivElement>(null)
  const uploader = useRef<HTMLInputElement>(null)
  const origin = useRef(0)
  const cancelling = useRef(false)
  const { readyToCheck, requests, signature } = useMemo(() => {
    const paths = new Map<string, string[]>()
    const readyToCheck = rows.filter((d) => !d.error && d.file && d.input.digest)
    const requests = readyToCheck.map((d) => {
      const last = results.map.get(d.input.itemKey)
      const folder = d.input.folder
      let path = paths.get(folder)
      if (!path) {
        path = locationPath(s.tree.folders, folder).map((f) => f.name)
        paths.set(folder, path)
      }
      const directory = path.concat(d.input.relative.split('/')).filter(Boolean).slice(-1)
      const resolved = last?.input?.folder === d.input.folder && last.input.relative === d.input.relative
      if (last?.rules?.tags && resolved && d.added.some((id) => !s.tree.tags.some((t) => t.id === id))) {
        return { ...d.input, tags: d.added }
      }
      return requestOf(d, resolved && last.rules?.tags ? last.rules : undefined, s.tree.tags, directory)
    })
    return { readyToCheck, requests, signature: JSON.stringify(requests) }
  }, [rows, results.map, s.tree.folders, s.tree.tags])
  useEffect(() => {
    if (signature === '[]') return
    const controller = new AbortController()
    report('')
    const timer = window.setTimeout(() => {
      preflight(JSON.parse(signature), controller.signal)
        .then((out) => {
          if (!controller.signal.aborted)
            receive({ signature, map: new Map(out.map((v, i) => [requests[i].itemKey, v])) })
        })
        .catch((e) => {
          if (!controller.signal.aborted) report(e.message || tr('预检失败'))
        })
    }, 180)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [signature, tick])
  const close = () => {
    drafts.setState({ active: '' })
    if (rows.length) notify(tr('已保留草稿，可从上传任务继续整理'))
  }
  useEffect(() => {
    if (!rows.length) drafts.setState({ active: '' })
  }, [rows.length])
  if (!rows.length) return null
  const chosen = rows.filter((d) => keySet.has(d.input.itemKey))
  const group = chosen.length ? chosen : rows
  const d = group[0],
    v = d.input
  const lookup = (d: Draft) => results.map.get(d.input.itemKey)
  const plan = lookup(d)
  const current = results.signature === signature && !error
  const ready = readyToCheck.flatMap((draft) => {
    const plan = lookup(draft)
    return current && plan && plan.input && !plan.missing.length ? [{ draft, plan }] : []
  })
  function missing(d: Draft) {
    if (d.error) return d.error
    if (!d.file) return tr('请重选本地文件')
    if (!d.input.digest) return state.paused ? tr('已暂停校验') : tr('正在计算摘要')
    if (!current) return error || tr('预检中')
    return lookup(d)?.missing.map(systemMessage).join(language() === 'en' ? ', ' : '、') || ''
  }
  const incomplete = rows.filter((d) => missing(d))
  const common = <T,>(get: (d: Draft) => T, fallback: T) =>
    group.every((x) => get(x) === get(d)) ? get(d) : fallback
  const title = common((d) => d.input.title, '')
  const source = common(
    (d) => (d.sourceEdited ? d.input.source : d.input.source || lookup(d)?.rules?.source || ''),
    '',
  )
  const location = common((d) => d.input.folder, 'mixed')
  const shared = s.tree.tags.filter((t) =>
    group.every((d) => (lookup(d)?.input?.tags || d.added).includes(t.id)),
  )
  const suggestions = s.tree.tags.filter(
    (t) => !shared.includes(t) && group.some((d) => lookup(d)?.rules?.suggest?.includes(t.id)),
  )
  const showSource =
    !location || !source || group.some((d) => lookup(d)?.rules?.requireSource || d.sourceEdited)
  const invalid = [
    ...new Set(group.flatMap((row) => row.added.filter((id) => !s.tree.tags.some((t) => t.id === id)))),
  ]
  const isMixed = group.some(
    (row) => row.input.naming !== v.naming || lookup(row)?.template !== plan?.template,
  )
  const original = v.naming ? v.naming === 'original' : plan?.template === '保留原名'
  const kind = rows.every((d) => d.file?.type.startsWith('video/'))
    ? '个视频'
    : rows.every((d) => d.file?.type.startsWith('image/'))
      ? '张图片'
      : '个文件'
  const apply = (fn: (d: Draft) => Draft) =>
    updateRows(
      group.map((d) => d.input.itemKey),
      fn,
    )
  function setTags(ids: string[]) {
    const taken = shared.filter((t) => !ids.includes(t.id)).map((t) => t.id)
    const added = ids.filter((id) => !shared.some((t) => t.id === id))
    apply((d) => ({
      ...d,
      added: [...new Set([...d.added.filter((k) => !taken.includes(k)), ...added])],
      removed: [...new Set([...d.removed.filter((k) => !added.includes(k)), ...taken])],
    }))
  }
  function chooseTag(t: Tag) {
    setTags([...shared.map((v) => v.id), t.id])
  }
  function focus(d: Draft) {
    select([d.input.itemKey])
    detail(true)
    strip.current
      ?.querySelector('[data-draft="' + d.input.itemKey + '"]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }
  function submit() {
    if (!ready.length || busy) return
    working(true)
    const place = ready[0].draft.input.folder
    save('last-upload-' + s.user.id, place)
    s.rememberTags([...new Set(ready.flatMap((v) => v.plan.input.tags || []))])
    submitFiles(ready)
    select([])
    if (ready.length === rows.length) drafts.setState({ active: '' })
    else {
      message(tr('已提交') + ' ' + ready.length + ' ' + tr('项，其余项目保留在本批次。'))
      focus(incomplete[0])
    }
    working(false)
  }
  async function cancel() {
    if (cancelling.current) return
    cancelling.current = true
    try {
      await abandonReview(batch, rows)
    } finally {
      cancelling.current = false
    }
  }
  const name = (d: Draft) => lookup(d)?.next || d.input.name
  const key = v.itemKey
  return (
    <Modal title={tr('整理上传')} close={close} className="review">
      <header className="row">
        <h1>{tr('整理上传')}</h1>
        <span className="muted grow">
          {quantity(rows.length, kind)}
          {chosen.length && chosen.length !== rows.length ? ' ' + tr('· 已选') + ' ' + quantity(chosen.length, '项') : ''}
        </span>
        <Icon title={tr('稍后整理')} onClick={close}>
          <X size={24} />
        </Icon>
      </header>
      <div className="review-scroll">
        <div className="row">
          <button className="review-location" onClick={() => locate(true)}>
            <Folder size={23} />
            <span className="ellipsis">
              {location === 'mixed'
                ? tr('多个位置')
                : !location && !v.pending
                  ? tr('选择上传位置')
                  : folderLabel(s.tree.folders, location)}
            </span>
            <ChevronRight size={17} />
          </button>
          {!location && !v.pending && (
            <button
              className="blue"
              onClick={() => apply((d) => ({ ...d, input: { ...d.input, pending: true } }))}
            >
              {tr('放入待整理')}
            </button>
          )}
        </div>
        {plan?.hint && <p className="muted hint">{plan.hint}</p>}
        {!!plan?.rules?.groups?.length && (
          <p className="muted hint">
            {tr('必选标签维度')}　
            {plan.rules.groups
              .map((id) => s.tree.groups.find((g) => g.id === id)?.name || tr('已变更'))
              .join('、')}
          </p>
        )}
        {rows.some((d) => !d.file) && (
          <div className="row">
            <input
              type="file"
              multiple
              hidden
              ref={uploader}
              onChange={(e) => {
                run(reattach(batch, Array.from(e.target.files || [])))
                e.target.value = ''
              }}
            />
            <button className="pill" disabled={state.checking} onClick={() => uploader.current?.click()}>
              {tr('重选本地文件')}
            </button>
            <span className="muted">{tr('将按名称、大小和摘要匹配')}</span>
          </div>
        )}
        <div
          className="review-strip"
          ref={strip}
          onClick={(e) => {
            const id = (e.target as Element).closest<HTMLButtonElement>('button[data-draft]')?.dataset.draft
            if (!id) return
            const i = rows.findIndex((item) => item.input.itemKey === id)
            if (i < 0) return
            if (e.shiftKey)
              select(
                rows
                  .slice(Math.min(i, origin.current), Math.max(i, origin.current) + 1)
                  .map((x) => x.input.itemKey),
              )
            else {
              origin.current = i
              select(
                e.metaKey || e.ctrlKey
                  ? keySet.has(id)
                    ? keys.filter((k) => k !== id)
                    : [...keys, id]
                  : keys.length === 1 && key === id && !perItem
                    ? []
                    : [id],
              )
            }
          }}
          onPointerDown={(e) => {
            if (e.button || e.pointerType !== 'mouse' || (e.target as Element).closest('button')) return
            const r = e.currentTarget.getBoundingClientRect(),
              x = e.clientX - r.left + e.currentTarget.scrollLeft,
              y = e.clientY - r.top + e.currentTarget.scrollTop
            rectangle({ x, y, left: x, top: y, width: 0, height: 0 })
            e.currentTarget.setPointerCapture(e.pointerId)
          }}
          onPointerMove={(e) => {
            if (!drag || !e.currentTarget.hasPointerCapture(e.pointerId)) return
            const el = e.currentTarget,
              r = el.getBoundingClientRect(),
              x = e.clientX - r.left + el.scrollLeft,
              y = e.clientY - r.top + el.scrollTop
            const box = {
              ...drag,
              left: Math.min(x, drag.x),
              top: Math.min(y, drag.y),
              width: Math.abs(drag.x - x),
              height: Math.abs(drag.y - y),
            }
            rectangle(box)
            select(
              Array.from(el.querySelectorAll<HTMLButtonElement>('button'))
                .filter(
                  (b) =>
                    b.offsetLeft < box.left + box.width &&
                    b.offsetLeft + b.offsetWidth > box.left &&
                    b.offsetTop < box.top + box.height &&
                    b.offsetTop + b.offsetHeight > box.top,
                )
                .map((b) => b.dataset.draft!),
            )
            if (e.clientY > r.bottom - 18) el.scrollTop += 12
            if (e.clientY < r.top + 18) el.scrollTop -= 12
          }}
          onLostPointerCapture={() => rectangle(undefined)}
        >
          {rows.map((item) => {
            const id = item.input.itemKey
            const issue = missing(item)
            return (
              <DraftTile
                key={id}
                file={item.file}
                name={item.input.name}
                next={name(item)}
                id={id}
                observe={rows.length > 32 ? observe : undefined}
                selected={keySet.has(id)}
                issue={issue}
                incomplete={current && !!issue}
              />
            )
          })}
          {drag && (
            <div
              className="rubber"
              style={{ left: drag.left, top: drag.top, width: drag.width, height: drag.height }}
            />
          )}
        </div>
        {perItem && (
          <div className="review-items">
            {rows.map((item) => (
              <button
                key={item.input.itemKey}
                className={item === d ? 'current' : ''}
                onClick={() => focus(item)}
              >
                <span className="ellipsis" data-full={item.input.relative}>
                  {item.input.relative && item.input.relative + '/'}
                  {item.input.name}
                </span>
                <ArrowRight size={15} />
                <span className="ellipsis">{name(item)}</span>
                <small className={missing(item) ? 'red' : 'muted'}>
                  {missing(item) ||
                    (lookup(item)?.conflict === 'same'
                      ? tr('重复待确认')
                      : lookup(item)?.conflict
                        ? tr('将自动编号')
                        : tr('符合要求'))}
                </small>
              </button>
            ))}
          </div>
        )}
        <section className="review-fields">
          <label>
            <span>{tr('内容描述')}</span>
            <input
              className="field"
              autoFocus
              data-initial-focus
              placeholder={
                group.some((d) => d.input.title !== title)
                  ? tr('多种描述，输入可统一修改')
                  : tr('描述画面内容，或沿用已有合规名')
              }
              value={title}
              maxLength={120}
              onChange={(e) => apply((d) => ({ ...d, input: { ...d.input, title: e.target.value } }))}
            />
          </label>
          {showSource ? (
            <label>
              <span>{tr('来源')}</span>
              <input
                className="field"
                placeholder={tr('确认素材来源')}
                value={source}
                maxLength={100}
                onChange={(e) =>
                  apply((d) => ({ ...d, sourceEdited: true, input: { ...d.input, source: e.target.value } }))
                }
              />
            </label>
          ) : (
            <button
              className="source-link muted"
              onClick={() => apply((d) => ({ ...d, sourceEdited: true, input: { ...d.input, source } }))}
            >
              {tr('来源')}　{source}
            </button>
          )}
          <div>
            <span>{tr('已选标签')}</span>
            <div className="tag-line">
              {shared.map((t) => (
                <button
                  className="token"
                  key={t.id}
                  onClick={() => setTags(shared.filter((x) => x !== t).map((x) => x.id))}
                >
                  <TagName tag={t} />
                  <X size={15} />
                </button>
              ))}
              <Icon title={tr('选择上传标签')} onClick={() => showTags(true)}>
                <Plus size={18} />
              </Icon>
            </div>
          </div>
          {invalid.length > 0 && (
            <button
              className="red"
              onClick={() => apply((d) => ({ ...d, added: d.added.filter((id) => !invalid.includes(id)) }))}
            >
              {tr('移除')} {invalid.length} {tr('个已失效标签并重新预检')}
            </button>
          )}
          {!!suggestions.length && (
            <div>
              <span>{tr('推荐标签')}</span>
              <div className="tag-line">
                {suggestions.map((t) => (
                  <button className="pill" key={t.id} onClick={() => chooseTag(t)}>
                    <Plus size={16} />
                    {t.name}
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>
        <section className="review-names">
          <div className="row">
            <span className="grow">{tr('文件命名')}{isMixed ? (' ' + tr('· 多种方式')) : ''}</span>
            <Segment
              label={tr('文件命名')}
              value={original ? 'original' : 'auto'}
              options={{ auto: tr('自动命名'), original: tr('保留原名') }}
              set={(naming) => apply((d) => ({ ...d, input: { ...d.input, naming } }))}
            />
          </div>
          <div className="row">
            <span className="muted ellipsis" data-full={v.name}>
              {v.name}
            </span>
            <ArrowRight size={19} />
            <span className="ellipsis" data-full={name(d)}>
              {name(d)}
            </span>
          </div>
          {plan?.conflict === 'same' && (
            <p className="muted">
              {tr('内容重复，默认跳过 ·')} {plan.path} / {plan.existingName}
            </p>
          )}
          {plan?.conflict === 'name' && <p className="muted">{tr('同名文件将自动编号，保留两份')}</p>}
        </section>
        {group.length > 1 && new Set(group.map((d) => JSON.stringify(lookup(d)?.input?.tags))).size > 1 && (
          <p className="muted">{tr('当前仅展示共同标签。不同项目的单独标签将保留，可逐项核对。')}</p>
        )}
        {info && <p className="muted">{info}</p>}
        {(state.problem || error) && (
          <p role="alert" className="red">
            {state.problem || error}{' '}
            <button
              onClick={() => {
                reload(tick + 1)
                void checkFiles()
              }}
            >
              {tr('重试')}
            </button>
          </p>
        )}
      </div>
      <footer className="row">
        <button
          className="blue"
          onClick={() => {
            if (perItem || chosen.length) {
              select([])
              detail(false)
            } else focus(rows[0])
          }}
        >
          {perItem || chosen.length ? tr('整批编辑') : tr('逐项编辑')}
        </button>
        {state.checking ? (
          <button className="muted" onClick={pauseChecking}>
            <LoaderCircle className="spinner" size={15} />
            {tr('暂停校验')}
          </button>
        ) : state.paused ? (
          <button className="blue" onClick={() => void checkFiles()}>
            {tr('继续校验')}
          </button>
        ) : null}
        {incomplete.length > 0 && (
          <button className="red ellipsis" onClick={() => focus(incomplete[0])}>
            {incomplete.length} {tr('项 ·')} {missing(incomplete.includes(d) ? d : incomplete[0])}
          </button>
        )}
        <span className="grow" />
        <button className="pill" onClick={() => discard(true)}>
          {tr('取消')}
        </button>
        <button className="pill primary" disabled={!ready.length || busy} onClick={submit}>
          {tr('上传')} {quantity(ready.length, '项')}
        </button>
      </footer>
      {places && (
        <Modal title={tr('选择上传位置')} className="directory-modal" close={() => locate(false)}>
          <Directory
            title={tr('选择上传位置')}
            value={v.folder}
            set={(folder) => {
              apply((d) => ({ ...d, mode: undefined, input: { ...d.input, folder, pending: !folder } }))
              locate(false)
              message(tr('已重算目标规则，保留人工填写的内容。请核对来源和标签。'))
            }}
            back={() => locate(false)}
          />
        </Modal>
      )}
      {tags && <TagPicker chosen={shared.map((t) => t.id)} change={setTags} close={() => showTags(false)} />}
      {confirm && (
        <Prompt
          title={tr('放弃未提交的整理？')}
          detail={tr('此批还有') + ' ' + rows.length + ' ' + tr('项。关闭整理窗口可保留草稿。')}
          danger
          action={tr('放弃整理')}
          close={() => discard(false)}
          submit={() => run(cancel())}
        />
      )}
    </Modal>
  )
}
