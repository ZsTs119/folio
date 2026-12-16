import { tr, quantity, language } from './i18n/locale'
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Copy, Download, RotateCw, X } from 'lucide-react'
import { api, human, post, receiveFile, original, localSave, canStream, type DownloadTarget } from './model'
import { Icon, Modal } from './ui'
import { useLib } from './Workspace'
import { copyText } from './links'
import { checkDownload } from './selection'

export type DeliveryFile = {
  id: string
  name: string
  path: string
  kind: string
  part: string
  retired: boolean
  restricted: boolean
  bytes: number
  skip?: string
}
export type Manifest = {
  files: DeliveryFile[]
  packs: { ids: string[]; bytes: number }[]
  selected: number
  available: number
  restricted: number
  retired: number
  skipped: number
}
const roles = { get video() { return tr('视频') }, get landscape() { return tr('横版封面') }, get portrait() { return tr('竖版封面') }, get copy() { return tr('发布文案') } }
export function classifyFiles(list: DeliveryFile[]) {
  return Object.entries(roles).map(([key, label]) => {
    const entries = list.filter((f) => f.part === key)
    return {
      key,
      label,
      entries,
      reason:
        entries.length === 0
          ? tr('未识别')
          : entries.length > 1
            ? tr('有') + ' ' + entries.length + ' ' + tr('份，请选择')
            : entries[0].restricted
              ? tr('无权读取')
              : entries[0].retired
                ? tr('已弃用')
                : '',
    }
  })
}
function Disclosure({ title, items, style }: { title: string; items: () => ReactNode; style?: string }) {
  const [open, setOpen] = useState(false)
  return (
    <details className={style} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{title}</summary>
      {open && items()}
    </details>
  )
}
function DeliveryRows({ rows, render }: { rows: DeliveryFile[]; render: (file: DeliveryFile) => ReactNode }) {
  const [page, go] = useState(0)
  const count = Math.ceil(rows.length / 50)
  const current = Math.max(0, Math.min(page, count - 1))
  return (
    <>
      {rows.slice(current * 50, current * 50 + 50).map(render)}
      {count > 1 && (
        <nav className="row batch-pages" aria-label={tr('交付文件分页')}>
          <button type="button" className="blue" disabled={!current} onClick={() => go(current - 1)}>
            {tr('上一页')}
          </button>
          <small className="muted">
            {current + 1} / {count}
          </small>
          <button
            type="button"
            className="blue"
            disabled={current + 1 >= count}
            onClick={() => go(current + 1)}
          >
            {tr('下一页')}
          </button>
        </nav>
      )}
    </>
  )
}
export function DownloadPanel({ target }: { target: DownloadTarget }) {
  const s = useLib()
  const close = () => s.ask(null)
  const { release, ranges, ...scope } = target
  // A file chooser may outlive the panel, its origin collection or login.
  const guard = useRef<AbortController | null>(null)
  useLayoutEffect(() => {
    const controller = new AbortController()
    guard.current = controller
    return () => controller.abort()
  }, [target])
  const {
    data: p,
    isPending,
    refetch,
    isError,
  } = useQuery({
    queryKey: ['library', s.user.id, s.user.role, 'delivery', scope],
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    queryFn: ({ signal }) => api<Manifest>('/bundles/plan', 'POST', scope, signal),
    gcTime: 0,
    staleTime: 0,
  })
  const byId = useMemo(() => new Map(p?.files.map((f) => [f.id, f])), [p])
  const [sent, update] = useState<Record<string, { ok: boolean; label: string }>>({})
  const [confirmed, approve] = useState<Manifest>()
  const confirm = !!p && p === confirmed
  const [busy, set] = useState('')
  async function send(k: string, ids: string[], file?: DeliveryFile, copy = false, stream = false) {
    if (busy) return
    set(k)
    try {
      const name = file?.name || 'Folio-' + (Number(k) + 1) + '.zip'
      const { signal } = guard.current!
      const dest = stream ? await localSave(name) : undefined
      signal.throwIfAborted()
      await checkDownload(ids, ranges, signal)
      signal.throwIfAborted()
      if (copy && file) {
        const text = await api<{ text: string; truncated: boolean }>(
          '/assets/' + file.id + '/view/source',
          'GET',
          undefined,
          signal,
        )
        signal.throwIfAborted()
        if (text.truncated) throw Error(tr('文案超出读取上限，请下载后查看'))
        await copyText(text.text, tr('文案'))
      } else if (file) {
        await original(file, dest)
      } else {
        const result = await post<{ url: string }>('/bundles', { ...scope, ids })
        await receiveFile(result.url, name, p!.packs[Number(k)].bytes, true, dest)
      }
      update((v) => ({ ...v, [k]: { ok: true, label: copy ? tr('已读取') : tr('已发起') } }))
    } catch (e) {
      update((v) => ({
        ...v,
        [k]: { ok: false, label: (e as Error).name === 'AbortError' ? tr('已取消') : (e as Error).message || tr('发起失败') },
      }))
    } finally {
      set('')
    }
  }
  const need = !!p?.files.some((f) => f.retired && !f.restricted)
  const action = (k: string, ids: string[], label: string, file?: DeliveryFile, copy = false) => {
    const status = sent[k],
      ok = status?.ok
    const stream =
      !copy && (!file || !s.tree.direct) && canStream(file?.bytes ?? p?.packs[Number(k)]?.bytes ?? 0)
    return (
      <div className="download-action">
        <button
          type="button"
          className="pill"
          aria-busy={busy === k || undefined}
          aria-disabled={busy === k || undefined}
          disabled={
            (!!busy && busy !== k) || !!file?.restricted || (!confirm && (file ? file.retired : need))
          }
          onClick={() => send(k, ids, file, copy, stream)}
        >
          {status ? <RotateCw size={16} /> : copy ? <Copy size={16} /> : <Download size={16} />}
          {busy === k ? tr('正在准备…') : status ? (ok ? copy ? tr('再次复制') : tr('再次下载') : tr('重试')) : label}
        </button>
        {status && stream && (
          <button
            className="blue"
            aria-disabled={busy === k || undefined}
            disabled={(!!busy && busy !== k) || (!confirm && (file ? file.retired : need))}
            onClick={() => send(k, ids, file, false, false)}
          >
            {tr('使用浏览器下载')}
          </button>
        )}
        {status && <small className={ok ? 'muted' : 'red'}>{status.label}</small>}
      </div>
    )
  }
  function one(f: DeliveryFile, copy: boolean) {
    return (
      <div className="row delivery-file" key={f.id}>
        <span className="grow ellipsis" data-full={f.path + '/' + f.name}>
          {f.name}
        </span>
        {f.restricted ? (
          <small className="red">{tr('禁止下载')}</small>
        ) : (
          action((copy ? 'text:' : 'file:') + f.id, [f.id], copy ? tr('复制文案') : tr('单独下载'), f, copy)
        )}
      </div>
    )
  }
  return (
    <Modal className="prompt download-panel" title={release ? tr('作品交付') : tr('下载清单')} close={close}>
      <header className="row">
        <h2 className="grow">{release ? tr('作品交付') : tr('下载清单')}</h2>
        <Icon title={tr('关闭')} onClick={close}>
          <X size={19} />
        </Icon>
      </header>
      {isPending ? (
        <p>{tr('正在核对下载权限…')}</p>
      ) : isError ? (
        <button className="blue" onClick={() => refetch()}>
          {tr('暂时无法读取，请重试或重新选择')}
        </button>
      ) : (
        <>
          <div className="counts">
            <span>{tr('选中')} {quantity(p.selected, '项')}</span> <span>{tr('可下载')} {quantity(p.available, '项')}</span>{' '}
            <span>{tr('受限')} {quantity(p.restricted, '项')}</span> <span>{tr('跳过')} {quantity(p.skipped, '项')}</span>
          </div>
          {need && (
            <label className="red row">
              <input
                type="checkbox"
                checked={confirm}
                onChange={(e) => approve(e.target.checked ? p : undefined)}
              />
              {tr('包含已弃用的素材，确认仍要下载或复制')}
            </label>
          )}
          {release && (
            <section className="release-files">
              {classifyFiles(p.files).map(({ key, label, entries, reason }) => (
                <section key={key}>
                  <h3 className="row">
                    {label}
                    <small className={reason ? 'red' : 'muted'}>{reason}</small>
                  </h3>
                  <DeliveryRows rows={entries} render={(f) => one(f, key === 'copy')} />
                  {!entries.length && key !== 'video' && (
                    <Disclosure
                      title={tr('手动选择') + label}
                      items={() => (
                        <DeliveryRows
                          rows={p.files.filter((f) =>
                            key === 'copy'
                              ? f.kind === 'text' && !/\.(srt|vtt)$/i.test(f.name)
                              : f.kind === 'image',
                          )}
                          render={(f) => one(f, key === 'copy')}
                        />
                      )}
                    />
                  )}
                </section>
              ))}
              <small className="muted">
                {tr('按文件类型、画幅与名称归类。请核对版本、缺件和发布授权。其他可打包文件随整包交付。')}
              </small>
            </section>
          )}
          <DeliveryRows rows={p.files.filter((f) => f.skip && !f.restricted)} render={(f) => one(f, false)} />
          {p.restricted > 0 && (
            <Disclosure
              title={tr('受限文件 ·') + ' ' + p.restricted}
              items={() => (
                <DeliveryRows rows={p.files.filter((f) => f.restricted)} render={(f) => one(f, false)} />
              )}
            />
          )}
          {p.packs.length > 0 && (
            <h3>
              {release ? tr('整套发布包') : tr('打包下载')} · {quantity(p.packs.length, '包')}
            </h3>
          )}
          {p.packs.map((pack, i) => {
            return (
              <div className="row" key={i}>
                <Disclosure
                  style="pack"
                  title={(language() === 'en' ? 'Package ' + (i + 1) : '第 ' + (i + 1) + ' 包') + ' · ' + quantity(pack.ids.length, '项') + ' · ' + human(pack.bytes)}
                  items={() =>
                    pack.ids.map((id) => {
                      const f = byId.get(id)!
                      return (
                        <div
                          className="ellipsis muted"
                          data-full={(f.path ? f.path + '/' : '') + f.name}
                          key={id}
                        >
                          {f.path ? f.path + '/' : ''}
                          {f.name}
                        </div>
                      )
                    })
                  }
                />
                {action(
                  String(i),
                  pack.ids,
                  tr('下载'),
                  p.selected === 1 && scope.ids?.length === 1 ? p.files[0] : undefined,
                )}
              </div>
            )
          })}
          {!p.packs.length && <p className="muted">{tr('没有可打包的素材')}</p>}
          <small className="muted">{tr('下载由浏览器接收。如未完成，可单独重新发起对应分包。')}</small>
        </>
      )}
    </Modal>
  )
}
