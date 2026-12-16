import { describe, expect, it } from 'vitest'
import { characters, fitName, placeNotice, placeTip } from './names'

const measure = (s: string) => characters(s).reduce((size, x) => size + (/^[a-z\d.-]$/i.test(x) ? 1 : 2), 0)
describe('filename presentation', () => {
  it('keeps intact names and does not repeat a short readable title', () => {
    expect(fitName('甲.png', '', 9, measure)).toBe('甲.png')
    expect(fitName('HYB-003_海边.mp4', '日落', 5, measure)).toBe('日落')
    expect(fitName('原始.mp4', '海边芦苇在落日余晖中摇曳的特写镜头', 18, measure)).toBe('海边芦苇…特写镜头')
  })
  it('retains the shot number and the discriminating suffix first', () => {
    const source = 'HYB-183_机身细节_接口微距.mp4'
    expect(fitName(source, '', 17, measure)).toBe('HYB-183…接口微距')
    expect(fitName(source, '', 21, measure)).toBe('HYB-183…接口微距.mp4')
    expect(fitName('HYB-A-184_机身_镜头.tar.gz', '', 15, measure)).toBe('HYB-A-184…镜头')
    expect(fitName('HYB-182_机身细节_接口近景.mp4', '', 11, measure)).toBe('HYB-182…景')
    expect(fitName(source, '', 7, measure)).toBe('HYB-183')
    expect(fitName(source, '', 6, measure)).toMatch(/83$/u)
    expect(fitName('A', '', 0, measure)).toBe('')
  })
  it('never splits a grapheme, including regional flags, accents and joined emoji', () => {
    const glyphs = ['👩🏽‍💻', '🇨🇳', 'e\u0301', '🧑‍🧑‍🧒', '中', '日', '本', '1️⃣']
    const source = glyphs.join('')
    expect(characters(source)).toEqual(glyphs)
    for (let n = 0; n < 26; n++) {
      const value = fitName(source, '', n, measure)
      expect(measure(value)).toBeLessThanOrEqual(n)
      expect(characters(value).every((c) => glyphs.includes(c) || c === '…')).toBe(true)
    }
  })
  it('keeps the mobile notice away from selected checkmarks without shifting items', () => {
    expect(placeNotice(967, 158, [])).toEqual(483.5)
    for (const [width, size, markers] of [
      [310, 110, [128.5, 278.5]],
      [380, 132, [163.5, 348.5]],
      [558, 144, [161, 344, 527]],
    ] as const) {
      const x = placeNotice(width, size, [...markers])
      expect(x - size / 2).toBeGreaterThanOrEqual(8)
      expect(x + size / 2).toBeLessThanOrEqual(width - 8)
      expect(markers.every((m) => Math.abs(m - x) >= size / 2 + 18)).toBe(true)
    }
  })
  it('centers on the label, flips at the bottom and reserves side insets', () => {
    expect(placeTip({ left: 120, right: 190, top: 80, bottom: 100 }, 90, 35, 320, 568)).toEqual({
      left: 110,
      top: 108,
    })
    expect(placeTip({ left: 0, right: 50, top: 535, bottom: 550 }, 195, 55, 320, 568)).toEqual({
      left: 12,
      top: 472,
    })
    expect(placeTip({ left: 300, right: 320, top: 0, bottom: 20 }, 195, 55, 320, 568)).toEqual({
      left: 113,
      top: 28,
    })
  })
})
