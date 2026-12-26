import { BrowserWindow, globalShortcut, ipcMain, screen } from 'electron'
import { refreshRate, route } from './pet-clock.mjs'
import { windowMotion } from './window-motion'
import { atPosition, fitBounds } from './pet-geometry.mjs'
import { buddySpot, companionRole, workResponse } from './pet-traits.mjs'
import { presetId } from './pet-presets.mjs'
import { nativeNames } from './tool-routing.mjs'
import { approved } from './tool-policy.mjs'
import type { Habits } from './companion.mjs'
import type { PetState } from './pet'

type Stage = {
  lead: () => BrowserWindow | null
  bounds: (win: BrowserWindow) => Electron.Rectangle
  state: () => PetState
  preferences: () => Electron.WebPreferences
  load: (win: BrowserWindow, view: string) => void
  blocked: () => boolean
  pause: () => void
  gesture: (action: string, message?: string) => void
  open: (id: string) => void
  snip: () => Promise<unknown>
  gallery: () => void
  menu: () => void
  notice: (s: string) => void
}
export function companions(ctx: Stage) {
  let buddy: BrowserWindow | undefined,
    ring: BrowserWindow | undefined,
    ready = false
  let side = -1,
    activity = 'idle',
    serial = 0,
    direction = 0
  let tween: (() => void) | undefined, stopAction: ReturnType<typeof setTimeout> | undefined
  let visits = 0,
    buddyWidth = 0
  let lastSocial = Date.now(),
    lastGreeting = 0
  const keys = { searchKey: 'CommandOrControl+Alt+K', wheelKey: 'CommandOrControl+Alt+W' }
  const registered = new Set<string>()
  function scene() {
    return { buddyAction: activity, buddySerial: serial, buddyWalking: direction }
  }
  function send() {
    if (buddy && !buddy.isDestroyed()) buddy.webContents.send('pet-state', ctx.state())
  }
  function animate(clip: string) {
    activity = clip
    serial++
    send()
    clearTimeout(stopAction)
    stopAction = setTimeout(() => {
      activity = 'idle'
      send()
    }, 2190)
  }
  function role(state: PetState) {
    return companionRole(presetId(state.skinKey), state.habits.buddy)
  }
  function cancel() {
    tween?.()
    tween = undefined
    direction = 0
  }
  function move(force = false) {
    const pet = ctx.lead()
    if (!buddy || !ready || !pet || pet.isDestroyed() || buddy.isDestroyed()) return
    const state = ctx.state()
    if (!pet.isVisible() || ctx.blocked() || !role(state)) {
      cancel()
      buddy.hide()
      return
    }
    const bounds = ctx.bounds(pet),
      monitor = screen.getDisplayMatching(bounds),
      area = monitor.workArea
    const to = buddySpot(bounds, area, side)
    const start = buddy.getBounds()
    if (!buddy.isVisible() || force || !state.motion || state.eco || buddyWidth !== to.width) {
      cancel()
      buddyWidth = to.width
      buddy.setBounds(to)
      if (!buddy.isVisible()) buddy.showInactive()
      send()
      return
    }
    const distance = Math.hypot(to.x - start.x, to.y - start.y)
    if (distance < 4 || tween) return
    const duration = Math.min(1400, Math.max(380, distance * 4))
    direction = to.x > start.x ? 1 : -1
    send()
    const moveFrame = route(
      start,
      to,
      duration,
      Math.min(24, distance * 0.15, start.y - area.y, to.y - area.y)
    )
    tween = windowMotion(buddy, refreshRate(state.habits.frameRate, monitor.displayFrequency), elapsed => {
      if (
        !buddy ||
        buddy.isDestroyed() ||
        !buddy.isVisible() ||
        pet.isDestroyed() ||
        ctx.blocked() ||
        !pet.isVisible()
      ) {
        cancel()
        return
      }
      if (moveFrame(elapsed, (x, y) => buddy?.setBounds(atPosition({ x, y }, to)))) {
        cancel()
        animate('greet')
      }
    })
  }
  function sync() {
    const state = ctx.state(),
      pet = ctx.lead()
    if (!role(state)) {
      cancel()
      clearTimeout(stopAction)
      buddy?.destroy()
      buddy = undefined
      ready = false
      activity = 'idle'
      return
    }
    if (!pet || pet.isDestroyed() || (!pet.isVisible() && !buddy)) return
    if (!buddy) {
      const b = ctx.bounds(pet)
      buddy = new BrowserWindow({
        ...buddySpot(b, screen.getDisplayMatching(b).workArea, side),
        show: false,
        transparent: true,
        frame: false,
        hasShadow: false,
        alwaysOnTop: true,
        resizable: false,
        skipTaskbar: true,
        focusable: false,
        webPreferences: ctx.preferences(),
      })
      const created = buddy
      created.once('ready-to-show', () => {
        if (buddy !== created || created.isDestroyed()) return
        ready = true
        move(true)
        animate('greet')
      })
      created.on('closed', () => {
        if (created === buddy) {
          ready = false
          buddy = undefined
          cancel()
        }
      })
      ctx.load(created, 'pet-buddy')
    } else {
      send()
      move()
    }
  }
  function respond(action: string) {
    if (!ready || !buddy?.isVisible() || ctx.blocked()) return
    const state = ctx.state()
    if (state.eco || !state.motion || state.life.sleeping) return
    const matches: Record<string, string> = {
      heart: 'heart',
      clap: 'clap',
      found: 'found',
      caught: 'caught',
      dance: 'dance',
      skip: 'skip',
      hug: 'heart',
    }
    if (Object.prototype.hasOwnProperty.call(matches, action)) {
      lastSocial = Date.now()
      animate(matches[action])
    }
  }
  function work(event: string, message?: string) {
    const pet = ctx.lead()
    if (!pet || pet.isDestroyed() || !pet.isVisible() || ctx.blocked()) return
    const state = ctx.state()
    if (state.life.sleeping || state.life.until || state.paused) return
    const response = workResponse(presetId(state.skinKey) || '', event)
    if (!response) return
    const other = role(state)
    if (other && state.motion) animate(workResponse(other, event)?.action || 'greet')
    ctx.gesture(response.action, message || response.message)
  }
  function social(force = false) {
    if (!ready || !buddy?.isVisible() || ctx.blocked()) return
    const now = Date.now(),
      state = ctx.state()
    if (
      !state.motion ||
      state.life.sleeping ||
      state.life.until ||
      (!force && (!state.autonomy || state.eco || now - lastSocial < 71000))
    )
      return
    if (now - lastGreeting < 1700) return
    lastSocial = lastGreeting = now
    if (!force && Math.random() < 0.54) {
      side *= -1
      move()
      ctx.gesture('play')
      if (!tween) animate('play')
    } else {
      const action = force ? ['greet', 'heart', 'dance', 'skip'][visits++ % 4] : 'greet'
      animate(action)
      ctx.gesture(
        action,
        force
          ? {
              greet: '我们两个都在呢。',
              heart: '送你双份的心！',
              dance: '我们一起跳一段。',
              skip: '准备好，齐步走！',
            }[action as 'greet' | 'heart' | 'dance' | 'skip']
          : undefined
      )
    }
  }
  function wheel() {
    const pet = ctx.lead()
    if (!pet || pet.isDestroyed() || !pet.isVisible() || ctx.blocked()) return
    if (ring?.isVisible()) {
      ring.hide()
      return
    }
    ctx.pause()
    const b = ctx.bounds(pet),
      area = screen.getDisplayMatching(b).workArea
    const size = { width: 372, height: 372 }
    const place = fitBounds(
      { x: b.x + (b.width - size.width) / 2, y: b.y + (b.height - size.height) / 2 },
      size,
      area
    )
    if (!ring) {
      const w = (ring = new BrowserWindow({
        ...place,
        show: false,
        transparent: true,
        frame: false,
        hasShadow: false,
        alwaysOnTop: true,
        skipTaskbar: true,
        focusable: true,
        resizable: false,
        webPreferences: ctx.preferences(),
      }))
      w.on('blur', () => {
        if (!w.isDestroyed()) w.hide()
      })
      w.on('closed', () => {
        if (ring === w) ring = undefined
      })
      w.once('ready-to-show', () => {
        if (ring === w && !w.isDestroyed() && pet.isVisible()) {
          w.show()
          w.focus()
        }
      })
      ctx.load(w, 'pet-wheel')
    } else {
      ring.setBounds(place)
      ring.webContents.send('pet-state', ctx.state())
      ring.show()
      ring.focus()
    }
  }
  function keysFor(settings: Habits, strict = false) {
    const added: string[] = []
    for (const key of ['searchKey', 'wheelKey'] as const) {
      const binding = keys[key]
      if (!settings[key] || registered.has(binding)) continue
      let success = false
      try {
        success =
          !globalShortcut.isRegistered(binding) &&
          globalShortcut.register(binding, key === 'wheelKey' ? wheel : () => ctx.open('omni-search'))
      } catch {
        /* Report conflicts without touching keys registered by other features. */
      }
      if (!success) {
        const msg = '快捷键 ' + binding.replace('CommandOrControl', 'Ctrl') + ' 已被占用。'
        if (strict) {
          for (const item of added) {
            globalShortcut.unregister(item)
            registered.delete(item)
          }
          throw Error(msg)
        }
        settings[key] = false
        ctx.notice(msg)
      } else {
        added.push(binding)
        registered.add(binding)
      }
    }
    for (const key of ['searchKey', 'wheelKey'] as const) {
      const binding = keys[key]
      if (!settings[key] && registered.has(binding)) {
        globalShortcut.unregister(binding)
        registered.delete(binding)
      }
    }
  }
  function register() {
    ipcMain.on('pet-buddy-greet', event => {
      if (event.sender === buddy?.webContents) social(true)
    })
    ipcMain.on('pet-wheel', (event, action: string) => {
      if (event.sender !== ring?.webContents || event.senderFrame !== event.sender.mainFrame) return
      ring.hide()
      if (action === 'exit') return
      if (action === 'menu') return ctx.menu()
      if (action === 'gallery') return ctx.gallery()
      if (action === 'snip') return void ctx.snip().catch(() => ctx.notice('无法打开系统截图。'))
      if (
        ['launcher', 'clipboard', 'file-search', 'notes'].includes(action) ||
        Object.prototype.hasOwnProperty.call(nativeNames, action) ||
        approved(action)
      )
        ctx.open(action)
    })
  }
  function hide() {
    cancel()
    buddy?.hide()
    ring?.hide()
  }
  return {
    sync,
    scene,
    move,
    wheel,
    social,
    respond,
    work,
    hide,
    keysFor,
    register,
    buddySender: (s: Electron.WebContents) => s === buddy?.webContents,
    busy: () => ring?.isVisible() || false,
    dispose() {
      cancel()
      clearTimeout(stopAction)
      for (const key of registered) globalShortcut.unregister(key)
      registered.clear()
      ring?.destroy()
      buddy?.destroy()
      buddy = ring = undefined
    },
  }
}
