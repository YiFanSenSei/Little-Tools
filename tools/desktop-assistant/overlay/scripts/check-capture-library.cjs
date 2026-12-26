// Exercise the production renderer with in-memory records. No OS clipboard or real library.
const { app, BrowserWindow, ipcMain, nativeImage } = require('electron')
const { join } = require('node:path')
const { strict: assert } = require('node:assert')
const { setTimeout: wait } = require('node:timers/promises')
const { writeFile, mkdir } = require('node:fs/promises')

const output = join(__dirname, '..', 'data', 'tests', 'library-' + process.pid)
app.setPath('userData', join(output, 'profile'))
const sample = nativeImage.createFromBitmap(Buffer.alloc(800 * 480 * 4, Buffer.from([192, 129, 70, 255])), { width: 800, height: 480 })
const thumbnail = sample.resize({ width: 200 }).toDataURL()
const records = Array.from({ length: 27 }, (_, index) => ({
  id: String(index), title: '示例截图 ' + (index + 1), timestamp: Date.now() - index * 60000,
  width: 1200, height: 720, bytes: 120000, favorite: index === 0, deletedAt: null
}))
const state = { records, settings: { enabled: true, textEnabled: false }, warning: null, message: '', bytes: 3240000, maxBytes: 2 * 1024 ** 3 }

app.whenReady().then(async () => {
  let win, exitCode = 0
  let exported = [], copied = '', requests = 0
  try {
    await mkdir(output, { recursive: true })
    const {makeBasket}=await import('../electron/library-kit.mjs')
    const basket=makeBasket({records:()=>state.records,notify(){},shortcut:()=>false,copy:async()=>{}})
    ipcMain.handle('basket',(_e,action,ids)=>action==='set'?basket.set(ids):basket.state())
    ipcMain.handle('text-index',(_e,action)=>action==='search'?[]:{running:false,total:0,done:0,failed:0,count:0,message:''})
    ipcMain.handle('main-target-get', () => ({ nonce: 0, filter: 'all' }))
    ipcMain.handle('pet-seen', () => {})
    ipcMain.handle('captures-get', () => { requests++; return state })
    let outputSize, pinId
    ipcMain.handle('captures-thumbnails', (_event,ids) => {
      assert.ok(ids.length<=24)
      return Object.fromEntries(ids.map(id=>[id,thumbnail]))
    })
    let copiedText = '', canceled = '', waiting
    ipcMain.handle('clipboard-write', (_event,text) => { copiedText=text })
    ipcMain.handle('captures-ocr-cancel', (_event,key) => {canceled=key; waiting?.()})
    ipcMain.handle('captures-ocr', async (_event,_id,mode,key) => {
      if (mode === 'fine') await new Promise(resolve=>{ waiting=resolve })
      return {text: canceled===key?'OUTDATED':'HELLO 12345',language:'en',engine:'test',elapsedMs:250,
        boxes:[{text:'HELLO 12345',x:40,y:70,width:310,height:40,row:0,uncertain:true}]}
    })
    ipcMain.handle('captures-derived',(_event,data)=>{
      outputSize=nativeImage.createFromDataURL(data).getSize()
      return 'edited'
    })
    ipcMain.handle('captures-pin', (_event,id)=>{pinId=id;return true})
    ipcMain.handle('captures-usage', ()=>({images:3240000,indexes:4096,thumbnails:20000,total:3264096}))
    ipcMain.handle('captures-configure', (_event,patch)=>{Object.assign(state.settings,patch);return state})
    ipcMain.handle('captures-duplicates', ()=>({groups:[['0','1']],missing:[]}))
    ipcMain.handle('captures-export', (_event, ids) => {
      exported = ids
      return { count: ids.length, destination: 'synthetic' }
    })
    ipcMain.handle('captures-image', (_event, id) => {
      // The preview deliberately exercises the missing-file error path.
      if (id === '26') throw new Error('原图文件缺失（预期测试场景）')
      return sample.toDataURL()
    })
    ipcMain.handle('captures-copy', (_event, id) => { copied = id; return true })
    ipcMain.handle('captures-update', (_event, ids, patch) => {
      for (const record of records) if (ids.includes(record.id)) Object.assign(record, patch)
      return state
    })
    ipcMain.handle('captures-empty-trash', () => state) // Simulate cancel.
    win = new BrowserWindow({
      width: 1000, height: 700, show: false, frame: false,
      webPreferences: { preload: join(__dirname, '../dist-electron/preload.js'), contextIsolation: true, sandbox: true, backgroundThrottling: false }
    })
    const js = source => win.webContents.executeJavaScript(source).catch(error=>{throw new Error('Renderer check failed '+source.slice(0,160)+': '+error.message)})
    async function until(source) {
      for (let i = 0; i < 170; i++) {
        if (await js(source)) return
        await wait(30)
      }
      console.error(await js('document.querySelector(".capture-selection")?.textContent+" / "+document.querySelector(".studio")?.textContent'))
      throw new Error('Renderer timed out: ' + source)
    }
    const click = selector => js(`document.querySelector(${JSON.stringify(selector)}).click()`)
    const button = text => js(`Array.from(document.querySelectorAll('button')).find(el=>el.textContent.trim()===${JSON.stringify(text)}).click()`)
    async function screenshot(name) {
      await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))')
      await wait(250)
      const overflow = await js(`Array.from(document.querySelectorAll('.main-content,.capture-page,.capture-dialog,.capture-preview,.capture-preview-bottom')).filter(el=>el.clientWidth>0&&el.scrollWidth>el.clientWidth+2).map(el=>el.className)`)
      assert.deepEqual(overflow, [])
      if (process.env.CAPTURE_QA_PREVIEW === '1') await writeFile(join(output, name + '.png'), (await win.webContents.capturePage()).toPNG())
    }
    await win.loadFile(join(__dirname, '../dist/index.html'))
    await until('document.querySelectorAll(".capture-card").length === 24')
    await click('.capture-check')
    await until('document.querySelector(".capture-selection input").indeterminate')
    await button('下一页')
    await until('document.querySelectorAll(".capture-card").length === 3')
    await click('.capture-selection input')
    await until('document.querySelector(".capture-selection span").textContent.includes("4 张")')
    await button('批量导出原图')
    await until('document.querySelector(".capture-notice").textContent.includes("已导出 4 张")')
    assert.deepEqual(exported, ['0', '24', '25', '26'])
    await screenshot('selection')
    await click('.capture-selection input')
    await until('document.querySelector(".capture-selection span").textContent.includes("1 张")')
    await button('取消选择')
    await click('.capture-image-button')
    await until('document.querySelector("dialog[open] .capture-preview-image img")?.naturalWidth === 800')
    assert.ok(await js('document.querySelector(".capture-preview-image").clientHeight > 300'))
    await screenshot('preview')
    await js('document.querySelector("dialog").dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowLeft",bubbles:true}))')
    await until('document.querySelector(".capture-preview-nav span").textContent === "24 / 27"')
    await js('document.querySelector(".capture-preview-bottom input").dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowLeft",bubbles:true}))')
    assert.equal(await js('document.querySelector(".capture-preview-nav span").textContent'), '24 / 27')
    await click('.capture-preview-bottom button:nth-of-type(2)')
    await until('document.querySelector(".capture-preview-note")?.textContent.includes("已复制")')
    assert.equal(copied, '23')
    await button('下一张 →')
    await until('document.querySelector(".capture-preview-nav span").textContent === "25 / 27"')
    await button('下一张 →')
    await until('document.querySelector(".capture-preview-nav span").textContent === "26 / 27"')
    await button('下一张 →')
    await until('document.querySelector("dialog [role=alert]")?.textContent.includes("原图文件缺失")')
    await button('关闭 ×')
    await click('.capture-check')
    await js(`(()=>{const field=document.querySelector('input[type=search]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,'示例截图 2');field.dispatchEvent(new Event('input',{bubbles:true}))})()`)
    await until('document.querySelector(".capture-selection span").textContent.includes("0 张")')
    await click('.capture-check')
    await button('移入回收站')
    await until('document.querySelector(".capture-notice").textContent.includes("已移入回收站")')
    assert.equal(records.filter(record => record.deletedAt).length, 1)
    assert.equal(records[1].deletedAt > 0, true)
    await click('.capture-filter button:nth-child(3)')
    await button('清空回收站…')
    await wait(100)
    assert.equal(await js('document.body.textContent.includes("已清空回收站")'), false)
    await button('恢复')
    await until('document.querySelector(".capture-notice").textContent.includes("截图已恢复")')
    win.webContents.send('main-navigate', { nonce: 2, id: '0', filter: 'all' })
    await until('document.querySelector(".capture-preview-nav span")?.textContent === "1 / 27"')
    await until('document.querySelector("dialog[open] .capture-preview-image img")?.naturalWidth === 800')
    assert.equal(await js('!!document.querySelector("dialog [role=alert]")'), false)
    win.setContentSize(480, 650)
    await screenshot('narrow')
    await button('关闭 ×')
    await screenshot('narrow-library')
    // The panel has a new capture while the main window still has an old list.
    records.unshift({ ...records[0], id: 'new', title: '刚刚收到的图片' })
    win.webContents.send('main-navigate', { nonce: 3, id: 'new', filter: 'all' })
    await until('document.querySelector(".capture-preview-nav span")?.textContent === "1 / 28"')
    await until('document.querySelector("dialog[open] .capture-preview-image img")?.alt === "刚刚收到的图片"')
    assert.equal(requests, 2)
    win.setContentSize(1120, 780)
    await button('贴图到桌面')
    await until('document.querySelector(".capture-preview-note")?.textContent.includes("已贴到桌面")')
    assert.equal(pinId,'new')
    await button('识别文字')
    await until('document.querySelector(".ocr-result textarea")?.value === "HELLO 12345"')
    await until('!!document.querySelector(".ocr-mark")')
    if (process.env.CAPTURE_QA_PREVIEW === '1') {
      win.webContents.invalidate()
      await win.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true})
    }
    await screenshot('ocr')
    await click('.ocr-review')
    assert.equal(await js('document.querySelector(".ocr-result textarea").selectionEnd'),11)
    await js('document.querySelector(".ocr-result textarea").setSelectionRange(6,11)')
    await button('复制选中')
    await until('document.querySelector(".ocr-result p")?.textContent === "已复制选中文字"')
    assert.equal(copiedText,'12345')
    await button('复制全文')
    await until('document.querySelector(".ocr-result p")?.textContent === "已复制全部文字"')
    assert.equal(copiedText,'HELLO 12345')
    await js('(()=>{const e=document.querySelector(".ocr-result textarea"); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(e,"edited");e.dispatchEvent(new Event("input",{bubbles:true}))})()')
    await until('document.querySelector(".ocr-result textarea")?.value==="edited"')
    await button('还原')
    await until('document.querySelector(".ocr-result textarea")?.value==="HELLO 12345"')
    await js('(()=>{const e=document.querySelector(".ocr-result select");e.value="fine";e.dispatchEvent(new Event("change",{bubbles:true}))})()')
    await button('重新识别')
    await until('document.querySelector(".ocr-result")?.getAttribute("aria-busy")==="true"')
    await click('.ocr-result .ocr-bar button')
    await until('document.querySelector(".ocr-result p")?.textContent==="已取消识别。"')
    await wait(80)
    assert.ok(canceled)
    assert.equal(await js('document.querySelector(".ocr-result textarea").value'),'HELLO 12345')
    win.setContentSize(480,650)
    await screenshot('ocr-narrow')
    win.setContentSize(1120,780)
    await button('收起识别')
    await button('标注与裁剪')
    await until('document.querySelector(".studio header span")?.textContent==="800 × 480"')
    const stroke=async()=>{
      const box=await js('(()=>{const {x,y,width,height}=document.querySelector(".studio-stage canvas:last-child").getBoundingClientRect();return {x,y,width,height}})()')
      const coord=p=>({x:Math.round(box.x+box.width*p),y:Math.round(box.y+box.height*p)})
      win.webContents.sendInputEvent({type:'mouseDown',button:'left',clickCount:1,...coord(.25)})
      win.webContents.sendInputEvent({type:'mouseMove',button:'left',...coord(.75)})
      win.webContents.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,...coord(.75)})
      await wait(100)
    }
    for(const action of ['箭头','矩形','遮盖','马赛克','裁剪']){
      await button(action)
      await stroke()
      await until('!document.querySelector(".studio header button.capture-primary").disabled')
      if(action==='裁剪')break
      await button('撤销')
      await until('document.querySelector(".studio header button.capture-primary").disabled')
    }
    await screenshot('cropped')
    await button('另存为新截图')
    await until('!document.querySelector(".studio")')
    assert.ok(Math.abs(outputSize.width-400)<3 && Math.abs(outputSize.height-240)<3)
    await click('.capture-filter button:nth-child(4)')
    await until('!!document.querySelector(".capture-burst")')
    await click('.capture-card:nth-child(1) .capture-check')
    await click('.capture-card:nth-child(2) .capture-check')
    await until('document.querySelector(".capture-selection span").textContent.includes("2 张")')
    await button('拼接图片')
    await until('document.querySelector(".studio header span")?.textContent==="800 × 960"')
    await button('横向')
    await until('document.querySelector(".studio header span")?.textContent==="1600 × 480"')
    await click('.studio-order button:last-child')
    await screenshot('stitched')
    await button('另存为新截图')
    await until('!document.querySelector(".studio")')
    assert.deepEqual(outputSize,{width:1600,height:480})
    assert.ok(await js('document.querySelector("#gallery-options").hidden'))
    await click('[aria-controls=gallery-options]')
    await until('!document.querySelector("#gallery-options").hidden')
    await button('查找重复')
    await until('document.querySelectorAll(".capture-card").length===2')
    await button('图库设置')
    await until('!!document.querySelector(".capture-prefs[open]")')
    await screenshot('preferences')
    await button('保存设置')
    await until('!document.querySelector(".capture-prefs")')
    await js('(()=>{const p=document.querySelector(".capture-monitor select");p.value="10";p.dispatchEvent(new Event("change",{bubbles:true}))})()')
    await until('document.querySelector(".capture-monitor strong")?.textContent.includes("隐私暂停")')
    await button('恢复之前的设置')
    await until('document.querySelector(".capture-monitor strong")?.textContent.includes("正在收集")')
    console.log(JSON.stringify({ passed: true, studio:true,privacy:true,controls:true, crossPageExport: exported.length, previewNavigation: true, missingImage: true, canceledTrash: true, openNewCapture: true, requests }))
  } catch (error) {
    exitCode = 1
    console.error(error)
  } finally {
    win?.destroy()
    app.exit(exitCode)
  }
}).catch(error => { console.error(error); app.exit(1) })
