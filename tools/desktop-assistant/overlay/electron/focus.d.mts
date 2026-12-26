export interface FocusState {
  work: number
  rest: number
  phase: 'work' | 'rest'
  deadline: number
  left: number
  state: 'ready' | 'running' | 'paused'
  days: Record<string, { minutes: number; count: number }>
}
export type FocusAction = 'start' | 'pause' | 'reset' | 'set' | 'skip' | 'status' | 'clear'
export function freshFocus(): FocusState
export function restoreFocus(data: unknown): FocusState
export function advance(
  current: FocusState,
  action: FocusAction,
  now: number,
  input?: { work: number; rest: number }
): { next: FocusState; ended: string }
export function localDay(now: number): string
export function weekKeys(now: number): string[]
