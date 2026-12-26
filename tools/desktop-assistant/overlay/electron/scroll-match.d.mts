export const maxPixels: number
export type Rows = { sig: Uint8Array; cols: number; width: number; height: number }
export function sampleRows(data: Uint8ClampedArray, width: number, height: number): Rows
export function alignRows(
  a: Rows,
  b: Rows
): { status: 'size' | 'uncertain' | 'same' } | { status: 'ok'; shift: number; seam: number }
export function validRect(rect: unknown, display: { width: number; height: number }, mode: string): boolean
