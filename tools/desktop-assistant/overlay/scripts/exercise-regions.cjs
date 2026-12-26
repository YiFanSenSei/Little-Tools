// Off-screen selection and scroll simulation. No system input is sent.
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { PassThrough } = require('node:stream')
const wait = ms => new Promise(r => setTimeout(r, ms))
function scrollStub(args, options) {
  if (!options?.env?.ASSISTANT_SCROLL_BOX) throw Error('Unexpected process request')
  assert.ok(args.includes('-NonInteractive'))
  const worker = new EventEmitter()
  worker.stdin = new PassThrough()
  worker.stdout = new PassThrough()
  worker.kill = () => {
    worker.killed = true
  }
  worker.stdin.on('data', chunk => {
    const line = chunk.toString().trim()
    assert.ok(['sample', 'step'].includes(line))
    if (line === 'step') scrollStub.steps++
    setImmediate(() => {
      if (!worker.killed) worker.stdout.write('ok\n')
    })
  })
  return worker
}
scrollStub.steps = 0
async function exercise({ js, until, api, windows }) {
  const previous = api.desktopCapturer.getSources
  const oldScreen = api.screen
  const [width, height] = [800, 600]
  api.screen = new Proxy(oldScreen, {
    get: (s, key) => {
      if (key === 'getDisplayNearestPoint')
        return () => ({ id: 71234, bounds: { x: 0, y: 0, width, height }, scaleFactor: 1 })
      if (key === 'dipToScreenRect') return (_w, r) => r
      return s[key]
    },
  })
  const resources = []
  function image(n) {
    const pixels = Buffer.alloc(width * height * 4, 255)
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const z = y + n
        const at = 4 * (y * width + x)
        pixels[at] = (z * 19 + x * 7) % 251
        pixels[at + 1] = (z * x + z * 3) % 211
        pixels[at + 2] = (z * 3 + x * 2) % 239
      }
    return api.nativeImage.createFromBitmap(pixels, { width, height })
  }
  for (const n of [0, 60, 120]) resources.push(image(n))
  api.desktopCapturer.getSources = async () => [
    { display_id: '71234', thumbnail: resources[Math.min(scrollStub.steps, 2)] },
  ]
  const go = async mode => {
    await js('window.currentRegion=window.electronAPI.region("' + mode + '",true);void 0')
    const get = () =>
      windows.find(
        t =>
          !t.window.isDestroyed() && t.options.webPreferences?.additionalArguments?.includes('--crop-window')
      )?.window
    await until(() => !!get(), 'isolated selector for ' + mode)
    const inspect = src => get().webContents.executeJavaScript(src)
    await until(() => inspect('document.querySelector(".region10 canvas")?.width===800'), 'frozen display')
    assert.equal(await inspect('typeof window.electronAPI'), 'undefined')
    await inspect(`(()=>{
      const zone=document.querySelector('.region10')
      zone.setPointerCapture=()=>{}
      for(const [name,x,y] of [['pointerdown',40,70],['pointermove',340,310],['pointerup',340,310]])
        zone.dispatchEvent(new PointerEvent(name,{clientX:x,clientY:y,bubbles:true,button:0,pointerId:1}))
    })()`).catch(() => {})
    if (mode === 'long') {
      await wait(75)
      await inspect('window.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter"}))')
    }
    return js('window.currentRegion')
  }
  try {
    const sample = await go('color')
    assert.deepEqual(sample.color, [
      (310 * 3 + 340 * 2) % 239,
      (310 * 340 + 310 * 3) % 211,
      (310 * 19 + 340 * 7) % 251,
    ])
    const text = await go('text')
    assert.deepEqual(api.nativeImage.createFromBuffer(Buffer.from(text.image)).getSize(), {
      width: 300,
      height: 240,
    })
    const result = await go('long')
    const capture = api.nativeImage.createFromBuffer(Buffer.from(result.image))
    assert.deepEqual(capture.getSize(), { width: 300, height: 360 }, result.message)
    assert.equal(scrollStub.steps, 3)
    assert.ok(capture.toBitmap().equals(image(0).crop({ x: 40, y: 70, width: 300, height: 360 }).toBitmap()))
    console.log('Color, crop and 3-frame long screenshot match synthetic source at every pixel.')
  } finally {
    api.screen = oldScreen
    api.desktopCapturer.getSources = previous
  }
  await checkRenderedPages(require('electron').BrowserWindow, await import('../electron/scroll-match.mjs'))
}
module.exports = { scrollStub, exercise }

// Exercise real scrolling and Chromium's text rasterization. All content is generated offline.
async function checkRenderedPages(BrowserWindow, match) {
  const { alignRows, sampleRows } = match
  const win = new BrowserWindow({
    width: 660,
    height: 510,
    frame: false,
    show: false,
    paintWhenInitiallyHidden: true,
    webPreferences: {
      partition: 'local-scroll-test',
      sandbox: true,
      contextIsolation: true,
      backgroundThrottling: false,
    },
  })
  const js = source => win.webContents.executeJavaScript(source)
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
  try {
    for (const layout of ['article', 'chat']) {
      const text = [
        '收到两份附件，先核对周报截图。',
        'The first draft includes the new schedule.',
        '取色后可以先复制色值，再继续核对下一组图片。',
        '今天的工作已完成。',
        '明天下午讨论修订细节，先保留当前的顺序。',
        'Can you send me the notes from our last meeting?',
        '请先检查第 3 页的表格和附件。',
      ]
      const paragraphs = Array.from(
        { length: 42 },
        (_, i) => '<p>' + (i + 1) + ' · ' + text[(i * 5) % text.length] + '</p>'
      ).join('')
      const page = `<!doctype html><meta charset="utf-8"><style>
        *{box-sizing:border-box}body{margin:0;background:#f2f5f9;color:#192035;font:17px/1.5 "Segoe UI",sans-serif}
        ::-webkit-scrollbar{display:none}header,footer{position:fixed;width:100%;background:white;padding:12px 20px;z-index:1}
        header{top:0;border-bottom:1px solid #aaa}footer{bottom:0;border-top:1px solid #aaa}
        main{padding:72px 24px;background:#f5f8fd}p{margin:0 0 17px}
        .chat p{background:white;border-radius:13px;width:fit-content;max-width:68%;padding:9px 14px}
        .chat p:nth-child(even){background:#d8f3de;margin-left:auto}
        </style><header>资料整理 &nbsp; / &nbsp; 12</header><main class="${layout}">${paragraphs}</main><footer>工作记录</footer>`
      await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(page))
      const css = await js('document.fonts.ready.then(()=>innerHeight)')
      let earlier,
        start = 0
      for (const at of [0, 120, 286, 490]) {
        await js('window.scrollTo(0,' + at + ')')
        await pause(230)
        win.webContents.invalidate()
        let image
        // A hidden renderer can have an empty compositor surface on its first paint.
        for (let i = 0; i < 6; i++) {
          await pause(95)
          image = await win.webContents
            .capturePage(undefined, { stayHidden: true, stayAwake: true })
            .catch(() => null)
          if (i > 0 && image && !image.isEmpty()) break
        }
        assert.ok(image && !image.isEmpty(), layout + ' rendered frame')
        const { width, height } = image.getSize()
        const pixels = image.toBitmap()
        const scale = Math.round((height / css) * 100) / 100
        const rows = sampleRows(pixels, width, height)
        const y = await js('window.scrollY')
        if (earlier) {
          const result = alignRows(earlier, rows)
          const expected = (y - start) * scale
          assert.equal(result.status, 'ok', layout + ' frame at ' + at)
          assert.ok(Math.abs(result.shift - expected) <= 1, layout + ' scroll distance')
          assert.ok(
            result.seam > 48 * scale && result.seam + result.shift < height - 48 * scale,
            layout + ' fixed bars'
          )
        }
        earlier = rows
        start = y
      }
    }
  } finally {
    win.destroy()
  }
  console.log('Rendered article and chat with fixed headers and footers passed.')
}
