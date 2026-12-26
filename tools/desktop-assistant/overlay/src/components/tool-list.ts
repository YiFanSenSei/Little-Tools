import { catalog, type Item } from '../../electron/tool-policy.mjs'
import { nativeNames } from '../../electron/tool-routing.mjs'
import type { LauncherApp } from '../types'

export const LAUNCHER_KEY = 'desktop-assistant-launcher-apps'
export const NOTES_KEY = 'desktop-assistant-notes'

export const DEFAULT_APPS: LauncherApp[] = [
  { key: 'notepad', name: '记事本', icon: '📝', command: 'notepad.exe' },
  { key: 'calculator', name: '计算器', icon: '🔢', command: 'calc.exe' },
  { key: 'paint', name: '画图', icon: '🎨', command: 'mspaint.exe' },
  { key: 'explorer', name: '文件管理器', icon: '📁', command: 'explorer.exe' },
  { key: 'cmd', name: '命令提示符', icon: '⬛', command: 'cmd.exe' },
  { key: 'task-manager', name: '任务管理器', icon: '📊', command: 'taskmgr.exe' },
  { key: 'snipping-tool', name: '截图工具', icon: '✂️', command: 'snippingtool.exe' },
  { key: 'control-panel', name: '控制面板', icon: '⚙️', command: 'control.exe' },
]

export type Builtin = 'launcher' | 'clipboard' | 'file-search' | 'notes'
export const local: (Item & { id: Builtin })[] = [
  {
    id: 'launcher',
    title: '应用启动器',
    hint: '自定义常用应用',
    icon: 'apps',
    tone: 'violet',
    keywords: '快速启动 程序 计算器',
  },
  {
    id: 'clipboard',
    title: '剪贴板管理',
    hint: '查找复制过的文字',
    icon: 'clipboard',
    tone: 'mint',
    keywords: '历史 粘贴',
  },
  {
    id: 'file-search',
    title: '文件搜索',
    hint: '按名称查找文件',
    icon: 'search',
    tone: 'blue',
    keywords: '查询',
  },
  {
    id: 'notes',
    title: '快速笔记',
    hint: '记录想法，自动保存',
    icon: 'notes',
    tone: 'gold',
    keywords: '记事 文字 草稿',
  },
]

const specs: Record<string, string[]> = {
  'file-shelf': ['跨窗口暂存与批量拖出', 'shelf', 'gold', '中转 发送 文件 暂存'],
  'omni-search': ['应用、笔记、文件和截图', 'search', 'blue', '全局搜索 查找'],
  'long-shot': ['滚动拼接网页和对话', 'scroll', 'violet', '截屏 长图 滚屏'],
  'color-pick': ['放大取样，复制色值', 'color', 'mint', '颜色 吸管 拾色 HEX RGB'],
  'screen-text': ['图片识字与离线翻译', 'lang', 'blue', '外语 OCR 英文 文字识别 提取文字 图片转文字 识别文字'],
  cutout: ['本机抠图与边缘修整', 'cut', 'coral', '去底 透明 PNG'],
  'media-lab': ['图片、音频与视频互转', 'play', 'violet', '转码 MP4 音画'],
  tomato: ['专注统计与休息提醒', 'timer', 'coral', '计时 学习'],
}
export const nativeTools = Object.entries(nativeNames).map(([id, title]) => {
  const [hint, icon, tone, keywords] = specs[id]
  return { id, title, hint, icon, tone, keywords }
})
export const tools: Item[] = [...nativeTools, ...catalog, ...local]
export const layoutKey = 'assistant-work-tools-v1'
export type Layout = { order: string[]; pinned: string[]; recent: string[] }
export function layout(): Layout {
  const ids = tools.map(t => t.id)
  let value: Partial<Layout> = {}
  try {
    value = JSON.parse(localStorage.getItem(layoutKey) || '{}') || {}
  } catch {
    /* Use defaults. */
  }
  const valid = (items: unknown) =>
    Array.isArray(items) ? [...new Set<string>(items.filter(id => ids.includes(id)))] : []
  return {
    order: [...new Set([...valid(value.order), ...ids])],
    pinned: valid(value.pinned),
    recent: valid(value.recent).slice(0, 5),
  }
}
export function savedApps(): LauncherApp[] {
  try {
    const list = JSON.parse(localStorage.getItem(LAUNCHER_KEY) || 'null')
    if (Array.isArray(list))
      return list.filter(row => typeof row?.name === 'string' && typeof row.command === 'string')
  } catch {
    /* Use defaults. */
  }
  return DEFAULT_APPS
}
