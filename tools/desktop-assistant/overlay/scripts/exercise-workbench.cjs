// Use only the synthetic profile created by check-system-tools.cjs.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const wait = ms => new Promise(r => setTimeout(r, ms))
module.exports = async ({ js, click, has, until, output, windows, api, win, handleFileDrop }) => {
  const call = (method, ...args) =>
    js('window.electronAPI[' + JSON.stringify(method) + '](...' + JSON.stringify(args) + ')')
  const open = async id => {
    await call('workOpen', id)
    await until(() => has('[data-work=' + id + ']'), 'launch ' + id)
  }
  const main = async () => {
    await click('.bench10 .back10')
    await until(() => has('.hub9-card'), 'return from workbench')
  }
  const set = (sel, value) =>
    js(`(()=>{const input=document.querySelector(${JSON.stringify(sel)})
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input),"value").set.call(input,${JSON.stringify(value)})
    input.dispatchEvent(new Event("input",{bubbles:true}));input.dispatchEvent(new Event("change",{bubbles:true}))
  })()`)
  const row = await js(`(async()=>{
    const c=document.createElement('canvas')
    c.width=420;c.height=240
    const ctx=c.getContext('2d')
    ctx.fillStyle='white';ctx.fillRect(0,0,c.width,c.height)
    ctx.fillStyle='#1c5fa0';ctx.fillRect(60,65,300,135)
    ctx.font='28px Arial';ctx.fillStyle='#1b1c1d';ctx.fillText('Open the file',70,44)
    const first=await window.electronAPI.capturesDerived(c.toDataURL(),false)
    ctx.fillStyle='#33ad66';ctx.fillRect(80,90,250,80)
    const second=await window.electronAPI.capturesDerived(c.toDataURL(),false)
    return [first,second]
  })()`)
  assert.notEqual(row[0], row[1])
  const original = row.map(id => path.join(output, 'captures/images', id + '.png'))
  assert.ok(original.every(p => fs.existsSync(p)))
  const groups = await call('groups', 'save', { title: 'Demo', ids: row })
  assert.deepEqual(groups[0].ids, row)
  await call('capturesUpdate', [row[0]], { deletedAt: Date.now() })
  assert.deepEqual((await call('groups', 'list'))[0].missing, [1])
  await call('capturesUpdate', [row[0]], { deletedAt: null })
  assert.deepEqual((await call('groups', 'list'))[0].ids, row)
  await call('handoff', 'gallery', row, 'file-shelf')
  await until(() => has('.entry10 .file10'), 'shelf')
  await until(() => js('document.querySelectorAll(".preview10[src]").length===2'), 'named gallery references')
  const references = await call('shelf', 'list')
  assert.equal(references.length, 2)
  assert.ok(!references[0].path)
  // Check the renderer, IPC and native payload without dragging files onto the user's desktop.
  const seen = []
  const web = win.webContents
  const prev = Object.getOwnPropertyDescriptor(web, 'startDrag')
  Object.defineProperty(web, 'startDrag', { configurable: true, value: options => seen.push(options) })
  try {
    await js('document.querySelectorAll(".entry10 input")[1].click()')
    await js('document.querySelectorAll(".entry10 input")[0].click()')
    await until(
      () => js('document.querySelectorAll(".entry10 input:checked").length===2'),
      'reverse selection'
    )
    await js(
      `document.querySelector('.bar10 button[draggable=true]').dispatchEvent(new DragEvent('dragstart',{bubbles:true,cancelable:true}))`
    )
    await until(() => seen.length === 1, 'native drag received')
    assert.deepEqual(seen[0].files, [...original].reverse())
    assert.equal(seen[0].icon.isEmpty(), false)
  } finally {
    if (prev) Object.defineProperty(web, 'startDrag', prev)
    else delete web.startDrag
  }
  const dest = path.join(output, 'copies')
  fs.mkdirSync(dest)
  const previous = api.dialog.showOpenDialog
  api.dialog.showOpenDialog = async () => ({ filePaths: [dest], canceled: false })
  try {
    for (let i = 0; i < 2; i++)
      assert.match(
        await call(
          'shelf',
          'copy',
          references.map(i => i.id)
        ),
        /2 \/ 2/
      )
    assert.equal(fs.readdirSync(dest).length, 4)
  } finally {
    api.dialog.showOpenDialog = previous
  }
  await call('shelf', 'clear')
  assert.ok(original.every(p => fs.existsSync(p)))
  await call('capturesUpdate', [row[0]], { title: '测试截图' })
  await call('handoff', 'gallery', [row[0]], 'cutout')
  await until(
    () => js('document.querySelector("[data-work=cutout] .picture10 canvas")?.width===420'),
    'cutout source'
  )
  await until(
    () =>
      js(
        'document.querySelector("[data-work=cutout] .picture10 canvas")?.getContext("2d").getImageData(4,5,1,1).data[3]===0'
      ),
    'cutout transparent pixels'
  )
  assert.equal(await js('document.querySelector(".origin10").textContent'), '截图库 · 测试截图')
  assert.equal(await js('document.querySelector(".bench10 input[type=file]").hidden'), true)
  assert.ok(
    await js(
      'document.querySelector(".picture10 canvas").getContext("2d").getImageData(96,80,1,1).data[3]===255'
    )
  )
  await call('handoff', 'gallery', [row[1]], 'color-pick')
  await until(
    () => js('document.querySelector("[data-work=color-pick] .picture10 canvas")?.width===420'),
    'pick source'
  )
  await js(`(()=>{const el=document.querySelector('.picture10 canvas'),r=el.getBoundingClientRect()
    el.dispatchEvent(new PointerEvent("pointerdown",{bubbles:true,clientX:r.x+r.width/2,clientY:r.y+r.height/2}))})()`)
  await until(() => js('document.body.textContent.includes("#33AD66")'), 'pick exact color')
  await main()
  await click('[aria-label="置顶文件中转站"]')
  await until(() => has('[aria-label="取消置顶文件中转站"]'), 'favorites')
  await open('omni-search')
  await set('.bench10 input[type=search]', '计算器')
  await until(
    () => js('Array.from(document.querySelectorAll(".hits10 strong")).some(e=>e.textContent==="计算器")'),
    'launcher search'
  )
  await main()
  await open('tomato')
  assert.equal((await call('focusClock', 'start')).state, 'running')
  await main()
  assert.equal((await call('focusClock', 'pause')).state, 'paused')
  assert.equal((await call('focusClock', 'reset')).state, 'ready')
  await open('media-lab')
  await until(() => has('[data-work=media-lab] input[type=file][hidden]'), 'use custom picker')
  await call('handoff', 'gallery', [row[0]], 'media-lab')
  await until(
    () => js('document.querySelector("[data-work=media-lab] h3")?.textContent==="截图库 · 测试截图"'),
    'media handoff label'
  )
  await main()
  await open('long-shot')
  await main()
  await open('screen-text')
  await until(() => has('[aria-label="识别原文"]'), 'translation input')
  await until(() => has('.model10[data-ready=false] button:enabled'), 'language installer visible')
  await set('[aria-label="识别原文"]', 'Only in this fixture')
  await call('capturesConfigure', { pausedUntil: -1 })
  await until(() => has('.bench10 [data-paused]'), 'hide private input')
  assert.equal(await has('.bench10 textarea'), false)
  await call('capturesConfigure', { pausedUntil: 0 })
  await until(() => has('[aria-label="识别原文"]'), 'restore blank form')
  assert.equal(await js('document.querySelector(".bench10 textarea").value'), '')
  await main()
  await call('petPresetSelect', 'claude')
  await call('petConfigure', { habits: { buddy: 'gemini', clothes: 'snow', expression: 'smile' } })
  const surface = name =>
    windows.find(
      item => !item.window.isDestroyed() && item.window.webContents.getURL().includes('view=' + name)
    )?.window
  await until(() => !!surface('pet-buddy'), 'second pet')
  const buddy = surface('pet-buddy')
  await until(
    () =>
      buddy.webContents.executeJavaScript(
        'Number(document.querySelector(".portrait canvas")?.dataset.frame)>=60'
      ),
    'winter companion'
  )
  // The real main process owns the invitation timer and persists the frame budget.
  const settings = await call('petConfigure', { habits: { frameRate: 60 } })
  assert.equal(settings.habits.frameRate, 60)
  assert.equal(settings.habits.buddy, 'gemini')
  const invite = await call('petInteract', 'highfive')
  assert.equal(invite.life.action, 'highfive')
  assert.ok(invite.life.until)
  const stale = await call('petInteract', 'clap', invite.life.serial - 1)
  assert.equal(stale.life.serial, invite.life.serial)
  await wait(310)
  const answer = await call('petInteract', 'clap', invite.life.serial)
  assert.equal(answer.life.action, 'clap')
  assert.equal(answer.life.until, 0)
  assert.equal(answer.buddyAction, 'clap')
  assert.equal((await call('petInteract', 'clap', invite.life.serial)).life.serial, answer.life.serial)
  await wait(740)
  const startRound = await call('petInteract', 'peek')
  assert.equal(startRound.life.action, 'peek')
  const still = await call('petConfigure', { motion: false })
  assert.equal(still.life.until, 0)
  assert.equal(still.life.action, 'idle')
  await call('petConfigure', { motion: true, habits: { frameRate: 120 } })
  // Real IPC and window geometry, with synthetic cursor points.
  await wait(730)
  const leader = windows.find(
    item => !item.window.isDestroyed() && item.window.webContents.getURL().endsWith('view=pet')
  )?.window
  assert.ok(leader)
  const originalBounds = leader.getBounds()
  const initialSize = leader.getContentSize()
  const companionSize = buddy.getContentSize()
  const preference = (await call('petGet')).size
  const hold = async () => {
    await leader.webContents.executeJavaScript('window.electronAPI.petDragStart(false)')
    await until(() => leader.webContents.ipc.listenerCount('pet-motion-tick') > 0, 'movement signal')
  }
  const release = async () => leader.webContents.executeJavaScript('window.electronAPI.petDragEnd(false)')
  const game = await call('petInteract', 'toss')
  assert.equal(game.life.action, 'toss')
  await hold()
  api.cursor.x -= 92
  api.cursor.y -= 45
  const moved = await release()
  assert.ok(moved.moved && !moved.rub)
  assert.equal((await call('petGet')).life.until, 0)
  assert.equal(leader.webContents.ipc.listenerCount('pet-motion-tick'), 0)
  assert.notDeepEqual(leader.getBounds(), originalBounds)
  assert.equal((await release()).cancelled, true)
  // Win32 can expand a unity-size rectangle on each fractional-DPI round
  // trip. Check the actual viewport during motion, not just the preference.
  for (const direction of [-1, 1, -1, 1]) {
    await hold()
    for (let step = 0; step < 8; step++) {
      const [x, y] = leader.getPosition()
      api.cursor.x += direction * 9
      api.cursor.y += direction * 3
      await until(() => {
        const [a, b] = leader.getPosition()
        return x !== a || y !== b
      }, 'live drag tick')
      assert.deepEqual(leader.getContentSize(), initialSize, 'size during drag')
    }
    assert.ok((await release()).moved)
    assert.deepEqual(leader.getContentSize(), initialSize, 'size after snapping')
  }
  assert.equal((await call('petGet')).size, preference)
  await until(() => buddy.webContents.ipc.listenerCount('pet-motion-tick') === 0, 'buddy settled')
  assert.deepEqual(buddy.getContentSize(), companionSize, 'size after following')
  console.log('Window size stable during 32 drag updates, four releases and companion movement.')
  await hold()
  api.cursor.x -= 2
  assert.equal((await release()).moved, false)
  assert.equal(leader.webContents.ipc.listenerCount('pet-motion-tick'), 0)
  await wait(740)
  const waitForStar = await call('petInteract', 'peek')
  await call('petPresetSelect', 'gpt')
  const cleared = await call('petInteract', 'found', waitForStar.life.serial)
  assert.equal(cleared.life.until, 0)
  assert.equal(cleared.life.action, 'signature')
  assert.equal(cleared.life.affection, waitForStar.life.affection)
  await call('petPresetSelect', 'claude')
  const tempFiles = ['记录.txt', 'plans.csv'].map(name => path.join(output, name))
  for (const file of tempFiles) fs.writeFileSync(file, 'synthetic', { flag: 'wx' })
  const sender = buddy.webContents
  const drop = files => handleFileDrop({ sender, senderFrame: sender.mainFrame }, files, true)
  assert.match(await drop(tempFiles), /新增 2 项/)
  assert.match(await drop([tempFiles[1]]), /已在中转站/)
  const staged = await call('shelf', 'list')
  assert.deepEqual(
    staged.map(item => item.name),
    ['记录.txt', 'plans.csv']
  )
  assert.ok(staged.every(item => !item.path && !item.missing))
  assert.ok(await has('.hub9-card'))
  fs.appendFileSync(tempFiles[0], 'changed')
  fs.renameSync(tempFiles[1], tempFiles[1] + '.moved')
  assert.ok((await call('shelf', 'list')).every(item => item.missing))
  api.dialog.showOpenDialog = async () => ({ filePaths: [dest], canceled: false })
  try {
    assert.match(
      await call(
        'shelf',
        'copy',
        staged.map(item => item.id)
      ),
      /0 \/ 2/
    )
    assert.equal(fs.readdirSync(dest).length, 4)
  } finally {
    api.dialog.showOpenDialog = previous
  }
  await buddy.webContents.executeJavaScript('window.electronAPI.buddyGreet()')
  await wait(150)
  await buddy.webContents.executeJavaScript('window.electronAPI.petMenu()')
  await until(() => !!surface('pet-wheel'), 'open radial menu')
  const wheel = surface('pet-wheel')
  const radial = src => wheel.webContents.executeJavaScript(src)
  await until(() => radial('document.querySelectorAll("[data-command]").length===8'), 'wheel keys')
  assert.equal(await radial('document.querySelectorAll("[data-command]")[2].dataset.command'), 'file-shelf')
  await radial('document.querySelector("[data-command=file-shelf]").click()')
  await until(() => has('[data-work=file-shelf]'), 'wheel launch')
  await until(
    () => js('document.querySelectorAll(".entry10 input:disabled").length===2'),
    'missing files disabled'
  )
  assert.ok(await has('.bar10 .go:disabled'))
  await call('shelf', 'clear')
  assert.equal(fs.readFileSync(tempFiles[0], 'utf8'), 'syntheticchanged')
  assert.ok(fs.existsSync(tempFiles[1] + '.moved'))
  await main()
  await call('petConfigure', { habits: { buddy: '', clothes: 'base', expression: 'auto' } })
  await until(() => buddy.isDestroyed(), 'close companion')
  await call('petPresetSelect', 'gemini')
  await call('capturesUpdate', [row[0]], { favorite: true })
  assert.equal((await call('petGet')).life.action, 'signature')
  await call('capturesConfigure', { pausedUntil: -1 })
  await assert.rejects(call('handoff', 'gallery', row, 'file-shelf'))
  await call('capturesConfigure', { pausedUntil: 0 })
  assert.ok(!win.isDestroyed())
  console.log(
    'Groups, pet drops, drag order, shelf copies, stale files, cutout, colors, search, focus timer, wheel, buddy, favorites and pause passed.'
  )
}
