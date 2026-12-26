export const PET_PRESETS = [
  {
    id: 'shenshen',
    name: '鲸鱼娘 · 深深',
    description: '10 段透明角色动画',
    kind: 'video',
    folder: 'shenshen',
  },
  { id: 'gpt', name: 'GPT 娘 · 白龙', description: '白龙展翼 · 120 幅原画', kind: 'portrait', folder: 'gpt' },
  { id: 'claude', name: 'Claude 娘 · 秋菊', description: '翻阅纹章书 · 120 幅原画', kind: 'portrait', folder: 'claude' },
  { id: 'gemini', name: 'Gemini 娘 · 星猫', description: '四角星与猫耳 · 120 幅原画', kind: 'portrait', folder: 'gemini' },
  { id: 'fox', name: '小狐狸', description: '像素动画 · 摸摸与玩球', kind: 'gif', folder: 'fox' },
  { id: 'duck', name: '小黄鸭', description: '像素动画 · 摆头与玩球', kind: 'gif', folder: 'rubber-duck' },
  { id: 'crab', name: '小螃蟹', description: '像素动画 · 挥钳与玩球', kind: 'gif', folder: 'crab' },
  { id: 'classic', name: '经典鲸鱼娘头像', description: '静态图片 · 弹性反馈', kind: 'image', folder: '' },
]
export function presetId(key) {
  if (!key || key === 'default') return 'shenshen'
  return key.startsWith('builtin:') && PET_PRESETS.some(p => p.id === key.slice(8)) ? key.slice(8) : null
}
export function animationFor(
  id,
  { sleeping = false, held = false, motion = true, action = 'idle', serial = 0, phase = 'idle' } = {}
) {
  if (!motion) return 'idle'
  if (action === 'highfive' || action === 'greet') action = 'wave'
  if (action === 'clap' || action === 'found' || action === 'caught') action = id === 'shenshen' ? 'land' : 'play'
  if (action === 'heart') action = 'pat'
  if (action === 'peek') action = 'doze'
  if (action === 'toss' || action === 'skip') action = 'play'
  if (action === 'rub' || action === 'hug') action = 'pat'
  if (action === 'dance' || action === 'spin' || action === 'twirl') action = 'play'
  if (action === 'float') action = 'stretch'
  if (action === 'leap') action = 'wave'
  if (id === 'shenshen') {
    if (held) return 'drag'
    if (sleeping) return 'sleep'
    if (phase === 'happy') return 'happy'
    if (action === 'wave') return 'wave'
    if (action === 'pat') return serial % 2 ? 'pat' : 'wave'
    if (['feed', 'play', 'wake', 'stretch'].includes(action)) return action
    if (action === 'land') return 'happy'
    if (action === 'doze') return 'sleep'
    return 'idle'
  }
  if (sleeping || action === 'doze') return id === 'fox' ? 'lie' : 'idle'
  if (held || action === 'pat' || action === 'wake' || action === 'wave') return 'swipe'
  if (action === 'play' || action === 'feed' || phase === 'happy') return 'with_ball'
  return 'idle'
}
