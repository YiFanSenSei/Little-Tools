import { useEffect, useRef, useState } from 'react'
import { mediaKind } from '../../electron/tool-routing.mjs'
import { inputLimit, exportTypes } from '../../electron/media-rules.mjs'
import { reason } from './Workflow'
import { size } from './Workbench'
const api = window.electronAPI

export function MediaLab({ token }: { token?: string }) {
  const picker = useRef<HTMLInputElement>(null)
  const [origin, setOrigin] = useState('')
  const [source, set] = useState<File>(),
    [format, choose] = useState(''),
    [quality, tune] = useState('normal')
  const [progress, mark] = useState<number>(),
    [msg, say] = useState(''),
    [result, done] = useState<Uint8Array>()
  const engine = useRef<Worker>(),
    used = useRef(false)
  const kind = source ? mediaKind(source.name) : '',
    busy = progress !== undefined
  function select(file: File, label = file.name) {
    const input = mediaKind(file.name)
    if (!input || !file.size || file.size > inputLimit)
      return say('请放入一份 180 MB 以内的有效图片、音频或视频。')
    set(file)
    setOrigin(label)
    const options = exportTypes[input]
    choose(options.find(ext => !file.name.toLowerCase().endsWith('.' + ext)) || options[0])
    done(undefined)
    say('')
  }
  useEffect(() => {
    if (token && !used.current) {
      used.current = true
      void api
        .imageInbox('media-lab', token)
        .then(d => select(new File([new Uint8Array(d.bytes)], d.name, { type: d.type }), d.label))
        .catch(e => say(reason(e)))
    }
    return () => {
      engine.current?.terminate()
      engine.current = undefined
    }
  }, [token])
  function stop(message = '已取消') {
    engine.current?.terminate()
    engine.current = undefined
    mark(undefined)
    say(message)
  }
  async function convert() {
    if (busy || !source) return
    done(undefined)
    mark(0)
    say('正在加载本地编码器…')
    try {
      const worker = new Worker(new URL('./media-worker.ts', import.meta.url), { type: 'module' })
      engine.current = worker
      worker.onmessage = e => {
        if (worker !== engine.current) return
        if (e.data.error) stop(e.data.error)
        else if (e.data.bytes) {
          done(e.data.bytes)
          stop('转换完成，请保存新副本。')
        } else {
          say('正在本机转换…')
          mark(e.data.progress)
        }
      }
      worker.onerror = () => {
        if (engine.current === worker) stop('转码组件未启动，检查安装或在工具箱单独修复。')
      }
      const bytes = await source.arrayBuffer()
      if (worker === engine.current)
        worker.postMessage({ name: source.name, format, bytes: new Uint8Array(bytes), quality }, [bytes])
    } catch {
      stop('读取失败，请重新选择文件。')
    }
  }
  async function save() {
    if (!result) return
    try {
      if (await api.workSave(format, result)) say('已保存 ' + format.toUpperCase() + ' 副本。')
    } catch (e) {
      say(reason(e))
    }
  }
  return (
    <>
      <section
        className="station10 drop10"
        onDragOver={e => e.preventDefault()}
        onDrop={e => {
          e.preventDefault()
          if (!busy && e.dataTransfer.files.length === 1) select(e.dataTransfer.files[0])
          else say('一次转换一个文件，请等待当前任务完成。')
        }}
      >
        <div>
          <h3 style={{ overflowWrap: 'anywhere' }}>{origin || '拖入一张图片、一段音频或视频'}</h3>
          <p>{source ? size(source.size) + ' · ' : ''}使用本机 FFmpeg，无需上传。单次输入 180 MB 以内。</p>
        </div>
        <button disabled={busy} className={source ? '' : 'go'} onClick={() => picker.current?.click()}>
          {source ? '更换文件' : '选择文件'}
        </button>
        <input
          hidden
          ref={picker}
          aria-label="选择媒体"
          disabled={busy}
          type="file"
          accept="image/*,video/*,audio/*,.mkv,.flac"
          onChange={e => {
            const file = e.target.files?.[0]
            if (file) select(file)
            e.target.value = ''
          }}
        />
      </section>
      <section className="station10">
        <div className="bar10">
          <label>
            转换到
            <select
              aria-label="转换到"
              value={format}
              disabled={busy || !source}
              onChange={e => {
                choose(e.target.value)
                done(undefined)
                say('')
              }}
            >
              {!source && <option>先选择文件</option>}
              {(exportTypes[kind] || []).map(ext => (
                <option key={ext} value={ext}>
                  {ext.toUpperCase()}
                  {kind === 'video' && mediaKind('out.' + ext) === 'audio'
                    ? ' · 提取声音'
                    : kind === 'video' && mediaKind('out.' + ext) === 'image' && ext !== 'gif'
                      ? ' · 首帧'
                      : ''}
                </option>
              ))}
            </select>
          </label>
          {!['gif', 'bmp', 'flac', 'wav', 'png'].includes(format) && (
            <label>
              质量
              <select
                value={quality}
                disabled={busy}
                onChange={e => {
                  tune(e.target.value)
                  done(undefined)
                  say('')
                }}
              >
                <option value="normal">均衡</option>
                <option value="high">高质量</option>
              </select>
            </label>
          )}
          {!busy ? (
            <button disabled={!source} className="go" onClick={() => void convert()}>
              开始转换
            </button>
          ) : (
            <button onClick={() => stop()}>取消转换</button>
          )}
        </div>
        <p>
          {format === 'gif'
            ? 'GIF 取前 12 秒，宽度最多 640 像素。'
            : kind === 'image'
              ? '多帧图片只取首帧，请用 PNG 或 WebP 保留透明背景。'
              : '支持常见图片、MP3、WAV、FLAC、M4A、MP4、WebM 等。提取声音需要原片包含音轨。'}{' '}
          处理最长 15 分钟，离开此页会终止并清空临时结果。
        </p>
        {busy && (
          <progress aria-label="转换进度" max="1" value={progress || undefined} style={{ width: '100%' }} />
        )}
        {msg && (
          <div role="status" className="note10">
            {msg}
          </div>
        )}
        {result && (
          <div className="bar10">
            <strong>
              {format.toUpperCase()} · {size(result.length)}
            </strong>
            <button className="go" onClick={() => void save()}>
              另存为…
            </button>
          </div>
        )}
      </section>
    </>
  )
}
