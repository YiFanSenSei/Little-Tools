type Track = { frames: [number, number][]; loop: number }
type Compiled = { frames: Track['frames']; ends: number[]; duration: number; repeat: number }
export function compileTrack(track: Track): Compiled
export function sampleTrack(track: Compiled, time: number, rest?: Compiled): { cel: number; wait: number }
export function presentationClock(rate?: number): (time: number) => boolean
export function bodyAt(clip: string, t: number, id: string, lean?: number): [number, number, number] | null
type Flight = { t: number; x: number; y: number; dx: number; duration: number; hits: number }
export function serveBall(t?: number, x?: number, y?: number, hits?: number): Flight
export function ballAt(ball: Flight, now: number): { x: number; y: number; rotation: number; ended: boolean }
