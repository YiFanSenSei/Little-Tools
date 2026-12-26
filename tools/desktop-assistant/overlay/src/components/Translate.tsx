import { useEffect, useRef, useState } from 'react'
import type { OcrMode } from '../../electron/capture-ocr.mjs'
import type { LanguageInfo, ModelFiles } from '../../electron/languages.mjs'
import { reason } from './Workflow'
const api = window.electronAPI
export async function translate(text: string, id: string, model: ModelFiles, signal: AbortSignal) {
  const worker = new Worker(new URL('./offline-language/translator-worker.js', location.href).href)
  const [from, to] = id.split('-')
  let index = 0
  function call(name: string, ...args: unknown[]) {
    return new Promise<any>((resolve, reject) => {
      if (signal.aborted) {
        reject(Error('翻译已取消。'))
        return
      }
      const job = ++index
      const fail = () => {
        finish()
        reject(Error('本地模型运行失败，请修复语言包或缩短文本。'))
      }
      const timer = setTimeout(fail, 90000)
      const abort = () => {
        finish()
        reject(Error('翻译已取消。'))
      }
      const finish = () => {
        clearTimeout(timer)
        signal.removeEventListener('abort', abort)
      }
      signal.addEventListener('abort', abort, { once: true })
      worker.onmessage = ({ data }) => {
        if (job !== data.id) return
        if (data.error) return fail()
        finish()
        resolve(data.result)
      }
      worker.onerror = fail
      worker.postMessage({ id: job, name, args })
    })
  }
  try {
    await call('initialize', {})
    await call('loadTranslationModel', { from, to }, model)
    const lines = text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
    const texts = lines.map((line) => ({
      text: from === 'zh' ? line.replace(/([\u3400-\u9fff]) +(?=[\u3400-\u9fff])/g, '$1') : line,
      html: false,
      qualityScores: false,
    }))
    const result = (await call('translate', { models: [{ from, to }], texts })) as {
      target: { text: string }
    }[]
    const output = result
      .map((row) => row.target.text)
      .join('\n')
      .trim()
    if (!output) throw Error('没有可翻译的文字。')
    return output
  } finally {
    worker.terminate()
  }
}
export function Translate({ picture, request }: { picture?: HTMLCanvasElement; request: number }) {
  const [id, choose] = useState('en-zh'),
    [info, set] = useState<LanguageInfo>({})
  const [input, edit] = useState(''),
    [result, show] = useState(''),
    [msg, say] = useState('')
  const [checked, setChecked] = useState(false)
  const [mode, chooseMode] = useState<OcrMode>('auto')
  const [engine, describe] = useState('')
  const [busy, lock] = useState(''),
    [progress, mark] = useState(0)
  const run = useRef<AbortController>(),
    last = useRef(0)
  const current = info[id]
  useEffect(() => {
    let live = true
    void api
      .language('status')
      .then((packs) => {
        if (live) set(packs)
      })
      .catch((e) => {
        if (live) say(reason(e))
      })
      .finally(() => {
        if (live) setChecked(true)
      })
    const off = api.onLanguageProgress((done, total) => mark(done / total))
    return () => {
      live = false
      off()
      run.current?.abort()
    }
  }, [])
  async function task(type: string) {
    if (busy || !checked) return
    const controller = (run.current = new AbortController())
    const signal = controller.signal
    lock(type)
    say('')
    try {
      if (type === 'install') {
        mark(0)
        say('从 Mozilla 下载公开语言包，已核对的文件会复用。')
        const cancel = () => {
          void api.language('cancel').catch(() => {})
        }
        signal.addEventListener('abort', cancel, { once: true })
        try {
          const packs = await api.language('install', id)
          if (!signal.aborted) {
            set(packs)
            say('离线语言包已准备好。')
          }
        } finally {
          signal.removeEventListener('abort', cancel)
        }
        return
      }
      if (type === 'remove') {
        if (confirm('移除这个方向的本机语言包与未完成的下载？')) {
          set(await api.language('remove', id))
          say('已移除当前方向的本机语言包。')
        }
        return
      }
      show('')
      let text = input.trim()
      if (type === 'ocr' && picture) {
        say('正在本机识别画面…')
        const blob = await new Promise<Blob>((resolve, reject) =>
          picture.toBlob((b) => (b ? resolve(b) : reject(Error('请重新框选。'))))
        )
        const bytes = new Uint8Array(await blob.arrayBuffer())
        if (signal.aborted) return
        const cancel = () => {
          void api.cancelImageOCR().catch(() => {})
        }
        signal.addEventListener('abort', cancel, { once: true })
        const data = await api
          .imageOCR(bytes, id, mode)
          .finally(() => signal.removeEventListener('abort', cancel))
        if (signal.aborted) return
        describe(
          [
            data.engine,
            data.language,
            data.fallback ? '模型不可用，已用系统识别' : '',
            data.uncertain ? '有 ' + data.uncertain + ' 处建议核对' : '',
          ]
            .filter(Boolean)
            .join(' · ')
        )
        text = data.text.trim()
        edit(text)
        if (!text) throw Error('未找到文字，请尝试精细识别或重新框选。')
        if (!current?.ready) {
          say('已识别，可复制或修改原文。翻译需要安装对应方向的语言包。')
          return
        }
      }
      if (!text) throw Error('请先框选或粘贴文字。')
      if (text.length > 2400 || text.split(/\r?\n/).length > 100)
        throw Error('请分段翻译，每段最多 2400 字、100 行。')
      say('正在离线翻译…')
      const model = await api.language('load', id)
      if (signal.aborted) return
      const output = await translate(text, id, model, signal)
      if (!signal.aborted) {
        show(output)
        say('翻译完成，文本仅在本机处理。')
      }
    } catch (e) {
      if (!signal.aborted) say(reason(e))
    } finally {
      lock('')
    }
  }
  useEffect(() => {
    if (picture && request && last.current !== request && (busy === 'ocr' || busy === 'translate')) {
      run.current?.abort()
      edit('')
      show('')
      describe('')
    }
    if (checked && picture && request && last.current !== request && !busy) {
      last.current = request
      describe('')
      edit('')
      show('')
      void task('ocr')
    }
  }, [checked, picture, request, busy])
  return (
    <>
      <section className="station10">
        <div className="bar10">
          <select
            aria-label="翻译方向"
            disabled={!!busy}
            value={id}
            onChange={(e) => {
              choose(e.target.value)
              show('')
              say('')
            }}
          >
            <option value="en-zh">英语 → 简体中文</option>
            <option value="zh-en">简体中文 → 英语</option>
          </select>
          <select
            aria-label="识别方式"
            disabled={!!busy}
            value={mode}
            onChange={(e) => chooseMode(e.target.value as OcrMode)}
          >
            <option value="auto">自动识别</option>
            <option value="fine">精细识别</option>
            <option value="windows">Windows 识别</option>
          </select>
          <button disabled={!checked || !picture || !!busy} onClick={() => void task('ocr')}>
            重新识字
          </button>
          <button
            className="go"
            disabled={!!busy || !input.trim() || !current?.ready}
            onClick={() => void task('translate')}
          >
            离线翻译
          </button>
          {(busy === 'translate' || busy === 'ocr') && (
            <button
              onClick={() => {
                run.current?.abort()
                say('已取消当前任务。')
              }}
            >
              取消
            </button>
          )}
        </div>
        <div className="model10" data-ready={checked && !!current?.ready}>
          <strong>
            {!checked ? '检查本机语言包…' : current?.ready ? '已安装 · 可离线' : '未安装语言包'}
          </strong>
          {busy === 'install' ? (
            <>
              <progress aria-label="语言包下载进度" value={progress} max={1} />
              <span>{Math.floor(progress * 100)}%</span>
              <button onClick={() => void api.language('cancel').catch((e) => say(reason(e)))}>
                停止下载
              </button>
            </>
          ) : (
            <>
              <small>
                {current && Math.ceil(current.size / 1048576) + ' MB · '}
                {current?.ready ? '文本仅在本机处理' : '由 Mozilla 提供'}
              </small>
              <button
                className={current?.ready ? '' : 'go'}
                disabled={!current || !!busy}
                onClick={() => void task('install')}
              >
                安装或修复
              </button>
              {current?.ready && (
                <button disabled={!!busy} onClick={() => void task('remove')}>
                  移除
                </button>
              )}
            </>
          )}
        </div>
        {msg && (
          <div className="note10" role="status">
            {msg}
          </div>
        )}
        {engine && <small>{engine}</small>}
        <div className="pair10">
          <textarea
            value={input}
            aria-label="识别原文"
            placeholder="框选识字，或粘贴要翻译的文字"
            rows={6}
            disabled={!!busy}
            onChange={(e) => {
              edit(e.target.value)
              show('')
            }}
          />
          <textarea readOnly value={result} aria-label="译文" rows={6} placeholder="译文将显示在这里" />
        </div>
        <div className="bar10">
          <button disabled={!input} onClick={() => void api.clipboardWrite(input)}>
            复制原文
          </button>
          <button disabled={!result} onClick={() => void api.clipboardWrite(result)}>
            复制译文
          </button>
          <button
            disabled={!!busy}
            onClick={() => {
              edit('')
              describe('')
              show('')
              say('')
            }}
          >
            清空文字
          </button>
        </div>
        <small>识字在本机完成，无需安装翻译包。只有点击安装或修复才下载翻译包。</small>
        {current && !current.ready && busy !== 'install' && (
          <div className="bar10">
            <button disabled={!!busy} onClick={() => void task('remove')}>
              清理未完成的语言包
            </button>
          </div>
        )}
      </section>
    </>
  )
}
