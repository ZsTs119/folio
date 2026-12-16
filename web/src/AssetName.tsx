import { memo, useLayoutEffect, useRef, useState } from 'react'
import { fitName } from './names'

let context: CanvasRenderingContext2D | null = null
let resize: ResizeObserver | undefined
const callbacks = new WeakMap<Element, (width: number) => void>()

function watch(node: HTMLElement, fit: (width: number) => void) {
  resize ??= new ResizeObserver((entries) => {
    for (const entry of entries) callbacks.get(entry.target)?.(entry.contentRect.width)
  })
  callbacks.set(node, fit)
  resize.observe(node)
  return () => {
    callbacks.delete(node)
    resize?.unobserve(node)
  }
}

// A single observer and a single canvas serve both grid and list. Resizing a
// column doesn't add a permanent listener to each filename.
export const AssetName = memo(function AssetName({
  name,
  title,
  list = false,
}: {
  name: string
  title: string
  list?: boolean
}) {
  const full = title || name
  const box = useRef<HTMLSpanElement>(null)
  const [label, setLabel] = useState<{ full: string; short: string }>()
  useLayoutEffect(() => {
    const el = box.current!
    const fit = (width: number) => {
      if (width <= 0) return
      const canvas = (context ??= document.createElement('canvas').getContext('2d'))
      if (!canvas) return
      const css = getComputedStyle(el)
      canvas.font = css.fontWeight + ' ' + css.fontSize + ' ' + css.fontFamily
      if ('letterSpacing' in canvas)
        canvas.letterSpacing = css.letterSpacing === 'normal' ? '0px' : css.letterSpacing
      const short = fitName(
        name,
        title === name ? '' : title,
        Math.floor(width),
        (value) => canvas.measureText(value).width,
      )
      setLabel((old) => (old?.full === full && old.short === short ? old : { full, short }))
    }
    return watch(el, fit)
  }, [full, name, title, list])
  const shown = label?.full === full ? label.short : full
  return (
    <span ref={box} className={list ? 'list-name ellipsis' : 'filename ellipsis'}>
      <span
        className="display-name"
        data-full={full}
        data-subtitle={title && title !== name ? name : undefined}
        data-short={shown !== full ? '' : undefined}
      >
        {shown}
      </span>
    </span>
  )
})
