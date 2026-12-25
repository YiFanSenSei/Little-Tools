// Synthetic, local-only storage benchmark. No real screenshots or clipboard.
import { mkdtemp, mkdir, rm, writeFile, stat } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { join, resolve, dirname } from 'node:path'
import assert from 'node:assert/strict'
import { CaptureStore } from '../electron/capture-store.mjs'

const root=resolve('data','tests')
await mkdir(root,{recursive:true})
const dir=await mkdtemp(join(root,'storage-'))
assert.equal(dirname(dir),root)
try {
  const thumbnail='data:image/png;base64,'+'a'.repeat(12000)
  const records=Array.from({length:1000},(_,index)=>({
    id:randomUUID(),timestamp:Date.now()-index*1000,bytes:1234,width:900,height:600,thumbnail,
    title:'sample '+index,favorite:false,deletedAt:null
  }))
  const snapshot=JSON.stringify({records,settings:{enabled:false,textEnabled:false}})
  await writeFile(join(dir,'index.json'),snapshot)
  const store=new CaptureStore(dir)
  const started=performance.now()
  await store.load()
  const migrationMs=Math.round(performance.now()-started)
  const prior=await stat(join(dir,'index.json'))
  const png=Buffer.from('89504e470d0a1a0a0000000049454e44ae426082','hex')
  const before=performance.now()
  const added=await store.add(png,thumbnail,{width:400,height:300})
  const addMs=Math.round(performance.now()-before)
  const after=await stat(join(dir,'index.json'))
  assert.equal(prior.mtimeMs,after.mtimeMs)
  const journal=(await stat(join(dir,'index.jsonl'))).size
  const metadata=Buffer.byteLength(JSON.stringify(store.state()))
  const thumbs=Buffer.byteLength(JSON.stringify(await store.thumbnails(store.records.slice(0,24).map(r=>r.id))))
  const initial=Buffer.byteLength(snapshot)
  const reopened=new CaptureStore(dir)
  await reopened.load()
  assert.equal(reopened.records[0].id,added.id)
  assert.equal(reopened.records.length,1001)
  assert.ok(metadata+thumbs<initial/10)
  assert.ok(journal<2048)
  console.log(JSON.stringify({records:1000,migrationMs,addMs,previousPayload:initial,currentPayload:metadata+thumbs,
    previousIndexWrite:2*initial,currentIndexWrite:2*journal,thumbnailBytes:Buffer.byteLength(thumbnail)}))
}finally{await rm(dir,{recursive:true,force:true})}
