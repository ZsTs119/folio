import { useEffect, useState, useRef, type FormEvent } from 'react'
import { ArrowRight, LoaderCircle, UserRoundPlus, X } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import {
  API,
  client,
  post,
  setSession,
  accountChanged,
  preference,
  recall,
  save,
  scene,
  wall,
  type User,
  type Person,
} from './model'
import { Avatar } from './ui'
type Remembered = Person & { account: string; photo?: string }
export async function rememberUser(u: User, include = false) {
  let all = recall<Remembered[]>('accounts', [])
  if (!include && !all.some((a) => a.id === u.id)) return
  let photo = ''
  if (u.avatar) {
    try {
      const req = await fetch(API + '/avatars/' + u.id)
      if (req.ok) {
        const blob = await req.blob()
        if (blob.type === 'image/jpeg' && blob.size <= 220000) {
          photo = await new Promise<string>((resolve) => {
            const r = new FileReader()
            r.onload = () => resolve(r.result as string)
            r.onerror = () => resolve('')
            r.readAsDataURL(blob)
          })
        }
      }
    } catch {
      /* use monogram */
    }
  }
  all = all.filter((a) => a.id !== u.id)
  save(
    'accounts',
    [{ id: u.id, name: u.name, account: u.account, color: u.color, avatar: '', photo }, ...all].slice(0, 6),
  )
}
export function forget(id: string) {
  save(
    'accounts',
    recall<Remembered[]>('accounts', []).filter((a) => a.id !== id),
  )
}
export function Login({ user }: { user: User | null }) {
  const [now, tick] = useState(() => new Date())
  const [known, setKnown] = useState(() => recall<Remembered[]>('accounts', []))
  const [chosen, choose] = useState<Remembered | undefined>(known[0])
  const [step, setStep] = useState<'account' | 'password' | 'switch' | 'change'>(
    user ? 'change' : chosen ? 'password' : 'account',
  )
  const [account, setAccount] = useState(chosen?.account || '')
  const [pass, setPass] = useState('')
  const [old, setOld] = useState('')
  const entered = useRef('')
  const [again, setAgain] = useState('')
  const [remember, setRemember] = useState(!!chosen)
  const [busy, setBusy] = useState(false)
  const [editing, edit] = useState(false)
  const [error, setError] = useState('')
  const [attempt, bump] = useState(0)
  const pref = preference(user, 'wallpaper')
  const slot = pref === 'auto' ? scene(now) : pref
  const time = now.toTimeString().slice(0, 5)
  const date =
    now.toLocaleDateString('zh-CN', { month: 'long', day: 'numeric' }) +
    ' ' +
    now.toLocaleDateString('zh-CN', { weekday: 'long' })
  useEffect(() => {
    const t = setInterval(() => tick(new Date()), 1000)
    return () => clearInterval(t)
  }, [])
  useEffect(() => {
    if (user?.mustChange) setStep('change')
    else if (!user && step === 'change') {
      entered.current = ''
      setOld('')
      setAgain('')
      select()
    }
  }, [user])
  function select(p?: Remembered) {
    choose(p)
    setAccount(p?.account || '')
    setRemember(!!p)
    setPass('')
    edit(false)
    setError('')
    setStep(p ? 'password' : 'account')
  }
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    setError('')
    if (step === 'account') {
      if (!account.trim()) return
      setStep('password')
      return
    }
    setBusy(true)
    try {
      if (step === 'change') {
        if (pass !== again) throw Error('两次输入的密码不一致')
        await post('/me/password', { current: entered.current || old, password: pass })
        entered.current = ''
        setOld('')
        setPass('')
        setAgain('')
        if (user && remember) await rememberUser(user, true)
        await client.invalidateQueries({ queryKey: ['me'] })
        accountChanged()
        return
      }
      const u = await post<User>('/login', { account: account.trim(), password: pass })

      if (u.mustChange) {
        entered.current = pass
        setPass('')
      } else if (remember) await rememberUser(u, true)
      setSession(u)
      accountChanged()
    } catch (err) {
      if (step === 'change' && err instanceof Error && err.message === '当前密码不正确') entered.current = ''
      setError(err instanceof Error ? err.message : '请重新登录')
      bump((x) => x + 1)
      setPass('')
      setAgain('')
    } finally {
      setBusy(false)
    }
  }
  function switchUser() {
    setError('')
    if (known.length) setStep('switch')
    else select()
  }
  return (
    <main className="lock" aria-label="Folio">
      <AnimatePresence initial={false}>
        <motion.img
          draggable="false"
          className="wall"
          key={slot}
          src={wall(slot)}
          alt=""
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 1.25 }}
        />
      </AnimatePresence>
      <section className="wall-clock">
        <span>{date}</span>
        <time dateTime={time}>{time}</time>
      </section>
      <section className={'identity ' + step}>
        <AnimatePresence mode="wait" initial={false}>
          {step === 'switch' ? (
            <motion.div
              key="pick"
              className="account-switch"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
            >
              <h2>{editing ? '移除此设备上的账号' : '选择 Folio 账号'}</h2>
              <div>
                {known.map((v) => (
                  <button
                    key={v.id}
                    onClick={() => {
                      if (!editing) {
                        select(v)
                        return
                      }
                      forget(v.id)
                      const updated = known.filter((p) => p.id !== v.id)
                      setKnown(updated)
                      if (v.id === chosen?.id) choose(undefined)
                      if (!updated.length) select()
                    }}
                  >
                    <Avatar person={v} size={100} photo={v.photo} />
                    {v.name}
                    {editing && <X />}
                  </button>
                ))}
                {!editing && (
                  <button onClick={() => select()}>
                    <span className="lock-disc">
                      <UserRoundPlus size={44} />
                    </span>
                    其他账号
                  </button>
                )}
              </div>
              <div className="switch-links">
                <button
                  onClick={() => {
                    edit(false)
                    select(chosen)
                  }}
                >
                  取消
                </button>
                <button onClick={() => edit(!editing)}>{editing ? '完成' : '管理'}</button>
              </div>
            </motion.div>
          ) : (
            <motion.form
              key={step}
              onSubmit={submit}
              initial={{ opacity: 0, y: 9 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -5 }}
              transition={{ duration: 0.18 }}
            >
              {chosen ? (
                <Avatar person={chosen} size={104} photo={chosen.photo} />
              ) : (
                <span className="lock-disc">
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 64 64"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="3.5"
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  >
                    <path d="M22 15v-3q0-7 7-7h22q7 0 7 7v31q0 7-7 7h-4" />
                    <rect x="8" y="15" width="36" height="44" rx="7" />
                  </svg>
                </span>
              )}
              <h1>
                {step === 'change'
                  ? '请修改初始密码'
                  : step === 'account'
                    ? 'Folio'
                    : chosen?.name || account}
              </h1>
              <motion.div
                className="credentials"
                key={attempt}
                animate={attempt ? { x: [0, -8, 7, -5, 4, 0] } : { x: 0 }}
                transition={{ duration: 0.28 }}
              >
                {step === 'account' ? (
                  <div className="lock-input">
                    <input
                      required
                      autoFocus
                      name="username"
                      autoComplete="username"
                      aria-label="团队账号"
                      placeholder="输入团队账号"
                      maxLength={64}
                      value={account}
                      onChange={(e) => setAccount(e.target.value)}
                    />
                    <Next busy={busy} />
                  </div>
                ) : (
                  <>
                    <input
                      hidden
                      readOnly
                      autoComplete="username"
                      name="username"
                      value={user?.account || account}
                    />
                    {step === 'change' && !entered.current && (
                      <div className="lock-input">
                        <input
                          required
                          name="current"
                          aria-label="初始密码"
                          autoComplete="current-password"
                          placeholder="初始密码"
                          type="password"
                          value={old}
                          onChange={(e) => setOld(e.target.value)}
                        />
                      </div>
                    )}
                    <div className="lock-input">
                      <input
                        required
                        autoFocus
                        name={step === 'change' ? 'new-password' : 'password'}
                        autoComplete={step === 'change' ? 'new-password' : 'current-password'}
                        aria-label={step === 'change' ? '新密码' : 'Folio 密码'}
                        type="password"
                        placeholder={step === 'change' ? '新密码，至少 10 个字符' : '输入 Folio 密码'}
                        value={pass}
                        onChange={(e) => setPass(e.target.value)}
                      />
                      {step !== 'change' && <Next busy={busy} />}
                    </div>
                    {step === 'change' && (
                      <div className="lock-input">
                        <input
                          required
                          name="confirm-password"
                          autoComplete="new-password"
                          aria-label="确认新密码"
                          type="password"
                          placeholder="再次输入新密码"
                          value={again}
                          onChange={(e) => setAgain(e.target.value)}
                        />
                        <Next busy={busy} />
                      </div>
                    )}
                  </>
                )}
              </motion.div>
              {error && (
                <div className="login-error" role="alert">
                  {error}
                </div>
              )}
              <div className="lock-foot">
                {step === 'account' ? (
                  <label>
                    <input
                      type="checkbox"
                      checked={remember}
                      onChange={(e) => setRemember(e.target.checked)}
                    />
                    在此设备记住账号
                  </label>
                ) : step === 'password' ? (
                  <button type="button" onClick={switchUser}>
                    切换账号
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await post('/logout')
                      } catch (e) {
                        setError(e instanceof Error ? e.message : '退出失败')
                        return
                      }
                      entered.current = ''
                      setSession(null)
                      accountChanged()
                      setOld('')
                      select()
                    }}
                  >
                    退出登录
                  </button>
                )}
              </div>
            </motion.form>
          )}
        </AnimatePresence>
      </section>
    </main>
  )
}
function Next({ busy }: { busy: boolean }) {
  return (
    <button type="submit" title="继续" aria-label="继续" disabled={busy}>
      {busy ? <LoaderCircle className="spinner" /> : <ArrowRight strokeWidth={2.3} />}
    </button>
  )
}
