export const exportTypes: Record<string, string[]>
export const inputLimit: number
export const outputLimit: number
export function mediaArgs(
  name: string,
  format: string,
  quality?: string
): { source: string; output: string; args: string[] }
export function detectOutput(data: Uint8Array, format: string): boolean
