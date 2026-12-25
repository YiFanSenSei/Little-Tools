import type {PetLife} from './pet-life.mjs'
export type Routine = {drink:number;stretch:number;focus:number}
export function normalizeRoutine(value?:Partial<Routine>):Routine
export function createRoutine(value?:Partial<Routine>,now?:number):{set:(next:Partial<Routine>,now?:number)=>void;snapshot:()=>Routine&{focusUntil:number};tick:(time?:number)=>string}
export function timeOfDay(date?:Date):string
export function decoration(date?:Date):string
export function chooseIdle(life:PetLife,now?:number,random?:()=>number):string
