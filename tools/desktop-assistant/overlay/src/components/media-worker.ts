/// <reference lib="webworker" />
import createCore from '@ffmpeg/core'
import wasmPath from '@ffmpeg/core/wasm?url'
import { mediaArgs, outputLimit, detectOutput } from '../../electron/media-rules.mjs'
const scope = self as unknown as DedicatedWorkerGlobalScope
scope.onmessage = async ({ data: { name, format, bytes, quality } }) => {
  try {
    const { source, output, args } = mediaArgs(name, format, quality)
    const response = await fetch(wasmPath)
    if (!response.ok) throw Error('未找到本地转码组件，请在工具箱修复桌面助手。')
    const core = await createCore({ wasmBinary: new Uint8Array(await response.arrayBuffer()) })
    core.setLogger(() => {})
    core.setProgress(({ progress }) => {
      if (Number.isFinite(progress)) scope.postMessage({ progress: Math.max(0, Math.min(progress, 0.995)) })
    })
    core.FS.writeFile(source, bytes)
    core.setTimeout(15 * 60000)
    if (core.exec(...args) !== 0) {
      throw Error('未能完成转码。请核对编码、音轨和文件完整性，或改用更短的片段。')
    }
    const outputBytes = core.FS.readFile(output)
    if (outputBytes.length >= outputLimit - 65536 || !detectOutput(outputBytes, format))
      throw Error('输出文件超出 240 MB 或格式不符，请改用更短的片段。')
    scope.postMessage({ bytes: outputBytes }, [outputBytes.buffer as ArrayBuffer])
  } catch (e) {
    const detail = e instanceof Error ? e.message : ''
    scope.postMessage({
      error: /[\u4e00-\u9fff]/.test(detail) ? detail : '本地编码器无法处理该文件，请缩小文件或更换格式。',
    })
  }
}
