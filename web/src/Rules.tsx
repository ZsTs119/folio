import { tr, systemMessage } from './i18n/locale'
import { useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link2, RotateCcw } from 'lucide-react'
import { api, notify, refresh, run, type Folder } from './model'
import { useLib } from './Workspace'
import { Choice } from './Choices'
import { TagTokens } from './Tags'
import { Icon, Prompt } from './ui'

export type Rules = {
  source: string
  tags: string[]
  suggest: string[]
  groups: string[]
  template: string
  status: string
  requireTitle: boolean
  requireTags: boolean
  requireSource: boolean
}
type Patch = Partial<Rules> & { inherit?: boolean }
export type RuleInfo = {
  version: string
  local: Patch
  parent: Rules
  effective: Rules
  origins: Partial<Record<keyof Rules, string>>
  parentOrigins: Partial<Record<keyof Rules, string>>
  affected: number
}
export const defaults: Rules = {
  source: '',
  tags: [],
  suggest: [],
  groups: [],
  template: '内容描述_序号',
  status: 'none',
  requireTitle: false,
  requireTags: false,
  requireSource: false,
}
export function RulesPanel({ folder: f }: { folder: Folder }) {
  const s = useLib()
  const info = useQuery({
    queryKey: ['library', s.user.id, s.user.role, 'rules', f.id],
    queryFn: ({ signal }) => api<RuleInfo>('/folders/' + f.id + '/rules', 'GET', undefined, signal),
  })
  if (!info.data)
    return info.isError ? (
      <button className="blue" onClick={() => info.refetch()}>
        {tr('未能读取规则，重试')}
      </button>
    ) : (
      <p className="muted">{tr('正在读取规则…')}</p>
    )
  return <RuleEditor f={f} saved={info.data} />
}
function RuleEditor({ f, saved }: { f: Folder; saved: RuleInfo }) {
  const s = useLib()
  const [draft, edit] = useState<{ local: Patch; version: string }>()
  const [confirm, ask] = useState(false)
  const [busy, working] = useState(false)
  const local = draft?.local || saved.local
  const inherit = local.inherit !== false
  const active = { ...(inherit ? saved.parent : defaults), ...local }
  const change = (patch: Patch) =>
    edit({ version: draft?.version || saved.version, local: { ...local, ...patch } })
  function field(k: keyof Rules, label: string, node: ReactNode) {
    const own = local[k] !== undefined,
      origin = inherit ? s.tree.folders.find((d) => d.id === saved.parentOrigins[k]) : null
    const source = own ? tr('本级') : origin ? tr('继承自') + ' ' + origin.name : tr('系统默认')
    return (
      <div key={k} className="rule-field">
        <div className="rule-label">
          <span>{label}</span>
          <small data-full={source} className="muted ellipsis">
            {!own && origin && <Link2 size={13} />} {source}
          </small>
        </div>
        <div className="grow">{node}</div>
        {s.admin && own && (
          <Icon
            title={(inherit && f.parent ? tr('恢复继承') : tr('恢复默认')) + ' · ' + label}
            onClick={() => change({ [k]: undefined })}
          >
            <RotateCcw size={15} />
          </Icon>
        )}
      </div>
    )
  }
  async function save() {
    if (busy) return
    working(true)
    try {
      await api('/folders/' + f.id + '/rules', 'PUT', { version: draft?.version, local })
      refresh()
      notify(tr('规则已保存，已有素材保持原样'))
      edit(undefined)
      s.showRules(false)
    } finally {
      working(false)
      ask(false)
    }
  }
  return (
    <section className="rules-panel">
      {!s.admin && <p className="muted">{tr('当前生效的上传要求 · 仅管理员可修改')}</p>}
      <fieldset disabled={!s.admin}>
        {f.parent && (
          <div className="row">
            <strong className="grow">{tr('继承上级规则')}</strong>
            <button
              type="button"
              role="switch"
              aria-label={tr('继承上级规则')}
              aria-checked={inherit}
              onClick={() => change({ inherit: !inherit })}
            >
              <i />
            </button>
          </div>
        )}
        {field(
          'tags',
          tr('默认标签'),
          <TagTokens value={active.tags} set={(tags) => change({ tags })} label={tr('添加默认标签')} />,
        )}
        {field(
          'suggest',
          tr('推荐标签'),
          <TagTokens value={active.suggest} set={(suggest) => change({ suggest })} label={tr('添加推荐标签')} />,
        )}
        {field(
          'source',
          tr('来源'),
          <input
            aria-label={tr('默认来源')}
            className="field"
            placeholder={tr('由上传人填写')}
            value={active.source}
            onChange={(e) => change({ source: e.target.value })}
          />,
        )}
        {/* Close anchored menus when the drawer collapses, retaining rule values and dialogs. */}
        {s.right &&
          field(
            'template',
            tr('命名模板'),
            <Choice
              label={tr('命名模板')}
              options={Object.fromEntries(
                ['内容描述_序号', '内容描述', '序号_内容描述', '保留原名'].map((k) => [k, systemMessage(k)]),
              )}
              value={active.template}
              set={(template) => change({ template })}
            />,
          )}
        <small className="muted">
          {tr('示例')}　
          {active.template === '保留原名'
            ? 'IMG_8421.MOV'
            : active.template.replace('内容描述', tr('海边领夹佩戴')).replace('序号', '001') + '.mov'}
        </small>
        {s.right &&
          field(
            'status',
            tr('初始状态'),
            <Choice
              label={tr('初始状态')}
              value={active.status}
              options={{ none: tr('未标记'), candidate: tr('候选') }}
              set={(status) => change({ status })}
            />,
          )}
        <h3>{tr('上传时必填')}</h3>
        {(['requireTitle', 'requireTags', 'requireSource'] as const).map((k, i) =>
          field(
            k,
            [tr('内容描述'), tr('内容标签'), tr('来源')][i],
            <input
              type="checkbox"
              aria-label={tr('必填') + [tr('内容描述'), tr('内容标签'), tr('来源')][i]}
              checked={active[k]}
              onChange={(e) => change({ [k]: e.target.checked })}
            />,
          ),
        )}
        {!!s.tree.groups.length &&
          field(
            'groups',
            tr('必选维度'),
            <div className="tag-line">
              {s.tree.groups.map((g) => (
                <button
                  key={g.id}
                  className="token"
                  aria-pressed={active.groups.includes(g.id)}
                  onClick={() =>
                    change({
                      groups: active.groups.includes(g.id)
                        ? active.groups.filter((k) => k !== g.id)
                        : [...active.groups, g.id],
                    })
                  }
                >
                  {g.name}
                </button>
              ))}
            </div>,
          )}
      </fieldset>
      {s.admin && (
        <footer className="dialog-actions">
          <button
            className="pill"
            onClick={() => {
              edit(undefined)
              s.showRules(false)
            }}
          >
            {tr('取消')}
          </button>
          <button className="pill primary" disabled={!draft || busy} onClick={() => ask(true)}>
            {tr('保存规则')}
          </button>
        </footer>
      )}
      {draft && draft.version !== saved.version && (
        <p className="red">
          {tr('上级或本级已修改，请核对后重新编辑。')}<button onClick={() => edit(undefined)}>{tr('读取最新规则')}</button>
        </p>
      )}
      {confirm && (
        <Prompt
          title={tr('保存上传规则？')}
          detail={
            tr('范围为本级及继承规则的下级，共') + ' ' +
            saved.affected +
            ' ' + tr('个目录。仅影响后续上传，已覆盖的字段保留，已有文件不变。')
          }
          close={() => ask(false)}
          submit={() => run(save())}
          action={tr('保存规则')}
        />
      )}
    </section>
  )
}
