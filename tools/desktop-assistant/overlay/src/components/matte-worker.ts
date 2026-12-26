/// <reference lib="webworker" />
import { matte } from '../../electron/pixel-tools.mjs'
const port = self as unknown as DedicatedWorkerGlobalScope
port.onmessage = ({ data: { pixels, w, h, tolerance, feather, pick } }) => {
  try {
    const mask = matte(pixels, w, h, tolerance, feather, pick)
    port.postMessage({ mask }, [mask.buffer as ArrayBuffer])
  } catch (e) {
    port.postMessage({ error: e instanceof Error ? e.message : '请重试。' })
  }
}
