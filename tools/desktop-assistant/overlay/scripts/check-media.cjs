// Isolated, generated color blocks and silence. No screen, microphone or real media.
const { app, BrowserWindow } = require('electron')
const { join } = require('node:path')
const fs = require('node:fs')
const assert = require('node:assert/strict')
const root = join(__dirname, '..')
const dir = join(root, 'data', 'tests', 'media-' + process.pid)
fs.mkdirSync(dir, { recursive: true })
app.setPath('userData', dir)
app.commandLine.appendSwitch('disable-background-networking')
const timeout = setTimeout(() => {
  console.error('Media timed out')
  app.exit(1)
}, 120000)
app
  .whenReady()
  .then(async () => {
    const { detectOutput } = await import('../electron/media-rules.mjs')
    const files = fs.readdirSync(join(root, 'dist', 'assets'))
    const worker = files.find(name => name.startsWith('media-worker-') && name.endsWith('.js'))
    assert.ok(worker)
    const win = new BrowserWindow({
      show: false,
      webPreferences: {
        partition: 'media-test',
        contextIsolation: true,
        sandbox: true,
        backgroundThrottling: false,
      },
    })
    win.webContents.session.setDisplayMediaRequestHandler((_req, done) => done(null))

    await win.loadFile(join(root, 'dist/index.html'), { query: { view: 'recorder' } })
    const js = src => win.webContents.executeJavaScript(src)
    await js(`
    window.transcode=async(name,format)=>{
      const worker=new Worker('./assets/${worker}',{type:'module'})
      try{
        const data=await new Promise((ok,bad)=>{
          worker.onmessage=e=>{
            if(e.data.error)bad(Error(e.data.error))
            if(e.data.bytes)ok(e.data.bytes)
          }
          worker.onerror=e=>bad(Error(e.message))
          worker.postMessage({name,format,bytes:window.files[name],quality:'normal'})
        })
        window.files['result.'+format]=data
        return {size:data.length,head:Array.from(data.slice(0,24))}
      }finally{worker.terminate()}
    }
    window.files={}
    const wav=new Uint8Array(16428)
    const info=new DataView(wav.buffer)
    const part=(offset,word)=>wav.set(new TextEncoder().encode(word),offset)
    part(0,'RIFF');info.setUint32(4,wav.length-8,true);part(8,'WAVEfmt ');info.setUint32(16,16,true)
    info.setUint16(20,1,true);info.setUint16(22,1,true);info.setUint32(24,16000,true);info.setUint32(28,32000,true)
    info.setUint16(32,2,true);info.setUint16(34,16,true);part(36,'data');info.setUint32(40,wav.length-44,true)
    window.files['blank.wav']=wav
    window.scene=document.createElement('canvas')
    scene.width=160;scene.height=120
    const ctx=scene.getContext('2d')
    ctx.fillStyle='#2764bf';ctx.fillRect(0,0,160,120)
    void 0
  `)
    await js(`(async()=>{
    const image=await new Promise(resolve=>scene.toBlob(resolve))
    window.files['test.png']=new Uint8Array(await image.arrayBuffer())
  })()`)
    // A deterministic video stream independent of window visibility, graphics drivers and wall time.
    const Core = require(require.resolve('@ffmpeg/core', { paths: [root] }))
    global.self = { location: { href: 'file:///synthetic/' } }
    const ff = await Core({
      wasmBinary: fs.readFileSync(require.resolve('@ffmpeg/core/wasm', { paths: [root] })),
    })
    ff.setLogger(() => {})
    const pixels = Buffer.alloc(160 * 120 * 3 * 9)
    for (let i = 0; i < pixels.length; i += 3) pixels[i] = Math.floor(i / (160 * 120 * 3)) * 15
    ff.FS.writeFile('color.rgb', pixels)
    assert.equal(
      ff.exec(
        '-loglevel',
        'error',
        '-f',
        'rawvideo',
        '-pixel_format',
        'rgb24',
        '-video_size',
        '160x120',
        '-framerate',
        '12',
        '-i',
        'color.rgb',
        '-pix_fmt',
        'yuv420p',
        '-c:v',
        'libx264',
        '-threads',
        '1',
        'sample.mp4'
      ),
      0
    )
    const video = ff.FS.readFile('sample.mp4')
    await js("window.files['silent.mp4']=new Uint8Array(" + JSON.stringify(Array.from(video)) + ');void 0')
    const bad = []
    for (const [src, types] of [
      ['test.png', ['png', 'jpg', 'bmp', 'webp']],
      ['blank.wav', ['mp3', 'wav', 'flac', 'm4a', 'ogg']],
      ['silent.mp4', ['mp4', 'webm', 'gif', 'jpg']],
    ]) {
      for (const ext of types) {
        try {
          const result = await js('window.transcode("' + src + '","' + ext + '")')
          assert.ok(result.size > 30 && detectOutput(new Uint8Array(result.head), ext), ext)
          console.log(src, ext, result.size)
        } catch (e) {
          console.error(src, ext, e.message)
          bad.push(ext)
        }
      }
    }
    assert.deepEqual(bad, [])
    const back = await js("window.transcode('result.webm','mp4')")
    assert.ok(back.size > 180)
    const dims = await js(`(async()=>{
    const img=await createImageBitmap(new Blob([files['result.jpg']]))
    const audio=await new OfflineAudioContext(1,8000,16000).decodeAudioData(files['result.mp3'].slice().buffer)
    const v=document.createElement('video')
    v.src=URL.createObjectURL(new Blob([files['result.mp4']],{type:'video/mp4'}))
    await new Promise((ok,bad)=>{v.onloadedmetadata=ok;v.onerror=bad;setTimeout(bad,5000)})
    return [img.width,img.height,v.videoWidth,v.videoHeight,audio.duration>0]
  })()`)
    assert.deepEqual(dims, [160, 120, 160, 120, true])
    console.log('13 media conversions passed. Image, silent audio and video decoded.')
    clearTimeout(timeout)
    win.destroy()
    app.exit(0)
  })
  .catch(e => {
    console.error(e.stack)
    app.exit(1)
  })
