export const sheets: string[]
export const gestureNames: Record<string, string>
export function drawCel(ctx: CanvasRenderingContext2D, image: HTMLImageElement, id: string, frame: number): void
export function frameRect(id: string, key: number): [number, number, number, number, number, number]
export function clipFor(id: string, view?: {
  pose?:string
  held?: boolean
  sleeping?: boolean
  walking?: number
  action?: string
  motion?: boolean
  phase?: string
}): string
export function timeline(id: string, clip: string, gaze?: number, options?:{clothes?:string;expression?:string;eco?:boolean}): { frames: [number, number][]; loop: number }
