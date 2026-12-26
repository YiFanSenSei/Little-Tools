import { useCallback, useEffect, useRef, useState } from 'react'
import { Portrait } from './Portrait'
import { sheets, gestureNames } from './portrait-motion.mjs'
import {
  animationFor,
  PET_PRESETS as ALL_PRESETS,
  presetId as identify,
} from '../../electron/pet-presets.mjs'
import classic from '../assets/whale-girl.png'
const files = import.meta.glob('../assets/pets/**/*.{webm,gif,png}', {
  eager: true,
  query: '?url',
  import: 'default',
}) as Record<string, string>
const asset = (folder: string, name: string) => files['../assets/pets/' + folder + '/' + name]
// Only advertise roles with a complete set of local animation sheets.
export const PET_PRESETS = ALL_PRESETS.filter(
  p => p.kind !== 'portrait' || sheets.every(name => asset(p.folder, name + '.png'))
)
export function presetId(key?: string | null) {
  const id = identify(key)
  return id && !PET_PRESETS.some(p => p.id === id) ? 'shenshen' : id
}
export function isPortrait(key?: string | null) {
  const id = presetId(key)
  return PET_PRESETS.some(p => p.id === id && p.kind === 'portrait')
}

export interface ArtView {
  clothes?: string
  expression?: string
  pose?: string
  eco?: boolean
  walking?: number
  gaze?: number
  held?: boolean
  action?: string
  serial?: number
  phase?: string
  sleeping?: boolean
  motion?: boolean
}
export function PetArtwork({
  skinKey,
  customSrc,
  view = {},
  preview = false,
}: {
  skinKey?: string
  customSrc?: string
  view?: ArtView
  preview?: boolean
}) {
  const id = presetId(skinKey),
    preset = PET_PRESETS.find(p => p.id === id),
    video = useRef<HTMLVideoElement | null>(null)
  // Retain one small, exact copy of the last visible WebM frame while
  // Chromium prepares the next decoder. No video polling during playback.
  const bridge = useRef<HTMLCanvasElement | null>(null)
  const bind = useCallback((element: HTMLVideoElement | null) => {
    const old = video.current,
      buffer = bridge.current
    if (
      !element &&
      old &&
      old.readyState >= 2 &&
      buffer &&
      old.videoWidth &&
      buffer.style.display === 'none'
    ) {
      try {
        buffer.width = Math.min(640, old.videoWidth)
        buffer.height = Math.round((buffer.width * old.videoHeight) / old.videoWidth)
        const ctx = buffer.getContext('2d')
        if (ctx) {
          ctx.drawImage(old, 0, 0, buffer.width, buffer.height)
          buffer.style.display = 'block'
        }
      } catch {
        /* Retain the poster if there is no decoded frame. */
      }
    }
    // The poster or first frame must not show through transparent parts
    // of the old pose while it is the one being presented.
    if (element && buffer?.style.display === 'block') element.style.opacity = '0'
    video.current = element
  }, [])
  const showReady = (element: HTMLVideoElement) => {
    const swap = () => {
      if (video.current !== element) return
      element.style.removeProperty('opacity')
      if (bridge.current) bridge.current.style.display = 'none'
    }
    if (element.paused || !element.requestVideoFrameCallback) swap()
    else element.requestVideoFrameCallback(swap)
  }
  const [done, setDone] = useState(''),
    [failed, setFailed] = useState('')
  const clip = animationFor(id || 'classic', view),
    token = [id, clip, view.serial || 0].join(':'),
    ended = done === token
  const name = ended ? 'idle' : clip,
    loop = ['idle', 'drag'].includes(name) || view.sleeping === true
  const source =
    preset?.kind === 'video'
      ? asset(preset.folder, name + '.webm')
      : preset?.kind === 'gif'
        ? asset(preset.folder, preview || view.motion === false ? 'idle.png' : name + '.gif')
        : id === 'classic'
          ? classic
          : customSrc || classic
  useEffect(() => {
    const element = video.current
    if (!element) return
    const sync = () => {
      if (document.visibilityState === 'hidden') element.pause()
      else void element.play().catch(() => {})
    }
    sync()
    document.addEventListener('visibilitychange', sync)
    return () => document.removeEventListener('visibilitychange', sync)
  }, [source, view.motion, token])
  useEffect(() => {
    const element = video.current
    if (!element || id !== 'shenshen' || name !== 'idle' || !view.gaze || !view.motion || preview) return
    // The existing ten-second idle clip turns left and right. Seek only on
    // direction changes, then allow the natural blink and movement to play.
    const [start, end] = view.gaze < 0 ? [2.82, 5.02] : [5.32, 7.68]
    const follow = () => {
      if (document.hidden || element.seeking || !(element.duration > 9.8 && element.duration < 10.3)) return
      if (element.currentTime < start - 0.1 || element.currentTime > end) element.currentTime = start
    }
    const timer = setTimeout(follow, 110)
    element.addEventListener('timeupdate', follow)
    return () => {
      clearTimeout(timer)
      element.removeEventListener('timeupdate', follow)
    }
  }, [id, name, view.gaze, view.motion, preview, token])
  if (preset?.kind === 'portrait')
    return (
      <Portrait
        key={preset.id}
        id={preset.id}
        name={preset.name}
        preview={preview}
        view={view}
        asset={asset}
      />
    )
  if (preset?.kind === 'video')
    return (
      <div className="pet-real-art" data-preset={id} data-clip={name}>
        {preview || view.motion === false || failed === token ? (
          <img
            className="pet-video-poster"
            src={asset(preset.folder, 'poster.png') || classic}
            alt={preset.name}
          />
        ) : (
          <video
            ref={bind}
            key={loop ? source : source + token}
            onLoadedData={e => showReady(e.currentTarget)}
            className="pet-webm"
            src={source}
            poster={asset(preset.folder, 'poster.png')}
            muted
            playsInline
            autoPlay
            loop={loop}
            preload="auto"
            onEnded={() => setDone(token)}
            onError={event => {
              if (event.currentTarget !== video.current) return
              if (bridge.current) bridge.current.style.display = 'none'
              setFailed(token)
            }}
          />
        )}
        {!preview && view.motion !== false && (
          <canvas ref={bridge} aria-hidden="true" className="pet-webm" style={{ display: 'none' }} />
        )}
        {failed === token && !preview && <span className="pet-art-error">动画加载失败</span>}
      </div>
    )
  if (preset?.kind === 'gif')
    return (
      <div className="pet-real-art pixel-pet" data-preset={id} data-clip={name}>
        <img key={source + token} src={source} alt={preset.name} draggable={false} />
      </div>
    )
  return (
    <div
      className={'character-art ' + (view.sleeping ? 'sleeping' : '')}
      data-facing={view.walking && !id ? (view.walking > 0 ? 'right' : 'left') : undefined}
    >
      <div className="character-motion">
        <img
          src={source}
          alt=""
          draggable={false}
          onError={event => {
            if (event.currentTarget.src !== new URL(classic, location.href).href)
              event.currentTarget.src = classic
          }}
        />
      </div>
    </div>
  )
}

const displayOrder = ['gpt', 'claude', 'gemini', 'shenshen', 'classic', 'fox', 'duck', 'crab']
const visibleRoles = PET_PRESETS.some(p => p.kind === 'portrait')
  ? [...PET_PRESETS].sort((a, b) => displayOrder.indexOf(a.id) - displayOrder.indexOf(b.id))
  : PET_PRESETS

export function PetGallery({
  selected,
  busy,
  onSelect,
}: {
  selected?: string
  busy: boolean
  onSelect: (id: string) => void
}) {
  return (
    <div className="pet-gallery" aria-label="基础形象">
      {visibleRoles.map(p => {
        const active = presetId(selected) === p.id
        const role = p.kind === 'portrait'
        const wide = p.kind === 'video' || p.kind === 'image'
        return (
          <button
            key={p.id}
            data-id={p.id}
            data-format={wide ? 'wide' : p.kind}
            aria-pressed={active}
            title={p.name + ' · ' + p.description}
            disabled={busy}
            onClick={() => onSelect(p.id)}
            className={active ? 'selected' : ''}
          >
            <span className="pet-gallery-art">
              <PetArtwork skinKey={'builtin:' + p.id} preview />
            </span>
            <strong>{p.name}</strong>
            <small>{role ? gestureNames[p.id] + ' · 120 幅' : p.description}</small>
          </button>
        )
      })}
    </div>
  )
}
