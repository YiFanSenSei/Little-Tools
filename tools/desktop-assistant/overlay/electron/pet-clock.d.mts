export function refreshRate(preference: number, displayHz?: number): number
export function frameLoop(rate: number, step: (elapsed: number) => void): () => void
type Point = { x: number; y: number }
export function route(
  start: Point,
  end: Point,
  duration: number,
  lift?: number
): (elapsed: number, move: (x: number, y: number) => void) => boolean
