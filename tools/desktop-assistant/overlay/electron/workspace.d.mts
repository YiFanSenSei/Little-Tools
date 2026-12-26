export type Group = { key: string; title: string; ids: string[]; time: number; missing: number[] }
export type FileInfo = {
  id: string
  name: string
  size: number
  kind: string
  missing?: boolean
  source?: string
  previewId?: string
  label?: string
}
export function checkSelection(ids: unknown, available: Set<string>, max?: number): string[]
export function captureGroups(
  root: string,
  available: () => Set<string>
): (action: string, input?: any) => Promise<Group[]>
export function atomicJSON(file: string, data: unknown): Promise<void>
export * from './tool-routing.mjs'
