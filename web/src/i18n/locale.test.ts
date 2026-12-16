import { afterEach, expect, it } from 'vitest'
import { resolveLanguage, syncLanguage, tr, quantity, systemMessage, legacyReason, activityDetail, english } from './locale'
import { statuses, scopes } from '../model'
import { exampleResult, tagMatches } from '../explore/guide'

afterEach(() => syncLanguage('zh-CN'))
it('resolves explicit and system choices', () => {
  expect(resolveLanguage('auto','zh-SG')).toBe('zh-CN')
  expect(resolveLanguage('auto','fr')).toBe('en')
  expect(resolveLanguage('zh-CN','en-US')).toBe('zh-CN')
  expect(resolveLanguage('en','zh-CN')).toBe('en')
})
it('switches loaded options and sample data without translating user content', () => {
  syncLanguage('en')
  expect(statuses.blocked).toBe('Do not use')
  expect(scopes.unfiled).toBe('Inbox')
  expect(tagMatches('coast',[])).toEqual(['Coast'])
  expect(exampleResult(['Coast','Live action'],'001.mov')?.id).toBe(0)
  expect(systemMessage('标签 · 上海素材')).toBe('Tag · 上海素材')
  expect([0,1,2,12].map(n => quantity(n,'项'))).toEqual(['0 items','1 item','2 items','12 items'])
  expect(tr('new key')).toBe('new key')
  syncLanguage('zh-CN')
  expect(statuses.blocked).toBe('禁止使用')
})
it('handles legacy API errors and parameterized validation', () => {
  syncLanguage('en')
  expect(legacyReason('当前密码不正确')).toBe('invalid_current_password')
  expect(systemMessage('请补充或调整：内容描述、来源')).toBe('Review: Description, Source')
  expect(systemMessage('本批第 4 项已变更，请重新预览后确认')).toContain('Item 4')
})

it('keeps custom paths and titles distinct from system messages', () => {
  syncLanguage('en')
  expect(activityDetail('download', '请求打包')).toBe('Package requested')
  expect(activityDetail('move', '撤销 · 来源 → 图片')).toBe('Undo · 来源 → 图片')
  expect(activityDetail('rename', '来源')).toBe('来源')
})

it('covers every literal translation key used by the workspace', () => {
  const files = import.meta.glob<string>(['../**/*.ts', '../**/*.tsx', '!../**/*.test.ts'], {
    import: 'default', query: '?raw', eager: true,
  })
  const missing = new Set<string>()
  for (const source of Object.values(files)) {
    for (const match of source.matchAll(/\btr\('([^']+)'\)/g)) {
      if (!Object.hasOwn(english, match[1])) missing.add(match[1])
    }
  }
  expect(Object.keys(files).length).toBeGreaterThan(35)
  expect([...missing]).toEqual([])
})
