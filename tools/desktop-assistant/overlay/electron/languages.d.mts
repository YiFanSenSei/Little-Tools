export type LanguageInfo = Record<string, { ready: boolean; size: number }>
export type ModelFiles = {
  model: ArrayBuffer
  shortlist: ArrayBuffer
  vocabs: ArrayBuffer[]
  config: Record<string, unknown>
}
export const languages: string[]
export function checkLanguages(root: string): Promise<LanguageInfo>
export function languageSize(id: string): number
export function installLanguage(
  root: string,
  id: string,
  options: {
    signal: AbortSignal
    progress: (done: number, total: number) => void
    fetchFile?: typeof fetch
    fallbackFetch?: typeof fetch
  }
): Promise<void>
export function loadLanguage(root: string, id: string): Promise<ModelFiles>
export function removeLanguage(root: string, id: string): Promise<void>
