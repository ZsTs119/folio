// Draw review plates from the same labels and assets used by the interactive example.
// Run in a separate, empty proof directory. This script never promotes a candidate.
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const assert = require('node:assert/strict')
const { createCanvas, loadImage, GlobalFonts, Path2D } = require('@napi-rs/canvas')
const design = path.resolve(__dirname, '../..')
const here = (p) => path.resolve(design, p)
const data = (name) => JSON.parse(fs.readFileSync(here(name), 'utf8'))
const plan = data('manifest.json')
const rules = data('folio-design-tokens.json')
const { width: W, height: H } = plan
const titles = {
  C01: ['查看完整名称', '停在文字上读全名，移回画面继续挑片。'],
  P02: ['有新素材', '同事正在上传。看完手里的素材，再决定何时载入。'],
  P03: ['从扫片位置打开', '左右移动找到想看的那一帧，双击放大，按空格播放。'],
  S04: ['图片逐步清晰', '先显示能用的画面，清晰图就绪后在原位替换。'],
  S05: ['异常与恢复', '先看原因，再选择当前可用的操作。'],
}
const families = ['Microsoft YaHei', 'PingFang SC', 'Noto Sans CJK SC', 'Noto Sans SC', 'Source Han Sans SC']
const family = families.find((f) => GlobalFonts.has(f))
assert(family, 'Install a Chinese system font named in the script first.')
const icons = {
  folder: 'M3 5Q3 4 4 4H9L12 7H20Q21 7 21 8V18Q21 20 19 20H5Q3 20 3 18ZM3 9H21',
  check: 'M5 12L9 16L19 6',
  play: 'M6 4Q6 2.5 7.4 3.3L21 11Q22.4 12 21 13L7.4 20.7Q6 21.5 6 20Z',
  up: 'M12 20V4M5 11L12 4L19 11',
  retry: 'M19 10A7 7 0 1 0 18 17M19 4V10H13',
  arrow: 'M3 12H21M14 5L21 12L14 19',
  right: 'M9 5L16 12L9 19',
  left: 'M15 5L8 12L15 19',
  close: 'M6 6L18 18M6 18L18 6',
  zero: 'M16 10A6 6 0 1 1 4 10A6 6 0 1 1 16 10M14.5 14.5L21 21',
  offline: 'M3 3L21 21M8 18H6A4 4 0 0 1 5 10A6 6 0 0 1 6 7M10 5A6 6 0 0 1 18 10A4 4 0 0 1 20 17M3 21L6 18',
  absent: 'M9 14A4 4 0 0 0 14 14L19 9A4 4 0 0 0 13 3L11 5M15 10A4 4 0 0 0 10 10L5 15A4 4 0 0 0 11 21L13 19',
  blocked: 'M21 12A9 9 0 1 1 3 12A9 9 0 1 1 21 12M6 6L18 18',
}
let c, t, story, sheet
function box(x, y, w, h, r, fill, stroke = null, lw = 1) {
  c.beginPath()
  c.roundRect(x, y, w, h, r)
  if (fill) {
    c.fillStyle = fill
    c.fill()
  }
  if (stroke) {
    c.strokeStyle = stroke
    c.lineWidth = lw
    c.stroke()
  }
}
function line(x, y, x2, y2, col = t.rule, lw = 1) {
  c.beginPath()
  c.lineWidth = lw
  c.strokeStyle = col
  c.moveTo(x, y)
  c.lineTo(x2, y2)
  c.stroke()
}
function drawIcon(name, x, y, w = 20, col = t.secondary) {
  c.save()
  c.translate(x - w / 2, y - w / 2)
  c.scale(w / 24, w / 24)
  c.lineCap = 'round'
  c.lineJoin = 'round'
  const path = new Path2D(icons[name])
  if (name === 'play') {
    c.fillStyle = col
    c.fill(path)
  } else {
    c.lineWidth = 1.6
    c.strokeStyle = col
    c.stroke(path)
  }
  c.restore()
}
function font(size, bold) {
  c.font = (bold ? 'bold ' : 'normal ') + size + 'px "' + family + '",sans-serif'
}
function text(s, x, y, size = 16, col = t.ink, bold = false, align = 'left', max = 1400) {
  font(size, bold)
  const w = c.measureText(s).width
  assert(w <= max + 1, s + ' is too wide: ' + w)
  const start = x - (align === 'center' ? w / 2 : align === 'right' ? w : 0)
  assert(start >= 0 && start + w < W + 1 && y >= size / 2 && y + size / 2 < H, 'outside board ' + s)
  c.fillStyle = col
  c.textBaseline = 'middle'
  c.textAlign = align
  c.fillText(s, x, y)
}
function mid(s, x, y, size, col, bold, max) {
  text(s, x, y, size, col, bold, 'center', max)
}
function surface(x, y, w, h, r = 24, fill = t.canvas, shadow = false) {
  if (shadow) {
    c.save()
    c.shadowColor = t.shadow
    c.shadowBlur = 24
    c.shadowOffsetY = 8
    box(x, y, w, h, r, fill)
    c.restore()
  }
  box(x, y, w, h, r, fill, t.rule)
}
function photo(motif, x, y, w, h, soft = false, r = 11) {
  const tw = sheet.width / 2,
    th = sheet.height / 2
  let sw = Math.min(tw, (th * w) / h),
    sh = (sw * h) / w
  if (soft) {
    sw *= 0.97
    sh *= 0.97
  }
  c.save()
  c.beginPath()
  c.roundRect(x, y, w, h, r)
  c.clip()
  const offset = soft ? 7 : 0
  if (soft) c.filter = 'blur(3px)'
  c.drawImage(
    sheet,
    (motif % 2) * tw + (tw - sw) / 2,
    Math.floor(motif / 2) * th + (th - sh) / 2,
    sw,
    sh,
    x - offset,
    y - offset,
    w + offset * 2,
    h + offset * 2,
  )
  c.restore()
}
function badge(x, y, active = false) {
  let w = active ? 102 : 62
  box(x - w, y - 26, w, 26, 7, rules.components.scrub.bg)
  if (!active) drawIcon('play', x - w + 12, y - 13, 12, 'white')
  mid(active ? '00:03 / 00:06' : '00:06', x - w / 2 + (active ? 0 : 7), y - 13, 13, 'white', false, w - 8)
}
function tile(center, y, w, id, opt = {}) {
  const a = story.asset(id),
    x = center - w / 2,
    h = Math.round(w / rules.components.thumb.aspect)
  if (opt.focus) box(x - 7, y - 7, w + 14, h + 48, 17, null, t.ring, 2)
  if (opt.selected) box(x - 3, y - 3, w + 6, h + 6, 14, null, t.ring, 2)
  if (opt.empty) box(x, y, w, h, 11, t.tint)
  else photo(a.motif, x, y, w, h, opt.soft)
  if (a.video && !opt.empty) badge(x + w - 7, y + h - 7, opt.scrub)
  if (opt.scrub) box(x + 4, y + h - 3, w / 2 - 4, 3, 1.5, 'white')
  if (opt.selected) {
    box(x + w - 34, y + 10, 24, 24, 12, '#0876ef', 'white', 2)
    drawIcon('check', x + w - 22, y + 22, 15, 'white')
  }
  const caption = id === 1 ? 'HYB-042…礁石浪花' : id === 3 ? '海边芦苇…特写镜头' : a.display
  if (opt.empty) box(center - w * 0.285, y + h + 15, w * 0.57, 14, 7, t.tint)
  else mid(caption, center, y + h + 22, 17, t.ink, false, w)
  if (opt.tip) {
    const labels = a.name === a.display ? [a.name] : [a.display, a.name]
    font(13, false)
    const tw = Math.ceil(Math.max(...labels.map((s) => c.measureText(s).width))) + 24
    const left = center - tw / 2,
      top = y + h + 42
    assert(tw <= 360)
    surface(left, top, tw, labels.length === 1 ? 35 : 57, 8, t.glass, true)
    labels.forEach((s, i) =>
      text(s, left + 12, top + 17 + i * 22, 13, i ? t.secondary : t.ink, false, 'left', tw - 20),
    )
  }
}
function corner(x, y, number, title) {
  text(number, x, y, 15, t.action, true)
  text(title, x + 37, y, 19, t.ink, true)
}
function notes(list, y = 825) {
  const xs = [102, 593, 1076]
  list.forEach(([a, b], i) => {
    text(a, xs[i], y, 19, t.ink, true, 'left', 412)
    text(b, xs[i], y + 36, 16, t.secondary, false, 'left', 420)
  })
}
function layout(meta) {
  const dark = meta.mode === 'dark',
    index = Object.keys(titles).indexOf(meta.group) + 1
  t = rules.primitive[meta.mode]
  box(0, 0, W, H, 0, t.tint)
  text('素材浏览    /    V1.1.1', 82, 54, 16, t.secondary, true)
  text(titles[meta.group][0], 80, 112, 40, t.ink, true)
  text(titles[meta.group][1], 82, 163, 18, t.secondary)
  text((dark ? '深色' : '浅色') + '     /     ' + meta.group, 1505, 54, 16, t.secondary, false, 'right')
  text('0' + index + '    /    05', 1505, 118, 20, t.action, true, 'right')
  line(80, 919.5, W - 80, 919.5)
  text('Folio     ·     交互设计候选稿', 82, 953, 14, t.secondary)
  text(meta.requires.join('    ·    '), 1505, 953, 14, t.secondary, false, 'right')
}
function names() {
  surface(72, 217, 1442, 548)
  const columns = [313, 793, 1273]
  const data = [
    ['视频封面', 1, {}],
    ['悬停在文件名', 1, { tip: true }],
    ['键盘聚焦标题', 3, { focus: true, tip: true }],
  ]
  data.forEach(([s, id, opt], i) => {
    const x = columns[i]
    if (i) line(x - 240, 256, x - 240, 727)
    corner(x - 132, 275, '0' + (i + 1), s)
    tile(x, 344, 264, id, opt)
  })
  notes([
    ['画面留给内容', '视频时长保持深底，移到封面时收起全名。'],
    ['保留编号和有用的结尾', '只在被截断的文字上停留约 500 ms 才显示。'],
    ['标题和文件名都能读到', '只有两者不同时才加第二行，按 Esc 收起。'],
  ])
}

function notice(x, y, s, retry = false) {
  font(15, true)
  const width = Math.ceil(c.measureText(s).width) + 64
  surface(x - width / 2, y - 19, width, 38, 19, t.glass, true)
  drawIcon(retry ? 'retry' : 'up', x - width / 2 + 25, y, 16, t.action)
  mid(s, x + 12, y, 15, t.action, true, width - 56)
}
function incoming() {
  surface(181, 211, 1224, 510)
  drawIcon('folder', 231, 253, 24, t.action)
  text('海岸外景', 252, 253, 22, t.ink, true)
  text('4 项', 355, 254, 15, t.secondary)
  text('按最新排序', 1365, 253, 15, t.secondary, false, 'right')
  line(220, 292.5, 1366, 292.5)
  notice(793, 329, '有 12 份新素材')
  for (let i = 0; i < 4; i++) tile(793 + (i - 1.5) * 288, 369, 266, i + 1, { selected: i === 1 || i === 2 })
  line(220, 653.5, 1366, 653.5)
  text('已选 2 项', 220, 686, 15, t.secondary)
  text('取消选择', 311, 686, 15, t.action)
  text('示例项目    ›    海岸外景', 1365, 686, 15, t.secondary, false, 'right')
  notice(313, 790, '有 5 份新素材')
  drawIcon('arrow', 550, 790, 23, t.secondary)
  notice(793, 790, '有 12 份新素材')
  notice(1273, 790, '更新失败，重试', true)
  const notes = [
    ['第一批到达', '保持当前顺序、位置和选中项。'],
    ['又到 7 份', '合并计数。点开后共 16 项，仍选中原来的 2 项。'],
    ['更新失败', '保留原列表和未读数量，支持原地重试。'],
  ]
  notes.forEach(([s, body], i) => {
    const x = 313 + i * 480
    mid(s, x, 845, 18, t.ink, true)
    mid(body, x, 878, 15, t.secondary, false, 445)
  })
}
function scrub() {
  surface(72, 217, 1442, 548)
  text('左右扫片', 132, 279, 19, t.ink, true)
  tile(292, 334, 320, 1, { scrub: true })
  mid('双击', 546, 454, 16, t.secondary)
  drawIcon('arrow', 546, 494, 32, t.action)
  surface(632, 243, 838, 496, 22, '#101114')
  const cx = 1051
  box(658, 255, 40, 40, 20, '#ffffff15', '#ffffff36')
  drawIcon('close', 678, 275, 19, 'white')
  text('1 / 4', 718, 275, 14, '#d2d2d4')
  mid(story.asset(1).name, cx, 275, 17, 'white', true)
  photo(0, cx - 261, 304, 522, 348, false, 12)
  drawIcon('left', 690, 481, 20, '#ffffff65')
  drawIcon('right', 1414, 481, 20, 'white')
  box(786, 675, 66, 38, 19, '#ffffff15', '#ffffff36')
  mid('播放', 819, 694, 15, 'white')
  mid('00:03', 896, 694, 14, 'white')
  box(941, 692, 310, 4, 2, '#ffffff4d')
  box(941, 692, 155, 4, 2, 'white')
  box(1089, 687, 14, 14, 7, 'white')
  mid('00:06', 1294, 694, 14, 'white')
  notes([
    ['只在主动横移后接续', '停在封面上自动预览时，双击仍从头打开。'],
    ['大预览停在刚才的画面', '以最后显示的帧为准。图中示意第 3 秒。'],
    ['按 Esc 继续挑片', '返回原位置，保留多选，焦点回到打开的素材。'],
  ])
}
function images() {
  surface(72, 217, 1442, 548)
  const subtitles = ['先固定位置', '已有图先显示', '清晰图就绪']
  for (let i = 0; i < 3; i++) {
    const x = 313 + 480 * i
    if (i) drawIcon('arrow', x - 240, 467, 26, t.secondary)
    corner(x - 162, 280, '0' + (i + 1), subtitles[i])
    tile(x, 330, 324, 2, { empty: i === 0, soft: i === 1 })
    mid(['正在载入…', '已有预览', '清晰图'][i], x, 704, 15, t.secondary)
  }
  notes([
    ['尺寸固定', '从占位到清晰，下面的素材保持原位。'],
    ['只沿用当前素材的图', '切换目录、账号或失去权限时，撤下旧画面。'],
    ['命中缓存直接显示', '已有清晰图就跳过前两步，避免闪回占位。'],
  ])
}
function recovery() {
  surface(72, 215, 1442, 628)
  line(112, 529.5, 1474, 529.5)
  for (const x of [553, 1033]) line(x, 249, x, 806)
  Object.entries(story.exceptions).forEach(([id, [label, heading, body, cta]], i) => {
    const x = 313 + (i % 3) * 480,
      y = 215 + Math.floor(i / 3) * 314
    text('0' + (i + 1) + '    ' + label, x - 200, y + 36, 14, t.secondary)
    if (id === 'proxy' || id === 'blocked') {
      photo(0, x - 58, y + 44, 116, 77, false, 9)
      if (id === 'blocked') {
        box(x - 58, y + 44, 116, 77, 9, '#07090d4a')
        drawIcon('blocked', x, y + 82, 32, 'white')
      }
    } else drawIcon(id === 'empty' ? 'folder' : id, x, y + 85, 52, t.secondary)
    mid(heading, x, y + 150, 21, t.ink, true)
    mid(body, x, y + 187, 15, t.secondary, false, 410)
    font(15, false)
    const w = Math.ceil(c.measureText(cta).width) + 40
    box(x - w / 2, y + 219, w, 40, 20, t.tint, t.rule)
    mid(cta, x, y + 239, 15, t.ink)
  })
  mid(
    '位置失效时清除旧名称、封面和路径。禁止使用时，只向仍有查看权限的成员显示受限预览。',
    793,
    880,
    16,
    t.secondary,
  )
}
async function main() {
  const [, , out, only] = process.argv
  assert(out && path.isAbsolute(out), 'Specify an absolute proof directory')
  const renderers = { C01: names, P02: incoming, P03: scrub, S04: images, S05: recovery }
  const selected = plan.images.filter((meta) => !only || meta.id === only || meta.group === only)
  assert(selected.length > 0, 'Unknown draft')
  const root = path.resolve(out)
  assert(!root.startsWith(here('ui-generation')), 'Review the output before copying candidates')
  fs.mkdirSync(root, { recursive: true })
  story = await import(pathToFileURL(here(plan.templates)).href)
  sheet = await loadImage(fs.readFileSync(here(plan.assets[0])))
  for (const meta of selected) {
    for (const f of [meta.source, meta.origin, meta.reference]) assert(fs.statSync(here(f)).isFile(), f)
    assert.deepEqual(story.cases[meta.slug][2].split(' '), meta.requires)
    const file = path.join(root, path.basename(meta.path))
    assert(!fs.existsSync(file), 'Choose a new proof directory')
    const canvas = createCanvas(W, H)
    c = canvas.getContext('2d')
    layout(meta)
    renderers[meta.group]()
    fs.writeFileSync(file, canvas.toBuffer('image/png'), { flag: 'wx' })
    console.log(meta.id, path.basename(file), fs.statSync(file).size)
  }
}
main().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
