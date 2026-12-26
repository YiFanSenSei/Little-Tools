export const roleKeys: string[]
export function companionRole(a?: string | null, b?: string): string
export function periodSeconds(id: string): number
export function restAction(id: string, original: string, serial: number): string
export function lineFor(id: string, action: string, serial: number, fallback: string): string
export function workResponse(id: string, event: string): { action: string; message: string } | null
export function restingPose(
  mode: string,
  box: Electron.Rectangle,
  area: Electron.Rectangle,
  frame?: Electron.Rectangle | null
): string
export function costume(choice: string, festive: boolean, now?: Date): string
export function buddySpot(
  box: Electron.Rectangle,
  area: Electron.Rectangle,
  side?: number
): Electron.Rectangle
