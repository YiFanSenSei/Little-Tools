import { useEffect, useRef, useState } from 'react'
import { canvasFrom, fromBlob, pngBytes } from './ImageDesk'
import { reason } from './Workflow'
import { maxPixels } from '../../electron/scroll-match.mjs'
const api = window.electronAPI
export function LongShot() {
  const [auto, mode] = useState(true),
    [busy, lock] = useState(false),
    [message, say] = useState('')
  const [image, show] = useState<HTMLCanvasElement>(),
    [full, zoom] = useState(false),
    [saved, id] = useState('')
  const holder = useRef<HTMLDivElement>(null)
  useEffect(() => {
    holder.current?.replaceChildren(...(image ? [image] : []))
  }, [image])
  async function run(fn: () => Promise<void>) {
    lock(true)
    try {
      await fn()
    } catch (e) {
      say(reason(e))
    } finally {
      lock(false)
    }
  }
  function start() {
    if (image && !saved && !confirm('开始新的截图？新图会替换当前临时预览。')) return
    void run(async () => {
      const data = await api.region('long', auto)
      if (!data?.image) {
        say('已取消。')
        return
      }
      const canvas = await canvasFrom(fromBlob(data.image), maxPixels)
      show(canvas)
      zoom(false)
      id('')
      say(data.message || '已完成，请检查接缝。')
    })
  }
  return (
    <>
      <section className="station10">
        <div className="bar10">
          <button aria-pressed={auto} disabled={busy} onClick={() => mode(true)}>
            自动滚动
          </button>
          <button aria-pressed={!auto} disabled={busy} onClick={() => mode(false)}>
            手动滚动
          </button>
          <button className="go" disabled={busy} onClick={start}>
            框选滚动区域
          </button>
        </div>
        <p>
          先把要截的窗口放在助手后面。框选同一窗口的内容区，避开边栏和播放器。把光标留在框内，按 Enter
          开始，按 Esc 完成。
        </p>
        <p>
          {auto
            ? '每次向下滚动一格，鼠标移出、切换窗口或画面不再变化时停止。'
            : '倒计时结束后，在框内缓慢向下滚动，每次保留一半以上重叠。'}{' '}
          最多 36 帧或 75 秒，长边不超过 30000 像素。
        </p>
      </section>
      {message && (
        <div role="status" className="note10">
          {message}
        </div>
      )}
      {image && (
        <div className="bar10">
          <strong>
            {image.width} × {image.height}
          </strong>
          <button disabled={busy} onClick={() => zoom(!full)}>
            {full ? '适合宽度' : '原始尺寸'}
          </button>
          <button
            disabled={busy}
            className="go"
            onClick={() =>
              void run(async () => {
                if (saved) return api.searchCapture(saved)
                const key = await api.capturesDerived(image.toDataURL('image/png'), true)
                id(key)
                say('已存入截图库。')
              })
            }
          >
            {saved ? '查看截图' : '存入截图库'}
          </button>
          <button
            disabled={busy}
            onClick={() =>
              void run(async () => {
                if (await api.workSave('png', await pngBytes(image))) say('已另存 PNG。')
              })
            }
          >
            另存 PNG
          </button>
          <button
            onClick={() => {
              show(undefined)
              id('')
              say('')
            }}
          >
            清除预览
          </button>
        </div>
      )}
      <div ref={holder} className={full ? 'long10' : 'long10 fit'} hidden={!image} />
    </>
  )
}
