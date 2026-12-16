import { tr, language, activityDetail } from './i18n/locale'
import { Choice, Segment } from './Choices'
import { LoginWall, useWallpaper } from './LoginWall'
import { landscape, sceneKeys, scenes, wallpaperScene, type WallpaperMode } from './wallpaper'
import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  Brush,
  ChevronDown,
  ChevronRight,
  Clock3,
  KeyRound,
  Maximize2,
  MoreHorizontal,
  Pencil,
  Plus,
  Search,
  Shield,
  User,
  Users,
  X,
} from 'lucide-react'
import {
  statuses,
  type Status,
  api,
  client,
  post,
  refresh,
  notify,
  run,
  type Member,
  type Prefs,
  type Scene,
  type User as Person,
} from './model'
import { useLib } from './Workspace'
import { Avatar, Dropdown, Icon, Modal, Prompt } from './ui'
import { forget, rememberUser } from './Login'
import './settings.css'
const entries = {
  get profile() { return tr('个人资料') },
  get look() { return tr('外观') },
  get security() { return tr('账号安全') },
  get members() { return tr('成员管理') },
  get activity() { return tr('操作记录') },
}
type Tab = keyof typeof entries
export default function Settings() {
  const s = useLib()
  const [tab, set] = useState<Tab>('profile')
  const close = () => s.setSettings(false)
  const link = (key: Tab, icon: React.ReactNode) => (
    <button
      className={'nav-row ' + (key === tab ? 'current' : '')}
      aria-current={key === tab ? 'page' : undefined}
      onClick={() => set(key)}
    >
      {icon}
      {entries[key]}
    </button>
  )
  return (
    <Modal title={tr('设置')} close={close} className="settings">
      <aside>
        <Icon title={tr('关闭设置')} onClick={close}>
          <X size={21} />
        </Icon>
        <nav aria-label={tr('设置分类')}>
          <button className="account-button" onClick={() => set('profile')}>
            <Avatar person={s.user} size={59} />
            <span>
              <b className="ellipsis" data-full={s.user.name}>
                {s.user.name}
              </b>
              <small>{s.admin ? tr('管理员') : tr('成员')}</small>
            </span>
          </button>
          <small>{tr('个人')}</small>
          {link('profile', <User />)}
          {link('look', <Brush />)}
          {link('security', <Shield />)}
          {s.admin && (
            <>
              <small>{tr('团队')}</small>
              {link('members', <Users />)}
              {link('activity', <Clock3 />)}
            </>
          )}
        </nav>
      </aside>
      <main key={tab}>
        <h1>{entries[tab]}</h1>
        {tab === 'profile' ? (
          <Profile />
        ) : tab === 'look' ? (
          <Appearance />
        ) : tab === 'security' ? (
          <Security />
        ) : tab === 'members' && s.admin ? (
          <Members />
        ) : s.admin ? (
          <History />
        ) : null}
      </main>
    </Modal>
  )
}
async function updateUser(data?: unknown) {
  if (data) await api('/me', 'PATCH', data)
  const u = await api<Person>('/me')
  client.setQueryData(['me'], u)
  refresh()
  await rememberUser(u)
}
function Profile() {
  const { user: u, logout } = useLib()
  const [name, set] = useState(u.name)
  const [edit, show] = useState(false)
  return (
    <div className="profile-form">
      <button onClick={() => show(true)} className="portrait-button" data-tip={tr('编辑头像')}>
        <Avatar person={u} size={118} />
        <span>{tr('编辑头像')}</span>
      </button>
      <a className="blue" href={u.source || 'https://github.com/ZsTs119/patchx-note-matter'} target="_blank" rel="noreferrer">
        Folio · {tr('源代码')} · AGPLv3
      </a>
      {edit && <EditAvatar close={() => show(false)} />}
      <label className="setting">
        <span>{tr('姓名')}</span>
        <input className="field" value={name} maxLength={40} onChange={(e) => set(e.target.value)} />
      </label>
      <div className="setting">
        <span>{tr('账号')}</span>
        <span className="selectable">{u.account}</span>
      </div>
      <div className="setting">
        <span>{tr('角色')}</span>
        <span>{u.role === 'admin' ? tr('管理员') : tr('成员')}</span>
      </div>
      <footer className="row">
        <button className="pill" onClick={() => run(logout())}>
          {tr('退出登录')}
        </button>
        <span className="grow" />
        <button
          className="pill primary"
          disabled={!name.trim() || name === u.name}
          onClick={() => run(updateUser({ name: name.trim() }).then(() => notify(tr('已保存'))))}
        >
          {tr('保存')}
        </button>
      </footer>
    </div>
  )
}
function EditAvatar({ close }: { close: () => void }) {
  const { user: u } = useLib()
  const [color, choose] = useState(u.color)
  const [reset, setReset] = useState(false)
  const [photo, set] = useState('')
  const [zoom, scale] = useState(1)
  const [busy, wait] = useState(false)
  useEffect(
    () => () => {
      if (photo) URL.revokeObjectURL(photo)
    },
    [photo],
  )
  async function apply() {
    wait(true)
    try {
      if (photo) {
        const img = new Image()
        img.src = photo
        await img.decode()
        const c = document.createElement('canvas')
        c.width = c.height = 480
        const edge = Math.min(img.naturalWidth, img.naturalHeight) / zoom
        c.getContext('2d')!.drawImage(
          img,
          (img.width - edge) / 2,
          (img.height - edge) / 2,
          edge,
          edge,
          0,
          0,
          480,
          480,
        )
        const file = await new Promise<Blob>((res, rej) =>
          c.toBlob((b) => (b ? res(b) : rej(new Error(tr('图片无法处理')))), 'image/jpeg', 0.92),
        )
        await api('/me/avatar', 'POST', file)
        await updateUser()
      } else await updateUser({ color, clearAvatar: reset })
      close()
    } finally {
      wait(false)
    }
  }
  return (
    <Modal title={tr('编辑头像')} close={close} className="edit-avatar">
      <h2>{tr('编辑头像')}</h2>
      {photo ? (
        <div className="crop">
          <img alt="" src={photo} style={{ scale: zoom }} />
        </div>
      ) : (
        <Avatar person={{ ...u, color, avatar: reset ? '' : u.avatar }} size={128} />
      )}
      <b>{u.name}</b>
      {photo && (
        <input
          type="range"
          aria-label={tr('裁剪尺寸')}
          min="1"
          max="3"
          step=".01"
          value={zoom}
          onChange={(e) => scale(+e.target.value)}
        />
      )}
      <div className="row">
        {[tr('海蓝'), tr('雾蓝'), tr('松绿'), tr('琥珀'), tr('暮紫'), tr('石墨')].map((c, n) => (
          <button
            key={c}
            data-tip={c}
            aria-label={c}
            className={n === color && !photo ? 'color-on' : ''}
            aria-pressed={n === color && !photo}
            onClick={() => {
              choose(n)
              set('')
              setReset(true)
            }}
          >
            <Avatar person={{ id: '', color: n, name: ' ', avatar: '' }} size={34} />
          </button>
        ))}
      </div>
      <label className="pill">
        {tr('上传照片…')}
        <input
          type="file"
          hidden
          accept="image/png,image/webp,image/jpeg"
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) {
              if (f.size > 12 << 20) {
                notify(tr('头像图片不能超过 12 MiB'))
                return
              }
              set(URL.createObjectURL(f))
              scale(1)
            }
          }}
        />
      </label>
      <footer className="dialog-actions">
        <button className="pill" onClick={close}>
          {tr('取消')}
        </button>
        <button className="pill primary" disabled={busy} onClick={() => run(apply())}>
          {tr('完成')}
        </button>
      </footer>
    </Modal>
  )
}
function WallpaperPreview({
  choice,
  mode,
  close,
}: {
  choice: string
  mode: WallpaperMode
  close: () => void
}) {
  const [selected, select] = useState(() => wallpaperScene(choice, new Date()))
  return (
    <Modal title={tr('登录壁纸预览')} close={close} className="wall-preview">
      <div className="lock">
        <Icon title={tr('关闭壁纸预览')} onClick={close} className="wall-close">
          <X size={20} />
        </Icon>
        <LoginWall choice={selected} mode={mode} />
        <Segment<Scene> label={tr('预览时段')} options={scenes} value={selected} set={select} />
      </div>
    </Modal>
  )
}

function Appearance() {
  const s = useLib(),
    p = s.user.preferences
  const [busy, set] = useState(false)
  async function prefs(patch: Prefs) {
    if (busy) return
    set(true)
    try {
      await updateUser({ preferences: patch })
    } finally {
      set(false)
    }
  }
  const { live, mode, choice } = useWallpaper(s.user)
  const [preview, showPreview] = useState(false)
  const reduced = mode === 'reduced'
  const note = reduced
    ? p.reduce
      ? tr('已开启减少动态效果，当前显示静态壁纸。')
      : tr('系统已开启减少动态效果，当前显示静态壁纸。')
    : mode === 'save'
      ? tr('当前网络下默认暂停，可在登录页手动播放。')
      : ''
  return (
    <div className="look">
      <div className="setting">
        <h3 className="grow">{tr('语言')}</h3>
        <Choice label={tr('语言')} value={p.locale ?? 'zh-CN'}
          options={{ auto: tr('跟随系统'), en: 'English', 'zh-CN': '简体中文' }}
          set={(locale) => run(prefs({ locale: locale as Prefs['locale'] }))} />
      </div>
      <h3>{tr('工作区主题')}</h3>
      <div className="theme-grid">
        {(['light', 'dark', 'auto'] as const).map((v, i) => (
          <button
            key={v}
            aria-pressed={(p.theme || 'auto') === v}
            className={(p.theme || 'auto') === v ? 'chosen' : ''}
            onClick={() => run(prefs({ theme: v }))}
          >
            <span className={'theme-mini ' + v}>
              <span />
              <div>
                {[...sceneKeys, ...sceneKeys].map((f, j) => (
                  <img key={j} src={landscape(f, mode).poster} alt="" />
                ))}
              </div>
            </span>
            {[tr('浅色'), tr('深色'), tr('跟随系统')][i]}
          </button>
        ))}
      </div>
      <div className="setting">
        <h3 className="grow">{tr('登录壁纸')}</h3>
        <button
          type="button"
          className="wall-zoom blue"
          aria-label={tr('预览登录壁纸')}
          data-tip={tr('预览登录壁纸')}
          onClick={() => showPreview(true)}
        >
          <Maximize2 size={15} />
          <span>{tr('预览')}</span>
        </button>
        <Choice
          label={tr('登录壁纸')}
          options={{ auto: tr('跟随时间'), ...scenes }}
          value={p.wallpaper || 'auto'}
          set={(v) => run(prefs({ wallpaper: v as Scene | 'auto' }))}
        />
      </div>
      <div className="theme-grid wall-grid">
        {sceneKeys.map((f) => (
          <button
            key={f}
            aria-pressed={p.wallpaper === f}
            className={p.wallpaper === f ? 'chosen' : ''}
            onClick={() => run(prefs({ wallpaper: f }))}
          >
            <img src={landscape(f, mode).poster} alt="" />
            {scenes[f]}
          </button>
        ))}
      </div>
      {preview && <WallpaperPreview choice={choice} mode={mode} close={() => showPreview(false)} />}
      <label className="setting live-wall-setting">
        <span>
          <span>{tr('动态壁纸')}</span>
          {note && (
            <small id="wall-note" className="muted">
              {note}
            </small>
          )}
        </span>
        <input
          type="checkbox"
          role="switch"
          aria-label={tr('动态壁纸')}
          aria-describedby={note ? 'wall-note' : undefined}
          checked={live && !reduced}
          disabled={busy || reduced}
          onChange={(e) => run(prefs({ liveWallpaper: e.target.checked }))}
        />
      </label>
      <label className="setting">
        <h3>{tr('减少动态效果')}</h3>
        <input
          type="checkbox"
          role="switch"
          checked={!!p.reduce}
          disabled={busy}
          onChange={(e) => run(prefs({ reduce: e.target.checked }))}
        />
      </label>
      <label className="setting">
        <h3>{tr('显示使用提示')}</h3>
        <input
          type="checkbox"
          role="switch"
          checked={!p.hideTips}
          disabled={busy}
          onChange={(e) => run(prefs({ hideTips: !e.target.checked }))}
        />
      </label>
    </div>
  )
}
function Security() {
  const { user } = useLib()
  const [open, toggle] = useState(false)
  const [old, oldValue] = useState(''),
    [next, value] = useState(''),
    [repeat, confirm] = useState('')
  const [err, set] = useState('')
  async function password() {
    if (next !== repeat) {
      set(tr('两次输入的新密码不同'))
      return
    }
    try {
      await post('/me/password', { current: old, password: next })
      toggle(false)
      oldValue('')
      value('')
      confirm('')
      notify(tr('已更新密码，其他会话已退出'))
    } catch (e) {
      set((e as Error).message)
    }
  }
  return (
    <div className="security">
      <div className="setting">
        <span>{tr('密码')}</span>
        <button className="pill" onClick={() => toggle(true)}>
          {tr('修改密码…')}
        </button>
      </div>
      <div className="setting">
        <span>{tr('其他设备')}</span>
        <button className="pill" onClick={() => run(post('/me/revoke').then(() => notify(tr('已退出其他设备'))))}>
          {tr('退出其他会话')}
        </button>
      </div>
      <div className="setting">
        <span>{tr('本机账号记录')}</span>
        <button
          className="pill"
          onClick={() => {
            forget(user.id)
            notify(tr('本机已不再记住此账号'))
          }}
        >
          {tr('移除记录')}
        </button>
      </div>
      {open && (
        <Prompt title={tr('修改密码')} action={tr('保存')} close={() => toggle(false)} submit={password}>
          <input
            className="field"
            type="password"
            autoComplete="current-password"
            placeholder={tr('当前密码')}
            required
            value={old}
            onChange={(e) => oldValue(e.target.value)}
          />
          <input
            className="field"
            type="password"
            autoComplete="new-password"
            placeholder={tr('新密码，至少 10 个字符')}
            required
            value={next}
            onChange={(e) => value(e.target.value)}
          />
          <input
            className="field"
            type="password"
            autoComplete="new-password"
            placeholder={tr('确认新密码')}
            required
            value={repeat}
            onChange={(e) => confirm(e.target.value)}
          />
          {err && <small className="red">{err}</small>}
        </Prompt>
      )}
    </div>
  )
}
function Members() {
  const s = useLib()
  const data = useQuery({ queryKey: ['library', 'members'], queryFn: () => api<Member[]>('/members') })
  const [q, set] = useState('')
  const [edit, change] = useState<{ mode: 'add' | 'edit' | 'toggle' | 'reset'; member?: Member }>()
  const visible = data.data?.filter((v) =>
    (v.name + v.account).toLowerCase().includes(q.trim().toLowerCase()),
  )
  return (
    <>
      <button className="pill add-user" onClick={() => change({ mode: 'add' })}>
        <Plus size={18} />
        {tr('添加成员')}
      </button>
      <label className="field settings-search">
        <Search size={18} />
        <input
          value={q}
          onChange={(e) => set(e.target.value)}
          aria-label={tr('搜索姓名或账号')}
          placeholder={tr('搜索姓名或账号')}
        />
      </label>
      <div className="settings-table">
        <div className="member-row muted settings-columns">
          <span>{tr('成员')}</span>
          <span>{tr('账号')}</span>
          <span>{tr('角色')}</span>
          <span>{tr('状态')}</span>
        </div>
        {data.isError && (
          <button className="pill" onClick={() => data.refetch()}>
            {tr('载入失败，重试')}
          </button>
        )}
        {visible?.length === 0 && (
          <p role="status" className="list-empty muted">
            {tr('没有找到匹配的成员')}
          </p>
        )}
        {visible?.map((v) => (
          <div key={v.id} className={'member-row ' + (v.disabled ? 'muted' : '')}>
            <span className="row member-identity">
              <Avatar person={v} size={37} />
              <span className="ellipsis" data-full={v.name}>
                {v.name}
              </span>
            </span>
            <span className="ellipsis selectable member-account" data-full={v.account}>
              {v.account}
            </span>
            <span className="member-role">{v.role === 'admin' ? tr('管理员') : tr('成员')}</span>
            <span className="member-status">
              <i className={'led ' + (v.disabled ? 'off' : '')} />
              {v.disabled ? tr('已禁用') : tr('正常')}
            </span>
            {s.user.id !== v.id && (
              <Dropdown
                label={tr('管理') + ' ' + v.name}
                trigger={<MoreHorizontal size={20} />}
                options={[
                  {
                    text: tr('修改资料与角色…'),
                    icon: <Pencil size={17} />,
                    do: () => change({ mode: 'edit', member: v }),
                  },
                  {
                    text: tr('重置密码…'),
                    icon: <KeyRound size={17} />,
                    do: () => change({ mode: 'reset', member: v }),
                  },
                  {
                    text: v.disabled ? tr('启用账号') : tr('禁用账号'),
                    red: !v.disabled,
                    line: true,
                    do: () => change({ mode: 'toggle', member: v }),
                  },
                ]}
              />
            )}
          </div>
        ))}
      </div>
      {edit && <EditUser {...edit} close={() => change(undefined)} />}
    </>
  )
}
function EditUser({
  mode,
  member: m,
  close,
}: {
  mode: 'add' | 'edit' | 'reset' | 'toggle'
  member?: Member
  close: () => void
}) {
  const [name, label] = useState(m?.name || ''),
    [role, pick] = useState(m?.role || 'member'),
    [password, write] = useState(''),
    [account, set] = useState(''),
    [err, error] = useState('')
  const [busy, saving] = useState(false)
  const toggle = mode === 'toggle'
  async function submit() {
    if (busy) return
    saving(true)
    try {
      const body = toggle
        ? { disabled: !m?.disabled }
        : mode === 'reset'
          ? { password }
          : mode === 'edit'
            ? { name, role: role === m?.role ? undefined : role }
            : { name, role, password, account }
      await api('/members' + (m ? '/' + m.id : ''), m ? 'PATCH' : 'POST', body)
      refresh()
      close()
      notify(
        toggle
          ? m?.disabled
            ? tr('账号已启用')
            : tr('账号已禁用')
          : mode === 'add'
            ? tr('已添加成员')
            : mode === 'reset'
              ? tr('密码已重置')
              : tr('成员资料已更新'),
      )
    } catch (e) {
      error((e as Error).message)
    } finally {
      saving(false)
    }
  }
  return (
    <Prompt
      close={close}
      submit={submit}
      title={
        toggle
          ? m?.disabled
            ? tr('启用账号')
            : tr('禁用账号')
          : mode === 'add'
            ? tr('添加成员')
            : mode === 'edit'
              ? tr('编辑成员')
              : tr('重置密码')
      }
      danger={toggle && !m?.disabled}
      detail={
        toggle
          ? m?.disabled
            ? tr('重新启用') + ' ' + m.name + tr('的账号。')
            : tr('「') + m?.name + tr('」将退出所有设备，已上传的素材会保留。')
          : mode !== 'edit'
            ? tr('成员登录时需修改初始密码。')
            : undefined
      }
    >
      {mode === 'add' && (
        <input
          className="field"
          autoComplete="off"
          required
          placeholder={tr('账号')}
          value={account}
          onChange={(e) => set(e.target.value)}
        />
      )}
      {!toggle && mode !== 'reset' && (
        <>
          <input
            className="field"
            required
            placeholder={tr('姓名')}
            value={name}
            onChange={(e) => label(e.target.value)}
          />
          <Choice
            label={tr('成员角色')}
            options={{ member: tr('普通成员'), admin: tr('管理员') }}
            value={role}
            set={(v) => pick(v as Member['role'])}
          />
        </>
      )}
      {(mode === 'reset' || mode === 'add') && (
        <input
          className="field"
          required
          type="password"
          autoComplete="new-password"
          placeholder={tr('初始密码，至少 10 个字符')}
          minLength={10}
          value={password}
          onChange={(e) => write(e.target.value)}
        />
      )}
      {err && <small className="red">{err}</small>}
    </Prompt>
  )
}
const actions: Record<string, string> = {
  get upload() { return tr('上传') },
  get download() { return tr('请求下载') },
  get move() { return tr('移动') },
  get rename() { return tr('重命名') },
  get status() { return tr('修改状态') },
  get restore() { return tr('恢复') },
  get trash() { return tr('移入回收站') },
  get purge() { return tr('彻底删除') },
  get expire() { return tr('到期清理') },
  get tag() { return tr('标签') },
  get createFolder() { return tr('新建文件夹') },
  get note() { return tr('修改素材说明') },
  get tags() { return tr('批量标签') },
  get rules() { return tr('上传规则') },
  get group() { return tr('标签分组') },
  get folderInfo() { return tr('文件夹信息') },
  get preview() { return tr('预览重试') },
  get collection() { return tr('团队选集') },
  get createUser() { return tr('添加成员') },
  get editUser() { return tr('修改账号') },
  get disableUser() { return tr('禁用账号') },
  get enableUser() { return tr('启用账号') },
  get resetPassword() { return tr('重置密码') },
}
type EventRow = { id: number; owner: string; action: string; name: string; detail: string; created: string }
function History() {
  const { tree } = useLib()
  const [q, set] = useState(''),
    [who, person] = useState(''),
    [action, pick] = useState(''),
    [days, interval] = useState('0'),
    [offset, page] = useState(0),
    [selected, expand] = useState(0)
  const from = new Date()
  from.setHours(0, 0, 0, 0)
  from.setDate(from.getDate() - Number(days) + 1)
  const after = +days ? from.toISOString() : ''
  const { data, isError } = useQuery({
    queryKey: ['library', 'activity', q, who, action, after, offset],
    queryFn: () =>
      api<EventRow[]>(
        '/activity?' + new URLSearchParams({ q, owner: who, action, after, offset: String(offset) }),
      ),
  })
  return (
    <>
      <div className="history-filters row" onChange={() => page(0)}>
        <label className="field">
          <Search size={16} />
          <input placeholder={tr('搜索文件名')} value={q} onChange={(e) => set(e.target.value)} />
        </label>
        <Choice
          label={tr('按成员筛选')}
          options={{ '': tr('全部成员'), ...Object.fromEntries(tree.people.map((p) => [p.id, p.name])) }}
          value={who}
          set={person}
          people={tree.people}
        />
        <Choice label={tr('按操作筛选')} options={{ '': tr('全部操作'), ...actions }} value={action} set={pick} />
        <Choice
          label={tr('按时间筛选')}
          options={{ '0': tr('全部时间'), '1': tr('今天'), '7': tr('近 7 天'), '30': tr('近 30 天') }}
          value={days}
          set={interval}
        />
      </div>
      <div className="settings-table">
        <div className="activity-row muted settings-columns">
          <span>{tr('时间')}</span>
          <span>{tr('成员')}</span>
          <span>{tr('操作')}</span>
          <span>{tr('素材')}</span>
        </div>
        {isError && <p>{tr('无法载入记录')}</p>}
        {data?.length === 0 && <p className="muted">{tr('没有匹配的记录')}</p>}
        {data?.slice(0, 100).map((v) => {
          const p = tree.people.find((i) => i.id === v.owner)
          const on = selected === v.id
          return (
            <div key={v.id}>
              <button
                className={'activity-row ' + (on ? 'chosen' : '')}
                aria-expanded={on}
                onClick={() => expand(on ? 0 : v.id)}
              >
                <time className="muted">
                  {new Date(v.created).toLocaleString(language(), {
                    hour: '2-digit',
                    minute: '2-digit',
                    month: '2-digit',
                    day: '2-digit',
                    hour12: false,
                  })}
                </time>
                <span className="row activity-person">
                  {p && <Avatar person={p} size={28} />}
                  <span className="ellipsis" data-full={p?.name}>
                    {p?.name}
                  </span>
                </span>
                <span className="activity-kind">{actions[v.action] || v.action}</span>
                <span className="ellipsis activity-subject" data-full={v.name}>
                  {v.name}
                </span>
                {on ? <ChevronDown size={17} /> : <ChevronRight size={17} />}
              </button>
              {on && (
                <p className="action-detail">
                  {new Date(v.created).toLocaleString(language())}　{v.name}　
                  {v.action === 'status'
                    ? v.detail
                        .split(' → ')
                        .map((x) => statuses[x as Status])
                        .join(' → ')
                    : activityDetail(v.action, v.detail)}
                </p>
              )}
            </div>
          )
        })}
      </div>
      {(offset > 0 || Number(data?.length) > 100) && (
        <footer className="dialog-actions">
          <button disabled={!offset} onClick={() => page(offset - 100)}>
            {tr('上一页')}
          </button>
          <button disabled={Number(data?.length) < 101} onClick={() => page(offset + 100)}>
            {tr('下一页')}
          </button>
        </footer>
      )}
    </>
  )
}
