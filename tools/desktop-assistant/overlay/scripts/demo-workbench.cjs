// Optional documentation capture. Only called by the sandboxed synthetic fixture.
// Never use desktopCapturer or OS clipboard data for these frames.
const fs = require('node:fs')
const path = require('node:path')
const wait = ms => new Promise(r => setTimeout(r, ms))
module.exports = async function demo({ win, js, until, click, has, output }) {
  const target = path.join(output, 'demo')
  fs.mkdirSync(target)
  win.setContentSize(1160, 824)
  // Hidden pages can pause CSS transitions, so record settled navigation states.
  await win.webContents.insertCSS('*,*::before,*::after{transition:none!important;animation:none!important}')
  const frames = []
  async function record(name, delay, focus) {
    await js(`(()=>{
      const el=document.querySelector(${JSON.stringify(focus || '.no-element')})
      document.querySelectorAll('[data-demo]').forEach(e=>{e.style.outline='';e.style.outlineOffset='';e.removeAttribute('data-demo')})
      if(el){
        el.scrollIntoView({block:'nearest',behavior:'instant'})
        el.dataset.demo='true';el.style.outline='2px solid #58bad8';el.style.outlineOffset='3px'
      }
    })()`)
    await wait(280)
    win.webContents.invalidate()
    await win.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true })
    await wait(195)
    const shot = await win.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true })
    const file = name + '.png'
    if (shot.isEmpty()) throw Error('Empty fixture screenshot')
    fs.writeFileSync(path.join(target, file), shot.toPNG())
    frames.push({ file, delay })
  }
  await js(`(async()=>{
    const c=document.createElement('canvas');c.width=840;c.height=510
    const ctx=c.getContext('2d')
    for(const i of [0,1]){
      ctx.fillStyle=i?'#167D70':'#453999';ctx.fillRect(0,0,840,510)
      ctx.fillStyle='#fff';ctx.font='600 26px Segoe UI';ctx.fillText('STUDIO   /   0'+(i+1),65,77)
      ctx.font='bold 56px Microsoft YaHei';ctx.fillText(i?'项目进度':'本周计划',65,176)
      ctx.font='26px Microsoft YaHei';ctx.fillText(i?'完成 8 项任务 · 剩余 2 项':'复核草图 · 整理资料 · 团队讨论',66,235)
      for(let k=0;k<9;k++){
        const h=(i?[10,14,21,30,42,48,66,82,110]:[29,61,84,56,95,66,80,121,90])[k]
        ctx.fillStyle=k>=7?'#ffd57d':'#ffffffc7'
        ctx.beginPath();ctx.roundRect(68+79*k,440-h,61,h,8);ctx.fill()
      }
      const id=await window.electronAPI.capturesDerived(c.toDataURL(),false)
      await window.electronAPI.capturesUpdate([id],{title:i?'项目进度 · 02':'本周计划 · 01'})
    }
  })()`)
  await click('.sidebar-nav .nav-item:nth-child(1)')
  await until(() => has('.capture-check'), 'demo captures')
  await until(() => js('document.querySelectorAll(".capture-image-button img").length>=2'), 'thumbnails')
  await js(
    'Promise.all(Array.from(document.querySelectorAll(".capture-image-button img"),img=>{img.loading="eager";return img.decode()})).then(()=>true)'
  )
  await wait(350)
  if (await has('.capture-prefs[open]')) throw Error('Replayed settings command')
  await record('library', 1700, '.capture-check')
  await js('Array.from(document.querySelectorAll(".capture-check")).slice(0,2).forEach(c=>c.click())')
  await until(() => has('[data-route=file-shelf]'), 'demo handoff')
  await record('selection', 1900, '.library8 .tray8-bar button:nth-child(2)')
  await click('.library8 .tray8 > .tray8-bar button:nth-child(2)')
  await until(() => has('.library8 .tray8 button[aria-expanded=true]'), 'basket open')
  await until(() => has('.groups10'), 'group controls')
  await click('.groups10 button')
  await until(() => has('[aria-label="工作组名"]'), 'new group')
  await js(`(()=>{
    const input=document.querySelector('[aria-label=工作组名]')
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'每周例会')
    input.dispatchEvent(new Event('input',{bubbles:true}))
  })()`)
  await until(() => has('.groups10 .organize-box button:enabled'), 'save group')
  await record('organize', 1600, '.groups10 .organize-box button')
  await click('.groups10 .organize-box button')
  await until(() => has('.groups10 strong'), 'saved group')
  await record('saved', 1850, '.groups10 strong')
  await click('.groups10 button')
  await click('.library8 .tray8 button[aria-expanded=true]')
  await until(async () => !(await has('.groups10')), 'basket hidden')
  await record('route', 1750, '[data-route=file-shelf]')
  await click('[data-route=file-shelf]')
  await until(() => has('.entry10 .file10'), 'shelf')
  await until(() => js('document.querySelectorAll(".entry10 img[src]").length===2'), 'shelf previews')
  await record('shelf', 2000, '.entry10 input')
  await click('.entry10 input')
  await record('pick', 1750, '[data-route=color-pick]')
  await click('[data-route=color-pick]')
  await until(
    () => js('document.querySelector("[data-work=color-pick] .picture10 canvas")?.width===840'),
    'color'
  )
  await js(`(()=>{
    const c=document.querySelector('.picture10 canvas'),r=c.getBoundingClientRect()
    c.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,clientX:r.left+r.width*.72,clientY:r.top+r.height*.35}))
    c.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,clientX:r.left+r.width*.72,clientY:r.top+r.height*.35}))
  })()`)
  await until(() => has('.sample10'), 'color results')
  await record('result', 2500, '.sample10')
  fs.writeFileSync(path.join(target, 'frames.json'), JSON.stringify(frames))
  console.log('Synthetic demo:', path.basename(output))
}
