// No desktop or microphone permission. Use a generated frame stream instead.
const { app, BrowserWindow, ipcMain } = require('electron')
const { strict: assert } = require('node:assert')
const { setTimeout: pause } = require('node:timers/promises')
const { join } = require('node:path')
const { mkdirSync } = require('node:fs')
const dir = join(__dirname, '../data/tests', 'record-' + process.pid)
mkdirSync(dir, { recursive: true })
app.setPath('userData', dir)
app.on('window-all-closed', () => {})
app
  .whenReady()
  .then(async () => {
    const formats = []
    const results = []
    let win,
      rolled = 0
    ipcMain.on('record-control', (_event, command) => {
      if (command === 'rolling') rolled++
    })
    ipcMain.handle('record-save', (_event, type, bytes) => {
      results.push({ type, bytes: Buffer.from(bytes) })
      return true
    })
    for (const kind of ['gif', 'mp4']) {
      win = new BrowserWindow({
        width: 800,
        height: 480,
        frame: false,
        show: false,
        webPreferences: {
          preload: join(__dirname, '../dist-electron/preload.js'),
          sandbox: true,
          contextIsolation: true,
          backgroundThrottling: false,
          partition: 'synthetic-' + kind,
          additionalArguments: ['--record-window'],
        },
      })
      win.webContents.session.setDisplayMediaRequestHandler((_req, done) => done(null))
      await win.loadFile(join(__dirname, '../dist/index.html'), { query: { view: 'recorder' } })
      const execute = src => win.webContents.executeJavaScript(src)
      for (let n = 0; n < 60 && !(await execute('!!document.querySelector(".rec8-zone")')); n++)
        await pause(50)
      await execute(`
      const scene=document.createElement('canvas')
      scene.width=innerWidth;scene.height=innerHeight
      const ctx=scene.getContext('2d')
      let step=0
      const tick=setInterval(()=>{ctx.fillStyle='white';ctx.fillRect(0,0,innerWidth,innerHeight);
        ctx.fillStyle='navy';ctx.fillRect(80+step++%40,52,74,64)},40)
      const stream=scene.captureStream(24)
      Object.defineProperty(navigator.mediaDevices,'getDisplayMedia',{value:async()=>stream})
      const zone=document.querySelector('.rec8-zone')
      zone.setPointerCapture=()=>{}
      for(const [event,clientX,clientY] of [['pointerdown',40,30],['pointermove',300,190],['pointerup',300,190]])
        zone.dispatchEvent(new PointerEvent(event,{bubbles:true,clientX,clientY,button:0,pointerId:2}))
      const menu=document.querySelector('select')
      menu.value='${kind}';menu.dispatchEvent(new Event('change',{bubbles:true}))
    `)
      await pause(100)
      await execute('document.querySelector(".rec8-actions button").click()')
      for (let n = 0; n < 100 && !(await execute('!!document.querySelector(".rec8.record")')); n++)
        await pause(60)
      await pause(850)
      const phase = await execute('document.body.textContent')
      assert.ok(phase.includes('停止并保存'), phase)
      await execute('document.querySelector(".rec8-actions button").click()')
      for (let n = 0; n < 100 && results.length === formats.length; n++) await pause(90)
      const result = results[formats.length]
      assert.ok(result, await execute('document.body.textContent'))
      assert.equal(result.type, kind)
      assert.ok(result.bytes.length > 200)
      assert.equal(await execute('stream.active'), false)
      const data = result.bytes
      if (kind === 'gif') {
        assert.equal(data.toString('ascii', 0, 4), 'GIF8')
        assert.equal(data.readUInt16LE(6), 260)
        assert.equal(data.readUInt16LE(8), 160)
      } else {
        assert.equal(data.toString('ascii', 4, 8), 'ftyp')
        const dimensions = await execute(`(async()=>{
        const v=document.createElement('video')
        v.src='data:video/mp4;base64,${data.toString('base64')}'
        await new Promise((ok,bad)=>{v.onloadedmetadata=ok;v.onerror=bad;setTimeout(bad,5000)})
        return [v.videoWidth,v.videoHeight]
      })()`)
        assert.deepEqual(dimensions, [260, 160])
      }
      formats.push({ kind, size: data.length, width: 260, height: 160 })
      win.destroy()
    }
    assert.equal(rolled, 2)
    console.log(JSON.stringify({ passed: true, syntheticRecording: formats }))
    app.exit(0)
  })
  .catch(error => {
    console.error(error)
    app.exit(1)
  })
