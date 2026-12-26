declare module '@ffmpeg/core' {
  export default function createCore(options: { wasmBinary: Uint8Array }): Promise<{
    FS: { writeFile: (name: string, bytes: Uint8Array) => void; readFile: (name: string) => Uint8Array }
    setLogger: (fn: (data: { message: string }) => void) => void
    exec: (...args: string[]) => number
    setProgress: (fn: (data: { progress: number }) => void) => void
    setTimeout: (ms: number) => void
  }>
}
declare module '@ffmpeg/core/wasm?url' {
  const url: string
  export default url
}
