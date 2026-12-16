import { tr } from './i18n/locale'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { api, client, currentSession, notify, RequestError, setSession, type User } from './model'
import { mediaBudget } from './PooledImage'
import { MediaPool } from './mediaPool'

// The pool is never shared with a second login, even for the same user.
export function useWorkspaceSession(user: User, small: boolean) {
  const reconnect = useRef<() => void>(() => {})
  const [pool] = useState(() => new MediaPool(mediaBudget(small)))
  const [online, setOnline] = useState(navigator.onLine)
  const [visible, setVisible] = useState(!document.hidden)
  const [resuming, setResuming] = useState(false)
  const [dpr, pixels] = useState(devicePixelRatio)
  useLayoutEffect(() => () => pool.invalidate(), [pool])
  useLayoutEffect(() => pool.resize(mediaBudget(small)), [pool, small])
  useEffect(() => {
    let density: MediaQueryList | undefined
    function update() {
      density?.removeEventListener('change', update)
      pixels(devicePixelRatio)
      density = matchMedia('(resolution: ' + devicePixelRatio + 'dppx)')
      density.addEventListener('change', update)
    }
    update()
    window.addEventListener('resize', update)
    return () => {
      window.removeEventListener('resize', update)
      density?.removeEventListener('change', update)
    }
  }, [])
  useEffect(() => {
    let checking: AbortController | undefined
    const session = currentSession()
    async function resume() {
      if (document.hidden || !navigator.onLine) return
      checking?.abort()
      const request = new AbortController()
      checking = request
      setResuming(true)
      let verified = false
      try {
        const identity = await api<User>('/me', 'GET', undefined, request.signal)
        if (session !== currentSession() || request.signal.aborted) return
        if (identity.id !== user.id || identity.role !== user.role || identity.mustChange) {
          setSession(identity)
          return
        }
        verified = true
        client.setQueryData(['me'], identity)
        await client.refetchQueries(
          { queryKey: ['library', user.id, user.role, 'assets'], type: 'active' },
          { throwOnError: true },
        )
        if (request.signal.aborted || session !== currentSession()) return
        setOnline(true)
      } catch (e) {
        if (session !== currentSession() || request.signal.aborted) return
        if (e instanceof RequestError && (e.code === 401 || (!verified && e.code === 403))) setSession(null)
        else if (verified && e instanceof RequestError && [403, 404].includes(e.code)) setOnline(true)
        else setOnline(false)
      } finally {
        if (checking === request) {
          checking = undefined
          setResuming(false)
        }
      }
    }
    reconnect.current = () => {
      if (!navigator.onLine) {
        notify(tr('网络尚未恢复，连接后会自动重试'))
        return
      }
      void resume()
    }
    function hide() {
      checking?.abort()
      pool.suspend(true)
      setVisible(false)
    }
    function change() {
      if (document.hidden) {
        hide()
        return
      }
      setVisible(true)
      void resume()
    }
    function show(e: PageTransitionEvent) {
      if (e.persisted) change()
    }
    function offline() {
      checking?.abort()
      setOnline(false)
    }
    const listeners = new AbortController()
    const options = { signal: listeners.signal }
    document.addEventListener('visibilitychange', change, options)
    window.addEventListener('pagehide', hide, options)
    window.addEventListener('pageshow', show, options)
    window.addEventListener('offline', offline, options)
    window.addEventListener('online', resume, options)
    return () => {
      reconnect.current = () => {}
      checking?.abort()
      listeners.abort()
    }
  }, [pool, user.id, user.role])
  // Cover the last frame (also portalled dialogs) before a tab can be
  // restored under a different account. Keep the active editor mounted.
  useLayoutEffect(() => {
    if (visible && !resuming) return
    const root = document.documentElement
    root.setAttribute('data-verifying', '')
    const block = (e: KeyboardEvent) => {
      e.preventDefault()
      e.stopImmediatePropagation()
    }
    window.addEventListener('keydown', block, true)
    return () => {
      root.removeAttribute('data-verifying')
      window.removeEventListener('keydown', block, true)
    }
  }, [visible, resuming])
  const ready = online && visible && !resuming
  useLayoutEffect(() => {
    pool.suspend(!ready)
  }, [pool, ready])
  const media = useMemo(
    () => ({ pool, visible: visible && !resuming, online }),
    [pool, online, visible, resuming],
  )
  return {
    online,
    visible,
    resuming,
    ready,
    media,
    dpr,
    reconnect: () => reconnect.current(),
    checkDensity: () => {
      if (dpr !== devicePixelRatio) pixels(devicePixelRatio)
    },
  }
}
