// Scale from the approved 1586px desktop, keeping manual panel widths independent of the zoom slider.
export function panels(viewport: number, sidebar: number, details: number, wide = false) {
  const scale = Math.min(viewport / 1586, 1)
  return {
    left: Math.min(
      32 + (sidebar === 226 ? Math.max(195, Math.round(sidebar * scale)) : sidebar),
      viewport * 0.248,
    ),
    right: Math.min(
      details === 350 ? Math.max(282, Math.round((wide ? 439 : details) * scale)) : details,
      viewport * (wide ? 0.28 : 0.269),
    ),
  }
}

export function gridMetrics(viewport: number, width: number, zoom: number, list: boolean) {
  const mobile = viewport <= 800
  const gap = mobile ? 10 : 18
  const scale = mobile ? 0.7 : Math.min(1, Math.max(0.78, viewport / 1586))
  const target = zoom * scale
  const wanted = Math.round((width + gap) / (target + gap))
  const capacity = Math.floor((width + gap) / ((mobile ? 92 : 108) + gap))
  const cols = list ? 1 : Math.max(1, Math.min(wanted, capacity))
  const tileW = (width - (cols - 1) * gap) / cols
  const height = list ? 55 : Math.round(tileW / 1.196) + (mobile ? 48 : Math.round(77 * scale))
  return { cols, gap, tileW, height }
}
