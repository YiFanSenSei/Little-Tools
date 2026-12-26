import { useEffect, useState } from 'react'
import type { PetState } from '../types'
import { outfits, tools, type Habits } from '../../electron/companion.mjs'
import './PetHabits.css'

const api = window.electronAPI
const accessories = ['无', '🌸', '🎓', '🎀', '👑']
const moves = ['spin', 'float', 'leap', 'twirl'] as const
export function Accessory({ id }: { id?: string }) {
  const index = outfits.indexOf(id || '')
  return index > 0 ? (
    <span className={'wear ' + id} aria-hidden="true">
      {accessories[index]}
    </span>
  ) : null
}
export function PetHabits({
  pet,
  act,
  busy,
}: {
  pet: PetState
  act: (job: () => Promise<unknown>, msg?: string) => Promise<void>
  busy: boolean
}) {
  const [model, setModel] = useState(pet.habits?.model || '')
  useEffect(() => {
    setModel(pet.habits?.model || '')
  }, [pet.habits?.model])
  if (!pet.habits || !pet.growth) return null
  const portrait = ['builtin:gpt', 'builtin:claude', 'builtin:gemini'].includes(pet.skinKey)
  const opts = pet.habits,
    g = pet.growth
  function save(habits: Partial<Habits>) {
    void act(() => api.petConfigure({ habits }))
  }
  return (
    <div className="pet8-options">
      <h2>
        陪伴等级 {g.level} · {g.mood}
      </h2>
      <p className="pet-hint">
        经验 {g.points} {g.next ? ' / ' + g.next : ' · 已满级'}，今日 +{g.today}
        /12。按住头部来回轻抚，长按抱抱，三连击跳舞。
        <br />
        配合单击，Shift 比心、Alt 击掌、Ctrl 捉迷藏。
      </p>
      <div className="pet8-choices">
        {outfits.map((id, i) => (
          <button
            key={id}
            aria-pressed={opts.outfit === id}
            onClick={() => save({ outfit: id })}
            disabled={busy || g.level <= i}
          >
            {accessories[i]}
            {g.level <= i ? ' ' + (i + 1) + '级' : ''}
          </button>
        ))}
      </div>
      <div className="pet8-choices">
        {moves.map((id, i) => (
          <button
            key={id}
            disabled={busy || g.level < i + 2}
            onClick={() => void act(() => api.petInteract(id))}
          >
            {['转圈', '漂浮', '蹦跳', '星光'][i]}
            {g.level < i + 2 ? ' ' + (i + 2) + '级' : ''}
          </button>
        ))}
      </div>
      <label className="pet-switch">
        <span>
          <strong>动作帧率上限</strong>
          <small>适配当前屏幕，空闲时减少更新。</small>
        </span>
        <select
          aria-label="动作帧率上限"
          value={opts.frameRate ?? 240}
          disabled={busy}
          onChange={e => save({ frameRate: Number(e.target.value) as Habits['frameRate'] })}
        >
          <option value="240">跟随屏幕 · 240 帧内</option>
          <option value="120">高刷 · 120 帧</option>
          <option value="60">流畅 · 60 帧</option>
          <option value="30">省电 · 30 帧</option>
        </select>
      </label>
      <h2>衣橱与伙伴</h2>
      <label className="pet-switch">
        <span>
          <strong>服装</strong>
          <small>白龙、秋菊与星猫有独立冬装动作</small>
        </span>
        <select value={opts.clothes} disabled={busy} onChange={e => save({ clothes: e.target.value })}>
          <option value="base">原装</option>
          <option value="snow">冬日限定</option>
          <option value="auto">随节日切换</option>
        </select>
      </label>
      <label className="pet-switch">
        <span>
          <strong>待机表情</strong>
          <small>{portrait ? '互动结束后恢复' : '适用于三位新角色'}</small>
        </span>
        <select disabled={busy} value={opts.expression} onChange={e => save({ expression: e.target.value })}>
          <option value="auto">自然</option>
          <option value="smile">微笑</option>
          <option value="wink">俏皮</option>
          <option value="calm">闭眼</option>
        </select>
      </label>
      <label className="pet-switch">
        <span>
          <strong>同行伙伴</strong>
          <small>点击轮流问好、比心、跳舞或小跑，移动后跟上</small>
        </span>
        <select value={opts.buddy} disabled={busy} onChange={e => save({ buddy: e.target.value })}>
          <option value="">单独陪伴</option>
          {[
            ['gpt', '白龙'],
            ['claude', '秋菊'],
            ['gemini', '星猫'],
          ].map(([id, label]) => (
            <option key={id} disabled={pet.skinKey === 'builtin:' + id} value={id}>
              {label}
              {pet.skinKey === 'builtin:' + id ? ' · 主宠' : ''}
            </option>
          ))}
        </select>
      </label>
      {opts.buddy && pet.skinKey === 'builtin:' + opts.buddy && (
        <small>当前伙伴与主宠相同，暂时只显示一位。</small>
      )}
      <label className="pet-switch">
        <strong>落脚点</strong>
        <select value={opts.walk} onChange={e => save({ walk: e.target.value as Habits['walk'] })}>
          <option value="stay">留在原处</option>
          <option value="roam">桌面漫游</option>
          <option value="dock">坐在任务栏边</option>
          <option value="perch">停在窗口顶端</option>
        </select>
      </label>
      {(
        [
          ['powerSave', '空闲省电', '电脑空闲两分钟后暂停待机、追逐和漫游，操作后恢复'],
          ['wheel', '右键快捷轮盘', 'Shift 加右键仍可打开完整菜单，置顶工具优先显示'],
          ['wheelKey', 'Ctrl + Alt + W', '从键盘呼出快捷轮盘'],
          ['searchKey', 'Ctrl + Alt + K', '从任何窗口打开万能搜索'],
          ['avoid', '主动让路', '鼠标从身旁经过时挪开，停在身上仍可点击'],
          ['quiet', '全屏时安静', '暂时隐藏桌宠和可见贴图，暂停收图音效'],
          ['advice', '截图小提示', '连续截图或图库接近上限时提醒'],
        ] as const
      ).map(([key, title, detail]) => (
        <label className="pet-switch" key={key}>
          <span>
            <strong>{title}</strong>
            <small>{detail}</small>
          </span>
          <input
            type="checkbox"
            checked={opts[key]}
            disabled={busy}
            onChange={e => save({ [key]: e.target.checked })}
          />
        </label>
      ))}
      <h2>我的工具箱</h2>
      <p className="pet-hint">
        连接后可查看系统用量与拾星周报，周报更新时提示。仅选择你信任的项目目录。使用系统工具可单独连接。
      </p>
      <button disabled={busy} onClick={() => void act(() => api.petLink())}>
        {opts.linked ? '断开本机工具箱' : '连接本机工具箱…'}
      </button>
      <h2>可选本地聊天</h2>
      <p className="pet-hint">
        输入已安装的 Ollama 离线模型名，留空即关。只向本机 11434
        端口发送你输入的问题，模型回答不会作为指令执行。
      </p>
      <form
        onSubmit={event => {
          event.preventDefault()
          save({ model: model.trim() })
        }}
      >
        <input
          aria-label="本机模型"
          maxLength={96}
          value={model}
          onChange={e => setModel(e.target.value)}
          placeholder="例如 qwen3:4b"
        />
        <button disabled={busy}>{model.trim() ? '保存' : '关闭'}</button>
      </form>
    </div>
  )
}
export function PetCommands({ pet }: { pet: PetState | null }) {
  const [input, setInput] = useState(''),
    [result, answer] = useState(''),
    [busy, wait] = useState(false)
  if (!pet?.habits) return null
  const linked = pet.habits.linked
  const ask = async (text: string) => {
    if (busy) return
    wait(true)
    answer('处理中…')
    try {
      answer(await api.petCommand(text))
      setInput('')
    } catch (error) {
      answer(String(error).split('Error: ').pop() || '操作未完成')
    } finally {
      wait(false)
    }
  }
  return (
    <div className="pet8-options">
      <form
        onSubmit={e => {
          e.preventDefault()
          void ask(input)
        }}
      >
        <input
          value={input}
          maxLength={500}
          aria-label="桌宠指令"
          placeholder={pet.habits.model ? '跟我说句话…' : '试试 截图、打开图片工坊'}
          onChange={e => setInput(e.target.value)}
        />
        <button disabled={busy}>发送</button>
        <button type="button" disabled={busy} onClick={() => void ask('拼接')}>
          拼接
        </button>
      </form>
      {linked && (
        <details>
          <summary>工具箱 · 周报与系统用量</summary>
          <div className="pet8-choices">
            {['周报', '系统用量', ...Object.keys(tools)].map(id => (
              <button key={id} disabled={busy} onClick={() => void ask(id)}>
                {tools[id] || id}
              </button>
            ))}
          </div>
        </details>
      )}
      {result && (
        <div className="pet8-reply" role="status">
          {result}
          {!busy && <button onClick={() => answer('')}>收起</button>}
        </div>
      )}
      <p className="pet-hint">可将 PNG / JPG 拖到桌宠身上识字、压缩或标注。</p>
    </div>
  )
}
