import type { CaptureRecord } from './capture-store.mjs'
import type { BasketState, IndexProgress } from '../src/types'
export function makeBasket(options: {
  records: () => CaptureRecord[]
  copy: (id: string) => Promise<unknown>
  notify: () => void
  shortcut: (enabled: boolean, fn?: () => void) => boolean
}): {
  state(): BasketState
  set(ids: string[]): BasketState
  prune(): void
  advance(start?: boolean): Promise<BasketState>
  stop(): void
}
export function normalizeLabels(input: unknown): { folder: string; tags: string[] }
export function makeTextIndex(
  root: string,
  options: {
    records: () => CaptureRecord[]
    recognize: (id: string, signal: AbortSignal) => Promise<{ text: string }>
    paused: () => boolean
    notify: () => void
  }
): {
  load(): Promise<void>
  prune(): Promise<void>
  status(): IndexProgress
  build(ids: string[]): Promise<void>
  stop(): void
  clear(): Promise<void>
  search(term: string): string[]
}
