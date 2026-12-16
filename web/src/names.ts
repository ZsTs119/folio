// Keep truncation a presentation detail. Search, clipboard, file metadata and
// downloads always use the original strings.
const segmenter =
  typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null
export function characters(s: string) {
  if (segmenter) return Array.from(segmenter.segment(s), (p) => p.segment)
  const result: string[] = []
  for (const c of s) {
    const previous = result.at(-1)
    if (
      previous &&
      (/[\p{Mark}\p{Emoji_Modifier}\u200d]/u.test(c) ||
        previous.endsWith('\u200d') ||
        (/^\p{Regional_Indicator}$/u.test(previous) && /\p{Regional_Indicator}/u.test(c)))
    )
      result[result.length - 1] += c
    else result.push(c)
  }
  return result
}

type Measure = (s: string) => number
function largest(n: number, fit: (i: number) => boolean) {
  let left = 0,
    right = n
  while (left < right) {
    const current = Math.ceil((left + right) / 2)
    if (fit(current)) left = current
    else right = current - 1
  }
  return left
}

export function fitName(name: string, title: string, width: number, measure: Measure) {
  const value = title || name
  const fits = (s: string) => measure(s) <= width
  const dots = '…'
  if (!value || fits(value)) return value
  if (!fits(dots)) return ''
  const suffix = title ? '' : value.match(/(?:\.tar)?\.[a-z0-9]{1,12}$/iu)?.[0] || ''
  const stem = suffix && suffix.length < value.length ? value.slice(0, -suffix.length) : value
  if (fits(stem)) return stem
  const code = title
    ? ''
    : stem.match(
        /^(?:[a-z]{1,12}[-_ ]?)?(?:[a-z]{1,6}[-_ ])?\d{2,}(?:-\d+)?(?![\p{Number}\p{Mark}\u200d])/iu,
      )?.[0] || ''
  if (code && stem !== code) {
    const tail =
      stem
        .slice(code.length)
        .split(/[_\s]+/u)
        .filter(Boolean)
        .at(-1) || ''
    if (tail) {
      const end = characters(tail)
      const join = (n: number) => code + dots + end.slice(end.length - n).join('')
      if (fits(join(end.length) + suffix)) return join(end.length) + suffix
      if (fits(join(1))) {
        const n = largest(end.length, (i) => fits(join(i)))
        return join(n)
      }
    }
    // At the minimum size keep the distinguishing digits of the code.
    if (fits(code)) return code
  }
  const units = characters(code || stem)
  const balanced = (i: number) => {
    const left = Math.ceil(i * (code ? 0.35 : 0.5))
    return units.slice(0, left).join('') + dots + units.slice(units.length - i + left).join('')
  }
  const count = largest(units.length - 1, (i) => fits(balanced(i)))
  return balanced(count)
}

type Rect = { left: number; right: number; top: number; bottom: number }
export function placeTip(rect: Rect, w: number, h: number, width: number, height: number) {
  const inset = 12,
    gap = 8
  const x = Math.max(inset, Math.min((rect.left + rect.right - w) / 2, width - w - inset))
  const below = rect.bottom + gap
  const above = rect.top - gap - h
  const preferTop = below + h > height - inset && (above >= inset || rect.top > height - rect.bottom)
  const y = Math.max(inset, Math.min(preferTop ? above : below, height - inset - h))
  return {
    left: Math.max(inset, Math.min(Math.round(x), Math.floor(width - w - inset))),
    top: Math.max(inset, Math.min(Math.round(y), Math.floor(height - h - inset))),
  }
}

// Find the closest clear horizontal interval for a floating control when
// a compact viewport cannot fit it entirely above the first visible row.
export function placeNotice(width: number, control: number, markers: number[]) {
  const half = control / 2,
    center = width / 2
  let best = center,
    distance = Infinity,
    left = 8
  for (const right of [...markers, width + 10]) {
    const lo = left + half,
      hi = right - 18 - half
    if (lo <= hi) {
      const x = Math.min(hi, Math.max(lo, center))
      if (Math.abs(x - center) < distance) {
        best = x
        distance = Math.abs(x - center)
      }
    }
    left = right + 18
  }
  return best
}
