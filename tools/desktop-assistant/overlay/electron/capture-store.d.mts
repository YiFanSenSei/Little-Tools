export interface CaptureRecord { folder?:string;tags?:string[]; id:string; timestamp:number; title:string; thumbnail?:string; hash?:string; width:number; height:number; bytes:number; favorite:boolean; deletedAt:number|null }
export interface CaptureState { records:CaptureRecord[]; settings:{enabled:boolean;textEnabled:boolean;quickKey?:boolean;retentionDays?:number;quotaMB?:number;pausedUntil?:number}; bytes:number;trashBytes:number; maxBytes:number; warning:string|null }
export function validateSettings(value:unknown):Partial<CaptureState['settings']>
export function privacyPaused(settings:CaptureState['settings']):boolean
export class CaptureStore {
  readonly maxBytes:number
  root:string;records:CaptureRecord[];settings:CaptureState['settings'];warning:string|null;
  constructor(root:string,maxBytes?:number);
  readonly enabled:boolean
  thumbnails(ids:string[],regenerate?:(data:Buffer)=>string):Promise<Record<string,string>>
  expire(now?:number):Promise<number>
  usage():Promise<{images:number;thumbnails:number;indexes:number;total:number}>
  duplicates():Promise<{groups:string[][];missing:string[]}>
  imagePath(id:string):string
  load():Promise<CaptureState>;state():CaptureState;
  recent(limit?:number):{records:CaptureRecord[];total:number};
  add(png:Buffer,thumbnail:string,size:{width:number;height:number},label?:string):Promise<CaptureRecord>;
  update(ids:string[],patch:Partial<CaptureRecord>):Promise<CaptureState>;
  configure(patch:Partial<CaptureState['settings']>):Promise<CaptureState>;
  image(id:string):Promise<Buffer>;
  export(ids:string[],parent:string):Promise<{count:number;destination:string}>;
  exportLegacy(parent:string,regenerate?:(data:Buffer)=>string):Promise<{count:number;destination:string}>;
  emptyTrash():Promise<CaptureState>;
}
