import { tr, quantity } from '../i18n/locale'
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  Copy,
  CornerDownLeft,
  Download,
  Folder,
  Link,
  MousePointer2,
  Play,
  Plus,
  Search,
  Users,
  UserRound,
  X,
} from 'lucide-react'
import {
  demoPosition,
  searchFrame,
  shareFrame,
  exampleResult,
  demoName,
  interactiveTime,
  lengths,
  reviewMoments,
  shotTimes,
  tagMatches,
} from './guide'
import waves from './waves.mp4'

type DemoProps = { time: number; manual: boolean; interact: () => void; reduce: boolean }
function Photo({ id, children }: { id: number; children?: React.ReactNode }) {
  return (
    <span aria-hidden className={'explore-picture shot-' + id}>
      {children}
    </span>
  )
}
function Pointer() {
  return <MousePointer2 className="explore-cursor" size={30} fill="#16171a" color="white" aria-hidden />
}
function PlayIcon() {
  return (
    <i className="explore-play">
      <Play fill="white" stroke="none" />
    </i>
  )
}
function Duration({ label }: { label: string }) {
  return (
    <span className="explore-duration">
      <Play size={11} stroke="none" fill="white" />
      {label}
    </span>
  )
}

export function Examples({
  step,
  reduce,
  paused,
  manual,
  interact,
}: {
  step: number
  reduce: boolean
  paused: boolean
  manual: boolean
  interact: () => void
}) {
  const [elapsed, tick] = useState(0)
  const length = lengths[step - 1]
  useEffect(() => {
    if (reduce || paused || manual || step === 1) return
    const clock = window.setInterval(() => tick((t) => (t + 40) % (length + 2000)), 40)
    return () => clearInterval(clock)
  }, [step, length, manual, reduce, paused])
  const time = reduce ? reviewMoments[step - 1] : Math.min(elapsed, length)
  const Demo = [Welcome, Organize, Find, Collect, Share, Deliver][step - 1]
  return <Demo time={time} interact={interact} manual={manual} reduce={reduce} />
}

function Welcome() {
  return (
    <div
      className="explore-folder"
      role="img"
      aria-label={tr('玻璃文件夹中展开的灯塔照片、海上日落视频和音频卡片')}
    >
      <div className="explore-folder-back" />
      <div className="explore-leaf left">
        <Photo id={1} />
      </div>
      <div className="explore-leaf right">
        {[9, 16, 25, 14, 24, 42, 31, 17, 37, 48, 25, 11, 19, 32, 18, 11, 21, 13].map((h, i) => (
          <i key={i} style={{ height: h + '%' }} />
        ))}
      </div>
      <div className="explore-leaf center">
        <Photo id={3}>
          <PlayIcon />
        </Photo>
      </div>
      <div className="explore-folder-front">
        <svg viewBox="0 0 360 115" preserveAspectRatio="none" aria-hidden>
          <path
            fill="none"
            stroke="#ffffffdf"
            strokeWidth="2"
            d="M1 16 Q1 0 17 2 C75 4 126 36 180 36 S285 4 343 2 Q359 0 359 16 V95 Q359 114 340 114 H20 Q1 114 1 95Z"
          />
        </svg>
      </div>
      <i className="explore-folder-tag" />
    </div>
  )
}

function Organize({ time, manual }: DemoProps) {
  const [selected, select] = useState([true, true, true, true])
  const [tags, setTags] = useState([true, true])
  const [label, write] = useState<string>()
  const automatic = tr('海边空镜').slice(0, Math.max(0, Math.floor((time - 1700) / (tr('海边空镜').length > 4 ? 138 : 420))))
  return (
    <div className="explore-organize">
      <div className="explore-edit">
        <label htmlFor="explore-title">{tr('内容描述')}</label>
        <input
          aria-label={tr('试填内容描述')}
          id="explore-title"
          maxLength={22}
          placeholder={tr('试试批量命名')}
          autoComplete="off"
          spellCheck={false}
          value={label ?? automatic}
          onChange={(e) => write(e.target.value)}
          onFocus={(e) => e.currentTarget.select()}
        />
        {[tr('实拍'), tr('海边')].map((tag, i) => (
          <button
            key={tag}
            aria-label={tr('示例标签') + ' ' + tag}
            aria-pressed={tags[i]}
            className={'explore-token tag' + i + (!manual && time < 930 + 330 * i ? ' faded' : '')}
            onClick={() => setTags(tags.map((v, k) => (i === k ? !v : v)))}
          >
            <i />
            {tag}
          </button>
        ))}
      </div>
      <div className="explore-batch">
        {shotTimes.map((duration, i) => {
          const picked = manual ? selected[i] : time > 410 + i * 165
          const named = picked && (manual || time >= 3800 + i * 235)
          const name = demoName(named ? (label ?? automatic) : '', i)
          return (
            <button
              key={i}
              aria-pressed={picked}
              aria-label={tr('示例视频') + ' ' + (i + 1) + tr('，') + name}
              data-tip={name}
              className={!manual && time < 60 + i * 135 ? 'faded' : ''}
              onClick={() => select(selected.map((v, k) => (i === k ? !v : v)))}
            >
              <Photo id={i}>
                <Duration label={duration} />
                {picked && (
                  <i className="explore-tick">
                    <Check size={16} />
                  </i>
                )}
              </Photo>
              <span key={name} className="ellipsis">
                {name}
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}

function Scrub({ time, manual, interact, reduce, shot, name }: DemoProps & { shot: number; name: string }) {
  const clip = useRef<HTMLVideoElement>(null)
  const [progress, seek] = useState<number>()
  const [expanded, zoom] = useState<boolean>()
  const [loaded, ready] = useState(false)
  const [failed, fail] = useState(false)
  const video = shot === 0
  const big = expanded ?? (video && time >= 6700 && time < 7850)
  const moving = video && (progress !== undefined || big || (!reduce && time >= 4150 && time < 7850))
  const fraction = progress ?? demoPosition(time)
  function sync() {
    const media = clip.current
    if (!media || media.readyState < 1 || media.seeking || !moving) return
    const target = Math.min(5.95, fraction * 6)
    if (Math.abs(media.currentTime - target) > 0.025) media.currentTime = target
  }
  useEffect(sync, [fraction, moving, loaded])
  function adjust(value: number) {
    interact()
    seek(interactiveTime(value, 1))
  }
  function toggle() {
    interact()
    if (video) seek(fraction)
    zoom(!big)
  }
  function drag(e: ReactPointerEvent<HTMLElement>) {
    if (e.pointerType !== 'mouse' && !e.currentTarget.hasPointerCapture(e.pointerId)) return
    const box = e.currentTarget.getBoundingClientRect()
    adjust(((e.clientX - box.x) / box.width - 0.05) / 0.9)
  }
  return (
    <div className={'explore-scrub' + (big ? ' enlarged' : '') + (video ? '' : ' still')}>
      <Photo id={shot} />
      {video && (
        <>
          <video
            src={waves}
            className={moving && loaded && !failed ? 'visible' : ''}
            aria-hidden
            muted
            playsInline
            preload={reduce && !manual ? 'none' : 'auto'}
            ref={clip}
            onLoadedData={() => ready(true)}
            onLoadedMetadata={sync}
            onSeeked={sync}
            onError={() => fail(true)}
          />
          <span
            className="explore-scan"
            role="slider"
            tabIndex={0}
            data-gesture=""
            aria-label={tr('试试左右扫片，空格切换快速预览')}
            aria-valuemin={0}
            aria-valuemax={6}
            aria-valuenow={Math.round(fraction * 60) / 10}
            aria-valuetext={(fraction * 6).toFixed(1) + ' ' + tr('秒')}
            onPointerMove={drag}
            onPointerDown={(e) => {
              if (!e.isPrimary || e.button !== 0) return
              e.currentTarget.setPointerCapture(e.pointerId)
              drag(e)
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowLeft' || e.key === 'ArrowRight')
                adjust(fraction + (e.key === 'ArrowLeft' ? -0.05 : 0.05))
              else if (e.key === 'Home' || e.key === 'End') adjust(e.key === 'Home' ? 0 : 1)
              else if (e.key === ' ' || e.key === 'Enter') {
                if (!e.repeat) toggle()
              } else return
              e.preventDefault()
              e.stopPropagation()
            }}
          >
            <i className="explore-seek">
              <b style={{ width: 100 * fraction + '%' }}>{!manual && !reduce && <Pointer />}</b>
            </i>
          </span>
          {manual && moving && <small>{failed ? tr('片段暂不可用') : (fraction * 6).toFixed(1) + ' ' + tr('秒')}</small>}
        </>
      )}
      <button
        type="button"
        data-example-preview=""
        aria-expanded={big}
        aria-label={big ? tr('收起示例预览') : video ? tr('快速查看海浪示例') : tr('快速查看') + ' ' + name}
        onClick={toggle}
      >
        {big ? <X size={18} /> : video ? <Play size={12} fill="white" /> : null}
        {big ? tr('收起') : video ? '00:06' : name}
      </button>
    </div>
  )
}

function Find(props: DemoProps) {
  const { time, manual } = props
  const [text, write] = useState<string>()
  const [chosen, setTags] = useState<string[]>()
  const [literal, search] = useState('')
  const [index, select] = useState(0)
  const [expanded, expand] = useState(true)
  const [ime, compose] = useState(false)
  const editor = useRef<HTMLInputElement>(null)
  const frame = searchFrame(time)
  const typed = text ?? frame.typed
  const tags = chosen ?? frame.tags
  const options = tagMatches(typed, tags)
  const match = options[index] || options[0]
  const open = !!typed.trim() && !ime && expanded
  const result = exampleResult(tags, literal)
  useEffect(() => {
    const bar = editor.current?.parentElement
    if (bar && document.activeElement === editor.current) bar.scrollTop = bar.scrollHeight
  }, [chosen, literal, text])
  function focus() {
    editor.current?.focus({ preventScroll: true })
  }
  function accept(tag?: string) {
    if (tag) setTags([...tags, tag])
    else search(typed.trim())
    write('')
    select(0)
    expand(false)
    focus()
  }
  return (
    <div className="explore-find">
      <div
        className="explore-finder"
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) expand(false)
        }}
      >
        <div
          className={
            'explore-bar' + (tags.length > 2 || literal || (tags.length === 2 && typed) ? ' compact' : '')
          }
          onClick={(e) => {
            if (e.target === e.currentTarget) focus()
          }}
        >
          <Search size={24} />
          {tags.map((t, i) => (
            <button
              key={t}
              className={'explore-token tag' + (i % 2)}
              aria-label={tr('移除示例标签') + ' ' + t}
              onClick={() => {
                setTags(tags.filter((x) => x !== t))
                focus()
              }}
            >
              <i />
              {t}
              <X size={14} />
            </button>
          ))}
          {literal && (
            <button
              className="explore-token"
              aria-label={tr('移除示例文字') + ' ' + literal}
              onClick={() => {
                search('')
                focus()
              }}
            >
              <span className="ellipsis">{literal}</span>
              <X size={14} />
            </button>
          )}
          <input
            ref={editor}
            aria-label={tr('试着搜索示例素材')}
            placeholder={!typed && !tags.length ? tr('试试输入海边') : ''}
            maxLength={12}
            autoComplete="off"
            spellCheck={false}
            data-escape={open && manual ? '' : undefined}
            value={typed}
            onFocus={(e) => {
              expand(true)
              e.currentTarget.select()
            }}
            onCompositionStart={() => compose(true)}
            onCompositionEnd={() => compose(false)}
            onChange={(e) => {
              write(e.target.value)
              select(0)
              expand(true)
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || ime || e.keyCode === 229) return
              if (e.key === 'Enter') {
                e.preventDefault()
                if (typed.trim()) accept(!e.shiftKey && open ? match : undefined)
              }
              if (e.key === 'Backspace' && !typed) {
                if (literal) search('')
                else setTags(tags.slice(0, -1))
              }
              if (e.key === 'Escape' && open) {
                e.preventDefault()
                e.stopPropagation()
                expand(false)
              }
              if (options.length && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
                e.preventDefault()
                expand(true)
                select((index + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length)
              }
            }}
          />
        </div>
        {open ? (
          <div className="explore-suggest" onMouseDown={(e) => e.preventDefault()}>
            {match && (
              <button className="match" onClick={() => accept(match)}>
                <i />
                {match}
                <kbd>
                  <CornerDownLeft size={15} />
                </kbd>
              </button>
            )}
            <button onClick={() => accept()}>
              <Search size={18} />
              {tr('按文字搜索')}
              <span>
                <kbd>⇧</kbd> +{' '}
                <kbd>
                  <CornerDownLeft size={15} />
                </kbd>
              </span>
            </button>
            {options.length > 1 && (
              <small>
                <ArrowUp size={13} />
                <ArrowDown size={13} />
                {tr('选择 ·')} {quantity(options.length, '个标签')}
              </small>
            )}
          </div>
        ) : (
          <div className="explore-shortcut">{result ? tr('空格快速预览') : tr('未找到示例')}</div>
        )}
      </div>
      {result ? (
        <Scrub key={result.id} {...props} shot={result.id} name={result.name} />
      ) : (
        <button
          className="explore-empty"
          onClick={() => {
            search('')
            setTags([tr('实拍')])
            write(tr('海边'))
            select(0)
            expand(true)
            focus()
          }}
        >
          {tr('试试「海边」')}
        </button>
      )}
    </div>
  )
}

function Collect({ time, manual, reduce }: DemoProps) {
  const [edit, choose] = useState<boolean>()
  const [invited, invite] = useState(false)
  const [added, add] = useState(false)
  const [drag, move] = useState<{ x: number; y: number; over: boolean }>()
  const from = useRef<{ x: number; y: number } | undefined>(undefined)
  const target = useRef<HTMLDivElement>(null)
  const coedit = edit ?? time >= 4150
  const travelling = !manual && !reduce && time >= 1370 && time < 2350
  const joined = added || (!manual && !reduce && time >= 2350)
  const fraction = (time - 1370) / 980
  function drop() {
    add(true)
    move(undefined)
    from.current = undefined
  }
  function cancel() {
    move(undefined)
    from.current = undefined
  }
  return (
    <div className="explore-collect">
      <button
        className={'explore-stack' + (drag ? ' dragging' : '') + (joined ? ' added' : '')}
        aria-label={tr('将三份示例拖到团队选集，或点击加入')}
        data-gesture=""
        data-escape={drag ? '' : undefined}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && drag) {
            e.preventDefault()
            cancel()
          }
        }}
        onPointerDown={(e) => {
          if (!e.isPrimary || e.button !== 0) return
          e.currentTarget.setPointerCapture(e.pointerId)
          from.current = { x: e.clientX, y: e.clientY }
        }}
        onPointerMove={(e) => {
          if (!from.current || !e.currentTarget.hasPointerCapture(e.pointerId) || !target.current) return
          const box = target.current.getBoundingClientRect()
          const x = e.clientX - from.current.x,
            y = e.clientY - from.current.y
          if (!drag && Math.hypot(x, y) < 6) return
          move({
            x,
            y,
            over:
              e.clientX >= box.left &&
              e.clientX <= box.right &&
              e.clientY >= box.top &&
              e.clientY <= box.bottom,
          })
        }}
        onPointerUp={() => {
          if (!from.current) return
          if (drag?.over || !drag) drop()
          else cancel()
        }}
        onPointerCancel={cancel}
        onLostPointerCapture={cancel}
        onClick={(e) => {
          if (e.detail === 0) drop()
        }}
      >
        {[0, 1, 2].map((id, i) => (
          <i key={id} className={!manual && time < 150 + i * 510 ? 'faded' : ''}>
            <Photo id={id} />
          </i>
        ))}
        <b>{joined ? <Check size={20} /> : <Plus size={21} />}</b>
        {!manual && !reduce && !travelling && !joined && <Pointer />}
        {travelling && (
          <span
            className="explore-moving automatic"
            style={{ left: 48 + fraction * 112 + '%', top: 58 - 12 * Math.sin(fraction * Math.PI) + '%' }}
          >
            <Photo id={2} />3<Pointer />
          </span>
        )}
        {drag && (
          <span
            className="explore-moving"
            style={{ transform: 'translate(' + drag.x + 'px,' + drag.y + 'px)' }}
          >
            <Photo id={2} />3
          </span>
        )}
      </button>
      <div ref={target} className={'explore-team' + (drag?.over ? ' accepting' : '')}>
        <div>
          <Users size={25} />
          <strong>{tr('先听见海')}</strong>
          <small aria-live={manual ? 'polite' : 'off'}>{joined ? tr('已加入 3 项') : tr('团队选集')}</small>
        </div>
        <div className="explore-members">
          {[0, 1, 2, ...(invited ? [3] : [])].map((i) => (
            <i key={i} className={!manual && time < 2350 + i * 310 ? 'faded' : ''}>
              <UserRound />
            </i>
          ))}
          <button aria-label={tr('模拟邀请协作成员')} aria-pressed={invited} onClick={() => invite(!invited)}>
            {invited ? <Check /> : <Plus />}
          </button>
        </div>
        <div className="explore-access" role="group" aria-label={tr('试试切换示例成员权限')}>
          <button aria-pressed={!coedit} onClick={() => choose(false)}>
            {tr('仅查看')}
          </button>
          <button aria-pressed={coedit} onClick={() => choose(true)}>
            {tr('共同编辑')}
          </button>
        </div>
      </div>
    </div>
  )
}

function Share({ time, manual, interact, reduce }: DemoProps) {
  const [mode, setMode] = useState<'file' | 'video'>()
  const [result, copy] = useState(false)
  const [point, seek] = useState<number>()
  const frame = shareFrame(time)
  const video = mode ? mode === 'video' : frame.video
  const copied = manual ? result : frame.copied
  const second = point ?? frame.point
  const stamp = '00:' + String(second).padStart(2, '0')
  const [expanded, enlarge] = useState(false)
  const [menu, context] = useState(false)
  const action = useRef<HTMLButtonElement>(null)
  const file = useRef<HTMLButtonElement>(null)
  const preview = manual ? expanded : !video && time > 3150
  function reset() {
    copy(false)
    enlarge(false)
    context(false)
  }
  function toggle() {
    interact()
    reset()
    setMode(video ? 'file' : 'video')
    if (!video) seek(18)
  }
  function copiedLink() {
    context(false)
    copy(true)
    enlarge(!video)
  }
  useEffect(() => {
    if (menu) action.current?.focus({ preventScroll: true })
  }, [menu])
  return (
    <div className="explore-share">
      <button className="explore-swap" onClick={toggle}>
        {video ? tr('试试文件链接') : tr('试试视频时间点')}
      </button>
      {!video ? (
        <div className={'explore-tree' + (copied ? ' located' : '')}>
          {[tr('品牌片'), tr('海边拍摄'), tr('风景空镜')].map((name, i) => (
            <div key={name} className={copied && !manual && time < 2300 + i * 300 ? 'faded' : ''}>
              <ChevronDown size={17} />
              <span>
                <Folder size={24} />
                {name}
              </span>
            </div>
          ))}
        </div>
      ) : (
        <div className="explore-time">
          <b>
            {stamp}
            <small> / 00:42</small>
          </b>
          <input
            type="range"
            min={0}
            max={41}
            aria-label={tr('调整示例分享秒点')}
            aria-valuetext={stamp}
            value={second}
            onChange={(e) => {
              reset()
              seek(+e.target.value)
            }}
          />
        </div>
      )}
      <button
        className={'explore-shared' + (preview ? ' previewed' : '')}
        ref={file}
        data-example-preview=""
        aria-expanded={preview}
        aria-label={preview ? tr('收起示例预览') : video ? tr('预览示例视频时间点') : tr('预览海岸灯塔示例图片')}
        data-tip={video ? tr('当前时间链接会保留这一秒') : tr('右键选择「复制站内链接」')}
        onClick={() => enlarge(!preview)}
        onContextMenu={(e) => {
          e.preventDefault()
          interact()
          reset()
          context(true)
        }}
      >
        <Photo id={video ? 3 : 1}>
          {video && (
            <>
              <PlayIcon />
              <Duration label={stamp} />
            </>
          )}
        </Photo>
        {video ? tr('先听见海.mp4') : tr('海岸灯塔.jpg')}
      </button>
      <button
        className={'explore-link' + (copied ? ' copied' : '') + (menu ? ' menu-open' : '')}
        ref={action}
        data-escape={menu ? '' : undefined}
        onBlur={() => context(false)}
        onKeyDown={(e) => {
          if (menu && e.key === 'Escape') {
            e.preventDefault()
            context(false)
            file.current?.focus()
          }
        }}
        onClick={() => {
          if (copied) reset()
          else copiedLink()
        }}
      >
        {copied ? <Check size={22} /> : <Link size={22} />}
        <span aria-live={manual ? 'polite' : 'off'}>
          {copied
            ? video
              ? tr('已定位到') + ' ' + stamp
              : tr('已定位文件')
            : video
              ? tr('复制当前时间链接')
              : tr('复制站内链接')}
        </span>
        {!copied && !manual && !reduce && <Pointer />}
      </button>
    </div>
  )
}

function Deliver({ time, manual }: DemoProps) {
  const [clicked, choose] = useState(-1)
  const all = manual ? clicked === 4 : time >= 4150
  const single = manual ? clicked : time >= 2350 && time < 3850 ? 3 : -1
  return (
    <div className={'explore-deliver' + (all ? ' packaged' : '')}>
      <div className="explore-pieces">
        {[tr('主片'), tr('横版封面'), tr('竖版封面'), tr('发布文案')].map((name, i) => (
          <button
            key={name}
            className={!manual && time < i * 240 ? 'faded' : ''}
            onClick={() => choose(i)}
            aria-label={i === 3 ? tr('演示复制文案') : tr('演示单独下载') + name}
          >
            {i === 3 ? (
              <span className="explore-paper">
                <i />
                <i />
                <i />
                <i />
                {single === 3 ? <Check /> : <Copy />}
              </span>
            ) : (
              <Photo id={i === 0 ? 3 : 1}>
                {i === 0 && (
                  <>
                    <PlayIcon />
                    <Duration label="00:42" />
                  </>
                )}
              </Photo>
            )}
            <span className={single === i ? 'explore-outcome' : ''} aria-live={manual ? 'polite' : 'off'}>
              {single === i ? (i === 3 ? tr('已模拟复制') : tr('已模拟下载')) : name}
            </span>
            {(all || single === i) && (
              <i className="explore-tick">
                <Check size={15} />
              </i>
            )}
          </button>
        ))}
      </div>
      <button
        className="explore-package"
        aria-live={manual ? 'polite' : 'off'}
        onClick={() => choose(all ? -1 : 4)}
      >
        {all ? <Check /> : <Download />}
        {all ? tr('示例包已就绪 · 4 项') : tr('整套发布包')}
      </button>
    </div>
  )
}
