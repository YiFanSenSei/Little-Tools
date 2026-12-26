// Isolated renderer regression check. No desktop input, real clipboard or user library.
const {app,BrowserWindow,ipcMain}=require('electron')
const assert=require('node:assert/strict')
const {join}=require('node:path')
const {mkdir,writeFile}=require('node:fs/promises')
const {version}=require('../package.json')
const output=join(__dirname,'..','data','tests','pet-'+process.pid)
app.setPath('userData',join(output,'profile'))
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))
app.commandLine.appendSwitch('autoplay-policy','no-user-gesture-required')
app.whenReady().then(async()=>{
  const {createPetLife,reactPet,previewPet}=await import(require('node:url').pathToFileURL(join(__dirname,'../electron/pet-life.mjs')).href)
  let clock=Date.now()
  const windows=[]
  let toggles=0,moved=false,configured=0,exitCode=0
  const {habits,growth}=await import('../electron/companion.mjs')
  const state={habits:habits(),growth:growth(null,createPetLife()),size:110,motion:true,sound:false,clickSound:true,autoLaunch:false,unread:0,enabled:true,problem:'',phase:'idle',serial:0,mirrored:false,panelMode:'settings',bubble:'',hidden:false,version,skinKey:'builtin:shenshen',autonomy:true,life:createPetLife({},1000)}
  const create=async(view,width,height)=>{
    const win=new BrowserWindow({width,height,show:false,frame:false,transparent:true,webPreferences:{offscreen:true,preload:join(__dirname,'../dist-electron/preload.js'),contextIsolation:true,sandbox:true,backgroundThrottling:false}})
    win.webContents.setFrameRate([60,120,240].includes(Number(process.env.PET_TEST_HZ))?Number(process.env.PET_TEST_HZ):60)
    win.webContents.on('paint',()=>{})
    windows.push(win)
    await win.loadFile(join(__dirname,'../dist/index.html'),{query:{view}})
    for(let i=0;i<50;i++){if(await win.webContents.executeJavaScript(view==='pet-panel'?'document.body.textContent.includes("点击互动音效")':'!!document.querySelector(".has-motion")'))return win;await wait(20)}
    throw new Error('Renderer did not become ready')
  }
  try{
    ipcMain.handle('pet-interact',(_e,action,round)=>{clock=Date.now();if(!state.life.until)state.life.lastAction=clock-1000;reactPet(state.life,action,clock,round);for(const win of windows)win.webContents.send('pet-state',state);return state})
    ipcMain.handle('pet-preset-select',(_e,id)=>{state.skinKey='builtin:'+id;previewPet(state.life,['gpt','claude','gemini'].includes(id),state.motion,clock);for(const win of windows)win.webContents.send('pet-state',state);return state})
    ipcMain.handle('basket',()=>({ids:[],cursor:0,active:false,working:false,message:''}))
    ipcMain.handle('pet-get',()=>state)
    ipcMain.handle('pet-skin-get',()=>null)
    ipcMain.handle('pet-toggle',()=>{toggles++})
    ipcMain.handle('pet-drag-end',(_e,cancelled)=>({moved:moved||cancelled}))
    ipcMain.handle('pet-configure',(_e,patch)=>{Object.assign(state,patch);configured++;for(const win of windows)win.webContents.send('pet-state',state);return state})
    ipcMain.handle('captures-get',()=>({records:[],settings:{enabled:true,textEnabled:false},bytes:0,maxBytes:2*1024**3,warning:null,message:''}))
    ipcMain.handle('captures-recent',()=>({records:[], total: 0}))
    const pet=await create('pet',134,134)
    await pet.webContents.executeJavaScript(`
      window.__notes=0;
      window.AudioContext=class extends AudioContext {
        constructor(){super();this.silent=super.createGain();this.silent.gain.value=0;this.silent.connect(super.destination)}
        get destination(){return this.silent||super.destination}
        createOscillator(){window.__notes++;return super.createOscillator()}
      };
      document.querySelector('button').setPointerCapture=()=>{};
      window.testPointer=()=>{const b=document.querySelector('button');b.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0,pointerId:1}));b.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,button:0,pointerId:1}))};
      window.testPointer();
    `)
    for (let n=0;n<90;n++) {
      if(await pet.webContents.executeJavaScript('document.querySelectorAll(".pet-sparkles i").length===5'))break
      await wait(22)
    }
    assert.equal(toggles,0)
    const click=await pet.webContents.executeJavaScript('({notes:window.__notes,stars:document.querySelectorAll(".pet-sparkles i").length,realAnimation:!!document.querySelector("video"),fits:document.querySelector(".whale-hit").getBoundingClientRect().right<=innerWidth})')
    assert.equal(click.notes,2,JSON.stringify({click,life:state.life.action}));assert.equal(click.stars,5);assert.equal(click.realAnimation,true);assert.equal(click.fits,true)
    const frameChange=await pet.webContents.executeJavaScript(`(async()=>{
      const v=document.querySelector('video');if(v.readyState<2)await new Promise((resolve,reject)=>{v.onloadeddata=resolve;v.onerror=reject});
      const sample=()=>{const c=document.createElement('canvas');c.width=160;c.height=90;const x=c.getContext('2d');x.drawImage(v,0,0,160,90);const p=x.getImageData(0,0,160,90).data;let h=0;for(const byte of p)h=(Math.imul(h,31)+byte)|0;return h};
      const a=sample(),t=v.currentTime;await new Promise(r=>setTimeout(r,700));return {changed:a!==sample(),progress:v.currentTime-t,playing:!v.paused}
    })()`)
    assert.equal(frameChange.changed,true);assert.ok(frameChange.progress>.2);assert.equal(frameChange.playing,true)
    if(process.env.CAPTURE_QA_PREVIEW==='1'){await mkdir(output,{recursive:true});await writeFile(join(output,'pet-click.png'),(await pet.webContents.capturePage()).toPNG())}
    await wait(800)
    assert.equal(await pet.webContents.executeJavaScript('document.querySelectorAll(".pet-sparkles").length'),0)
    const watchVideo = () => pet.webContents.executeJavaScript(`(()=>{
      window.videoChanges=[]
      window.videoObserver=new MutationObserver(records=>{
        for(const entry of records)for(const n of entry.addedNodes){
          if(n.tagName==='VIDEO')videoChanges.push(n.src.split('/').pop().split('-')[0])
        }
      })
      videoObserver.observe(document.querySelector('.pet-real-art'),{childList:true})
    })()`)
    const loaded = () => pet.webContents.executeJavaScript('videoObserver.disconnect(); videoChanges')
    moved=true
    await pet.webContents.executeJavaScript('document.querySelector(".whale-hit").dispatchEvent(new PointerEvent("pointerdown",{bubbles:true,button:0,pointerId:1}))');await wait(150)
    assert.notEqual(await pet.webContents.executeJavaScript('document.querySelector(".pet-real-art").dataset.clip'),'drag')
    await pet.webContents.executeJavaScript('document.querySelector(".whale-hit").dispatchEvent(new PointerEvent("pointermove",{bubbles:true,buttons:1,pointerId:1,screenX:24,screenY:12,clientX:90,clientY:67}))')
    await wait(100)
    assert.equal(await pet.webContents.executeJavaScript('document.querySelector(".pet-real-art").dataset.clip'),'drag')
    await watchVideo()
    await pet.webContents.executeJavaScript('document.querySelector(".whale-hit").dispatchEvent(new PointerEvent("pointerup",{bubbles:true,button:0,pointerId:1}))');await wait(380)
    assert.equal(toggles,0);assert.equal(await pet.webContents.executeJavaScript('window.__notes'),2)
    assert.deepEqual(await loaded(),['happy'],'do not replay the prior video between drag and landing')
    moved=false;state.clickSound=false;pet.webContents.send('pet-state',state);await wait(50)
    await pet.webContents.executeJavaScript('window.testPointer()');await wait(380)
    assert.equal(toggles,0);assert.equal(await pet.webContents.executeJavaScript('window.__notes'),2)
    state.motion=false;pet.webContents.send('pet-state',state);await wait(50)
    assert.equal(await pet.webContents.executeJavaScript('!document.querySelector("video") && !!document.querySelector(".pet-video-poster")'),true)
    await pet.webContents.executeJavaScript('window.testPointer()');await wait(380)
    assert.equal(toggles,0);assert.equal(await pet.webContents.executeJavaScript('document.querySelectorAll(".pet-sparkles").length'),0)
    await pet.webContents.executeJavaScript('window.testPointer();setTimeout(window.testPointer,80)');await wait(450);assert.equal(toggles,1)
    state.motion=true;pet.webContents.send('pet-state',state);await wait(50)
    await pet.webContents.executeJavaScript('document.querySelector("[aria-label=喂小鱼干]").click()');await wait(100);assert.equal(state.life.action,'feed')
    // A single action switch must mount exactly one decoder. It must also
    // retain the previous visible frame until the replacement has decoded.
    await pet.webContents.executeJavaScript(`(async () => {
      for(let i=0;i<120;i++){
        if(document.querySelector("video")?.readyState>=2 && document.querySelector("canvas").style.display==="none")return
        await new Promise(resolve=>setTimeout(resolve,20))
      }
      throw Error("First frame was never presented")
    })()`)
    await watchVideo()
    for(const label of ['一起玩','喂小鱼干','喂小鱼干']){
      await pet.webContents.executeJavaScript('document.querySelector("[aria-label='+label+']").click()')
      await wait(150)
    }
    assert.deepEqual(await loaded(),['play','feed','feed'],'switch directly to the requested WebM')
    assert.equal(await pet.webContents.executeJavaScript('document.querySelector("canvas").height>150'),true)
    await wait(2300);assert.equal(await pet.webContents.executeJavaScript('document.querySelector(".pet-real-art").dataset.clip'),'feed')
    assert.equal(await pet.webContents.executeJavaScript('getComputedStyle(document.querySelector("video")).opacity==="1" && document.querySelector("canvas").style.display==="none"'),true)
    await pet.webContents.executeJavaScript('(async()=>{const v=document.querySelector("video");if(v.loop)throw new Error("Interaction must not loop");v.currentTime=v.duration-.2;await new Promise(r=>v.onseeked=r)})()');await wait(600);assert.equal(await pet.webContents.executeJavaScript('document.querySelector(".pet-real-art").dataset.clip'),'idle')
    const beforeHover={serial:state.life.serial,affection:state.life.affection,toggles,notes:await pet.webContents.executeJavaScript('window.__notes')}
    await pet.webContents.executeJavaScript('(async()=>{for(let i=0;i<100;i++){const b=document.querySelector(".whale-hit");b.dispatchEvent(new PointerEvent("pointermove",{bubbles:true,clientX:30+(i%2)*15,clientY:30,buttons:0}));b.dispatchEvent(new MouseEvent("mousemove",{bubbles:true,clientX:30+(i%2)*15,clientY:30,buttons:0}));await new Promise(r=>setTimeout(r,30))}})()');await wait(300)
    assert.ok(await pet.webContents.executeJavaScript('document.querySelector(".pet-gaze").style.transform.includes("rotateY")'))
    async function faceSide(right) {
      await pet.webContents.executeJavaScript(`(()=>{
        const el=document.querySelector('.whale-hit'),box=el.getBoundingClientRect()
        el.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,clientX:${right?'box.right-4':'box.left+4'},clientY:box.top+box.height/2}))
      })()`)
      await wait(450)
      const time=await pet.webContents.executeJavaScript('document.querySelector("video").currentTime')
      assert.ok(right?time>=5.2&&time<=8.1:time>=2.7&&time<=5.3,'The idle animation should face the pointer: '+time)
    }
    await faceSide(false)
    await faceSide(true)
    assert.equal(state.life.serial,beforeHover.serial);assert.equal(state.life.affection,beforeHover.affection);assert.equal(toggles,beforeHover.toggles);assert.equal(await pet.webContents.executeJavaScript('window.__notes'),beforeHover.notes);assert.equal(await pet.webContents.executeJavaScript('document.querySelectorAll(".pet-sparkles").length'),0)
    const panel=await create('pet-panel',364,554)
    await panel.webContents.executeJavaScript('Array.from(document.querySelectorAll("button")).find(x=>x.textContent==="睡一会儿").click()');await wait(100);assert.equal(state.life.sleeping,true);assert.equal(state.enabled,true)
    assert.equal(await pet.webContents.executeJavaScript('document.querySelector(".is-sleeping")!==null'),true)
    await panel.webContents.executeJavaScript('Array.from(document.querySelectorAll("button")).find(x=>x.textContent==="叫醒").click()');await wait(100);assert.equal(state.life.sleeping,false)

    await panel.webContents.executeJavaScript(`Array.from(document.querySelectorAll('label')).find(x=>x.textContent.includes('点击互动音效')).querySelector('input').click()`)
    await wait(100);assert.equal(configured,1);assert.equal(state.clickSound,true)
    const roles = await panel.webContents.executeJavaScript('Array.from(document.querySelectorAll(".pet-gallery button:has(.portrait) strong"), n=>n.textContent)')
    assert.deepEqual(roles, ['GPT 娘 · 白龙', 'Claude 娘 · 秋菊', 'Gemini 娘 · 星猫'])
    {
      const read = code=>pet.webContents.executeJavaScript(code)
      const notify = () => { for (const w of windows) w.webContents.send('pet-state', state) }
      const frame = () => read('(()=>{const c=document.querySelector(".portrait canvas");if(!c)return {};const p=c.getContext("2d").getImageData(0,0,c.width,c.height).data;let n=0,a=0,b=0;for(let i=3;i<p.length;i+=4){if(p[i]>90)n++;a+=p[i];b=(Math.imul(31,b)+p[i])|0}return {number:Number(c.dataset.frame),visible:n,hash:b,clip:c.parentElement.dataset.clip}})()')
      const until = async (fn, ms=2300) => {
        const end=Date.now()+ms
        while (Date.now()<end) { const v=await frame(); if(fn(v))return v;await wait(25) }
        throw Error('Required animation frame not seen: '+ JSON.stringify(await frame()))
      }
      for (const [pos,label] of roles.entries()) {
        await panel.webContents.executeJavaScript('Array.from(document.querySelectorAll(".pet-gallery button")).find(b=>b.textContent.includes('+JSON.stringify(label)+')).click()')
        await until(f=>f.clip==='signature' && f.number>=44 && f.number<=47)
        assert.ok(await panel.webContents.executeJavaScript('document.querySelector(".pet-gallery button.selected strong").textContent==='+JSON.stringify(label)))
        state.life.action='idle'
        state.life.serial++
        state.mirrored=pos===2
        notify()
        const before=await until(f=>f.clip==='idle' && f.visible>10000)
        const snap=state.life.serial
        await read('document.querySelector(".whale-hit").dispatchEvent(new PointerEvent("pointermove",{bubbles:true,clientX:15,clientY:60}))')
        await until(f=>f.number===36)
        assert.equal(state.life.serial,snap)
        await panel.webContents.executeJavaScript('document.querySelector(".pet-signature").click()')
        await until(f=>f.number===44)
        const after=await until(f=>f.number===46)
        assert.ok(after.visible>15000)
        assert.notEqual(before.hash,after.hash)
        state.walking=1;notify()
        await until(f=>f.clip==='walk' && f.number>=96 && f.number<=107)
        state.walking=0
        state.life.sleeping=true;notify()
        await until(f=>f.number===26 && f.visible>10000)
        state.motion=false;notify()
        await until(f=>f.number===0&&f.clip==='still')
        state.life.sleeping=false
        state.mirrored=false
        state.motion=true
        state.life.action='idle';state.life.serial++
        state.pose='sit';notify()
        await until(f=>f.clip==='sit'&&f.number>=48&&f.number<52)
        state.pose='perch';notify()
        await until(f=>f.clip==='perch'&&f.number>=52&&f.number<54)
        state.pose='';state.life.action='land';state.life.serial++;notify()
        await until(f=>f.number===57)
        state.clothes='snow';state.life.action='signature';state.life.serial++;notify()
        await until(f=>f.number>=70&&f.visible>9000)
        state.eco=true;state.life.action='idle';state.life.serial++;notify()
        const still=await until(f=>f.number===60)
        await wait(160)
        assert.equal((await frame()).hash,still.hash)
        state.eco=false;state.clothes='base';notify()
      }
      // Observe both the smooth carrier and the actual hand-drawn stride.
      const performanceCheck=async(rate)=>{
        state.habits.frameRate=rate;state.walking=1;notify()
        await until(f=>f.clip==='walk' && f.number>=96 && f.number<108)
        const data=await read(`new Promise(resolve=>{
          const stage=document.querySelector('.pet-kinetic'),canvas=document.querySelector('.portrait canvas')
          const start=performance.now(), seen=new Set()
          let last='',changes=0, callbacks=0,swaps=0,prev=-1
          const sample=(now)=>{
            callbacks++
            const actual=stage.style.transform, n=Number(canvas.dataset.frame)
            if(last!==actual){last=actual;changes++}
            if(n!==prev){swaps++;prev=n}
            seen.add(n)
            if(now-start>1200)resolve({changes,callbacks,swaps,ms:Math.round(now-start),poses:seen.size})
            else requestAnimationFrame(sample)
          }
          requestAnimationFrame(sample)
        })`)
        state.walking=0;notify()
        await until(f=>f.clip==='idle')
        return data
      }
      const high=await performanceCheck(240), low=await performanceCheck(30)
      console.log(JSON.stringify({refreshLimit:pet.webContents.getFrameRate(),high,low}))
      assert.ok(high.changes>=high.callbacks*.75 && high.poses>=10 && high.swaps>=17)
      assert.ok(low.changes<=39 && low.poses>=9)
      state.habits.frameRate=240;notify()
      const panelEval=code=>panel.webContents.executeJavaScript(code)
      await wait(90)
      const metrics=await panelEval(`(()=>{
        const s=document.querySelector('select[aria-label="动作帧率上限"]')
        if(!s)return null
        const box=s.closest('label')
        return {value:s.value,values:[...s.options].map(opt=>opt.value),fits:box.scrollWidth<=box.clientWidth+1}
      })()`)
      assert.deepEqual(metrics,{value:'240',values:['240','120','60','30'],fits:true})
      if(process.env.CAPTURE_QA_PREVIEW==='1'){
        await panelEval('document.querySelector(\'select[aria-label="动作帧率上限"]\').scrollIntoView({block:"center"})')
        await wait(130)
        await writeFile(join(output,'fps.png'),(await panel.webContents.capturePage()).toPNG())
        await panelEval('document.querySelector(".pet-panel-content").scrollTop=0')
        await wait(130)
        await writeFile(join(output,'games.png'),(await panel.webContents.capturePage()).toPNG())
      }
      const start=async name=>{
        const before=state.life.serial
        await panelEval('document.querySelector("[data-game='+name+']").click()')
        for(let i=0;i<40 && before===state.life.serial;i++)await wait(20)
        assert.equal(state.life.action,name)
      }
      const tap=async selector=>{
        for(let i=0;i<100;i++){
          if(await read('(()=>{const el=document.querySelector('+JSON.stringify(selector)+');if(!el)return false;el.click();return true})()'))return
          await wait(22)
        }
        throw Error('Missing game control '+selector)
      }
      assert.equal(await panelEval('document.querySelectorAll(".pet-games button").length'),5)
      assert.ok(await panelEval('Array.from(document.querySelectorAll(".pet-games button")).every(b=>b.scrollWidth<=b.clientWidth+1)'))
      for(const clothes of ['base','snow']){
        state.clothes=clothes;notify()
        const off=clothes==='snow'?12:0
        await start('highfive')
        await until(f=>f.number===74+off)
        if(process.env.CAPTURE_QA_PREVIEW==='1'){
          await wait(125)
          await writeFile(join(output,'palm-'+clothes+'.png'),(await pet.webContents.capturePage()).toPNG())
        }
        const invited=state.life.serial
        await read('document.querySelector(".whale-hit").dispatchEvent(new PointerEvent("pointermove",{bubbles:true,clientX:16,clientY:70}))')
        assert.equal(state.life.serial,invited)
        await tap('.pet-cue')
        await until(f=>f.number===75+off)
        assert.equal(state.life.action,'clap')
        assert.equal(state.life.until,0)
        await start('heart')
        await until(f=>f.number===79+off)
        assert.equal(await read('document.querySelectorAll(".prize-heart i").length'),7)
        await start('peek')
        await until(f=>f.number===81+off)
        assert.equal(await read('!!document.querySelector(".pet-star")'),false)
        await tap('.pet-star')
        await until(f=>f.number===83+off)
        assert.equal(state.life.action,'found')
        await start('skip')
        await until(f=>f.clip==='skip')
      }
      state.clothes='base';notify()
      await start('toss')
      await until(f=>f.clip==='toss')
      for(let j=0;j<5;j++){
        await wait(220)
        await tap('.pet-ball')
        await wait(40)
        if(j<4) assert.equal(await read('document.querySelector(".pet-score").textContent'),(j+1)+' / 5')
      }
      await until(f=>f.clip==='caught')
      assert.equal(await read('!!document.querySelector(".pet-ball")'),false)
      const saved=state.life.affection
      await start('toss')
      await until(f=>f.clip==='idle',2900)
      assert.equal(state.life.affection,saved)
      assert.equal(await read('!!document.querySelector(".pet-play-layer")'),false)
      await read(`(()=>{const b=document.querySelector('.whale-hit');b.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0,pointerId:1,shiftKey:true}));b.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,button:0,pointerId:1}))})()`)
      await until(f=>f.clip==='heart')
      assert.equal(toggles,1)
      state.motion=false;notify();await until(f=>f.clip==='still')
      assert.equal(await panelEval('document.querySelectorAll(".pet-games").length'),0)
      state.motion=true;state.life.action='idle';state.life.serial++;notify()
      await until(f=>f.clip==='idle')
      console.log('passed: 5 games, 2 costumes, timeout, shortcut, hover, motion disabled')
    }
    for(const [name,id] of [['小狐狸','fox'],['小黄鸭','duck'],['小螃蟹','crab'],['经典鲸鱼娘头像','classic'],['鲸鱼娘 · 深深','shenshen']]){
      await panel.webContents.executeJavaScript('Array.from(document.querySelectorAll(".pet-gallery button")).find(b=>b.textContent.includes('+JSON.stringify(name)+')).click()');await wait(150)
      assert.equal(state.skinKey,'builtin:'+id)
      assert.equal(await panel.webContents.executeJavaScript('document.querySelector(".pet-gallery .selected").getAttribute("aria-pressed")'),'true')
      if(id!=='classic')assert.equal(await pet.webContents.executeJavaScript('document.querySelector(".pet-real-art").dataset.preset'),id)
    }
    await pet.webContents.executeJavaScript('window.testPointer();setTimeout(window.testPointer,60);setTimeout(window.testPointer,120)');await wait(410)
    assert.equal(toggles,1);assert.equal(state.life.action,'dance')
    await pet.webContents.executeJavaScript("document.querySelector('.whale-hit').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0,pointerId:1}))")
    await wait(670)
    await pet.webContents.executeJavaScript("document.querySelector('.whale-hit').dispatchEvent(new PointerEvent('pointerup',{bubbles:true,button:0,pointerId:1}))")
    await wait(90);assert.equal(state.life.action,'hug')
    console.log(JSON.stringify({passed:true,directVideoSwap:true,continuousLanding:true,tripleClick:true,longPress:true,hoverDoesNotInteract:true,directionalGaze:true,frameChange,presetChoices:5+roles.length,portraits:roles.length,click,dragDoesNotClick:true,mutedClickSilent:true,motionOffRespected:true,settingsToggleWorks:true,singleClickPets:true,doubleClickOpens:true,feedingWorks:true,sleepDoesNotPauseCollection:true}))
  }catch(error){console.error(error);exitCode=1}finally{for(const win of windows)win.destroy();app.exit(exitCode)}
})
