// Only these eight first-party services have an embedded user interface.
// Rendering an item in tools.json never grants it desktop assistant privileges.
export const catalog = [
  { id: 'file-organizer', title: '文件整理', hint: '批量改名、分类和查重', icon: 'folder', tone: 'gold', keywords: '下载目录 重命名 撤销 files' },
  { id: 'image-studio', title: '图片工坊', hint: '压缩、缩放和格式转换', icon: 'image', tone: 'mint', keywords: '照片 图片处理 缩小 去定位 PNG JPG WebP' },
  { id: 'pdf-kit', title: 'PDF 工具', hint: '合并、拆分和图片转 PDF', icon: 'pdf', tone: 'coral', keywords: '文档 页码 重排 压缩' },
  { id: 'lan-drop', title: '局域网传输', hint: '手机扫码互传文件和文字', icon: 'share', tone: 'blue', keywords: '传送 二维码 发送 接收' },
  { id: 'inspiration', title: '灵感收藏', hint: '保存网页、图片和摘录', icon: 'ideas', tone: 'violet', keywords: '链接 收藏夹 笔记 标签 文字' },
  { id: 'quick-launch', title: '快捷启动', hint: '热键呼出应用和文件', icon: 'bolt', tone: 'gold', keywords: '搜索 快捷键 全局 指令 Ctrl Alt' },
  { id: 'system-widget', title: '系统小组件', hint: 'CPU、内存、显卡和网速', icon: 'monitor', tone: 'mint', keywords: 'GPU 监控 占用 流量 置顶' },
  { id: 'github-radar', title: '拾星', hint: '发现 GitHub 热门项目', icon: 'star', tone: 'violet', keywords: '雷达 扫榜 开源 Trending 周报 Github Radar' },
]
export function approved(id) {
  return typeof id === 'string' && catalog.some(item => item.id === id)
}
// Match a full user command only. Model replies do not go through this function.
export function commandTool(text) {
  if (typeof text !== 'string') return undefined
  const name = text.trim().replace(/^打开\s*/, '').replace(/\s+/g, '').toLowerCase()
  if (name === '图片处理') return 'image-studio'
  if (name === '系统组件') return 'system-widget'
  return catalog.find(item => item.id === name || item.title.replace(/\s+/g, '').toLowerCase() === name)?.id
}
export function endpoint(id, info) {
  if (!approved(id) || !info || info.id !== id || !Number.isInteger(info.port)
    || info.port < 1024 || info.port > 65535 || typeof info.installation !== 'string'
    || !/^[0-9a-f]{64}$/.test(info.installation) || typeof info.version !== 'string' || !info.version)
    throw Error('工具信息不匹配，请检查版本、安装位置和端口设置。')
  return 'http://127.0.0.1:' + info.port + '/'
}
export function checkIdentity(info, status) {
  try { endpoint(info?.id, info) } catch { return false }
  return info.installation === status?.installation &&
    info.version === status?.version && info.id === (info.id === 'github-radar' ? status?.app : status?.id)
}
export function externalLink(raw) {
  if (typeof raw !== 'string' || raw.length > 4096 || !/^https?:\/\//i.test(raw)) return null
  try {
    const url = new URL(raw)
    if (url.username || url.password || /[\s\\\x00-\x1f]/.test(raw)) return null
    return url.href
  } catch {
    return null
  }
}
export function viewBounds(box, width, height, zoom = 1) {
  if (!box || ![box.x,box.y,box.width,box.height,width,height,zoom].every(Number.isFinite)
    || box.width <= 0 || box.height <= 0 || width <= 0 || height <= 0 || zoom <= 0) return null
  // Leave the title bar, navigation and the back button accessible at all times.
  const x = Math.max(Math.round(48 * zoom), Math.round(box.x * zoom))
  const y = Math.max(Math.round(72 * zoom), Math.round(box.y * zoom))
  const w = Math.min(width - 1, Math.round((box.x + box.width) * zoom)) - x
  const h = Math.min(height - 1, Math.round((box.y + box.height) * zoom)) - y
  return w > 8 && h > 8 ? {x, y, width: w, height: h} : null
}
