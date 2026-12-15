import { expect, it } from 'vitest'
import {
  contextualHint,
  demoName,
  demoPosition,
  exampleResult,
  firstVisit,
  hints,
  interactiveTime,
  lengths,
  pages,
  resumePage,
  reviewMoments,
  searchFrame,
  shareFrame,
  shotTimes,
  swipeStep,
  tagMatches,
  topics,
  type ExploreProgress,
} from './guide'

it('keeps first automatic entry separate from tips and manual progress', () => {
  const afterLink: ExploreProgress = { page: 0, completed: false, tips: ['time'] }
  expect(firstVisit()).toBe(true)
  expect(firstVisit(afterLink)).toBe(true)
  expect(firstVisit({ ...afterLink, page: 1 })).toBe(false)
  expect(firstVisit({ ...afterLink, page: 5 })).toBe(false)
  expect(firstVisit({ ...afterLink, page: 6, completed: true })).toBe(false)
})
it('resumes an unfinished guide and replays completed or invalid pages from welcome', () => {
  expect(resumePage()).toBe(1)
  for (let page = 1; page <= 6; page++) {
    expect(resumePage({ page, completed: false, tips: [] })).toBe(page)
  }
  expect(resumePage({ page: 6, completed: true, tips: [] })).toBe(1)
  for (const page of [0, 7, -1, 3.1, NaN]) {
    expect(resumePage({ page, completed: false, tips: [] })).toBe(1)
  }
})
it('supplies a static reduced-motion frame for each of the six introductions', () => {
  expect(topics).toEqual(['欢迎', '整理', '搜索', '选集', '分享', '交付'])
  expect(lengths).toEqual([3000, 6000, 8000, 6000, 8000, 6000])
  expect(reviewMoments).toHaveLength(pages.length)
  expect(pages).toHaveLength(topics.length)
  reviewMoments.forEach((time, i) => {
    expect(time).toBeGreaterThan(0)
    expect(time).toBeLessThan(lengths[i])
  })
  expect(searchFrame(reviewMoments[2])).toEqual({ typed: '海边', tags: ['实拍'] })
  expect(shareFrame(reviewMoments[4])).toMatchObject({ video: false, copied: false })
  expect(pages[4][1]).toContain('文件、文件夹或选集')
  expect(pages[4][2]).toContain('哪一秒')
})
it('changes pages on deliberate horizontal swipes only', () => {
  expect(swipeStep(-48, 5)).toBe(1)
  expect(swipeStep(100, -43)).toBe(-1)
  for (const [x, y] of [
    [46, 0],
    [-35, 7],
    [50, 70],
    [54, -36],
    [0, 0],
  ])
    expect(swipeStep(x, y)).toBe(0)
})
it('previews four sequential names and keeps unselected originals', () => {
  expect(shotTimes.map((_, i) => demoName(' 海边空镜 ', i))).toEqual([
    '海边空镜_001.mov',
    '海边空镜_002.mov',
    '海边空镜_003.mov',
    '海边空镜_004.mov',
  ])
  expect(demoName('  ', 1)).toBe('IMG_8422.MOV')
})
it('preserves tag order and prefers exact matches without suggesting duplicates', () => {
  expect(searchFrame(0)).toEqual({ typed: '', tags: [] })
  expect(searchFrame(3699).typed).toBe('海边')
  expect(searchFrame(3700)).toEqual({ typed: '', tags: ['实拍', '海边'] })
  expect(searchFrame(7300).tags).toEqual(['实拍', '海边'])
  expect(tagMatches(' 海 ', [])).toEqual(['海边', '海浪'])
  expect(tagMatches('海', ['海边'])).toEqual(['海浪'])
  expect(tagMatches('海边', ['海边'])).toEqual([])
  expect(tagMatches('日落', [])).toEqual(['日落'])
  expect(tagMatches(' ', [])).toEqual([])
})
it('filters local examples by tags and text with an empty state', () => {
  expect(exampleResult(['海边', '实拍'], '')?.id).toBe(0)
  expect(exampleResult(['实拍', '灯塔'], '')?.name).toBe('海岸灯塔.jpg')
  expect(exampleResult(['日落'], '海上')?.id).toBe(3)
  expect(exampleResult(['海浪'], '001.MOV')?.name).toBe('海边空镜_001.mov')
  expect(exampleResult(['灯塔', '日落'], '')).toBeNull()
  expect(exampleResult([], '没有这个文件')).toBeNull()
})
it('bounds pointer, keyboard and automated seeks to the example duration', () => {
  for (let ms = 0; ms <= lengths[2]; ms += 40) {
    const frame = demoPosition(ms)
    expect(frame).toBeGreaterThanOrEqual(0)
    expect(frame).toBeLessThanOrEqual(1)
  }
  expect(demoPosition(4500)).not.toBe(demoPosition(6000))
  expect(interactiveTime(-0.1, 1)).toBe(0)
  expect(interactiveTime(1.2, 1)).toBe(1)
  expect(interactiveTime(8)).toBe(6)
})
it('demonstrates file links before timed video links and holds the visible second on takeover', () => {
  expect(shareFrame(1500)).toEqual({ video: false, point: 0, copied: false })
  expect(shareFrame(3000)).toEqual({ video: false, point: 0, copied: true })
  expect(shareFrame(4400)).toEqual({ video: true, point: 0, copied: false })
  expect(shareFrame(5100)).toEqual({ video: true, point: 10, copied: false })
  expect(shareFrame(6000)).toEqual({ video: true, point: 18, copied: false })
  expect(shareFrame(8000)).toEqual({ video: true, point: 18, copied: true })
})
it('prioritizes the active feature and never suggests a background action over a link or dialog', () => {
  const state = {
    blocked: false,
    linked: false,
    viewing: false,
    video: false,
    searchOpen: false,
    emptySearch: true,
    multi: false,
    uploaded: false,
    folder: false,
    scrub: false,
  }
  const tip = (patch: Partial<typeof state>) => contextualHint({ ...state, ...patch })
  expect(Object.keys(hints)).toHaveLength(6)
  expect(tip({})).toBeUndefined()
  expect(tip({ scrub: true })).toBe('scrub')
  expect(tip({ folder: true, scrub: true })).toBe('folder')
  expect(tip({ uploaded: true, folder: true })).toBe('upload')
  expect(tip({ multi: true, uploaded: true })).toBe('multi')
  expect(tip({ searchOpen: true, multi: true })).toBe('search')
  expect(tip({ viewing: true, video: true, searchOpen: true })).toBe('time')
  expect(tip({ searchOpen: true, emptySearch: false, multi: true })).toBeUndefined()
  expect(tip({ blocked: true, searchOpen: true })).toBeUndefined()
  expect(tip({ linked: true, viewing: true, video: true })).toBeUndefined()
  expect(tip({ viewing: true, video: false, folder: true })).toBeUndefined()
})
