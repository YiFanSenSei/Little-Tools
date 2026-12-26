import type { BrowserWindow } from 'electron'
import { frameLoop } from './pet-clock.mjs'

let serial = 0
// Windows may round a main-process 8 ms timeout up to 15.6 ms. Use the
// window's compositor for pacing. No global timer-resolution change, screen
// reads or per-frame position IPC. All coordinates remain in the main process.
export function windowMotion(win: BrowserWindow, hz: number, step: (elapsed: number) => void) {
  const contents = win.webContents
  const bus = contents.ipc
  const key = ++serial
  const start = performance.now()
  let stopped = false,
    last = start,
    lastSignal = start
  const grace = Math.max(42, 2200 / hz)
  let fallback: (() => void) | undefined
  let watch: ReturnType<typeof setTimeout>
  const draw = (now: number) => {
    if (stopped || now - last < 400 / hz) return
    last = now
    step(now - start)
  }
  const signal = (e: Electron.IpcMainEvent, id: number) => {
    if (id !== key || stopped || contents.isDestroyed() || e.senderFrame !== contents.mainFrame) return
    lastSignal = performance.now()
    fallback?.()
    fallback = undefined
    draw(lastSignal)
  }
  const check = () => {
    if (stopped) return
    if (contents.isDestroyed()) {
      stop()
      return
    }
    const remaining = grace - (performance.now() - lastSignal)
    if (remaining > 1) {
      watch = setTimeout(check, remaining)
      return
    }
    if (!fallback) {
      fallback = frameLoop(hz, () => draw(performance.now()))
      draw(performance.now())
    }
    if (!stopped) watch = setTimeout(check, grace)
  }
  function stop() {
    if (stopped) return
    stopped = true
    clearTimeout(watch)
    fallback?.()
    bus.removeListener('pet-motion-tick', signal)
    contents.removeListener('destroyed', stop)
    if (!contents.isDestroyed()) contents.send('pet-motion-clock', key, 0)
  }
  bus.on('pet-motion-tick', signal)
  contents.once('destroyed', stop)
  watch = setTimeout(check, grace)
  contents.send('pet-motion-clock', key, hz)
  return stop
}
