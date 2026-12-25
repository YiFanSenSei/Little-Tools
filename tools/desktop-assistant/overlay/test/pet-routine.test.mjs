import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, writeFile, readFile, mkdtemp, rm } from 'node:fs/promises'
import { resolve, join, dirname } from 'node:path'
import { importPack, readPack, packFrame } from '../electron/pet-pack.mjs'
import { chooseIdle, decoration, timeOfDay, createRoutine } from '../electron/pet-routine.mjs'
import { createPetLife } from '../electron/pet-life.mjs'

test('reminders default off, focus runs once and a resumed PC receives at most one combined reminder',()=>{
  const timer=createRoutine({},0)
  assert.equal(timer.tick(1e10),'')
  timer.set({focus:25,drink:30,stretch:60},0)
  assert.equal(timer.tick(24*60000),'')
  assert.match(timer.tick(25*60000),/专注/)
  assert.equal(timer.snapshot().focusUntil,0)
  assert.match(timer.tick(3*3600000),/喝水/)
  assert.equal(timer.tick(3*3600000+1000),'')
  timer.set({drink:0,stretch:0},0)
  assert.equal(timer.tick(2e10),'')
})

test('night doze starts earlier, decorations use local calendar and idle movement never changes affection',()=>{
  const night=new Date(2026,11,25,23,30)
  assert.equal(decoration(night),'🎄')
  assert.equal(timeOfDay(night),'night')
  assert.equal(decoration(new Date(2026,3,6)),'')
  const life=createPetLife({},night.getTime()-65000)
  assert.equal(chooseIdle(life,night.getTime()),'doze')
  assert.equal(life.affection,20)
  life.sleeping=true
  assert.equal(chooseIdle(life,night.getTime()),'')
})

test('local role packs copy only allowlisted frames, validate hashes and reject paths, active content and excessive input',async()=>{
  const parent=resolve('data','tests')
  await mkdir(parent,{recursive:true})
  const dir=await mkdtemp(join(parent,'role-'))
  assert.equal(dirname(dir),parent)
  try{
    const root=join(dir,'output'),manifest=join(dir,'pet.json')
    const valid={version:1,name:'测试角色',frames:{idle:'默认.png',blink:'blink.png'}}
    const sample=await readFile(new URL('../src/assets/pets/fox/idle.png',import.meta.url))
    for(const name of Object.values(valid.frames))await writeFile(join(dir,name),sample)
    await writeFile(manifest,JSON.stringify(valid))
    const saved=await importPack(root,manifest)
    const reopened=await readPack(root,saved.key)
    assert.equal(reopened.name,valid.name)
    assert.equal(await packFrame(root,reopened,'unknown'),await packFrame(root,reopened,'blink'))
    await writeFile(join(root,saved.key.slice(5)+'.json'),'{}')
    await assert.rejects(readPack(root,saved.key))
    for(const unsafe of [{...valid,script:'run'},{...valid,frames:{idle:'../bad.png'}},{...valid,frames:{idle:'https://invalid/bad.png'}},{...valid,frames:{idle:'bad.svg'}},{...valid,frames:{idle:'默认.png',click:'blink.png'}}]){
      await writeFile(manifest,JSON.stringify(unsafe))
      await assert.rejects(importPack(root,manifest))
    }
    await writeFile(manifest,'*'.repeat(16385))
    await assert.rejects(importPack(root,manifest))
  }finally{await rm(dir,{recursive:true,force:true})}
})
