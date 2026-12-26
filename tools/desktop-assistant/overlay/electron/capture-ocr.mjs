import { fork } from 'node:child_process'
import { recognizeWindows } from './ocr-windows.mjs'

// One process, one image at a time. There is no text cache. Keep the models
// warm briefly for the next screenshot, then release all native memory.
let entry,
  child,
  idle,
  active,
  epoch = 0
const pending = []
export function configureOcr(file) {
  if (entry !== file) stopOcr()
  entry = file
}
function dispose() {
  clearTimeout(idle)
  const old = child
  child = undefined
  old?.kill()
}
const cancelled = () => new Error('已取消识别。')
const failure = (code) => Object.assign(new Error(code), { code })
function invoke(job, signal) {
  return new Promise((resolve, reject) => {
    clearTimeout(idle)
    const env = { ELECTRON_RUN_AS_NODE: '1', ORT_DISABLE_TELEMETRY: '1' }
    for (const [k, v] of Object.entries(process.env)) {
      if (
        /^(systemroot|windir|path|temp|tmp|homedrive|homepath|userprofile|localappdata|appdata|processor_architecture|os)$/i.test(
          k
        )
      )
        env[k] = v
    }
    const p = (child ??= fork(entry, [], {
      env,
      execArgv: [],
      windowsHide: true,
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    }))
    let finished = false
    const timer = setTimeout(() => end('TIMEOUT'), job.mode === 'fine' ? 180000 : 120000)
    const abort = () => end('ABORT')
    const error = () => end('ENGINE')
    const message = (reply) => {
      if (reply?.error) return end(reply.error)
      const data = reply?.result
      if (typeof data?.text !== 'string' || !Array.isArray(data.boxes)) return end('ENGINE')
      end(null, data)
    }
    function end(code, result) {
      if (finished) return
      finished = true
      clearTimeout(timer)
      signal.removeEventListener('abort', abort)
      p.off('error', error)
      p.off('exit', error)
      p.off('message', message)
      if (code && child === p) dispose()
      if (!code && child === p) {
        idle = setTimeout(dispose, 45000)
        idle.unref()
      }
      if (code) reject(failure(code))
      else resolve(result)
    }
    signal.addEventListener('abort', abort, { once: true })
    p.once('message', message)
    p.once('error', error)
    p.once('exit', error)
    if (!p.listenerCount('close')) {
      p.once('close', () => {
        if (child === p) child = undefined
      })
    }
    try {
      p.send(job, (err) => {
        if (err) error()
      })
    } catch {
      error()
    }
  })
}
async function work(job, signal) {
  if (job.mode !== 'windows') {
    try {
      return await invoke(job, signal)
    } catch (e) {
      if (signal.aborted) throw cancelled()
      if (e.code === 'SIZE' || e.code === 'LIMIT') throw Error('图片过大或文字过多，请分段裁剪后识别。')
      if (e.code === 'TIMEOUT') throw Error('识别用时过长，请裁剪后重试，或切换到系统识别。')
      if (e.code === 'REGION') throw Error('选区超出原图，请重新框选。')
      if (e.code === 'FORMAT') throw Error('请先将图片转换为普通 PNG。')
      try {
        const result = await recognizeWindows(job.file, job.language, signal, job.region)
        return { ...result, fallback: true }
      } catch {
        throw Error('离线识别组件和 Windows 识别都未能读取图片。请检查原图或修复桌面助手安装。')
      }
    }
  }
  return recognizeWindows(job.file, job.language, signal, job.region)
}
async function drain() {
  if (active || !pending.length) return
  const request = (active = pending.shift())
  const { job, controller, resolve, reject, detach } = request
  const start = performance.now(),
    version = epoch
  try {
    const result = await work(job, controller.signal)
    if (version !== epoch || controller.signal.aborted) throw cancelled()
    // Map both engines back to original pixels for the preview and highlights.
    if (job.region) {
      const { x, y } = job.region
      result.boxes = result.boxes.map((b) => ({ ...b, x: b.x + x, y: b.y + y }))
    }
    resolve({ ...result, elapsedMs: Math.round(performance.now() - start), mode: job.mode })
  } catch (e) {
    reject(controller.signal.aborted ? cancelled() : e)
  } finally {
    detach()
    active = undefined
    void drain()
  }
}
export function recognize(file, language = '', mode = 'auto', signal, region) {
  if (!entry) return Promise.reject(Error('本机识别尚未就绪。'))
  if (signal?.aborted) return Promise.reject(cancelled())
  if (pending.length >= 4) return Promise.reject(Error('识别队列已满，请稍后重试。'))
  const job = {
    file,
    language: ['en-US', 'zh-Hans-CN'].includes(language) ? language : '',
    mode: ['fine', 'windows'].includes(mode) ? mode : 'auto',
  }
  if (region !== undefined) {
    const { x, y, width, height } = region || {}
    if (
      ![x, y, width, height].every(Number.isInteger) ||
      x < 0 ||
      y < 0 ||
      width < 4 ||
      height < 4 ||
      x + width > 30000 ||
      y + height > 30000 ||
      width * height > 32000000
    )
      return Promise.reject(Error('选区无效，请重新框选。'))
    job.region = { x, y, width, height }
  }
  return new Promise((resolve, reject) => {
    const controller = new AbortController()
    const detach = () => signal?.removeEventListener('abort', abort)
    const request = { job, controller, resolve, reject, detach }
    function abort() {
      controller.abort()
      const at = pending.indexOf(request)
      if (at >= 0) {
        pending.splice(at, 1)
        reject(cancelled())
      }
    }
    signal?.addEventListener('abort', abort, { once: true })
    pending.push(request)
    void drain()
  })
}
export function stopOcr() {
  epoch++
  for (const req of pending.splice(0)) {
    req.detach()
    req.reject(cancelled())
  }
  active?.controller.abort()
  dispose()
}
