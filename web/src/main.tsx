import { lazy, Suspense, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider, useQuery } from '@tanstack/react-query'
import { AnimatePresence, MotionConfig } from 'motion/react'
import {
  api,
  client,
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
import './global.css'
import './login.css'

const Workspace = lazy(() => import('./Workspace'))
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
    refetchInterval: (q) => (q.state.data ? 120000 : false),
  })
  const user = query.data || null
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
      <strong>暂时无法连接 Folio</strong>
      <button className="pill" onClick={() => query.refetch()}>
        重新连接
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
        <Suspense fallback={<div className="splash" />}>
          <Workspace key={user.id} user={user} />
        </Suspense>
      ) : null}
      <Toast />
    </MotionConfig>
  )
}
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={client}>
    <App />
  </QueryClientProvider>,
)
