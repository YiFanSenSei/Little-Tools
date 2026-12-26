import { useEffect, useState } from 'react'
import type { CaptureState, PetState } from '../types'
import './Pet.css'
import { Basket } from './LibraryExtras'
import './LibraryExtras.css'
import defaultCharacter from '../assets/whale-girl.png'
import { PetSprite, PetCompanion } from './PetSprite'
import { PetArtwork, PetGallery, PET_PRESETS, presetId } from './PetArtwork'

import { PetCommands, PetHabits } from './PetHabits'
function useCharacter(key?: string, frame?: string) {
  const [source, setSource] = useState(defaultCharacter)
  useEffect(() => {
    let live = true
    if (presetId(key)) {
      setSource(defaultCharacter)
      return
    }
    void window.electronAPI
      .petSkinGet(frame)
      .then(value => {
        if (live) setSource(value || defaultCharacter)
      })
      .catch(() => {
        if (live) setSource(defaultCharacter)
      })
    return () => {
      live = false
    }
  }, [key, frame])
  return source
}
export function usePet() {
  const [state, setState] = useState<PetState | null>(null)
  useEffect(() => {
    let live = true
    let received = false
    const off = window.electronAPI.onPetState(value => {
      received = true
      if (live) setState(value)
    })
    void window.electronAPI.petGet().then(value => {
      if (live && !received) setState(value)
    })
    return () => {
      live = false
      off()
    }
  }, [])
  return state
}
function PetVisual({
  state,
  held,
  action,
  gaze,
  live,
}: {
  state: PetState
  held: boolean
  action: string
  gaze: number
  live: boolean
}) {
  let frame = !live
    ? 'idle'
    : held
      ? 'drag'
      : state.life.sleeping || action === 'doze'
        ? 'sleep'
        : state.walking && state.frames?.includes('walk')
          ? 'walk'
          : state.phase === 'happy' && !state.life.until
            ? 'happy'
            : action
  if (state.frames && !state.frames.includes(frame)) {
    const fallback: Record<string, string> = {
      highfive: 'wave',
      clap: 'happy',
      found: 'happy',
      heart: 'pat',
      toss: 'play',
      caught: 'happy',
      peek: 'sleep',
      skip: 'play',
    }
    frame = state.frames.includes(fallback[frame]) ? fallback[frame] : 'idle'
  }
  const character = useCharacter(state.skinKey, state.frames ? frame : undefined)
  const walking = state.frames?.includes('walk') || presetId(state.skinKey) ? state.walking : 0
  return (
    <PetArtwork
      skinKey={state.skinKey}
      customSrc={character}
      view={{
        held,
        action,
        gaze,
        serial: state.life.serial,
        phase: state.life.until ? 'idle' : state.phase,
        sleeping: state.life.sleeping,
        motion: live,
        pose: state.pose,
        clothes: state.clothes,
        expression: state.habits?.expression,
        eco: state.eco,
        walking,
      }}
    />
  )
}
export function Pet() {
  const state = usePet()
  if (!state) return null
  return (
    <PetSprite
      state={state}
      renderArt={(held, action, gaze, live) => (
        <PetVisual state={state} held={held} action={action} gaze={gaze} live={live} />
      )}
    />
  )
}
export function PetBubble() {
  const state = usePet()
  return (
    <div className="pet-bubble" role="status">
      {state?.problem ? '保存遇到问题，点桌宠查看' : state?.bubble || '新截图已收好'}
      <span />
    </div>
  )
}
export function PetPanel() {
  const pet = usePet(),
    character = useCharacter(pet?.skinKey),
    [capture, setCapture] = useState<{ records: CaptureState['records']; total: number } | null>(null),
    [notice, setNotice] = useState(''),
    [busy, setBusy] = useState(false),
    [size, setSize] = useState(90)
  useEffect(() => {
    if (pet) setSize(pet.size)
  }, [pet?.size])
  useEffect(() => {
    let live = true
    const refresh = () => {
      if (document.hidden) return
      void window.electronAPI
        .capturesRecent()
        .then(value => {
          if (live) setCapture(value)
        })
        .catch(error => {
          if (live) setNotice(String(error))
        })
    }
    const off = window.electronAPI.onCapturesChanged(refresh)
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') window.electronAPI.petPanelClose()
    }
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('keydown', key)
    refresh()
    return () => {
      live = false
      off()
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('keydown', key)
    }
  }, [])
  const act = async (action: () => Promise<unknown>, success = '') => {
    setBusy(true)
    setNotice('')
    try {
      await action()
      if (success) setNotice(success)
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }
  const recent = capture?.records || [],
    total = capture?.total || 0
  return (
    <section className="pet-panel">
      <header className="pet-panel-header">
        <div className="pet-avatar">
          <PetArtwork skinKey={pet?.skinKey} customSrc={character} preview />
        </div>
        <div>
          <h1>桌面助手</h1>
          <p>{pet?.enabled ? '正在帮你收好新图片' : '休息中，自动收集已暂停'}</p>
        </div>
        <button
          className="pet-close"
          aria-label="收起面板"
          onClick={() => window.electronAPI.petPanelClose()}
        >
          ×
        </button>
      </header>
      <nav className="pet-tabs">
        <button
          className={pet?.panelMode === 'recent' ? 'active' : ''}
          onClick={() => void window.electronAPI.petPanelMode('recent')}
        >
          最近截图
        </button>
        <button
          className={pet?.panelMode === 'settings' ? 'active' : ''}
          onClick={() => void window.electronAPI.petPanelMode('settings')}
        >
          宠物设置
        </button>
        <button
          className="pet-snip"
          disabled={busy}
          onClick={() => void act(() => window.electronAPI.capturesSnipping())}
        >
          ＋ 截一张
        </button>
      </nav>
      <PetCompanion pet={pet} />
      <div className="pet-panel-content">
        {pet?.problem && (
          <button className="pet-problem" onClick={() => void window.electronAPI.petOpenMain()}>
            {pet.problem} · 打开桌面助手查看
          </button>
        )}
        {pet?.panelMode === 'settings' ? (
          <div className="pet-settings">
            <div className="gallery-title">
              <h2>选择陪你的桌宠</h2>
              <small>桌面助手 {pet.version}</small>
            </div>
            <PetGallery
              selected={pet.skinKey}
              busy={busy}
              onSelect={id => void act(() => window.electronAPI.petPresetSelect(id), '基础形象已切换')}
            />
            <p className="pet-hint">
              {PET_PRESETS.some(p => p.kind === 'portrait') &&
                '选中 Q 版角色可预览专属动作，在上方可以重播。'}
              单击摸头，三击跳舞，长按拥抱。
            </p>
            <div className="pet-skin-editor">
              <div className="pet-skin-preview">
                <PetArtwork skinKey={pet?.skinKey} customSrc={character} preview />
              </div>
              <div>
                <strong>
                  {pet.packName ||
                    PET_PRESETS.find(p => p.id === presetId(pet.skinKey))?.name ||
                    '自定义形象'}
                </strong>
                <p>PNG / JPG / GIF / WebP，最大 10 MB</p>
                <button
                  disabled={busy}
                  onClick={() =>
                    void act(async () => {
                      if (await window.electronAPI.petSkinChoose()) setNotice('形象设置已更新')
                    })
                  }
                >
                  上传自己的形象
                </button>{' '}
                <button
                  disabled={busy || presetId(pet.skinKey) === 'shenshen'}
                  onClick={() => void act(() => window.electronAPI.petSkinReset(), '已恢复动态鲸鱼娘')}
                >
                  恢复动态鲸鱼娘
                </button>
              </div>
            </div>
            <div className="pet-pack">
              <button
                disabled={busy}
                onClick={() =>
                  void act(async () => {
                    if (await window.electronAPI.petPackChoose()) setNotice('角色包已导入')
                  })
                }
              >
                导入角色包
              </button>
              <small>选择本地 pet.json，支持眨眼、跟随和收图等动作。</small>
            </div>
            <label className="pet-size-label">
              桌宠大小 <span>{size} px</span>
            </label>
            <input
              aria-label="桌宠大小"
              type="range"
              min="64"
              max="240"
              step="2"
              value={size}
              onChange={e => setSize(Number(e.target.value))}
              onPointerUp={() => void act(() => window.electronAPI.petConfigure({ size }))}
              onKeyUp={() => void act(() => window.electronAPI.petConfigure({ size }))}
            />
            <p className="pet-hint">拖动桌宠可以换位置，靠近边缘会吸附。</p>
            <label className="pet-switch">
              <span>
                <strong>自主小动作</strong>
                <small>偶尔伸懒腰，久未互动时打盹；不会移动窗口</small>
              </span>
              <input
                type="checkbox"
                checked={pet.autonomy}
                onChange={e =>
                  void act(() => window.electronAPI.petConfigure({ autonomy: e.target.checked }))
                }
              />
            </label>
            <label className="pet-switch">
              <span>
                <strong>播放角色动画</strong>
                <small>关闭后显示静态预览，切换形象时保留此设置</small>
              </span>
              <input
                type="checkbox"
                checked={pet.motion}
                onChange={e => void act(() => window.electronAPI.petConfigure({ motion: e.target.checked }))}
              />
            </label>
            <label className="pet-switch">
              <span>
                <strong>跟随鼠标</strong>
                <small>靠近时轻轻转身，悬停不会触发点击</small>
              </span>
              <input
                type="checkbox"
                checked={pet.follow !== false}
                onChange={e => void act(() => window.electronAPI.petConfigure({ follow: e.target.checked }))}
              />
            </label>
            <label className="pet-switch">
              <span>
                <strong>节日装饰</strong>
                <small>元旦、情人节、万圣节和圣诞节</small>
              </span>
              <input
                type="checkbox"
                checked={pet.festive !== false}
                onChange={e => void act(() => window.electronAPI.petConfigure({ festive: e.target.checked }))}
              />
            </label>
            <h2>陪伴提醒</h2>
            <p className="pet-hint">仅在助手运行时计时，提醒显示在桌宠气泡里。</p>
            {(['drink', 'stretch', 'focus'] as const).map(key => (
              <label className="pet-switch" key={key}>
                <span>
                  <strong>{{ drink: '喝口水', stretch: '起来活动', focus: '专注计时' }[key]}</strong>
                  <small>
                    {key === 'focus' && pet.routine?.focusUntil
                      ? '本轮结束于 ' +
                        new Date(pet.routine.focusUntil).toLocaleTimeString('zh-CN', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })
                      : key === 'focus'
                        ? '启动一轮，结束后自动关闭'
                        : '按间隔重复提醒'}
                  </small>
                </span>
                <select
                  aria-label={key + ' 提醒分钟数'}
                  disabled={busy}
                  value={pet.routine?.[key] || 0}
                  onChange={e => {
                    const minutes = Number(e.target.value)
                    void act(
                      () => window.electronAPI.petConfigure({ routine: { [key]: minutes } }),
                      minutes ? '计时已开始' : '提醒已关闭'
                    )
                  }}
                >
                  <option value="0">关闭</option>
                  {(key === 'focus' ? [15, 25, 45, 60] : [15, 30, 45, 60, 90, 120]).map(n => (
                    <option key={n} value={n}>
                      {n} 分钟
                    </option>
                  ))}
                </select>
              </label>
            ))}
            <PetHabits pet={pet} act={act} busy={busy} />
            <h2>声音与启动</h2>
            <label className="pet-switch">
              <span>
                <strong>点击互动音效</strong>
                <small>轻轻点我会有两声啵啵，可单独关闭</small>
              </span>
              <input
                type="checkbox"
                checked={pet.clickSound}
                onChange={e =>
                  void act(() => window.electronAPI.petConfigure({ clickSound: e.target.checked }))
                }
              />
            </label>
            <label className="pet-switch">
              <span>
                <strong>收图提示音</strong>
                <small>使用系统提示音，默认静音</small>
              </span>
              <input
                type="checkbox"
                checked={pet.sound}
                onChange={e => void act(() => window.electronAPI.petConfigure({ sound: e.target.checked }))}
              />
            </label>
            <label className="pet-switch">
              <span>
                <strong>登录后自动出现</strong>
                <small>关闭后仍可手动启动</small>
              </span>
              <input
                type="checkbox"
                checked={pet.autoLaunch}
                onChange={e =>
                  void act(() => window.electronAPI.petConfigure({ autoLaunch: e.target.checked }))
                }
              />
            </label>
            <div className="pet-setting-actions">
              <button onClick={() => void act(() => window.electronAPI.petHide())}>隐藏 10 分钟</button>
              <button onClick={() => window.electronAPI.petQuit()}>退出助手</button>
            </div>
            <p className="pet-hint">隐藏后可从系统托盘找回。设置和截图均只保存在本机。</p>
          </div>
        ) : (
          <>
            <div className="pet-quick-status">
              <span>{total} 张截图 · 原图保存在本机</span>
              <button
                disabled={busy}
                onClick={() =>
                  void act(() =>
                    pet?.paused
                      ? window.electronAPI.petOpenMain()
                      : window.electronAPI.capturesConfigure({ enabled: !pet?.enabled })
                  )
                }
              >
                {pet?.paused ? '隐私暂停中' : pet?.enabled ? '暂停收集' : '继续收集'}
              </button>
            </div>
            <PetCommands pet={pet} />
            <Basket recent={recent} small />
            {recent.length ? (
              <div className="pet-recent-grid">
                {recent.map(record => (
                  <article key={record.id}>
                    <button
                      className="pet-thumb"
                      title={record.title}
                      draggable
                      onDragStart={event => {
                        event.preventDefault()
                        window.electronAPI.capturesDrag([record.id])
                      }}
                      onClick={() => void window.electronAPI.petOpenMain(record.id)}
                    >
                      <img src={record.thumbnail} alt={record.title} />
                    </button>
                    <div>
                      <span title={record.title}>{record.title}</span>
                      <button
                        disabled={busy}
                        aria-label={`复制 ${record.title}`}
                        onClick={() =>
                          void act(() => window.electronAPI.capturesCopy(record.id), '已复制原图，可以粘贴啦')
                        }
                      >
                        复制
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            ) : (
              <div className="pet-pocket-empty">
                <PetArtwork skinKey={pet?.skinKey} customSrc={character} preview />
                <h2>还没有收集到截图</h2>
                <p>
                  按 Win + Shift + S 截图
                  <br />
                  我会帮你留住每一次发现。
                </p>
              </div>
            )}
          </>
        )}
      </div>
      <div className="pet-panel-notice" role="status" aria-live="polite">
        {notice ||
          (pet?.panelMode === 'recent' ? '点击预览，拖动缩略图可以发送原图。' : '不需要账号或 API Key。')}
      </div>
      <footer>
        <button onClick={() => window.electronAPI.petOpenTools()}>系统工具</button>
        <button className="pet-library" onClick={() => void window.electronAPI.petOpenMain()}>
          打开桌面助手 <span>{total}</span>
        </button>
        <button onClick={() => void window.electronAPI.petOpenMain(undefined, 'favorites')}>☆ 收藏</button>
      </footer>
    </section>
  )
}
