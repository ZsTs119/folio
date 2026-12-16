import { tr } from '../i18n/locale'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api, client, notify, RequestError, type User } from '../model'
import {
  edition,
  firstVisit,
  resumePage,
  pages,
  type ExploreEvent,
  type ExploreProgress,
  type Hint,
} from './guide'

type Receipt = { granted: boolean; progress: ExploreProgress }

// Serialise only this account's progress events. In particular a delayed
// visit response must not replace the final acknowledgement or another user.
export function useExplore(user: User, ready: boolean, blocked: boolean) {
  const [page, show] = useState(0)
  const attempted = useRef(!!location.hash || !firstVisit(user.preferences.exploreV11))
  const visited = useRef(0)
  const queue = useRef(Promise.resolve())
  const mounted = useRef(true)
  const pending = useRef(new Set<Hint>())
  const postEvent = useCallback(
    (ev: ExploreEvent) => {
      const op = queue.current
        .then(async () => {
          if (!mounted.current || client.getQueryData<User>(['me'])?.id !== user.id) return false
          const result = await api<Receipt>('/me/explore', 'POST', {
            ...ev,
            owner: user.id,
            version: edition,
          })
          if (!mounted.current) return false
          client.setQueryData<User | null>(['me'], (old) =>
            old?.id === user.id
              ? { ...old, preferences: { ...old.preferences, exploreV11: result.progress } }
              : old,
          )
          return result.granted
        })
        .catch((err) => {
          if (
            mounted.current &&
            (ev.action === 'visit' || ev.action === 'finish') &&
            !(err instanceof RequestError && err.code === 401)
          )
            notify(tr('引导进度暂未同步，请检查网络连接'))
          return false
        })
      queue.current = op.then(() => {})
      return op
    },
    [user.id],
  )
  useEffect(() => {
    mounted.current = true
    const follow = () => {
      if (location.hash) {
        attempted.current = true
        show(0)
      }
    }
    window.addEventListener('hashchange', follow)
    return () => {
      mounted.current = false
      window.removeEventListener('hashchange', follow)
    }
  }, [])
  useEffect(() => {
    if (attempted.current || !ready || blocked || page) return
    let cancelled = false
    let timer = 0
    const defer = () => {
      cancelled = true
      attempted.current = true
      clearTimeout(timer)
    }
    const schedule = () => {
      clearTimeout(timer)
      if (document.hidden || attempted.current) return
      timer = window.setTimeout(async () => {
        if (location.hash || document.hidden || document.querySelector('[role=menu],[role=dialog]')) return
        attempted.current = true
        if ((await postEvent({ action: 'open' })) && !cancelled && !location.hash && !document.hidden) {
          visited.current = 1
          show(1)
        }
      }, 600)
    }
    schedule()
    window.addEventListener('pointerdown', defer, true)
    window.addEventListener('keydown', defer, true)
    document.addEventListener('visibilitychange', schedule)
    return () => {
      cancelled = true
      clearTimeout(timer)
      window.removeEventListener('pointerdown', defer, true)
      window.removeEventListener('keydown', defer, true)
      document.removeEventListener('visibilitychange', schedule)
    }
  }, [ready, blocked, postEvent, page])
  function visit(next: number) {
    if (next < 1 || next > pages.length || next === page) return
    attempted.current = true
    visited.current = next
    show(next)
    void postEvent({ action: 'visit', page: next })
  }
  function open() {
    visit(visited.current || resumePage(user.preferences.exploreV11))
  }
  function close(completed = false) {
    if (completed && page === pages.length) {
      visited.current = 1
      void postEvent({ action: 'finish' })
    }
    show(0)
    if (!completed) notify(tr('可从账号菜单的「探索 Folio」继续查看'))
  }
  const acknowledge = useCallback(
    async (tip: Hint, used = false) => {
      const current = client.getQueryData<User>(['me'])
      if (
        current?.id !== user.id ||
        pending.current.has(tip) ||
        current.preferences.exploreV11?.tips?.includes(tip)
      )
        return false
      pending.current.add(tip)
      try {
        return await postEvent({ action: used ? 'used' : 'hint', tip })
      } finally {
        pending.current.delete(tip)
      }
    },
    [user.id, postEvent],
  )
  const used = useCallback(
    (tip: Hint) => {
      void acknowledge(tip, true)
    },
    [acknowledge],
  )
  return { page, open, visit, close, acknowledge, used }
}
