declare module 'gifenc' {
  type Palette = number[][]
  export function GIFEncoder(): {
    writeFrame(
      data: Uint8Array,
      width: number,
      height: number,
      options: { palette: Palette; delay: number; repeat: number }
    ): void
    finish(): void
    bytes(): Uint8Array
  }
  export function quantize(data: Uint8ClampedArray, limit: number, options?: { format: string }): Palette
  export function applyPalette(data: Uint8ClampedArray, palette: Palette, format?: string): Uint8Array
}
