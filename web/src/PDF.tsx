import { tr } from './i18n/locale'
import { useEffect, useRef, useState } from 'react'
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from 'pdfjs-dist'
import worker from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { ChevronLeft, ChevronRight, Minus, Plus, Scan } from 'lucide-react'
import { url, type Asset } from './model'
import { Icon } from './ui'
GlobalWorkerOptions.workerSrc = worker
function Sheet({
  pdf,
  n,
  zoom,
  mini = false,
}: {
  pdf: PDFDocumentProxy
  n: number
  zoom: number
  mini?: boolean
}) {
  const ref = useRef<HTMLCanvasElement>(null)
  const [error, set] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const canvas = el
    let done = false
    let cancel = () => {}
    async function render() {
      const page = await pdf.getPage(n)
      if (done || !canvas.isConnected) return
      const el = canvas
      const initial = page.getViewport({ scale: 1 })
      const parent = el.parentElement!
      const scale =
        Math.min(
          (parent.clientWidth - 16) / initial.width,
          mini ? 1.5 : (parent.clientHeight - 16) / initial.height,
        ) * zoom
      const viewport = page.getViewport({
        scale: Math.min(scale * devicePixelRatio, 4800 / Math.max(initial.width, initial.height)),
      })
      el.style.width = Math.floor(initial.width * scale) + 'px'
      el.style.height = Math.floor(initial.height * scale) + 'px'
      el.width = Math.floor(viewport.width)
      el.height = Math.floor(viewport.height)
      const task = page.render({ canvas: el, viewport })
      cancel = () => task.cancel()
      try {
        await task.promise
      } finally {
        page.cleanup()
      }
    }
    render().catch(() => {
      if (!done) set(true)
    })
    return () => {
      done = true
      cancel()
      canvas.width = canvas.height = 0
    }
  }, [n, zoom, pdf, mini])
  return error ? <span>{tr('无法载入此页')}</span> : <canvas ref={ref} />
}
export default function PDF({ file: a, side }: { file: Asset; side: boolean }) {
  const [pdf, set] = useState<PDFDocumentProxy>(),
    [n, jump] = useState(1),
    [zoom, scale] = useState(1),
    [error, fail] = useState(false)
  const [rev, reflow] = useState(0)
  const [attempt, retry] = useState(0)
  useEffect(() => {
    const resources = new URL(
      import.meta.env.DEV ? '/node_modules/pdfjs-dist/' : import.meta.env.BASE_URL + 'pdf/',
      document.baseURI,
    ).href
    const task = getDocument({
      url: url(a.id, 'source'),
      standardFontDataUrl: resources + 'standard_fonts/',
      cMapUrl: resources + 'cmaps/',
      cMapPacked: true,
      wasmUrl: resources + 'wasm/',
      iccUrl: resources + 'iccs/',
      maxImageSize: 40000000,
    })
    let alive = true
    void task.promise
      .then((pdf) => {
        if (alive) set(pdf)
      })
      .catch(() => {
        if (alive) fail(true)
      })
    const resize = () => reflow((v) => v + 1)
    window.addEventListener('resize', resize)
    return () => {
      window.removeEventListener('resize', resize)
      alive = false
      void task.destroy().catch(() => {})
    }
  }, [a.id, attempt])
  useEffect(() => {
    function keys(e: KeyboardEvent) {
      if (e.key === 'PageDown' && pdf) jump(Math.min(pdf.numPages, n + 1))
      if (e.key === 'PageUp') jump(Math.max(1, n - 1))
    }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  }, [pdf, n])
  if (!pdf)
    return (
      <div className="center-state" role="status">
        {error ? (
          <>
            <strong>{tr('文件已加密或无法预览')}</strong>
            <button
              className="pill"
              onClick={() => {
                fail(false)
                retry((n) => n + 1)
              }}
            >
              {tr('重新载入')}
            </button>
          </>
        ) : (
          tr('正在载入文档…')
        )}
      </div>
    )
  return (
    <div className="reader">
      {side && (
        <div className="toc glass pages">
          {Array.from(
            { length: Math.min(18, pdf.numPages) },
            (_, i) => i + Math.max(1, Math.min(n - 8, pdf.numPages - 17)),
          ).map((num) => (
            <button className={num === n ? 'chosen' : ''} onClick={() => jump(num)} key={num}>
              <Sheet pdf={pdf} n={num} zoom={1} mini />
              {num}
            </button>
          ))}
        </div>
      )}
      <div className="pdf-panel">
        <div className="pdf-page">
          <Sheet key={String(side) + rev + '/' + n} pdf={pdf} n={n} zoom={zoom} />
        </div>
        <div className="preview-controls surface">
          <Icon title={tr('上一页')} disabled={n === 1} onClick={() => jump(n - 1)}>
            <ChevronLeft />
          </Icon>
          <span>
            {n} / {pdf.numPages}
          </span>
          <Icon title={tr('下一页')} disabled={n === pdf.numPages} onClick={() => jump(n + 1)}>
            <ChevronRight />
          </Icon>
          <i />
          <Icon title={tr('缩小')} onClick={() => scale(Math.max(0.25, zoom - 0.25))}>
            <Minus />
          </Icon>
          {Math.round(zoom * 100)}%
          <Icon title={tr('放大')} onClick={() => scale(Math.min(4, zoom + 0.25))}>
            <Plus />
          </Icon>
          <Icon title={tr('适应窗口')} onClick={() => scale(1)}>
            <Scan />
          </Icon>
        </div>
      </div>
    </div>
  )
}
