import { expect, it, vi } from 'vitest'
import { QueryObserver } from '@tanstack/react-query'
import { client, setSession, accountChanged, listenToAccounts, type User } from './model'
import { clean, params, preference, initials, scene, locationPath, clock } from './model'
it('uses local light boundaries', () => {
  expect([4, 5, 7, 8, 15, 16, 18, 19, 23].map((h) => scene(new Date(2026, 10, 1, h)))).toEqual([
    'night',
    'morning',
    'morning',
    'day',
    'day',
    'evening',
    'evening',
    'night',
    'night',
  ])
})
it('defaults to all labels and accepts optional OR', () => {
  const f = { ...clean, tags: ['a', 'b'], q: '海 边' }
  const x = new URLSearchParams(params(f))
  expect(x.get('tags')).toBe('a,b')
  expect(x.has('any')).toBe(false)
  expect(new URLSearchParams(params({ ...f, any: true })).get('any')).toBe('1')
})
it('displays compact account monograms and file time', () => {
  expect(initials('林青')).toBe('青')
  expect(initials('Amy Chen')).toBe('AC')
  expect(clock(42)).toBe('00:42')
  expect(clock(3681)).toBe('01:01:21')
})
it('builds nested folder paths', () => {
  const tree = [
    { id: 'p', name: '品牌片', parent: '', count: 1 },
    { id: 'c', name: '海岸', parent: 'p', count: 5 },
  ]
  expect(locationPath(tree, 'c').map((x) => x.name)).toEqual(['品牌片', '海岸'])
})

import { gridMetrics, panels } from './layout'
it('keeps the desktop reference and laptop density with both panels visible', () => {
  for (const viewport of [1280, 1440, 1586]) {
    const { left, right } = panels(viewport, 226, 350)
    const grid = gridMetrics(viewport, viewport - left - right - 31, 220, false)
    expect(grid.cols).toBe(4)
    if (viewport === 1586) {
      expect(left).toBe(258)
      expect(right).toBe(350)
      expect(grid.tileW).toBeCloseTo(223.25)
      expect(grid.height).toBe(264)
      expect(grid.gap).toBe(18)
    }
  }
})
it('supports mobile zoom in both directions and a single list column', () => {
  expect([116, 220, 340].map((z) => gridMetrics(390, 360, z, false).cols)).toEqual([3, 2, 1])
  expect(gridMetrics(1440, 970, 116, true).cols).toBe(1)
})
it('constructs local time boundaries inclusive of the selected last day', () => {
  const v = new URLSearchParams(params({ ...clean, after: '2026-11-15', before: '2026-11-30' }))
  expect(v.get('after')).toBe(new Date(2026, 10, 15, 0).toISOString())
  expect(v.get('before')).toBe(new Date(2026, 11, 1, 0).toISOString())
})
it('notifies an active session observer and discards previous library data on logout', () => {
  const user = { id: 'qa-local' } as User
  client.setQueryData(['me'], user)
  const observer = new QueryObserver<User | null>(client, { queryKey: ['me'], enabled: false })
  const changes: (User | null | undefined)[] = []
  const off = observer.subscribe((v) => changes.push(v.data))
  client.setQueryData(['library', user.id, 'assets'], { names: ['test.png'] })
  setSession(null)
  expect(changes.at(-1)).toBeNull()
  expect(client.getQueryData(['library', user.id, 'assets'])).toBeUndefined()
  setSession(user)
  expect(changes.at(-1)).toEqual(user)
  off()
  client.clear()
})
it('signals other tabs without resetting the tab that just signed in', async () => {
  let localCalls = 0
  const stop = listenToAccounts(() => localCalls++)
  const peer = new BroadcastChannel('folio.account')
  try {
    const received = new Promise((resolve) => {
      peer.onmessage = (event) => resolve(event.data)
    })
    accountChanged()
    expect(await received).toBe('changed')
    expect(localCalls).toBe(0)
  } finally {
    stop()
    peer.close()
  }
})
it('uses the device wallpaper at the lock screen but keeps preferences isolated after login', () => {
  vi.stubGlobal('localStorage', { getItem: () => JSON.stringify('dark') })
  try {
    expect(preference(null, 'theme')).toBe('dark')
    expect(preference({ preferences: {} } as User, 'theme')).toBe('auto')
    expect(preference({ preferences: { theme: 'light' } } as User, 'theme')).toBe('light')
    expect(preference({ preferences: {} } as User, 'wallpaper')).toBe('auto')
  } finally {
    vi.unstubAllGlobals()
  }
})
