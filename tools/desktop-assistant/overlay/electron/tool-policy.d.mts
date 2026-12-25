export type Item = { id: string; title: string; hint: string; icon: string; tone: string; keywords: string }
export type LocalInfo = { id: string; port: number; installation: string; version: string }
export type ToolStatus = { source: 'linked' | 'found' | 'missing' | 'broken'; open: string[] }
export const catalog: Item[]
export function commandTool(text: unknown): string | undefined
export function approved(id: unknown): id is string
export function endpoint(id: string, info: LocalInfo): string
export function checkIdentity(info: LocalInfo, status: unknown): boolean
export function externalLink(raw: string): string | null
export function viewBounds(box: Electron.Rectangle, width:number, height:number, zoom?:number): Electron.Rectangle | null
