import { tr } from './i18n/locale'
import { useEffect, useState } from 'react'
import { Pencil, Plus, Play, X } from 'lucide-react'
import { api, clock, notify, post, refresh, RequestError, run, type Asset } from './model'
import { useLib } from './Workspace'
import { Modal, Icon } from './ui'
const labels = {
  get title() { return tr('画面描述') },
  get purpose() { return tr('用途') },
  get sound() { return tr('声音说明') },
  get source() { return tr('来源') },
  get limits() { return tr('限制') },
  get note() { return tr('备注') },
}
const fields = Object.keys(labels) as (keyof typeof labels)[]
function timestamp(ms: number) {
  return (
    clock(ms / 1000) +
    (ms % 1000
      ? '.' +
        String(ms % 1000)
          .padStart(3, '0')
          .replace(/0+$/, '')
      : '')
  )
}
function track(a: Asset) {
  if (a.details.tracks === 0) return tr('无音轨')
  return a.details.codec
    ? [
        a.details.tracks && a.details.tracks + ' ' + tr('条'),
        a.details.codec,
        a.details.channels && a.details.channels + ' ' + tr('声道'),
      ]
        .filter(Boolean)
        .join(' · ')
    : tr('未解析')
}
export function Metadata({ file: a }: { file: Asset }) {
  const s = useLib()
  const open = () => s.ask({ type: 'metadata', file: a })
  return (
    <section className="asset-metadata">
      <header className="row">
        <h3 className="grow">{tr('素材说明')}</h3>
        <Icon title={tr('编辑素材说明和备注')} onClick={open}>
          <Pencil size={17} />
        </Icon>
      </header>
      <dl>
        {[
          [tr('规范文件名'), a.name],
          [tr('来源文件名'), a.original || tr('未记录')],
          [
            tr('编号'),
            a.code || a.name.match(/HYB[-_ ]?[a-z]{0,6}[-_ ]?\d{1,16}(?:[-_]\d{1,6})?/i)?.[0] || tr('未记录'),
          ],
          ...(a.width && a.height
            ? [[tr('画幅'), a.width === a.height ? tr('方形') : a.width > a.height ? tr('横版') : tr('竖版')]]
            : []),
          ...(['audio', 'video'].includes(a.kind) ? [[tr('音轨'), track(a)]] : []),
          ...fields.map((k) => [labels[k], a[k]]),
        ].map(
          ([name, value]) =>
            value && (
              <div key={name}>
                <dt>{name}</dt>
                <dd>{value}</dd>
              </div>
            ),
        )}
      </dl>
      {a.clips.length > 0 && <h3>{tr('推荐片段')}</h3>}
      {a.clips.map((v, i) => (
        <button className="clip blue" key={i} onClick={() => s.reveal(a, v.start / 1000)}>
          <Play size={15} />
          {timestamp(v.start)} – {timestamp(v.end)} {v.label}
        </button>
      ))}
      {a.state !== 'ready' && (
        <p className="muted">
          {tr('原件已校验 ·')}{' '}
          {a.state === 'queued' ? (
            tr('预览处理中')
          ) : (
            <>
              {tr('预览生成失败')}{' '}
              <button
                className="blue"
                onClick={() => run(post('/assets/' + a.id + '/preview').then(refresh))}
              >
                {tr('重试预览')}
              </button>
            </>
          )}
        </p>
      )}
      <button className="pill" onClick={open}>
        {tr('编辑说明与备注')}
      </button>
    </section>
  )
}
export function MetadataEditor({ initial, close }: { initial: Asset; close: () => void }) {
  const [base, reset] = useState(initial)
  const [draft, edit] = useState(initial)
  const [remote, compare] = useState<Asset>()
  const [error, report] = useState('')
  const [busy, setBusy] = useState(false)
  const s = useLib()
  const live = s.items.find((file) => file.id === initial.id)
  useEffect(() => {
    if (!busy && live && live.revision > Math.max(base.revision, remote?.revision ?? 0)) {
      compare(live)
      report(tr('其他人已修改。核对差异后可保留本地修改并重新提交。'))
    }
  }, [live, base.revision, busy, remote?.revision])
  const path = '/assets/' + base.id
  const keys = [...fields, 'clips' as const]
  function render(value: Asset, k: (typeof keys)[number]) {
    return k === 'clips'
      ? value.clips.map((v) => v.start / 1000 + '–' + v.end / 1000 + ' ' + v.label).join('、')
      : value[k]
  }
  const changes = keys.filter((k) => JSON.stringify(draft[k]) !== JSON.stringify(base[k]))
  async function save() {
    if (busy || remote) return
    setBusy(true)
    try {
      await api(path, 'PATCH', {
        revision: base.revision,
        ...Object.fromEntries(changes.map((k) => [k, draft[k]])),
      })
      refresh()
      notify(tr('已保存素材说明'))
      close()
    } catch (e) {
      if (e instanceof RequestError && e.code === 409) {
        compare(await api<Asset>(path))
        report(tr('其他人已修改。核对差异后可保留本地修改并重新提交。'))
      } else report((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal title={tr('编辑素材说明')} className="metadata-editor prompt picker-form" close={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          run(save())
        }}
      >
        <header className="row">
          <h2 className="grow ellipsis" data-full={initial.name}>
            {initial.name}
          </h2>
          <Icon title={tr('关闭')} onClick={close}>
            <X size={18} />
          </Icon>
        </header>
        <div className="picker-fields">
          {fields.map((k) => (
            <label key={k}>
              {labels[k]}
              <textarea
                className="field"
                rows={k === 'note' ? 4 : 2}
                maxLength={k === 'title' ? 120 : k === 'source' ? 100 : 4000}
                value={draft[k]}
                onChange={(e) => edit({ ...draft, [k]: e.target.value })}
              />
            </label>
          ))}
          {['video', 'audio'].includes(initial.kind) && initial.duration > 0 && (
            <section>
              <h3>{tr('推荐片段（秒）')}</h3>
              {draft.clips.map((v, i) => (
                <div className="row clip-fields" key={i}>
                  {(['start', 'end'] as const).map((k) => (
                    <input
                      data-tip={k === 'start' ? tr('开始秒数') : tr('结束秒数')}
                      aria-label={k === 'start' ? tr('开始秒数') : tr('结束秒数')}
                      className="field"
                      key={k}
                      type="number"
                      step="0.001"
                      min={k === 'start' ? 0 : (v.start + 1) / 1000}
                      max={initial.duration / 1000}
                      required
                      value={v[k] / 1000}
                      onChange={(e) =>
                        edit({
                          ...draft,
                          clips: draft.clips.map((c, j) =>
                            j === i ? { ...c, [k]: Math.round(+e.target.value * 1000) } : c,
                          ),
                        })
                      }
                    />
                  ))}
                  <input
                    aria-label={tr('片段说明')}
                    placeholder={tr('片段说明')}
                    className="field grow"
                    value={v.label}
                    onChange={(e) =>
                      edit({
                        ...draft,
                        clips: draft.clips.map((c, j) => (j === i ? { ...c, label: e.target.value } : c)),
                      })
                    }
                  />
                  <Icon
                    title={tr('移除片段')}
                    onClick={() => edit({ ...draft, clips: draft.clips.filter((_, j) => j !== i) })}
                  >
                    <X size={17} />
                  </Icon>
                </div>
              ))}
              <button
                type="button"
                className="blue"
                onClick={() =>
                  edit({ ...draft, clips: [...draft.clips, { start: 0, end: initial.duration, label: '' }] })
                }
              >
                <Plus size={16} />
                {tr('添加片段')}
              </button>
            </section>
          )}
          {error && (
            <p className="red" role="alert">
              {error}
            </p>
          )}
          {remote && (
            <div className="conflict-review">
              {keys
                .filter((k) => render(remote, k) !== render(base, k))
                .map((k) => (
                  <section key={k}>
                    <b>{k === 'clips' ? tr('推荐片段') : labels[k]}</b>
                    <p>{tr('原先')}　{render(base, k) || tr('空')}</p>
                    <p>{tr('现在')}　{render(remote, k) || tr('空')}</p>
                    <p>{tr('本地')}　{render(draft, k) || tr('空')}</p>
                    <button className="blue" type="button" onClick={() => edit({ ...draft, [k]: remote[k] })}>
                      {tr('采用现在的内容')}
                    </button>
                  </section>
                ))}
              <button
                className="pill"
                type="button"
                onClick={() => {
                  edit({ ...remote, ...Object.fromEntries(changes.map((k) => [k, draft[k]])) })
                  reset(remote)
                  compare(undefined)
                  report('')
                }}
              >
                {tr('已核对，合并修改')}
              </button>
            </div>
          )}
        </div>
        <footer>
          <button type="button" className="pill" onClick={close}>
            {tr('取消')}
          </button>
          <button className="pill primary" disabled={busy || !changes.length || !!remote}>
            {tr('保存')}
          </button>
        </footer>
      </form>
    </Modal>
  )
}
