export const nativeNames: Record<string, string>
export const acceptsSelection: string[]
export function looksLikeImage(name: string): boolean
export function routeCommand(text: string): string
export function suggestCategory(input: string): { label: string; strong: boolean }
export function mediaKind(filename: string): string
export function transferMode(target: string, entries: { name: string; size: number }[]): string
