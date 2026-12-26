import { useEffect, useState } from 'react'
import { PetMotion } from './PetMotion'
import { usePet } from './Pet'
import { PetArtwork } from './PetArtwork'
import { layout, tools } from './tool-list'
import './Companions.css'
const api = window.electronAPI
export function Buddy() {
  const state = usePet()
  if (!state?.habits?.buddy) return null
  return (
    <button
      type="button"
      className="friend10"
      title="单击轮流问好、比心、跳舞或小跑 · 右键打开工具"
      aria-label="和伙伴打招呼"
      onClick={() => api.buddyGreet()}
      onContextMenu={e => {
        e.preventDefault()
        api.petMenu(e.shiftKey)
      }}
      onDragOver={e => {
        e.preventDefault()
        e.dataTransfer.dropEffect = 'copy'
      }}
      onDrop={e => {
        e.preventDefault()
        void api.fileDrop(Array.from(e.dataTransfer.files), e.shiftKey)
      }}
    >
      <PetMotion
        enabled={state.motion && !state.eco}
        id={state.habits.buddy}
        action={state.life.sleeping ? 'sleep' : state.buddyWalking ? 'walk' : state.buddyAction}
        rate={state.habits.frameRate}
        serial={state.buddySerial}
      >
        <PetArtwork
          skinKey={'builtin:' + state.habits.buddy}
          view={{
            motion: state.motion && !state.eco,
            eco: state.eco,
            action: state.buddyAction,
            serial: state.buddySerial,
            expression: state.habits.expression,
            clothes: state.clothes,
            walking: state.buddyWalking,
            sleeping: state.life.sleeping,
            pose: state.pose === 'sit' ? 'sit' : '',
          }}
        />
      </PetMotion>
    </button>
  )
}
function buttons() {
  const prefs = layout()
  const fav = prefs.order.filter(id => prefs.pinned.includes(id))
  return [
    'gallery',
    'snip',
    ...[...new Set([...fav, 'file-shelf', 'omni-search', 'long-shot', 'color-pick', 'screen-text'])].slice(
      0,
      5
    ),
    'menu',
  ]
}
export function Wheel() {
  const state = usePet(),
    [items, set] = useState(buttons)
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') api.wheelAction('exit')
      if (/^[1-8]$/.test(e.key) && !e.repeat) api.wheelAction(items[Number(e.key) - 1])
    }
    const update = () => set(buttons())
    window.addEventListener('keydown', key)
    window.addEventListener('focus', update)
    window.addEventListener('storage', update)
    return () => {
      window.removeEventListener('keydown', key)
      window.removeEventListener('focus', update)
      window.removeEventListener('storage', update)
    }
  }, [items])
  return (
    <section
      className="wheel10"
      aria-label="桌宠快捷轮盘"
      onContextMenu={e => {
        e.preventDefault()
        api.wheelAction('exit')
      }}
      onClick={e => {
        if (e.currentTarget === e.target) api.wheelAction('exit')
      }}
    >
      <div className="wheel10-disc" />
      <button className="wheel10-center" onClick={() => api.wheelAction('exit')} title="关闭轮盘 · Esc">
        <PetArtwork
          skinKey={state?.skinKey}
          preview
          view={{ clothes: state?.clothes, expression: state?.habits?.expression }}
        />
        <small>Esc 关闭</small>
      </button>
      {items.map((id, index) => {
        const angle = (index * Math.PI) / 4
        const label =
          tools.find(tool => tool.id === id)?.title ||
          ({ gallery: '截图库', snip: '系统截图', menu: '更多菜单' } as Record<string, string>)[id]
        return (
          <button
            key={id}
            className="wheel10-item"
            data-command={id}
            style={{
              left: 50 + 34.4 * Math.sin(angle) + '%',
              top: 50 - 34.4 * Math.cos(angle) + '%',
              animationDelay: index * 18 + 'ms',
            }}
            title={label + ' · 数字键 ' + (index + 1)}
            onClick={() => api.wheelAction(id)}
          >
            <span>{index + 1}</span>
            <strong>{label}</strong>
          </button>
        )
      })}
    </section>
  )
}
