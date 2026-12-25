export interface PetPack {key:string;name:string;frames:Record<string,string>}
export function importPack(root:string,file:string):Promise<PetPack>
export function readPack(root:string,key:string):Promise<PetPack>
export function packFrame(root:string,pack:PetPack,action:string):Promise<string>
