import { useEffect, useRef, useState } from 'react'
import type { ReactNode, PointerEvent } from 'react'
import type { PetState } from '../types'
import { isPortrait, presetId } from './PetArtwork'
import { gestureNames } from './portrait-motion.mjs'
import { PetMotion, useReducedMotion } from './PetMotion'
import { GameButtons, PlayLayer, type Game } from './PetPlay'
import { movedEnough } from '../../electron/pet-geometry.mjs'
import { Accessory } from './PetHabits'
import { playPetSound, preparePetSound } from '../lib/pet-sound'

export function PetSprite({
  state,
  renderArt,
}: {
  state: PetState
  renderArt: (held: boolean, action: string, gaze: number, live: boolean) => ReactNode
}) {
  const reduced = useReducedMotion()
  const animationsAllowed = state.motion && !reduced
  const portrait = isPortrait(state.skinKey)
  const face = useRef<HTMLDivElement>(null)
  const [looking, setLooking] = useState(false)
  const [gaze, setGaze] = useState(0)
  const [blink, setBlink] = useState(false)
  const press = useRef({ x: 0, y: 0, id: 0 })
  const shortcut = useRef<Game | null>(null)
  const movedOnScreen = useRef(false)
  const lookFrame = useRef(0)
  const dragging = useRef(false),
    suppressClick = useRef(false),
    ignore = useRef<boolean | null>(null)
  const [reaction, setReaction] = useState(0),
    [grip, setGrip] = useState<'drag' | number | null>(null),
    [finished, setFinished] = useState(0)
  // Read the action and its sequence together. Updating a local copy in an
  // effect would mount the previous video once more with the new sequence.
  const { serial } = state.life
  const action = serial && finished !== serial ? state.life.action : 'idle'
  // Retain the drag pose across the IPC round trip. The landing pose
  // replaces it in the same frame as the next action, even on slow disks.
  const held = grip === 'drag' || grip === serial
  const live = animationsAllowed && (!state.eco || held)
  const playing = live && !!state.life.until
  const clickTimer = useRef<ReturnType<typeof setTimeout> | null>(null),
    sleeping = state.life.sleeping
  const setIgnore = (value: boolean) => {
    if (ignore.current !== value) {
      ignore.current = value
      window.electronAPI.petIgnore(value)
    }
  }
  useEffect(() => {
    const detach = window.electronAPI.onPetDragging(active => {
      if (active && dragging.current) {
        movedOnScreen.current = true
        setGrip('drag')
        clearClicks()
      } else if (!active && dragging.current) setGrip(null)
    })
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
      cancelAnimationFrame(lookFrame.current)
      detach()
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
    if (!serial || action === 'idle' || state.life.until) return
    if (
      presetId(state.skinKey) === 'shenshen' &&
      !['clap', 'caught', 'found', 'heart', 'skip'].includes(action)
    )
      return
    const timer = setTimeout(() => setFinished(serial), 2200)
    return () => clearTimeout(timer)
  }, [serial, action, state.life.until, state.skinKey])
  const interact = async (kind: Parameters<typeof window.electronAPI.petInteract>[0], round?: number) => {
    try {
      const result = await window.electronAPI.petInteract(kind, round)
      if (result.life.serial === state.life.serial) return
      if (kind === 'miss' || result.life.until) return
      if (kind !== 'land' && state.clickSound !== false) playPetSound()
      if (!['clap', 'found', 'heart', 'caught'].includes(kind)) setReaction(value => value + 1)
    } catch {
      setFinished(serial)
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
      else if (!playing) void interact(sleeping ? 'wake' : 'pat')
    }, 240)
  }
  const end = async (cancelled = false) => {
    if (!dragging.current) return
    dragging.current = false
    cancelAnimationFrame(lookFrame.current)
    setGrip(!cancelled && movedOnScreen.current ? serial : null)
    suppressClick.current = true
    const duration = performance.now() - down.current
    const key = shortcut.current,
      movedHere = movedOnScreen.current
    shortcut.current = null
    const result = await window.electronAPI.petDragEnd(cancelled).catch(() => null)
    ignore.current = null
    if (!dragging.current) {
      const inside = !!document.querySelector('[data-hit]:hover')
      setIgnore(!inside)
    }
    if (!result || cancelled || result.cancelled) {
      if (!dragging.current) setGrip(null)
      clearClicks()
      return
    }
    const moved = result.moved || movedHere
    if (moved || duration >= 580) {
      clearClicks()
      void interact(result.rub ? 'rub' : moved ? 'land' : 'hug').finally(() => {
        setGrip(current => (current === serial ? null : current))
      })
    } else if (key && !sleeping && animationsAllowed) {
      clearClicks()
      void interact(key)
    } else click()
  }
  useEffect(() => {
    const blur = () => {
      clearClicks()
      if (dragging.current) void end(true)
    }
    window.addEventListener('blur', blur)
    return () => window.removeEventListener('blur', blur)
  }, [state.clickSound, sleeping])
  useEffect(() => {
    if (!live || !state.frames?.includes('blink') || sleeping) return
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
  }, [live, state.skinKey, sleeping])
  function resetLook() {
    cancelAnimationFrame(lookFrame.current)
    if (face.current) face.current.style.removeProperty('transform')
    setLooking(false)
    setGaze(0)
  }
  useEffect(() => {
    if (!live || playing || sleeping || state.follow === false) resetLook()
  }, [live, playing, sleeping, state.follow])
  const leanDuringDrag = (event: PointerEvent<HTMLButtonElement>) => {
    const button = event.currentTarget
    if (dragging.current) {
      if (press.current.id !== event.pointerId) return
      if (!movedOnScreen.current) {
        if (!movedEnough(press.current, { x: event.screenX, y: event.screenY })) return
        movedOnScreen.current = true
        setGrip('drag')
        clearClicks()
      }
    } else if (!live || playing || state.follow === false || sleeping || !face.current) return
    cancelAnimationFrame(lookFrame.current)
    lookFrame.current = requestAnimationFrame(() => {
      const bounds = button.getBoundingClientRect()
      if (!bounds.width || !bounds.height) return
      if (dragging.current) {
        const lean = Math.max(-10, Math.min(10, (event.clientX - bounds.left - bounds.width / 2) * 0.2))
        button.style.setProperty('--drag-lean', lean + 'deg')
        return
      }
      if (!face.current || !live || playing) return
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
    })
  }
  const motionAction = held
    ? 'drag'
    : sleeping
      ? 'sleep'
      : state.walking
        ? 'walk'
        : action === 'idle' && state.phase === 'happy'
          ? 'happy'
          : action
  const classes = [
    'pet-stage',
    live ? 'has-motion' : '',
    playing ? 'is-playing' : '',
    state.eco ? 'is-eco' : '',
    portrait ? 'has-portraits' : '',
    state.phase === 'happy' ? 'is-happy' : '',
    state.mirrored ? 'is-mirrored' : '',
    state.problem ? 'has-problem' : '',
    reaction ? 'is-petted' : '',
    held ? 'is-held' : '',
    sleeping ? 'is-sleeping' : '',
    'life-' + action,
    presetId(state.skinKey) && presetId(state.skinKey) !== 'classic' ? 'has-real-animation' : '',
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
        const files = Array.from(e.dataTransfer.files)
        if (!files.length) return
        try {
          if (window.electronAPI.fileDrop && files.some(f => f.name))
            await window.electronAPI.fileDrop(files, e.shiftKey)
          else await window.electronAPI.petDrop(new Uint8Array(await files[0].arrayBuffer()))
        } catch {
          /* A closed window needs no reply. */
        }
      }}
      onContextMenu={event => {
        event.preventDefault()
        window.electronAPI.petMenu(event.shiftKey)
      }}
    >
      <button
        data-hit
        className="whale-hit"
        aria-label="桌宠：单击摸摸，双击打开桌面助手"
        title="单击摸摸 · 双击打开助手 · 三击跳舞 · 长按拥抱 · 按住 Shift 比心、Alt 击掌、Ctrl 捉迷藏"
        onMouseEnter={() => setIgnore(false)}
        onPointerMove={leanDuringDrag}
        onPointerLeave={resetLook}
        onPointerDown={event => {
          if (event.button !== 0 || dragging.current) return
          event.preventDefault()
          if (state.clickSound !== false) preparePetSound()
          resetLook()
          press.current = { x: event.screenX, y: event.screenY, id: event.pointerId }
          event.currentTarget.style.removeProperty('--drag-lean')
          shortcut.current = event.shiftKey
            ? 'heart'
            : event.altKey
              ? 'highfive'
              : event.ctrlKey
                ? 'peek'
                : null
          if (shortcut.current) clearClicks()
          else if (clickTimer.current) clearTimeout(clickTimer.current)
          movedOnScreen.current = false
          setGrip(null)
          dragging.current = true
          suppressClick.current = false
          try {
            event.currentTarget.setPointerCapture(event.pointerId)
          } catch {
            dragging.current = false
            clearClicks()
            return
          }
          down.current = performance.now()
          const b = event.currentTarget.getBoundingClientRect()
          window.electronAPI.petDragStart(event.clientY - b.top < b.height * 0.56)
        }}
        onPointerUp={e => {
          if (e.pointerId === press.current.id && e.button === 0) void end()
        }}
        onPointerCancel={e => {
          if (e.pointerId === press.current.id) void end(true)
        }}
        onLostPointerCapture={e => {
          if (dragging.current && e.pointerId === press.current.id) void end(true)
        }}
        onClick={event => {
          if (suppressClick.current && event.detail !== 0) {
            suppressClick.current = false
            return
          }
          click()
        }}
      >
        <div
          className="pet-gaze"
          ref={face}
          style={live && state.follow !== false && !sleeping ? undefined : { transform: 'none' }}
        >
          <PetMotion
            action={motionAction}
            id={presetId(state.skinKey)}
            enabled={live}
            serial={state.life.serial}
            rate={state.habits?.frameRate}
          >
            <div className="pet-pose" key={state.skinKey}>
              {renderArt(
                held,
                action === 'idle' && blink
                  ? 'blink'
                  : action === 'idle' && looking && state.frames?.includes('look')
                    ? 'look'
                    : action,
                !held && !sleeping && live && !playing && state.follow !== false
                  ? gaze * (state.mirrored && !portrait ? -1 : 1)
                  : 0,
                live
              )}
              <Accessory id={state.habits?.outfit} />
            </div>
          </PetMotion>
        </div>
        {state.decor && (
          <span aria-hidden="true" className="pet-decor">
            {state.decor}
          </span>
        )}
        {live && state.phase === 'happy' && !sleeping && (
          <span className="pet-caught" key={state.serial} aria-hidden="true">
            ▧
          </span>
        )}
        {reaction > 0 && live && (
          <span className="pet-sparkles" key={reaction} aria-hidden="true">
            <i>✦</i>
            <i>✧</i>
            <i>{action === 'feed' ? (portrait ? '🍪' : '🐟') : '♡'}</i>
            <i>✦</i>
            <i>◦</i>
          </span>
        )}
        {sleeping && <span className="pet-sleep-mark">z Z</span>}
        {(state.unread || 0) > 0 && (
          <span className="pet-badge">{state.unread > 99 ? '99+' : state.unread}</span>
        )}
        {state.problem && <span className="pet-alert">!</span>}
      </button>
      {!held && live && (playing || ['heart', 'clap', 'found', 'caught'].includes(action)) && (
        <div className="pet-play-layer" key={state.life.serial}>
          <PlayLayer
            state={state}
            reply={kind => {
              clearClicks()
              void interact(kind, state.life.serial)
            }}
          />
        </div>
      )}
      <div className="pet-quick" aria-label="桌宠互动">
        <button
          data-hit
          aria-label={portrait ? '喂饼干' : '喂小鱼干'}
          title={portrait ? '喂饼干' : '喂小鱼干'}
          onClick={() => void interact('feed')}
        >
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
  const act = async (action: 'pat' | 'feed' | 'play' | 'sleep' | 'wake' | 'signature' | Game) => {
    setBusy(true)
    setError('')
    try {
      const result = await window.electronAPI.petInteract(action)
      if (result.life.serial === pet.life.serial) setError('稍等一下，再点一次就好。')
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
          <button className="pet-signature" disabled={busy} onClick={() => void act('signature')}>
            {signature}
          </button>
        )}
        <button disabled={busy} onClick={() => void act(pet.life.sleeping ? 'wake' : 'sleep')}>
          {pet.life.sleeping ? '叫醒' : '睡一会儿'}
        </button>
      </div>
      {pet.motion && !pet.life.sleeping && (
        <GameButtons start={a => void act(a)} disabled={busy || !!pet.life.until} />
      )}
    </div>
  )
}
