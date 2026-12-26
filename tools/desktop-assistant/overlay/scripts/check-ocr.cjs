// Invoked by check-system-tools.cjs --ocr. This exercises the actual preload,
// main process, model files and renderer with an isolated screenshot library.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
module.exports = async ({ win, js, until, click, has, output }) => {
  const call = (method, ...args) =>
    js('window.electronAPI[' + JSON.stringify(method) + '](...' + JSON.stringify(args) + ')')
  win.setContentSize(1120, 780)
  const norm = (t) => t.normalize('NFKC').replace(/\s+/g, '')
  const image = await js(`(()=>{
    const c=document.createElement('canvas')
    c.width=680;c.height=360
    const g=c.getContext('2d')
    g.fillStyle='#f9fbff';g.fillRect(0,0,680,360)
    g.fillStyle='#242c49';g.font='bold 27px "Microsoft YaHei"';g.fillText('项目周报',36,54)
    g.strokeStyle='#dce4ed';g.beginPath();g.moveTo(36,82);g.lineTo(644,82);g.stroke()
    g.fillStyle='#273855';g.font='19px "Microsoft YaHei"'
    g.fillText('会议时间 2026-12-26 14:30',36,131)
    g.fillText('本周已完成 18 项工作',36,177)
    g.fillText('下一步  复核文档和导出数据',36,221)
    g.fillStyle='#2b416d';g.fillRect(36,259,608,63)
    g.font='16px "Microsoft YaHei"';g.fillStyle='#fff'
    g.fillText('Project Alpha   进度 85%',54,296)
    return c.toDataURL()
  })()`)
  const id = await call('capturesDerived', image, false)
  const value = await call('capturesOCR', id)
  assert.equal(value.engine, 'PP-OCRv6')
  for (const wanted of ['项目周报', '2026-12-26', '14:30', '18项工作', '复核文档', 'Alpha', '85%'])
    assert.ok(norm(value.text).includes(wanted), 'Missing ' + wanted)
  assert.match(value.text, /会议时间 +2026-12-26 +14:30/)
  assert.match(value.text, /本周已完成 +18 +项工作/)
  assert.match(value.text, /下一步 +复核文档/)
  for (const b of value.boxes)
    assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.width <= 680 && b.y + b.height <= 360)
  assert.equal((await call('textIndex', 'status')).count, 0)
  await click('.sidebar-nav .nav-item:nth-child(1)')
  await until(() => has('.capture-title'), 'demo screenshot')
  await click('.capture-title')
  const byName = (name) =>
    js(
      'Array.from(document.querySelectorAll(".capture-preview button")).find(b=>b.textContent.trim()===' +
        JSON.stringify(name) +
        ').click()'
    )
  await until(() => has('.capture-preview-image img'), 'image loaded')
  await byName('识别文字')
  await until(
    () => js('document.querySelector(".ocr-result textarea")?.value.includes("Alpha")'),
    'local recognition'
  )
  await until(() => has('.ocr-mark'), 'original coordinates')
  await click('.ocr-mark')
  assert.equal(
    norm(
      await js(
        'window.getSelection().toString() || document.querySelector(".ocr-result textarea").value.split("\\n")[0]'
      )
    ),
    '项目周报'
  )
  await wait(480)
  if (process.env.CAPTURE_QA_PREVIEW === '1') {
    win.webContents.invalidate()
    await win.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true })
    await wait(270)
    fs.writeFileSync(
      path.join(output, 'ocr-review.png'),
      (await win.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true })).toPNG()
    )
    console.log('OCR preview: ' + path.basename(output))
  }
  // Draw from the bottom-right back to the top-left after zooming in.
  // All input is sent only to the test window's own renderer.
  await click('.ocr-region')
  await until(() => has('.ocr-hint'), 'region hint')
  await js('document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}))')
  await until(async () => !(await has('.ocr-hint')), 'cancel selection without closing preview')
  await click('[aria-label="放大原图"]')
  await click('.ocr-region')
  const page = await js(
    '(()=>{const p=document.querySelector(".ocr-page"),r=p.getBoundingClientRect();return [r.left,r.top,r.width/680,r.height/360]})()'
  )
  const send = (type, x, y) =>
    win.webContents.sendInputEvent({
      type,
      x: Math.round(page[0] + x * page[2]),
      y: Math.round(page[1] + y * page[3]),
      button: 'left',
      clickCount: 1,
      modifiers: type === 'mouseMove' ? ['leftButtonDown'] : [],
    })
  send('mouseDown', 336, 149)
  await wait(50)
  send('mouseMove', 21, 94)
  await until(() => has('.ocr-frame'), 'rubber band')
  send('mouseUp', 21, 94)
  await until(() => has('.ocr-full'), 'region result')
  const cropped = await js('document.querySelector(".ocr-result textarea").value')
  assert.equal(norm(cropped), '会议时间2026-12-2614:30')
  const top = await js('parseFloat(document.querySelector(".ocr-mark").style.top)')
  assert.ok(top > 23 && top < 40, 'region marks map to the original')
  await click('[aria-label="适应宽度"]')
  if (process.env.CAPTURE_QA_PREVIEW === '1') {
    await wait(320)
    await win.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true })
    await wait(240)
    fs.writeFileSync(
      path.join(output, 'ocr-region.png'),
      (await win.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true })).toPNG()
    )
  }
  await click('.ocr-full')
  await until(
    () =>
      js(
        'document.querySelector(".ocr-result textarea")?.value.includes("Alpha")&&!document.querySelector(".ocr-frame")'
      ),
    'restore full image'
  )
  assert.equal((await call('textIndex', 'status')).count, 0)
  await byName('关闭 ×')
  await call('textIndex', 'build', [id])
  await until(async () => !(await call('textIndex', 'status')).running, 'index finish')
  assert.deepEqual(await call('searchOCR', '复核文档'), [id])
  await call('textIndex', 'clear')
  await call('workOpen', 'screen-text')
  await until(() => has('[aria-label="识别原文"]'), 'screen-text tool')
  await js(`(async()=>{
    const image=await (await fetch(${JSON.stringify(image)})).blob()
    const data=new DataTransfer()
    data.items.add(new File([image],'sample.png',{type:'image/png'}))
    window.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}))
  })()`)
  await until(
    () => js('document.querySelector("[aria-label=识别原文]")?.value.includes("Alpha")'),
    'image paste'
  )
  assert.equal(fs.readdirSync(path.join(output, 'ocr-transient')).length, 0)
  const denial = await js(`(async()=>{
    const api=window.electronAPI
    const job=api.capturesOCR(${JSON.stringify(id)},'fine','pause-test').then(()=>false,()=>true)
    await api.capturesConfigure({pausedUntil:-1})
    const denied=await api.capturesOCR(${JSON.stringify(id)}).then(()=>false,()=>true)
    return [await job,denied]
  })()`)
  assert.deepEqual(denial, [true, true])
  await call('capturesConfigure', { pausedUntil: 0 })
  const fresh = await call('capturesOCR', id, 'fine')
  assert.equal(fresh.engine, 'PP-OCRv6')
  assert.ok(norm(fresh.text).includes('项目周报'))
  console.log(
    'Local OCR passed: original coordinates, zoomed selection, preview, index, paste, cleanup, privacy pause and resume.'
  )
}
