// Synthetic review data. No account, asset or browser storage from the application.
export const cases = {
  names: ['完整名称', '悬停在被截断的文件名上，或用 Tab 聚焦。移到封面时提示会消失。', 'D01 D02 D03'],
  incoming: [
    '有新素材',
    '模拟同事上传，观察已选素材和当前位置。点击蓝色提示才接纳新增。',
    'E01 E02 E03 E04 E05 B03',
  ],
  scrub: [
    '视频扫片',
    '停在第一张封面上，左右扫片后双击。大预览停在对应位置，空格播放。',
    'D04 D05 D06 D09 C02',
  ],
  images: [
    '图片加载',
    '逐步查看同一批素材从占位到可用、清晰的变化。演示步长不代表加载耗时。',
    'A01 A02 A03 A04 A05 A07 D08',
  ],
  recovery: ['异常恢复', '切换异常，检查不同状态允许的操作。恢复只影响本次演示。', 'D10 E05 A08 B07'],
}
export const exceptions = {
  empty: ['空目录', '文件夹是空的', '将文件或文件夹拖到这里', '返回上级'],
  zero: ['无结果', '没有匹配的素材', '试试其他关键词，或清除筛选条件', '清除筛选'],
  offline: ['网络中断', '未能载入素材', '请检查网络连接后再试', '重新载入'],
  proxy: ['生成失败', '预览生成失败', '原件已校验，可以单独重试预览', '重试预览'],
  absent: ['位置失效', '内容暂不可用', '位置已变更或你没有访问权限', '返回素材库'],
  blocked: ['受限预览', '禁止使用', '授权已到期，仅可预览，不能下载原件', '返回素材库'],
}
export const catalog = Array.from({ length: 16 }, (_, index) => {
  const id = index + 1
  const motif = index % 4
  const label = ['礁石浪花', '岬角灯塔', '岸边芦苇', '海上落日'][motif]
  const name =
    'HYB-' +
    String(42 + index).padStart(3, '0') +
    '_海岸外景_第' +
    ['一', '二', '三', '四'][Math.floor(index / 4)] +
    '机位_' +
    label +
    (id === 1 ? '.mp4' : '.jpg')
  return {
    id,
    motif,
    name,
    video: id === 1,
    display:
      id === 1
        ? name
        : id === 3
          ? '海边芦苇在落日余晖中摇曳的特写镜头'
          : label + (id > 4 ? ' · ' + String(id).padStart(2, '0') : ''),
  }
})
export const clipLength = 6
export const span = (v, n = clipLength) => Math.max(0, Math.min(n - 0.001, v))
export const level = ['占位', '已有预览', '清晰图']
export const asset = (id) => catalog.find((x) => x.id === id)
export function route(hash) {
  const slug = hash.replace(/^#/, '')
  return Object.hasOwn(cases, slug) ? slug : 'names'
}
export function initial(slug) {
  return {
    slug: route(slug),
    visible: [1, 2, 3, 4],
    selected: slug === 'incoming' ? [2, 3] : [],
    pending: [],
    received: 0,
    range: 'all',
    retry: false,
    issue: slug === 'recovery' ? 'offline' : '',
    step: slug === 'images' ? 0 : 2,
    viewer: null,
  }
}
export const inScope = (s, id) => s.range === 'all' || (s.range === 'lighthouse' && asset(id)?.motif === 1)
export const entries = (s) =>
  s.issue && !['proxy', 'blocked'].includes(s.issue) ? [] : s.visible.filter((id) => inScope(s, id))
export const waiting = (s) => s.pending.filter((id) => inScope(s, id))
export const stamp = (v) => '00:' + String(Math.max(0, Math.floor(v))).padStart(2, '0')
export function change(s, op, arg) {
  switch (op) {
    case 'pick': {
      if (!entries(s).includes(arg.id)) return s
      const selected = arg.add
        ? s.selected.includes(arg.id)
          ? s.selected.filter((x) => x !== arg.id)
          : [...s.selected, arg.id]
        : [arg.id]
      return { ...s, selected }
    }
    case 'all':
      return { ...s, selected: entries(s).slice() }
    case 'clear':
      return { ...s, selected: [] }
    case 'receive': {
      const batch = arg === 1 ? [5, 6, 7, 8, 9] : [10, 11, 12, 13, 14, 15, 16]
      const fresh = batch.filter((id) => id > s.received && inScope(s, id))
      return {
        ...s,
        visible: [...batch.filter((id) => id > s.received && !inScope(s, id)).reverse(), ...s.visible],
        pending: [...new Set([...s.pending, ...fresh])],
        received: Math.max(s.received, batch.at(-1)),
      }
    }
    case 'withdraw':
      return { ...s, pending: s.pending.slice(0, -1), retry: s.retry && s.pending.length > 1 }
    case 'fail':
      return waiting(s).length ? { ...s, retry: true } : s
    case 'accept': {
      const acknowledged = waiting(s).filter((id) => arg.includes(id))
      if (!acknowledged.length) return s
      return {
        ...s,
        visible: [...new Set([...acknowledged.slice().reverse(), ...s.visible])],
        pending: s.pending.filter((id) => !acknowledged.includes(id)),
        retry: false,
      }
    }
    case 'scope':
      return {
        ...s,
        range: arg,
        visible: [...new Set([...s.pending, ...s.visible])].sort((a, b) =>
          a <= 4 && b <= 4 ? a - b : b - a,
        ),
        selected: [],
        pending: [],
        retry: false,
        viewer: null,
      }
    case 'step':
      return { ...s, step: (s.step + 1) % 3, selected: s.step === 2 ? [] : s.selected }
    case 'issue':
      return { ...initial('recovery'), issue: arg }
    case 'recover':
      return { ...s, issue: '', viewer: null }
    case 'view': {
      if (s.issue || s.step === 0 || !entries(s).includes(arg.id)) return s
      const at = asset(arg.id).video ? span(arg.time || 0) : 0
      return {
        ...s,
        viewer: { id: arg.id, time: at },
        selected: s.selected.includes(arg.id) ? s.selected : [arg.id],
      }
    }
    case 'next': {
      if (!s.viewer) return s
      const ids = entries(s),
        id = ids[ids.indexOf(s.viewer.id) + arg]
      return id ? { ...s, viewer: { id, time: 0 } } : s
    }
    case 'close':
      return { ...s, viewer: null }
    default:
      return s
  }
}
