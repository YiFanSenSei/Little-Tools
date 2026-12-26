export type Point = { x: number; y: number }
export function nearColor(data: Uint8ClampedArray, w: number, x: number, y: number): number[]
export function colorText(r: number, g: number, b: number): { hex: string; rgb: string }
export function matte(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  tolerance?: number,
  feather?: number,
  pick?: Point | null
): Uint8ClampedArray
export function brush(
  mask: Uint8ClampedArray,
  source: Uint8ClampedArray,
  w: number,
  h: number,
  x: number,
  y: number,
  radius: number,
  restore: boolean
): void
