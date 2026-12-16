import { tr } from '../i18n/locale'
export const edition = '1.1'
export const topics = ['欢迎', '整理', '搜索', '选集', '分享', '交付'] as const
export const pages = [
  ['欢迎使用全新的 Folio', '和团队一起整理素材、挑选镜头、交付作品。'],
  [
    '让素材自己归位',
    '文件夹按规则预填标签，写一次描述就能批量命名。',
    '还没整理好的文件，可以留到稍后再传。',
  ],
  [
    '更快找到想要的画面',
    '按回车添加标签，切到「全部素材」可跨目录查找。',
    '在视频上左右移动鼠标扫片，按空格快速预览。',
  ],
  [
    '把灵感放在一起',
    '把不同文件夹的素材拖入选集，原文件留在原处。',
    '「我的选集」仅自己可见，团队选集可多人协作。',
  ],
  [
    '分享链接，直达素材',
    '有权限的同事打开链接，就能直达文件、文件夹或选集。',
    '分享视频时，还能指定从哪一秒开始播放。',
  ],
  [
    '准备好，交付作品',
    '打开「作品交付」，核对主片、两种封面和文案。',
    '可整包下载，也可单独下载文件或复制文案。',
  ],
] as const
export const hints = {
  get folder() { return tr('点「含子文件夹」，一次浏览所有下级素材。') },
  get search() { return tr('输入标签名称，按回车添加。可以连续添加多个标签。') },
  get scrub() { return tr('在缩略图上左右移动鼠标，就能快速扫片。') },
  get multi() { return tr('把选中的素材加入选集，方便和同事一起挑选。') },
  get time() { return tr('复制当前时间链接，让同事直接看到这一秒。') },
  get upload() { return tr('原件已校验入库，预览由后台单独生成。') },
}
export type Hint = keyof typeof hints
export type ExploreProgress = { page: number; completed: boolean; tips: Hint[] }
export type ExploreEvent =
  | { action: 'open' | 'finish' }
  | { action: 'visit'; page: number }
  | { action: 'used' | 'hint'; tip: Hint }
export function firstVisit(progress?: ExploreProgress) {
  return !progress?.page && !progress?.completed
}
export function resumePage(progress?: ExploreProgress) {
  const n = progress?.page || 1
  return progress?.completed || !Number.isInteger(n) || n < 1 || n > pages.length ? 1 : n
}
export function swipeStep(dx: number, dy: number) {
  return Math.abs(dx) >= 48 && Math.abs(dx) > Math.abs(dy) * 1.5 ? (dx < 0 ? 1 : -1) : 0
}
export function demoName(name: string, index: number) {
  return name.trim()
    ? name.trim() + '_' + String(index + 1).padStart(3, '0') + '.mov'
    : 'IMG_' + (8421 + index) + '.MOV'
}
// The keyboard, pointer and reduced-motion variants start with the same frame.
export function searchFrame(time: number) {
  if (time < 1300) return { tags: [] as string[], typed: tr('实拍').slice(0, Math.floor(time / (tr('实拍').length > 2 ? 105 : 450))) }
  if (time < 3700)
    return { tags: [tr('实拍')], typed: tr('海边').slice(0, Math.max(0, Math.floor((time - 1400) / (tr('海边').length > 2 ? 310 : 580)))) }
  return { tags: [tr('实拍'), tr('海边')], typed: '' }
}
export function shareFrame(time: number) {
  const video = time >= 4400
  return {
    video,
    copied: time >= (video ? 6400 : 2150),
    point: Math.max(0, Math.min(18, Math.floor((time - 4400) / 70))),
  }
}
const examples = [
  { name: '海边空镜_001.mov', tags: ['海浪'] },
  { name: '海岸灯塔.jpg', tags: ['灯塔'] },
  { name: '海边芦苇.jpg', tags: ['日落'] },
  { name: '海上日落.jpg', tags: ['日落'] },
]
const common = ['实拍', '海边', '横版', '空镜']
export function exampleResult(tags: string[], literal: string) {
  const text = literal.trim().toLowerCase()
  const localized = examples.map(row => ({name: tr(row.name), tags: row.tags.map(tr)}))
  const shared = common.map(tr)
  const id = localized.findIndex(
    (row) =>
      tags.every((tag) => shared.includes(tag) || row.tags.includes(tag)) &&
      [row.name, ...shared, ...row.tags].some((value) => value.toLowerCase().includes(text)),
  )
  return id < 0 ? null : { id, name: localized[id].name }
}
export const demoTags = ['海边', '实拍', '横版', '空镜', '日落', '灯塔', '海浪']
export function tagMatches(query: string, tags: string[]) {
  const v = query.trim()
  return v
    ? demoTags.map(tr).filter((t) => t.toLowerCase().includes(v.toLowerCase()) && !tags.includes(t)).sort((a, b) => +(b === v) - +(a === v))
    : []
}
export function interactiveTime(value: number, duration = 6) {
  return Math.min(duration, Math.max(0, value))
}
export function demoPosition(time: number) {
  return time < 4150 || time >= 7850
    ? 0.6
    : time < 6700
      ? 0.5 + 0.4 * Math.sin((time - 4850) * 0.0022)
      : 0.64 + (time - 6700) / 6200
}
export const shotTimes = ['00:06', '00:12', '00:08', '00:15']
export const lengths = [3000, 6000, 8000, 6000, 8000, 6000]
export const reviewMoments = [2900, 5900, 3100, 5700, 1800, 900]

export function contextualHint(context: {
  blocked: boolean
  linked: boolean
  viewing: boolean
  video: boolean
  searchOpen: boolean
  emptySearch: boolean
  multi: boolean
  uploaded: boolean
  folder: boolean
  scrub: boolean
}): Hint | undefined {
  if (context.blocked || context.linked) return
  if (context.viewing) return context.video ? 'time' : undefined
  if (context.searchOpen) return context.emptySearch ? 'search' : undefined
  if (context.multi) return 'multi'
  if (context.uploaded) return 'upload'
  if (context.folder) return 'folder'
  if (context.scrub) return 'scrub'
}
