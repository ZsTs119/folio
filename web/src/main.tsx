import { tr, useLanguage, syncLanguage } from './i18n/locale'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider, useQuery } from '@tanstack/react-query'
import { AnimatePresence, MotionConfig } from 'motion/react'
import {
  api,
  client,
  currentSession,
  preference,
  recall,
  RequestError,
  save,
  setSession,
  listenToAccounts,
  type User,
} from './model'
import { Login } from './Login'
import { Toast } from './ui'
import { Notices } from './Modal'
import { HoverText } from './HoverText'
import './global.css'
import './login.css'

// Only load the workspace after authentication. Commit an already loaded
// module immediately rather than extending a fallback on every warm visit.
function SignedIn({ user }: { user: User }) {
  const [module, setModule] = useState<typeof import('./Workspace') | null>()
  useEffect(() => {
    let active = true
    import('./Workspace').then(
      (value) => {
        if (active) setModule(value)
      },
      () => {
        if (active) setModule(null)
      },
    )
    return () => {
      active = false
    }
  }, [])
  if (module === null)
    return (
      <div className="center-state">
        <strong>{tr('工作区载入失败')}</strong>
        <button className="pill" onClick={() => location.reload()}>
          {tr('重新载入')}
        </button>
      </div>
    )
  if (!module) return <div className="splash" />
  const Workspace = module.default
  return <Workspace user={user} />
}
function App() {
  const query = useQuery({
    queryKey: ['me'],
    queryFn: async () => {
      try {
        return await api<User>('/me')
      } catch (e) {
        if (e instanceof RequestError && e.code === 401) return null
        throw e
      }
    },
    staleTime: 30000,
    refetchOnWindowFocus: (q) => !q.state.data,
    refetchOnReconnect: (q) => !q.state.data,
    refetchInterval: (q) => (q.state.data ? 120000 : false),
  })
  const user = query.data || null
  useLanguage()
  useLayoutEffect(() => {
    syncLanguage(user ? user.preferences.locale ?? 'zh-CN' : undefined)
  }, [user])
  const last = useRef({ epoch: currentSession(), user })
  useLayoutEffect(() => {
    const prior = last.current
    if (
      prior.epoch === currentSession() &&
      prior.user &&
      (prior.user.id !== user?.id ||
        prior.user.role !== user.role ||
        prior.user.mustChange !== user.mustChange)
    )
      setSession(user)
    last.current = { epoch: currentSession(), user }
  }, [user])
  useEffect(() => {
    if (query.isSuccess && !user) {
      client.removeQueries({ predicate: (q) => q.queryKey[0] !== 'me' })
    }
  }, [query.isSuccess, user])
  const [dark, setDark] = useState(matchMedia('(prefers-color-scheme: dark)').matches)
  const theme = preference(user, 'theme')
  const night = theme === 'dark' || (theme === 'auto' && dark)
  const reduce = user ? (user.preferences.reduce ?? false) : recall('reduce', false)
  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)')
    const fn = () => setDark(media.matches)
    media.addEventListener('change', fn)
    const expire = () => setSession(null)
    const stopListening = listenToAccounts(() => {
      expire()
      void client.invalidateQueries({ queryKey: ['me'] })
    })
    window.addEventListener('folio:expired', expire)
    return () => {
      stopListening()
      media.removeEventListener('change', fn)
      window.removeEventListener('folio:expired', expire)
    }
  }, [])
  useEffect(() => {
    document.documentElement.dataset.theme = night ? 'dark' : 'light'
    document.documentElement.dataset.reduce = reduce ? '1' : '0'
    if (user) {
      save('theme', user.preferences.theme || 'auto')
      save('wallpaper', user.preferences.wallpaper || 'auto')
      save('liveWallpaper', user.preferences.liveWallpaper ?? true)
      save('reduce', reduce)
    }
  }, [night, user, reduce])
  const showLogin = !query.isPending && !(query.isError && !user) && (!user || user.mustChange)
  const retry = (
    <div className="center-state">
      <strong>{tr('暂时无法连接 Folio')}</strong>
      <button className="pill" onClick={() => query.refetch()}>
        {tr('重新连接')}
      </button>
    </div>
  )
  return (
    <MotionConfig
      reducedMotion={reduce ? 'always' : 'user'}
      transition={{ type: 'spring', stiffness: 380, damping: 34 }}
    >
      <AnimatePresence initial={false}>{showLogin && <Login key="login" user={user} />}</AnimatePresence>
      {query.isPending ? (
        <div className="splash" />
      ) : query.isError && !user ? (
        retry
      ) : user && !user.mustChange ? (
        <SignedIn key={user.id + ':' + user.role + ':' + currentSession()} user={user} />
      ) : null}
      <Notices>
        <HoverText key={user?.id || 'guest'} />
        <Toast />
      </Notices>
    </MotionConfig>
  )
}
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={client}>
    <App />
  </QueryClientProvider>,
)
