export function recognize(file:string, language?:string):Promise<{text:string;language:string;boxes:Array<{text:string;x:number;y:number;width:number;height:number}>}>
