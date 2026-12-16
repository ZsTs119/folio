import {
  cases,
  exceptions,
  asset,
  initial,
  entries,
  waiting,
  change,
  stamp,
  span,
  level,
  route,
} from './story.js'
const movieURL = '../../../../web/src/explore/waves.mp4'
const el = (id) => document.getElementById(id)
const items = el('items'),
  viewer = el('viewer'),
  tip = el('tip')
let state = initial(route(location.hash))
let theme = matchMedia('(prefers-color-scheme:dark)').matches ? 'dark' : 'light'
let tipTimer,
  scrubTimer,
  previewVideo,
  hover,
  returnId,
  blockTip = false
let lastPick = []
const paths = {
  moon: 'M20 14A8.5 8.5 0 0 1 10 4a8.5 8.5 0 1 0 10 10Z',
  sun: 'M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5M17 12a5 5 0 1 0-10 0 5 5 0 1 0 10 0',
  folder: 'M3 5q0-1 1-1h5l3 3h8q1 0 1 1v10q0 2-2 2H5q-2 0-2-2ZM3 9h18',
  close: 'M6 6l12 12M6 18L18 6',
  prev: 'm15 5-7 7 7 7',
  next: 'm9 5 7 7-7 7',
  play: 'M6 4q0-1.5 1.4-.7L21 11q1.4 1 0 2L7.4 20.7Q6 21.5 6 20Z',
  check: 'm5 12 4 4 10-10',
  up: 'M12 20V4m-7 7 7-7 7 7',
  refresh: 'M19 10A7 7 0 1 0 18 17M19 4v6h-6',
  zero: 'M16 10a6 6 0 1 1-12 0 6 6 0 1 1 12 0M14.5 14.5l6 6',
  offline: 'm3 3 18 18M8 18H6a4 4 0 0 1-1-8 6 6 0 0 1 1-3 M10 5a6 6 0 0 1 8 5 4 4 0 0 1 2 7M3 21l3-3',
  absent: 'M9 14a4 4 0 0 0 5 0l5-5a4 4 0 0 0-6-6l-2 2M15 10a4 4 0 0 0-5 0l-5 5a4 4 0 0 0 6 6l2-2',
  blocked: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M6 6l12 12',
  proxy: 'M4 4h16v16H4ZM12 8v5m0 3v.1',
}
const icon = (name) =>
  '<svg aria-hidden="true" viewBox="0 0 24 24" fill="' +
  (name === 'play' ? 'currentColor' : 'none') +
  '" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="' +
  (name === 'play' ? 0 : 1.6) +
  '"><path d="' +
  paths[name] +
  '"/></svg>'
function makeButton(label, op, pressed, disabled = false) {
  const b = document.createElement('button')
  b.type = 'button'
  b.textContent = label
  b.disabled = disabled
  if (pressed !== undefined) b.setAttribute('aria-pressed', String(pressed))
  b.onclick = op
  return b
}
function colors() {
  document.documentElement.dataset.theme = theme
  el('theme').innerHTML = icon(theme === 'light' ? 'moon' : 'sun') + (theme === 'light' ? '深色' : '浅色')
}
el('theme').onclick = () => {
  theme = theme === 'light' ? 'dark' : 'light'
  colors()
}
function clearTip() {
  clearTimeout(tipTimer)
  tip.hidden = true
  items.querySelectorAll('[aria-describedby="tip"]').forEach((b) => b.removeAttribute('aria-describedby'))
}
function requestTip(b) {
  clearTip()
  if (blockTip || viewer.open || state.step === 0) return
  const caption = b.querySelector('.caption'),
    a = asset(Number(b.dataset.key))
  if (caption.textContent === a.display && caption.scrollWidth <= caption.clientWidth + 1) return
  tipTimer = setTimeout(() => {
    if (!b.isConnected || viewer.open || blockTip) return
    tip.replaceChildren(document.createTextNode(a.display))
    if (a.name !== a.display) {
      const small = document.createElement('small')
      small.textContent = a.name
      tip.append(small)
    }
    tip.hidden = false
    const r = caption.getBoundingClientRect()
    const w = tip.offsetWidth,
      h = tip.offsetHeight
    tip.style.left =
      Math.max(12, Math.min(document.documentElement.clientWidth - w - 12, (r.left + r.right - w) / 2)) + 'px'
    tip.style.top = Math.max(12, r.bottom + h + 20 <= innerHeight ? r.bottom + 8 : r.top - h - 8) + 'px'
    b.setAttribute('aria-describedby', 'tip')
  }, 500)
}
function dropVideo(v) {
  if (!v) return
  v.onloadedmetadata = v.onloadeddata = v.onseeked = v.ontimeupdate = v.onplay = v.onpause = v.onerror = null
  v.pause()
  v.removeAttribute('src')
  v.load()
  v.remove()
}
function stopScrub() {
  clearTimeout(scrubTimer)
  if (!hover) return
  const { tile, video } = hover
  hover = null
  dropVideo(video)
  tile.querySelector('.track')?.remove()
  tile.querySelector('.time').innerHTML = icon('play') + '00:06'
}
function endEffects() {
  clearTip()
  stopScrub()
}
function startScrub(tile, e) {
  endEffects()
  if (state.step === 0 || e.pointerType !== 'mouse' || e.buttons || viewer.open) return
  const h = (hover = { tile, id: 1, x: e.clientX, active: false, shown: null })
  scrubTimer = setTimeout(() => {
    if (h !== hover || !tile.isConnected) return
    h.origin = h.x
    const v = (h.video = document.createElement('video'))
    v.muted = true
    v.playsInline = true
    v.preload = 'metadata'
    const line = document.createElement('span')
    line.className = 'track'
    line.hidden = true
    const time = tile.querySelector('.time')
    function frame() {
      if (h !== hover || !h.active || v.seeking || v.readyState < 2) return
      h.shown = v.currentTime
      v.classList.add('drawn')
      time.textContent = stamp(h.shown) + ' / 00:06'
      line.hidden = false
      line.style.width = (h.shown / 6) * 100 + '%'
      if (Math.abs(h.at - v.currentTime) > 0.045) v.currentTime = h.at
    }
    v.onloadedmetadata = () => {
      if (h.active) v.currentTime = h.at
    }
    v.onloadeddata = () => {
      if (h !== hover) return
      if (h.active) frame()
      else v.classList.add('drawn')
    }
    v.onseeked = frame
    v.onerror = stopScrub
    tile.append(v, line)
    v.src = movieURL
    // A silent, passive preview never supplies a double-click time.
    v.play().catch(() => {
      if (hover === h && !h.active) v.classList.remove('drawn')
    })
  }, 450)
}
function moveScrub(e) {
  const h = hover
  if (!h || e.buttons) return
  h.x = e.clientX
  if (!h.video || (!h.active && Math.abs(h.x - h.origin) < 8)) return
  const r = h.tile.getBoundingClientRect()
  if (!h.active) h.video.pause()
  h.active = true
  h.at = span((6 * (h.x - r.left)) / r.width, 5.96)
  const v = h.video
  if (!v.seeking && v.readyState >= 1) v.currentTime = h.at
}
function fitNames() {
  items.querySelectorAll('.caption').forEach((caption) => {
    const a = asset(Number(caption.closest('button').dataset.key))
    if (!a || state.step === 0) return
    caption.textContent = a.display
    if (caption.scrollWidth <= caption.clientWidth + 1) return
    if (a.id === 1) {
      caption.textContent = 'HYB-042…礁石浪花'
      if (caption.scrollWidth > caption.clientWidth) caption.textContent = '042…浪花'
    } else if (a.id === 3) caption.textContent = '海边芦苇…特写镜头'
  })
}
function selection() {
  for (const b of items.querySelectorAll('.item')) {
    const on = state.selected.includes(Number(b.dataset.key))
    b.setAttribute('aria-pressed', String(on))
    b.querySelector('.check').hidden = !on || state.selected.length < 2
  }
  const n = entries(state).length
  el('total').textContent = state.issue || state.step === 0 ? '' : n + ' 项'
  el('picked').textContent = state.issue
    ? ''
    : state.step === 0
      ? '正在载入…'
      : state.selected.length
        ? '已选 ' + state.selected.length + ' 项'
        : '已载入 ' + n + ' 项'
  el('clear').hidden = !state.selected.length
}
function addTile(id) {
  const a = asset(id)
  const b = makeButton('', () => {})
  b.className = 'item'
  b.dataset.key = id
  b.disabled = state.step === 0
  b.setAttribute('aria-label', b.disabled ? '正在载入' : a.display)
  b.innerHTML =
    '<span class="tile">' +
    (b.disabled
      ? ''
      : '<span class="shot m' +
        a.motif +
        '"></span>' +
        (a.video ? '<span class="time">' + icon('play') + '00:06</span>' : '')) +
    '<span class="check" hidden>' +
    icon('check') +
    '</span></span><span class="caption"></span>'
  const tile = b.querySelector('.tile'),
    caption = b.querySelector('.caption')
  caption.textContent = b.disabled ? '' : a.display
  caption.onpointerenter = (e) => {
    if (e.pointerType === 'mouse' && !e.buttons) requestTip(b)
  }
  caption.onpointerleave = clearTip
  b.onfocus = () => {
    if (b.matches(':focus-visible')) requestTip(b)
  }
  b.onblur = clearTip
  if (a.video) {
    tile.onpointerenter = (e) => startScrub(tile, e)
    tile.onpointerleave = stopScrub
    tile.onpointercancel = stopScrub
    tile.onpointermove = moveScrub
  }
  let touch = false
  b.onpointerdown = (e) => {
    clearTip()
    touch = e.pointerType === 'touch'
  }
  b.onclick = (e) => {
    if (e.detail === 0 || touch) {
      clearTip()
      touch = false
      openView(id, 0)
      return
    }
    if (e.detail === 1) lastPick = state.selected.slice()
    state = change(state, 'pick', { id, add: e.ctrlKey || e.metaKey })
    selection()
  }
  b.ondblclick = (e) => {
    if (lastPick.includes(id) && lastPick.length > 1) state = { ...state, selected: lastPick }
    const at = tile.contains(e.target) && hover?.tile === tile && hover.active ? hover.shown : 0
    openView(id, at ?? 0)
  }
  b.onkeydown = (e) => {
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault()
      openView(id, 0)
    }
  }
  items.append(b)
}
function renderNotice() {
  const n = waiting(state)
  const area = el('notice')
  if (!n.length) {
    area.replaceChildren()
    return
  }
  const label = state.retry ? '更新失败，重试' : '有 ' + n.length + ' 份新素材'
  const apply = area.firstElementChild || makeButton('', () => {})
  apply.onclick = () => {
    state = change(state, 'accept', n)
    render()
    const first = items.querySelector('.item')
    first?.focus({ preventScroll: true })
    first?.scrollIntoView({ block: 'nearest' })
  }
  if (apply.textContent !== label) apply.innerHTML = icon(state.retry ? 'refresh' : 'up') + label
  if (!apply.isConnected) area.append(apply)
}
function action(op, arg) {
  state = change(state, op, arg)
  if (['receive', 'fail', 'withdraw'].includes(op)) {
    renderNotice()
    controls()
  } else render()
}
function controls() {
  const tray = el('simulation'),
    old = tray.contains(document.activeElement) ? document.activeElement.textContent : ''
  tray.replaceChildren()
  const add = (label, fn, pressed, disabled) => tray.append(makeButton(label, fn, pressed, disabled))
  if (state.slug === 'incoming') {
    add('模拟新增 5 份', () => action('receive', 1), undefined, state.received > 0)
    add('再新增 7 份', () => action('receive', 2), undefined, state.received !== 9)
    add('重放通知', () => action('receive', state.received === 9 ? 1 : 2), undefined, !state.received)
    add('撤回 1 份', () => action('withdraw'), undefined, !waiting(state).length)
    add('模拟更新失败', () => action('fail'), undefined, !waiting(state).length || state.retry)
    add('全选现有素材', () => action('all'))
    add(
      '只看灯塔',
      () => action('scope', state.range === 'all' ? 'lighthouse' : 'all'),
      state.range === 'lighthouse',
    )
  } else if (state.slug === 'images') {
    add(state.step === 2 ? '重新演示' : '下一阶段', () => action('step'))
    const progress = document.createElement('span')
    progress.textContent = '第 ' + (state.step + 1) + ' 步，共 3 步 · ' + level[state.step]
    tray.append(progress)
  } else if (state.slug === 'recovery') {
    for (const [id, [label]] of Object.entries(exceptions))
      add(label, () => action('issue', id), state.issue === id)
  } else if (state.slug === 'scrub') {
    add('演示从第 3 秒打开', () => openView(1, 3))
  }
  if (old) {
    const target =
      [...tray.children].find((b) => b.textContent === old && !b.disabled) ||
      tray.querySelector('button:not(:disabled)')
    target?.focus({ preventScroll: true })
  }
}
function render() {
  endEffects()
  const [name, note, links] = cases[state.slug]
  el('number').textContent = '0' + (Object.keys(cases).indexOf(state.slug) + 1) + ' / 05'
  el('title').textContent = name
  el('lead').textContent = note
  el('screen').dataset.case = state.slug
  el('screen').dataset.requirements = links
  el('screen').dataset.acceptance = links
    .split(' ')
    .map((id) => 'V-' + id)
    .join(' ')
  el('heading').textContent =
    state.issue === 'absent'
      ? '素材库'
      : state.issue === 'zero'
        ? '搜索结果'
        : state.issue === 'empty'
          ? '空镜备选'
          : state.range === 'lighthouse'
            ? '灯塔'
            : '海岸外景'
  el('hint').textContent = state.issue
    ? ''
    : state.slug === 'incoming'
      ? '按最新排序'
      : state.slug === 'images'
        ? level[state.step]
        : '本层'
  el('position').textContent = state.issue ? '' : '示例项目　›　海岸外景'
  document
    .querySelectorAll('#cases button[data-case]')
    .forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.case === state.slug)))
  controls()
  renderNotice()
  items.replaceChildren()
  items.className = state.step === 0 ? 'skeleton' : state.step === 1 ? 'soft' : ''
  if (state.issue) {
    const [, heading, body, label] = exceptions[state.issue]
    const msg = document.createElement('div')
    msg.className = 'message'
    const visual = ['blocked', 'proxy'].includes(state.issue)
      ? '<div class="sample"><span class="shot m0"></span>' +
        (state.issue === 'blocked' ? '<span class="blocked">' + icon('blocked') + '</span>' : '') +
        '</div>'
      : icon(state.issue === 'empty' ? 'folder' : state.issue)
    msg.innerHTML = visual + '<h2>' + heading + '</h2><p>' + body + '</p>'
    msg.append(
      makeButton(label, () => {
        action('recover')
        items.querySelector('.item')?.focus({ preventScroll: true })
      }),
    )
    items.append(msg)
  } else {
    entries(state).forEach(addTile)
    fitNames()
  }
  selection()
}
function goCase(key) {
  if (viewer.open) return
  state = initial(key)
  lastPick = []
  render()
}
for (const [key, [label]] of Object.entries(cases)) {
  const b = makeButton(
    label,
    () => {
      if (key === state.slug) return
      history.replaceState(null, '', '#' + key)
      goCase(key)
    },
    key === state.slug,
  )
  b.dataset.case = key
  b.setAttribute('aria-label', label)
  const compact = { names: '名称', incoming: '新增', scrub: '扫片', images: '图片', recovery: '异常' }
  b.innerHTML = '<span class="long">' + label + '</span><span class="short">' + compact[key] + '</span>'
  el('cases').append(b)
}
el('reset').onclick = () => goCase(state.slug)
el('clear').onclick = () => {
  state = change(state, 'clear')
  selection()
}
el('folder').innerHTML = icon('folder')
function openView(id, time) {
  returnId = id
  endEffects()
  state = change(state, 'view', { id, time })
  if (!state.viewer) return
  selection()
  blockTip = true
  if (!viewer.open) {
    viewer.showModal()
    try {
      history.pushState({ sample: true }, '', '#' + state.slug + '-preview')
    } catch {}
  }
  showView()
}
function showView() {
  dropVideo(previewVideo)
  previewVideo = null
  const model = state.viewer,
    a = asset(model.id)
  const ids = entries(state),
    i = ids.indexOf(a.id)
  el('viewIndex').textContent = i + 1 + ' / ' + ids.length
  el('prev').disabled = i === 0
  el('next').disabled = i === ids.length - 1
  el('viewName').textContent = a.display
  el('viewCaption').textContent = a.name !== a.display ? a.name : a.video ? '空格播放或暂停，Esc 返回。' : ''
  const box = el('picture')
  box.replaceChildren()
  el('player').hidden = !a.video
  if (!a.video) {
    const pic = document.createElement('span')
    pic.className = 'shot m' + a.motif
    pic.setAttribute('role', 'img')
    pic.setAttribute('aria-label', a.name)
    box.append(pic)
    return
  }
  const v = (previewVideo = document.createElement('video'))
  v.muted = true
  v.playsInline = true
  v.preload = 'auto'
  const showTime = (t) => {
    el('current').textContent = stamp(t)
    el('seek').value = String(t)
  }
  el('play').textContent = '播放'
  showTime(model.time)
  v.onloadedmetadata = () => {
    if (v === previewVideo) {
      v.currentTime = span(model.time, v.duration)
      showTime(model.time)
    }
  }
  v.onplay = () => (el('play').textContent = '暂停')
  v.onpause = () => (el('play').textContent = '播放')
  v.ontimeupdate = () => showTime(v.currentTime)
  v.onerror = () => {
    el('viewCaption').textContent = '视频暂不可用，请关闭预览后重试。'
  }
  box.append(v)
  v.src = movieURL
}
function turn(step) {
  const next = change(state, 'next', step)
  if (next === state) return
  state = next
  showView()
}
function closeView(pop = true) {
  if (!viewer.open) return
  state = change(state, 'close')
  dropVideo(previewVideo)
  previewVideo = null
  viewer.close()
  clearTip()
  if (pop && history.state?.sample) history.back()
  const target = items.querySelector('[data-key="' + returnId + '"]')
  target?.focus({ preventScroll: true })
  blockTip = false
}
function play() {
  const current = previewVideo
  if (!current) return
  if (!current.paused) current.pause()
  else
    current.play().catch(() => {
      if (previewVideo === current) el('viewCaption').textContent = '未能播放，请重新打开预览。'
    })
}
for (const id of ['prev', 'next', 'close']) el(id).innerHTML = icon(id)
el('prev').onclick = () => turn(-1)
el('next').onclick = () => turn(1)
el('close').onclick = () => closeView()
el('seek').oninput = (e) => {
  if (previewVideo) previewVideo.currentTime = span(Number(e.target.value))
}
el('play').onclick = play
viewer.oncancel = (e) => {
  e.preventDefault()
  closeView()
}
viewer.addEventListener('keydown', (e) => {
  if (e.target === el('seek')) return
  if (e.key === ' ') {
    e.preventDefault()
    if (previewVideo) play()
    else closeView()
  }
  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
    e.preventDefault()
    turn(e.key === 'ArrowRight' ? 1 : -1)
  }
})
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !tip.hidden) {
    e.stopPropagation()
    e.preventDefault()
    clearTip()
  }
  if (
    !viewer.open &&
    !state.issue &&
    state.step > 0 &&
    (e.metaKey || e.ctrlKey) &&
    e.key.toLowerCase() === 'a'
  ) {
    e.preventDefault()
    state = change(state, 'all')
    selection()
  }
})
document.addEventListener('scroll', endEffects, true)
document.addEventListener('dragstart', endEffects, true)
window.addEventListener('blur', endEffects)
document.addEventListener('contextmenu', endEffects)
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    endEffects()
    previewVideo?.pause()
  }
})
window.addEventListener('resize', () => {
  endEffects()
  fitNames()
})
window.addEventListener('popstate', () => {
  if (viewer.open) closeView(false)
  if (history.state?.sample) history.replaceState(null, '', '#' + state.slug)
  if (route(location.hash) !== state.slug) goCase(route(location.hash))
})
window.addEventListener('pagehide', () => {
  endEffects()
  previewVideo?.pause()
})
if (location.hash.endsWith('-preview')) {
  const slug = route(location.hash.slice(0, -8))
  state = initial(slug)
  history.replaceState(null, '', '#' + slug)
}
colors()
render()
