export type Habits = {
  frameRate: 30 | 60 | 120 | 240
  walk: 'roam' | 'dock' | 'perch' | 'stay'
  avoid: boolean
  quiet: boolean
  advice: boolean
  outfit: string
  expression:string
  clothes:string
  buddy:string
  powerSave:boolean
  wheel:boolean
  wheelKey:boolean
  searchKey:boolean
  model: string
  linked: boolean
}
export type Growth = { day: string; points: number; today: number; level: number; mood: string; next: number }
export const outfits: string[]
export const tools: Record<string, string>
export function growth(
  saved: Growth | undefined,
  life: { energy: number; affection: number; sleeping: boolean },
  gesture?: string,
  now?: Date
): Growth
export function habits(input?: unknown): Habits
export function planMove(opts: {
  mode: string
  avoid: boolean
  cursor: Electron.Point
  area: Electron.Rectangle
  pet: Electron.Rectangle
  foreground: Electron.Rectangle | null
}): Electron.Point | null
export function fullScreen(frame: Electron.Rectangle | null, display: Electron.Rectangle): boolean
export function traceHead(
  path: { head: boolean; last: number; direction: number; turns: number },
  dx: number,
  dy: number
): boolean
export function reply(input: string, model: string): Promise<string>
