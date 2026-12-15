import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, Check, ChevronRight, File, Folder, LoaderCircle, Plus, X } from 'lucide-react'
import { api, clock, folderLabel, locationPath, notify, run, save, type Tag } from './model'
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
  removeDraft,
  type Draft,
  type Plan,
} from './drafts'
import { submitFiles } from './transfer'

function LocalPreview({ d }: { d: Draft }) {
  const file = d.file
  const [link, set] = useState('')
  const [duration, length] = useState(0)
  function size(w: number, h: number) {
    if (w > 0 && h > 0 && w !== h) {
      const orientation = w > h ? '横版' : '竖版'
      if (d.orientation !== orientation) updateRows([d.input.itemKey], (row) => ({ ...row, orientation }))
    }
  }
  useEffect(() => {
    if (!file || !file.type.match(/^(image|video)\//)) return
    const href = URL.createObjectURL(file)
    set(href)
    return () => URL.revokeObjectURL(href)
  }, [file])
  return link ? (
    <>
      {file?.type.startsWith('video/') ? (
        <video
          preload="metadata"
          muted
          playsInline
          src={link + '#t=0.1'}
          onLoadedMetadata={(e) => {
            length(e.currentTarget.duration)
            size(e.currentTarget.videoWidth, e.currentTarget.videoHeight)
          }}
        />
      ) : (
        <img
          src={link}
          alt=""
          draggable={false}
          onLoad={(e) => size(e.currentTarget.naturalWidth, e.currentTarget.naturalHeight)}
        />
      )}
      {duration > 0 && Number.isFinite(duration) && <small className="timing">{clock(duration)}</small>}
    </>
  ) : (
    <>
      <File size={29} />
      <small className="ellipsis">{d.input.name}</small>
    </>
  )
}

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
  const strip = useRef<HTMLDivElement>(null)
  const uploader = useRef<HTMLInputElement>(null)
  const origin = useRef(0)
  const readyToCheck = rows.filter((d) => !d.error && d.file && d.input.digest)
  const requests = readyToCheck.map((d) => {
    const last = results.map.get(d.input.itemKey)
    const path = locationPath(s.tree.folders, d.input.folder)
      .map((f) => f.name)
      .concat(d.input.relative.split('/'))
      .filter(Boolean)
      .slice(-1)
    const resolved = last?.input?.folder === d.input.folder && last.input.relative === d.input.relative
    if (last?.rules?.tags && resolved && d.added.some((id) => !s.tree.tags.some((t) => t.id === id))) {
      return { ...d.input, tags: d.added }
    }
    return requestOf(d, resolved && last.rules?.tags ? last.rules : undefined, s.tree.tags, path)
  })
  const signature = JSON.stringify(requests)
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
          if (!controller.signal.aborted) report(e.message || '预检失败')
        })
    }, 180)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [signature, tick])
  const close = () => {
    drafts.setState({ active: '' })
    if (rows.length) notify('已保留草稿，可从上传任务继续整理')
  }
  useEffect(() => {
    if (!rows.length) drafts.setState({ active: '' })
  }, [rows.length])
  if (!rows.length) return null
  const chosen = rows.filter((d) => keys.includes(d.input.itemKey))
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
    if (!d.file) return '请重选本地文件'
    if (!d.input.digest) return state.paused ? '已暂停校验' : '正在计算摘要'
    if (!current) return error || '预检中'
    return lookup(d)?.missing.join('、') || ''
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
      message('已提交 ' + ready.length + ' 项，其余项目保留在本批次。')
      focus(incomplete[0])
    }
    working(false)
  }
  async function cancel() {
    for (const d of rows) {
      if (d.taskID)
        await api('/uploads/' + d.taskID, 'DELETE').catch((e) => {
          if (e?.code !== 404) throw e
        })
      removeDraft(d.input.itemKey)
    }
    drafts.setState({ active: '' })
  }
  const name = (d: Draft) => lookup(d)?.next || d.input.name
  const key = v.itemKey
  return (
    <Modal title="整理上传" close={close} className="review">
      <header className="row">
        <h1>整理上传</h1>
        <span className="muted grow">
          {rows.length} {kind}
          {chosen.length && chosen.length !== rows.length ? ' · 已选 ' + chosen.length + ' 项' : ''}
        </span>
        <Icon title="稍后整理" onClick={close}>
          <X size={24} />
        </Icon>
      </header>
      <div className="review-scroll">
        <div className="row">
          <button className="review-location" onClick={() => locate(true)}>
            <Folder size={23} />
            <span className="ellipsis">
              {location === 'mixed'
                ? '多个位置'
                : !location && !v.pending
                  ? '选择上传位置'
                  : folderLabel(s.tree.folders, location)}
            </span>
            <ChevronRight size={17} />
          </button>
          {!location && !v.pending && (
            <button
              className="blue"
              onClick={() => apply((d) => ({ ...d, input: { ...d.input, pending: true } }))}
            >
              放入待整理
            </button>
          )}
        </div>
        {plan?.hint && <p className="muted hint">{plan.hint}</p>}
        {!!plan?.rules?.groups?.length && (
          <p className="muted hint">
            必选标签维度　
            {plan.rules.groups
              .map((id) => s.tree.groups.find((g) => g.id === id)?.name || '已变更')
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
              重选本地文件
            </button>
            <span className="muted">将按名称、大小和摘要匹配</span>
          </div>
        )}
        <div
          className="review-strip"
          ref={strip}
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
          {rows.map((item, i) => {
            const id = item.input.itemKey
            return (
              <button
                data-draft={id}
                aria-label={item.input.name}
                key={id}
                aria-pressed={keys.includes(id)}
                title={item.input.name + ' → ' + name(item) + ' ' + missing(item)}
                className={current && missing(item) ? 'incomplete' : ''}
                onClick={(e) => {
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
                        ? keys.includes(id)
                          ? keys.filter((k) => k !== id)
                          : [...keys, id]
                        : keys.length === 1 && key === id && !perItem
                          ? []
                          : [id],
                    )
                  }
                }}
              >
                <LocalPreview d={item} />
                {keys.includes(id) && (
                  <i>
                    <Check size={14} />
                  </i>
                )}
                {current && missing(item) && <b>待补充</b>}
              </button>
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
                <span className="ellipsis" title={item.input.relative}>
                  {item.input.relative && item.input.relative + '/'}
                  {item.input.name}
                </span>
                <ArrowRight size={15} />
                <span className="ellipsis">{name(item)}</span>
                <small className={missing(item) ? 'red' : 'muted'}>
                  {missing(item) ||
                    (lookup(item)?.conflict === 'same'
                      ? '重复待确认'
                      : lookup(item)?.conflict
                        ? '将自动编号'
                        : '符合要求')}
                </small>
              </button>
            ))}
          </div>
        )}
        <section className="review-fields">
          <label>
            <span>内容描述</span>
            <input
              className="field"
              autoFocus
              placeholder={
                group.some((d) => d.input.title !== title)
                  ? '多种描述，输入可统一修改'
                  : '描述画面内容，或沿用已有合规名'
              }
              value={title}
              maxLength={120}
              onChange={(e) => apply((d) => ({ ...d, input: { ...d.input, title: e.target.value } }))}
            />
          </label>
          {showSource ? (
            <label>
              <span>来源</span>
              <input
                className="field"
                placeholder="确认素材来源"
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
              来源　{source}
            </button>
          )}
          <div>
            <span>已选标签</span>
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
              <Icon title="选择上传标签" onClick={() => showTags(true)}>
                <Plus size={18} />
              </Icon>
            </div>
          </div>
          {invalid.length > 0 && (
            <button
              className="red"
              onClick={() => apply((d) => ({ ...d, added: d.added.filter((id) => !invalid.includes(id)) }))}
            >
              移除 {invalid.length} 个已失效标签并重新预检
            </button>
          )}
          {!!suggestions.length && (
            <div>
              <span>推荐标签</span>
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
            <span className="grow">文件命名{isMixed ? ' · 多种方式' : ''}</span>
            <Segment
              label="文件命名"
              value={original ? 'original' : 'auto'}
              options={{ auto: '自动命名', original: '保留原名' }}
              set={(naming) => apply((d) => ({ ...d, input: { ...d.input, naming } }))}
            />
          </div>
          <div className="row">
            <span className="muted ellipsis" title={v.name}>
              {v.name}
            </span>
            <ArrowRight size={19} />
            <span className="ellipsis" title={name(d)}>
              {name(d)}
            </span>
          </div>
          {plan?.conflict === 'same' && (
            <p className="muted">
              内容重复，默认跳过 · {plan.path} / {plan.existingName}
            </p>
          )}
          {plan?.conflict === 'name' && <p className="muted">同名文件将自动编号，保留两份</p>}
        </section>
        {group.length > 1 && new Set(group.map((d) => JSON.stringify(lookup(d)?.input?.tags))).size > 1 && (
          <p className="muted">当前仅展示共同标签。不同项目的单独标签将保留，可逐项核对。</p>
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
              重试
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
          {perItem || chosen.length ? '整批编辑' : '逐项编辑'}
        </button>
        {state.checking ? (
          <button className="muted" onClick={pauseChecking}>
            <LoaderCircle className="spinner" size={15} />
            暂停校验
          </button>
        ) : state.paused ? (
          <button className="blue" onClick={() => void checkFiles()}>
            继续校验
          </button>
        ) : null}
        {incomplete.length > 0 && (
          <button className="red ellipsis" onClick={() => focus(incomplete[0])}>
            {incomplete.length} 项 · {missing(incomplete.includes(d) ? d : incomplete[0])}
          </button>
        )}
        <span className="grow" />
        <button className="pill" onClick={() => discard(true)}>
          取消
        </button>
        <button className="pill primary" disabled={!ready.length || busy} onClick={submit}>
          上传 {ready.length} 项
        </button>
      </footer>
      {places && (
        <Modal title="选择上传位置" className="directory-modal" close={() => locate(false)}>
          <Directory
            title="选择上传位置"
            value={v.folder}
            set={(folder) => {
              apply((d) => ({ ...d, mode: undefined, input: { ...d.input, folder, pending: !folder } }))
              locate(false)
              message('已重算目标规则，保留人工填写的内容。请核对来源和标签。')
            }}
            back={() => locate(false)}
          />
        </Modal>
      )}
      {tags && <TagPicker chosen={shared.map((t) => t.id)} change={setTags} close={() => showTags(false)} />}
      {confirm && (
        <Prompt
          title="放弃未提交的整理？"
          detail={'此批还有 ' + rows.length + ' 项。关闭整理窗口可保留草稿。'}
          danger
          action="放弃整理"
          close={() => discard(false)}
          submit={() => run(cancel())}
        />
      )}
    </Modal>
  )
}
