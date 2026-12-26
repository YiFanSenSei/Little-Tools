export const nativeNames = {
  'file-shelf': '文件中转站',
  'omni-search': '万能搜索',
  'long-shot': '滚动长截图',
  'color-pick': '屏幕取色',
  'screen-text': '屏幕翻译',
  cutout: '图片去背景',
  'media-lab': '格式转换',
  tomato: '番茄钟',
}
export const acceptsSelection = [
  'pdf-kit',
  'image-studio',
  'lan-drop',
  'file-shelf',
  'screen-text',
  'cutout',
  'color-pick',
  'media-lab',
]
export const looksLikeImage = name => /\.(png|jpeg|jpg|webp|avif|bmp|gif)$/i.test(name)
export function routeCommand(text) {
  const name = String(text ?? '')
    .trim()
    .replace(/^打开\s*/, '')
  return (
    Object.keys(nativeNames).find(id => nativeNames[id] === name || name === id) ||
    {
      取色: 'color-pick',
      翻译: 'screen-text',
      文字识别: 'screen-text',
      识别文字: 'screen-text',
      图片转文字: 'screen-text',
      OCR: 'screen-text',
      ocr: 'screen-text',
      抠图: 'cutout',
      长截图: 'long-shot',
      搜索: 'omni-search',
      中转站: 'file-shelf',
      专注: 'tomato',
    }[name] ||
    ''
  )
}
const categories = [
  [
    '代码',
    [
      /\b(?:import|function|const|class|export|async|def|return|print|console\.log|let|public|private)\b/i,
      /(?:=>|==|&&|\|\||::|#include|<\/\w+>|\w+\.\w+\()/,
      /[{};]\s*(?:\n|$)/m,
      /报错|堆栈|\berror\b|traceback|exception/i,
    ],
  ],
  [
    '聊天记录',
    [
      /(?:^|\s)(?:[01]?\d|2[0-3])[:：][0-5]\d\b/,
      /发送|撤回|语音|对方正在输入|消息|已读|未读|转发|群聊|好友|微信/,
      /(?:^|\n)[^:\n：]{1,14}[:：]\s*\S+/,
      /(?:昨天|今天|上午|下午|星期[一二三四五六日])\s*\d/,
    ],
  ],
  [
    '表格',
    [
      /合计|总计|序号|单价|金额|汇总|数量|单位|小计|总额|单元格|工作表|sum\(/i,
      /(?:\d+(?:\.\d+)?[%元]?[ \t,，|]+){2,}\d+/,
      /(?:^|\n)(?:[^\n]*[\t|][^\n]*\n){2,}/,
      /(?:[A-Z]\s+){3,}[A-Z]\b/,
    ],
  ],
  [
    '网页',
    [
      /https?:\/\/|www\.|\b[\w-]+\.(?:com|cn|org|net|io)\b/i,
      /登录|注册|搜索|首页|收藏夹|返回顶部|标签页|隐私政策|下载|sign in|homepage/i,
      /导航|购物车|更多|相关文章|read more|浏览器|网址|©/i,
      /\b(?:chrome|firefox|edge|github)\b/i,
    ],
  ],
  [
    '文档',
    [
      /第[零一二三四五六七八九十百\d]+[条章节页]|目录|摘要|参考文献|结论/,
      /[。！？][^\n]{9,}[。！？]/,
      /作者|作者单位|签订|合同|文件名|条款|有效期/,
    ],
  ],
]
export function suggestCategory(input) {
  const plain = String(input || '')
    .normalize('NFKC')
    .slice(0, 32000)
  const text = plain.replace(/([\u3400-\u9fff]) +(?=[\u3400-\u9fff])/g, '$1')
  const rows = categories.map(([label, rules]) => ({ label, score: rules.filter(r => r.test(text)).length }))
  rows.sort((a, b) => b.score - a.score)
  if (rows[0].score < 2 || rows[0].score === rows[1].score) return { label: '', strong: false }
  return { label: rows[0].label, strong: rows[0].score >= 3 }
}

export function mediaKind(filename) {
  if (looksLikeImage(filename)) return 'image'
  if (/\.(?:wav|mp3|aac|m4a|opus|ogg|flac)$/i.test(filename)) return 'audio'
  if (/\.(?:mov|mkv|mp4|m4v|avi|webm|mpeg|mpg)$/i.test(filename)) return 'video'
  return ''
}
export function transferMode(target, entries) {
  if (
    !acceptsSelection.includes(target) ||
    !Array.isArray(entries) ||
    !entries.length ||
    entries.length > 48 ||
    entries.some(e => !e || !Number.isSafeInteger(e.size) || e.size < 0 || typeof e.name !== 'string')
  )
    throw Error('一次可发送 1 至 48 项。')
  const allImages = entries.every(e => looksLikeImage(e.name))
  if (target === 'file-shelf') return 'reference'
  if (target === 'media-lab') {
    if (entries[0].size > 180 * 1024 ** 2) throw Error('请使用 180 MB 以内的媒体文件。')
    if (entries.length !== 1 || !mediaKind(entries[0].name)) throw Error('请选一项常见图片、音频或视频文件。')
    return 'media'
  }
  if (['screen-text', 'cutout', 'color-pick'].includes(target) && entries.length !== 1)
    throw Error('此工具每次处理一张图片。')
  if (entries.reduce((sum, row) => sum + row.size, 0) > 150 * 1024 ** 2)
    throw Error('单次交接最多 150 MB，请分批选择。')
  if (target === 'lan-drop') return 'pending'
  if (target === 'pdf-kit' && entries.every(e => /\.pdf$/i.test(e.name))) return 'documents'
  if (!allImages)
    throw Error(target === 'pdf-kit' ? '请单独选择 PDF 文件或图片，不能混合。' : '这里仅接受图片。')
  if (target === 'pdf-kit' && entries.some(e => /\.(gif|bmp)$/i.test(e.name)))
    throw Error('请先将 GIF 或 BMP 转为 PNG。')
  return 'images'
}
