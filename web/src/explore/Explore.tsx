import { tr } from '../i18n/locale'
import { useRef, useState, useEffect, type TouchEvent } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from 'motion/react'
import { Pause, Play, RotateCcw, X } from 'lucide-react'
import { Icon } from '../ui'
import { useLib } from '../Workspace'
import { pages, topics, swipeStep } from './guide'
import { Examples } from './Examples'
import './explore.css'

export default function Explore() {
  const { user, guide } = useLib()
  const { page, visit, close } = guide
  const reduce = !!useReducedMotion() || !!user.preferences.reduce
  const focus = useRef<HTMLElement | null>(null)
  const panel = useRef<HTMLDivElement>(null)
  const gesture = useRef<{ x: number; y: number } | null>(null)
  const lastPage = useRef(1)
  const forward = useRef(true)
  useEffect(() => {
    if (!page) return
    lastPage.current = page
    if (panel.current) panel.current.scrollTop = 0
  }, [page])
  const step = page || lastPage.current
  function go(n: number) {
    if (n < 1 || n > pages.length || n === step || !page) return
    forward.current = n > step
    visit(n)
  }
  function next() {
    if (step === pages.length) close(true)
    else go(step + 1)
  }
  function start(e: TouchEvent) {
    const node = e.target as Element
    const t = e.touches[0]
    gesture.current =
      e.touches.length === 1 && !node.closest('input,button,[data-gesture]')
        ? { x: t.clientX, y: t.clientY }
        : null
  }
  function end(e: TouchEvent) {
    const point = gesture.current
    gesture.current = null
    if (!point || e.touches.length) return
    const t = e.changedTouches[0]
    go(step + swipeStep(t.clientX - point.x, t.clientY - point.y))
  }
  return (
    <Dialog.Root
      open={!!page}
      onOpenChange={(v) => {
        if (!v) close()
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="explore-dim" />
        <Dialog.Content
          ref={panel}
          data-static={reduce ? 'true' : 'false'}
          className="explore-window"
          aria-label={tr('探索 Folio')}
          tabIndex={-1}
          onOpenAutoFocus={(e) => {
            e.preventDefault()
            const active = document.activeElement
            focus.current =
              active instanceof HTMLElement && active !== document.body && !active.closest('[role=menu]')
                ? active
                : document.querySelector('.profile .menu-trigger')
            panel.current?.focus({ preventScroll: true })
          }}
          onCloseAutoFocus={(e) => {
            e.preventDefault()
            if (document.querySelector('.viewer')) return
            const el = focus.current
            focus.current = null
            const target =
              el?.isConnected && el.getClientRects().length
                ? el
                : document.querySelector<HTMLElement>('.profile .menu-trigger')
            target?.focus({ preventScroll: true })
            if (document.activeElement === document.body) {
              document.querySelector<HTMLElement>('.toolbar button:enabled')?.focus({ preventScroll: true })
            }
          }}
          onEscapeKeyDown={(e) => {
            if (e.isComposing || e.keyCode === 229 || (e.target as Element)?.closest?.('[data-escape]')) {
              e.preventDefault()
              return
            }
            const preview = panel.current?.querySelector<HTMLButtonElement>(
              '.explore-page:not([inert]) [data-manual] [data-example-preview][aria-expanded=true]',
            )
            if (preview) {
              e.preventDefault()
              preview.click()
            }
          }}
          onKeyDown={(e) => {
            if (
              e.defaultPrevented ||
              e.nativeEvent.isComposing ||
              e.keyCode === 229 ||
              e.ctrlKey ||
              e.altKey ||
              e.metaKey
            )
              return
            const t = e.target as Element
            if (t.closest('input,textarea,[role=slider],[contenteditable=true]')) return
            if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
              e.preventDefault()
              go(step + (e.key === 'ArrowRight' ? 1 : -1))
            } else if (e.key === 'Enter' && !t.closest('button')) {
              e.preventDefault()
              if (!e.repeat) next()
            } else if (
              e.key === ' ' &&
              step === 3 &&
              (!t.closest('button') || panel.current?.querySelector('.explore-scan:hover'))
            ) {
              e.preventDefault()
              if (!e.repeat)
                panel.current
                  ?.querySelector<HTMLElement>('.explore-page:not([inert]) [data-example-preview]')
                  ?.click()
            }
          }}
          onTouchStart={start}
          onTouchEnd={end}
          onTouchCancel={() => (gesture.current = null)}
        >
          <Dialog.Title className="sr">{tr('探索 Folio')}</Dialog.Title>
          <Dialog.Description className="sr">
            {tr('第')} {step} {tr('页，共 6 页。左右键翻页，Esc 关闭。可试用演示控件，不影响素材库。')}
          </Dialog.Description>
          <Icon className="explore-close" title={tr('关闭探索')} onClick={() => close()}>
            <X size={24} />
          </Icon>
          <div className="explore-pages">
            <AnimatePresence initial={false} custom={forward.current}>
              <Scene key={step} step={step} reduce={reduce} forward={forward.current} />
            </AnimatePresence>
          </div>
          <footer className="explore-footer">
            <button
              type="button"
              className="explore-previous"
              onClick={() => (step === 1 ? close() : go(step - 1))}
            >
              {step === 1 ? tr('稍后了解') : tr('上一步')}
            </button>
            <nav aria-label={tr('介绍页码')}>
              {topics.map(tr).map((t, i) => (
                <button
                  type="button"
                  key={t}
                  aria-label={tr('第') + ' ' + (i + 1) + ' ' + tr('页，') + t}
                  aria-current={step === i + 1 ? 'step' : undefined}
                  onClick={() => go(i + 1)}
                >
                  <i />
                </button>
              ))}
            </nav>
            <button type="button" className="pill primary explore-next" onClick={next}>
              {step === 1 ? tr('看看新功能') : step === pages.length ? tr('开始使用 Folio') : tr('继续')}
            </button>
          </footer>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function Scene({ step, reduce, forward }: { step: number; reduce: boolean; forward: boolean }) {
  const [title, ...lines] = pages[step - 1].map(tr)
  const present = useIsPresent()
  return (
    <motion.section
      className="explore-page"
      inert={!present}
      aria-hidden={!present}
      initial={reduce ? false : { opacity: 0, x: forward ? 22 : -22 }}
      animate={{ opacity: 1, x: 0 }}
      variants={{ gone: (f: boolean) => ({ opacity: 0, x: reduce ? 0 : f ? -22 : 22 }) }}
      exit="gone"
      transition={{ type: 'tween', ease: [0.23, 0.75, 0.22, 1], duration: reduce ? 0 : 0.28 }}
    >
      <Stage step={step} reduce={reduce} />
      <div className={'explore-copy' + (step === 1 ? ' intro' : '')} aria-live="polite" aria-atomic="true">
        <h2>{title}</h2>
        {lines.map((l) => (
          <p key={l}>{l}</p>
        ))}
      </div>
    </motion.section>
  )
}

function Stage({ step, reduce }: { step: number; reduce: boolean }) {
  const [round, replay] = useState(0)
  const [manual, hold] = useState(false)
  const [paused, pause] = useState(false)
  const restart = manual || reduce
  const [hidden, hide] = useState(document.hidden)
  useEffect(() => {
    const visible = () => hide(document.hidden)
    document.addEventListener('visibilitychange', visible)
    return () => document.removeEventListener('visibilitychange', visible)
  }, [])
  return (
    <>
      {(!reduce || manual) && (
        <Icon
          className={'explore-replay' + (manual || paused ? ' active' : '')}
          title={restart ? tr('重新演示') : paused ? tr('继续演示') : tr('暂停演示')}
          onClick={() => {
            if (restart) {
              hold(false)
              pause(false)
              replay((r) => r + 1)
            } else pause((v) => !v)
          }}
        >
          {restart ? <RotateCcw size={17} /> : paused ? <Play size={16} /> : <Pause size={16} />}
        </Icon>
      )}
      <div
        className="explore-stage"
        data-manual={manual ? true : undefined}
        data-stop={manual || reduce || paused || hidden ? 'yes' : undefined}
        onPointerDownCapture={(e) => {
          if ((e.target as Element).closest('input,button,[data-gesture]')) hold(true)
        }}
        onFocusCapture={() => hold(true)}
      >
        <Examples
          key={round}
          step={step}
          manual={manual}
          interact={() => hold(true)}
          reduce={reduce}
          paused={paused || hidden}
        />
      </div>
    </>
  )
}
