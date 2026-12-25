import { useEffect, useRef, useState } from 'react'
import type { ReactNode, PointerEvent } from 'react'
import type { PetState } from '../types'
import { isPortrait, presetId } from './PetArtwork'
import { gestureNames } from './portrait-motion.mjs'
import { Accessory } from './PetHabits'
import { playPetSound, preparePetSound } from '../lib/pet-sound'

export function PetSprite({
  state,
  renderArt,
}: {
  state: PetState | null
  renderArt: (held: boolean, action: string, gaze: number) => ReactNode
}) {
  const portrait = isPortrait(state?.skinKey)
  const face = useRef<HTMLDivElement>(null)
  const [looking, setLooking] = useState(false)
  const [gaze, setGaze] = useState(0)
  const [blink, setBlink] = useState(false)
  const dragging = useRef(false),
    suppressClick = useRef(false),
    ignore = useRef<boolean | null>(null)
  const [reaction, setReaction] = useState(0),
    [held, setHeld] = useState(false),
    [action, setAction] = useState('idle')
  const clickTimer = useRef<ReturnType<typeof setTimeout> | null>(null),
    sleeping = state?.life?.sleeping === true
  const setIgnore = (value: boolean) => {
    if (ignore.current !== value) {
      ignore.current = value
      window.electronAPI.petIgnore(value)
    }
  }
  useEffect(() => {
    const move = (event: MouseEvent) => {
      if (!dragging.current)
        setIgnore(!(event.target instanceof Element && event.target.closest('[data-hit]')))
    }
    const leave = () => {
      if (!dragging.current) setIgnore(true)
    }
    window.addEventListener('mousemove', move)
    document.documentElement.addEventListener('mouseleave', leave)
    return () => {
      window.removeEventListener('mousemove', move)
      document.documentElement.removeEventListener('mouseleave', leave)
      if (clickTimer.current) clearTimeout(clickTimer.current)
    }
  }, [])
  useEffect(() => {
    if (!reaction) return
    const timer = setTimeout(() => setReaction(0), 720)
    return () => clearTimeout(timer)
  }, [reaction])
  useEffect(() => {
    if (!state?.life?.serial) return
    setAction(state.life.action)
    if (presetId(state.skinKey) === 'shenshen') return
    const timer = setTimeout(() => setAction('idle'), 2200)
    return () => clearTimeout(timer)
  }, [state?.life?.serial, state?.skinKey])
  const interact = async (
    kind: 'pat' | 'feed' | 'play' | 'sleep' | 'wake' | 'land' | 'hug' | 'rub' | 'dance'
  ) => {
    try {
      const result = await window.electronAPI.petInteract(kind)
      if (result.life.serial === state?.life?.serial) return
      if (kind !== 'land' && state?.clickSound !== false) playPetSound()
      setReaction(value => value + 1)
    } catch {
      setAction('idle')
    }
  }
  const count = useRef(0),
    down = useRef(0)
  const clearClicks = () => {
    if (clickTimer.current) clearTimeout(clickTimer.current)
    clickTimer.current = null
    count.current = 0
  }
  const click = () => {
    if (clickTimer.current) clearTimeout(clickTimer.current)
    count.current++
    if (count.current >= 3) {
      clearClicks()
      void interact('dance')
      return
    }
    clickTimer.current = setTimeout(() => {
      const double = count.current === 2
      clearClicks()
      if (double) void window.electronAPI.petToggle()
      else void interact(sleeping ? 'wake' : 'pat')
    }, 240)
  }
  const end = async (cancelled = false) => {
    if (!dragging.current) return
    dragging.current = false
    setHeld(false)
    suppressClick.current = true
    const duration = performance.now() - down.current
    const { moved, rub } = await window.electronAPI.petDragEnd(cancelled)
    ignore.current = null
    if (cancelled) return
    if (moved || duration >= 580) {
      clearClicks()
      void interact(rub ? 'rub' : moved ? 'land' : 'hug')
    } else click()
  }
  useEffect(() => {
    const blur = () => {
      if (dragging.current) void end(true)
    }
    window.addEventListener('blur', blur)
    return () => window.removeEventListener('blur', blur)
  }, [state?.clickSound, sleeping])
  useEffect(() => {
    if (!state?.motion || !state.frames?.includes('blink') || sleeping) return
    let timer: ReturnType<typeof setTimeout>, open: ReturnType<typeof setTimeout>
    const next = () => {
      timer = setTimeout(
        () => {
          if (!document.hidden) setBlink(true)
          open = setTimeout(() => {
            setBlink(false)
            next()
          }, 175)
        },
        3200 + Math.random() * 3300
      )
    }
    next()
    return () => {
      clearTimeout(timer)
      clearTimeout(open)
      setBlink(false)
    }
  }, [state?.motion, state?.skinKey, sleeping])
  function resetLook() {
    if (face.current) face.current.style.removeProperty('transform')
    setLooking(false)
    setGaze(0)
  }
  const leanDuringDrag = (event: PointerEvent<HTMLButtonElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect()
    if (!dragging.current) {
      if (!state?.motion || state.follow === false || sleeping || !face.current) return
      const x = Math.max(-1, Math.min(1, ((event.clientX - bounds.left) * 2) / bounds.width - 1))
      const y = Math.max(-1, Math.min(1, ((event.clientY - bounds.top) * 2) / bounds.height - 1))
      face.current.style.transform =
        'perspective(430px) translate(' +
        x * 2.6 +
        'px,' +
        y * 1.9 +
        'px) rotateY(' +
        x * 13 +
        'deg) rotateX(' +
        -y * 9 +
        'deg) rotate(' +
        x * 3.5 +
        'deg)'
      if (!looking) setLooking(true)
      // Hysteresis avoids alternating turns when the pointer is near the middle.
      const direction = x < -0.28 ? -1 : x > 0.28 ? 1 : Math.abs(x) < 0.14 ? 0 : gaze
      if (direction !== gaze) setGaze(direction)
      return
    }
    const lean = Math.max(-10, Math.min(10, (event.clientX - bounds.left - bounds.width / 2) * 0.2))
    event.currentTarget.style.setProperty('--drag-lean', lean + 'deg')
  }
  const classes = [
    'pet-stage',
    state?.motion ? 'has-motion' : '',
    portrait ? 'has-portraits' : '',
    state?.phase === 'happy' ? 'is-happy' : '',
    state?.mirrored ? 'is-mirrored' : '',
    state?.problem ? 'has-problem' : '',
    reaction ? 'is-petted' : '',
    held ? 'is-held' : '',
    sleeping ? 'is-sleeping' : '',
    'life-' + action,
    presetId(state?.skinKey) && presetId(state?.skinKey) !== 'classic' ? 'has-real-animation' : '',
  ].join(' ')
  return (
    <div
      className={classes}
      onDragOver={e => {
        e.preventDefault()
        e.dataTransfer.dropEffect = 'copy'
      }}
      onDrop={async e => {
        e.preventDefault()
        const file = e.dataTransfer.files[0]
        if (!file) return
        try {
          const ok = file.size <= 16 * 1024 ** 2 && ['image/png', 'image/jpeg'].includes(file.type)
          await window.electronAPI.petDrop(ok ? new Uint8Array(await file.arrayBuffer()) : new Uint8Array())
        } catch {
          /* A closed window needs no reply. */
        }
      }}
      onContextMenu={event => {
        event.preventDefault()
        window.electronAPI.petMenu()
      }}
    >
      <button
        data-hit
        className="whale-hit"
        aria-label="桌宠：单击摸摸，双击打开桌面助手"
        title="单击摸摸 · 双击打开助手 · 三击跳舞 · 长按拥抱 · 拖动搬家"
        onMouseEnter={() => setIgnore(false)}
        onPointerMove={leanDuringDrag}
        onPointerLeave={resetLook}
        onPointerDown={event => {
          if (event.button !== 0) return
          event.preventDefault()
          if (state?.clickSound !== false) preparePetSound()
          resetLook()
          dragging.current = true
          setHeld(true)
          suppressClick.current = false
          event.currentTarget.setPointerCapture(event.pointerId)
          down.current = performance.now()
          const b = event.currentTarget.getBoundingClientRect()
          window.electronAPI.petDragStart(event.clientY - b.top < b.height * 0.56)
        }}
        onPointerUp={() => void end()}
        onPointerCancel={() => void end(true)}
        onLostPointerCapture={() => {
          if (dragging.current) void end(true)
        }}
        onClick={() => {
          if (suppressClick.current) {
            suppressClick.current = false
            return
          }
          click()
        }}
      >
        <div
          className="pet-gaze"
          ref={face}
          style={state?.motion && state.follow !== false && !sleeping ? undefined : { transform: 'none' }}
        >
          <div className="pet-pose" key={portrait ? state?.skinKey : (state?.life?.serial || 0)}>
            {renderArt(
              held,
              action === 'idle' && blink
                ? 'blink'
                : action === 'idle' && looking && state?.frames?.includes('look')
                  ? 'look'
                  : action,
              !held && !sleeping && state?.motion && state?.follow !== false
                ? gaze * (state?.mirrored && !portrait ? -1 : 1)
                : 0
            )}
            <Accessory id={state?.habits?.outfit} />
          </div>
        </div>
        {state?.decor && (
          <span aria-hidden="true" className="pet-decor">
            {state.decor}
          </span>
        )}
        {state?.motion && state?.phase === 'happy' && !sleeping && (
          <span className="pet-caught" key={state.serial} aria-hidden="true">
            ▧
          </span>
        )}
        {reaction > 0 && state?.motion && (
          <span className="pet-sparkles" key={reaction} aria-hidden="true">
            <i>✦</i>
            <i>✧</i>
            <i>{action === 'feed' ? (portrait ? '🍪' : '🐟') : '♡'}</i>
            <i>✦</i>
            <i>◦</i>
          </span>
        )}
        {sleeping && <span className="pet-sleep-mark">z Z</span>}
        {(state?.unread || 0) > 0 && (
          <span className="pet-badge">{state!.unread > 99 ? '99+' : state!.unread}</span>
        )}
        {state?.problem && <span className="pet-alert">!</span>}
      </button>
      <div className="pet-quick" aria-label="桌宠互动">
        <button data-hit aria-label={portrait ? '喂饼干' : '喂小鱼干'}
          title={portrait ? '喂饼干' : '喂小鱼干'} onClick={() => void interact('feed')}>
          {portrait ? '🍪' : '🐟'}
        </button>
        <button data-hit aria-label="一起玩" title="一起玩" onClick={() => void interact('play')}>
          ✦
        </button>
        <button
          data-hit
          aria-label="打开桌面助手"
          title="打开桌面助手"
          onClick={() => void window.electronAPI.petToggle()}
        >
          ▤
        </button>
      </div>
    </div>
  )
}

export function PetCompanion({ pet }: { pet: PetState | null }) {
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false)
  if (!pet?.life) return null
  const signature = isPortrait(pet.skinKey) && gestureNames[presetId(pet.skinKey)!]
  const act = async (action: 'pat' | 'feed' | 'play' | 'sleep' | 'wake' | 'signature') => {
    setBusy(true)
    setError('')
    try {
      await window.electronAPI.petInteract(action)
    } catch {
      setError('互动暂时没有回应，请再试一次')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="pet-companion">
      <div>
        <strong>
          {pet.life.sleeping
            ? '正在睡觉'
            : pet.period === 'night'
              ? '夜间陪伴'
              : pet.period === 'morning'
                ? '早上好'
                : pet.life.affection >= 60
                  ? '黏人的小伙伴'
                  : '你的桌面小伙伴'}
        </strong>
        <span>
          {pet.growth ? 'Lv.' + pet.growth.level + ' ' + pet.growth.mood + ' · ' : ''}亲密{' '}
          {pet.life.affection} · 活力 {pet.life.energy}
        </span>
      </div>
      <p role="status">{error || pet.life.message}</p>
      <div className="pet-care-actions">
        <button disabled={busy} onClick={() => void act('pat')}>
          ♡ 摸摸
        </button>
        <button disabled={busy} onClick={() => void act('feed')}>
          {signature ? '喂饼干' : '喂小鱼干'}
        </button>
        <button disabled={busy} onClick={() => void act('play')}>
          一起玩
        </button>
        {signature && pet.motion && !pet.life.sleeping && (
          <button className="pet-signature" disabled={busy} onClick={() => void act('signature')}>{signature}</button>
        )}
        <button disabled={busy} onClick={() => void act(pet.life.sleeping ? 'wake' : 'sleep')}>
          {pet.life.sleeping ? '叫醒' : '睡一会儿'}
        </button>
      </div>
    </div>
  )
}
