import { useEffect, useRef, useState } from 'react'
import type { PetState } from '../types'
import { ballAt, presentationClock, serveBall } from './pet-timing.mjs'
import { playPetSound, preparePetSound } from '../lib/pet-sound'
import { peekWindows } from '../../electron/pet-life.mjs'
import { useReducedMotion } from './PetMotion'
import './PetPlay.css'

const games = [
  ['highfive', '击掌', '点手心的光圈 · Alt + 单击'],
  ['heart', '比心', '收到一颗心 · Shift + 单击'],
  ['peek', '捉迷藏', '等星星亮起时点击 · Ctrl + 单击'],
  ['toss', '接球', '连续点中小球 5 次'],
  ['skip', '小跑', '原地小跑一圈'],
] as const
export type Game = (typeof games)[number][0]
export type Reply = 'clap' | 'found' | 'caught' | 'miss'
const icons: Record<Game, string> = {
  highfive:
    'M8 12V4a1.4 1.4 0 0 1 2.8 0v6-7a1.4 1.4 0 0 1 2.8 0v7-5.8a1.4 1.4 0 0 1 2.8 0V11 7a1.4 1.4 0 0 1 2.8 0v7a7.3 7.3 0 0 1-13 4.4l-3.4-5.2c-1.2-2 1-3.6 2.6-2L8 14z',
  heart: 'M12 21 3.7 12.5A5.6 5.6 0 1 1 12 5a5.6 5.6 0 1 1 8.3 7.5Z',
  peek: 'M2 13c4-9 16-9 20 0-4 8-16 8-20 0ZM15 12.8a3 3 0 1 1-6 0 3 3 0 1 1 6 0ZM5 6 3.5 4M12 4V2M19 6l1.5-2',
  toss: 'M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 0 1 19 0ZM4 7c7 6 9 5 16 0M4 17c7-6 9-5 16 0M12 2.5v19',
  skip: 'M11 5 16 9l5 1M5 9l5-2-2 6 6 2 2 6M10 14l-4 5H2M17 3.5a1.7 1.7 0 1 1-3.4 0 1.7 1.7 0 1 1 3.4 0ZM1 12h3',
}
export function GameButtons({ start, disabled }: { start: (game: Game) => void; disabled: boolean }) {
  const reduced = useReducedMotion()
  if (reduced) return null
  return (
    <div className="pet-games" role="group" aria-label="桌宠小游戏">
      {games.map(([action, label, tip]) => (
        <button
          type="button"
          data-game={action}
          key={action}
          disabled={disabled}
          title={tip}
          onClick={() => start(action)}
        >
          <svg aria-hidden="true" viewBox="0 0 24 24">
            <path d={icons[action]} />
          </svg>
          {label}
        </button>
      ))}
    </div>
  )
}

// User drawings have different hand positions. Values are proportional to
// the rendered art rectangle and follow window resizing without a layout read.
const palm: Record<string, number[]> = { gpt: [36, 43], claude: [35.5, 40], gemini: [35, 42] }
export function PlayLayer({ state, reply }: { state: PetState; reply: (action: Reply) => void }) {
  const reduced = useReducedMotion()
  const action = state.life.action
  const id = state.skinKey.replace('builtin:', '')
  const round = !!state.life.until
  if (!state.motion || reduced || state.eco || state.life.sleeping) return null
  if (action === 'heart' || action === 'caught' || action === 'clap' || action === 'found') {
    return (
      <span className={'pet-prize prize-' + action} aria-hidden="true">
        {[0, 1, 2, 3, 4, 5, 6].map(n => (
          <i key={n}>{action === 'heart' ? '♥' : n % 2 ? '✧' : '✦'}</i>
        ))}
      </span>
    )
  }
  if (!round) return null
  if (action === 'toss') return <Ball state={state} reply={reply} />
  const found = action === 'peek'
  const hand = palm[id]
  const [x, y] = found
    ? [id === 'gemini' ? 39 : 61, 36]
    : hand
      ? id === 'gemini' && state.clothes === 'snow'
        ? [32, 42]
        : hand
      : [state.mirrored ? 65 : 35, 44]
  return <Cue state={state} found={found} x={x} y={y} reply={reply} />
}
function Cue({
  state,
  found,
  x,
  y,
  reply,
}: {
  state: PetState
  found: boolean
  x: number
  y: number
  reply: (a: Reply) => void
}) {
  const started = state.life.lastAction!
  const [show, set] = useState(false)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    function sync() {
      const elapsed = Date.now() - started
      const changes = found ? peekWindows.flat() : [220]
      const next = changes.findIndex(t => t > elapsed)
      set((next === -1 ? !found : next % 2 === 1) && Date.now() < state.life.until!)
      if (next !== -1) timer = setTimeout(sync, changes[next] - elapsed)
    }
    sync()
    return () => clearTimeout(timer)
  }, [found, started, state.life.until])
  return show ? (
    <button
      data-hit
      type="button"
      className={found ? 'pet-cue pet-star' : 'pet-cue'}
      style={{ left: x + '%', top: y + '%' }}
      aria-label={found ? '找到你啦' : '回应击掌'}
      onPointerDown={() => {
        if (state.clickSound) preparePetSound()
      }}
      onClick={() => reply(found ? 'found' : 'clap')}
    >
      {found ? <span aria-hidden="true">✦</span> : null}
    </button>
  ) : null
}
function Ball({ state, reply }: { state: PetState; reply: (a: Reply) => void }) {
  const el = useRef<HTMLButtonElement>(null)
  const [count, score] = useState(0)
  const flight = useRef(serveBall(performance.now()))
  const pending = useRef(false)
  const finish = useRef(reply)
  finish.current = reply
  const rate = state.habits?.frameRate
  useEffect(() => {
    const b = el.current!
    let raf = 0
    const paint = presentationClock(rate)
    function draw(now: number) {
      if (pending.current) return
      const pos = ballAt(flight.current, now)
      if (pos.ended || document.hidden) {
        pending.current = true
        finish.current('miss')
        return
      }
      if (paint(now)) {
        b.style.transform = `translate3d(${(pos.x - 50) * 0.01 * size}px,${(pos.y - 50) * 0.01 * size}px,0) translate(-50%,-50%) rotate(${pos.rotation}deg)`
      }
      raf = requestAnimationFrame(draw)
    }
    let size = b.parentElement!.clientWidth
    const resize = new ResizeObserver(([e]) => {
      size = e.contentRect.width
    })
    resize.observe(b.parentElement!)
    raf = requestAnimationFrame(draw)
    return () => {
      resize.disconnect()
      cancelAnimationFrame(raf)
    }
  }, [rate])
  const hit = () => {
    const now = performance.now(),
      ball = flight.current
    if (pending.current || now - ball.t < 150) return
    const point = ballAt(ball, now)
    if (point.ended) return
    const hits = ball.hits + 1
    score(hits)
    if (hits === 5) {
      pending.current = true
      finish.current('caught')
    } else {
      if (state.clickSound) playPetSound()
      flight.current = serveBall(now, point.x, point.y, hits)
    }
  }
  return (
    <>
      <button
        type="button"
        ref={el}
        className="pet-ball"
        data-hit
        aria-label="接住球"
        onPointerDown={e => {
          if (e.button === 0) {
            e.preventDefault()
            if (state.clickSound) preparePetSound()
            hit()
          }
        }}
        onClick={e => {
          if (e.detail === 0) hit()
        }}
      >
        <span />
      </button>
      <output className="pet-score" aria-label="接球进度">
        {count} / 5
      </output>
    </>
  )
}
