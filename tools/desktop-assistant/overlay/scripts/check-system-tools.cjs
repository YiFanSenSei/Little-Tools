// Drive the built application against an isolated profile and a loopback-only fixture.
// Nothing in this test can select the user's actual tools, clipboard or screen.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')
const vm = require('node:vm')
const { createRequire, wrap } = require('node:module')
const { setTimeout: wait } = require('node:timers/promises')
const electron = require('electron')
const { app, BrowserWindow, WebContentsView, ipcMain, ClipboardItem, nativeImage, screen, Menu } = electron
const root = path.resolve(__dirname, '..')
const filename = path.join(root, 'dist-electron/main.js')
const base = path.join(root, 'data/tests')
fs.mkdirSync(base, { recursive: true })
const output = fs.mkdtempSync(path.join(base, 'tool-hub-'))
const project = path.join(output, 'local')
const windows = []
const answers = []
const confirmations = []
const requests = []
const isolatedRequire = createRequire(filename)
process.env.CAPTURE_DATA_DIR = output
app.setPath('userData', output)
app.commandLine.appendSwitch('disable-background-networking')
process.argv.push('--settings')
// Slow language status and an interruptible download. No network or OCR
// process is required for the UI tests and no real model is read.
const languageTrace = []
let simulateLanguage = false
let finishInstall
let handleFileDrop
const testIpc = Object.create(ipcMain)
testIpc.handle = function (channel, handle) {
  if (channel === 'file-drop') handleFileDrop = handle
  ipcMain.handle(channel, async (event, ...args) => {
    if (!simulateLanguage) return handle(event, ...args)
    if (channel === 'work-ocr') {
      languageTrace.push('ocr')
      return { text: 'One test', language: 'en-US' }
    }
    if (channel !== 'language') return handle(event, ...args)
    const [action] = args
    languageTrace.push(action)
    if (action === 'status') {
      await wait(620)
      languageTrace.push('ready')
    }
    if (action === 'load') throw Error('Fixture stopped before translation')
    if (action === 'install')
      await new Promise(resolve => {
        finishInstall = resolve
      })
    if (action === 'cancel') finishInstall?.()
    return { 'en-zh': { ready: true, size: 1024 }, 'zh-en': { ready: false, size: 1024 } }
  })
}
const api = {
  powerMonitor: { on() {}, getSystemIdleTime: () => 0 },
  app,
  WebContentsView,
  ipcMain: testIpc,
  ClipboardItem,
  nativeImage,
  cursor: { x: 270, y: 330 },
  screen: new Proxy(screen,{
    get(target, prop){
      if(prop==='getCursorScreenPoint')return ()=>({...api.cursor})
      const value=Reflect.get(target,prop,target)
      return typeof value==='function'?value.bind(target):value
    }
  }),
  Menu,
  BrowserWindow: class extends BrowserWindow {
    constructor(options) {
      super({
        ...options,
        show: false,
        alwaysOnTop: false,
        webPreferences: { ...options.webPreferences, backgroundThrottling: false },
      })
      windows.push({ window: this, options })
    }
    shownForTest = false
    isVisible() {
      return this.shownForTest
    }
    show() {
      this.shownForTest = true
    }
    showInactive() {
      this.shownForTest = true
    }
    hide() {
      this.shownForTest = false
    }
    focus() {}
  },
  desktopCapturer: { getSources: async () => [] },
  clipboard: {
    read: async () => [],
    readText: async () => '',
    writeText: async () => {},
    write: async () => {},
  },
  dialog: {
    showOpenDialog: async () => ({ canceled: false, filePaths: [project] }),
    showErrorBox: (_title, text) => {
      throw Error(text)
    },
    showMessageBox: async (_owner, options) => {
      confirmations.push(options.title)
      const response = answers.length ? answers.shift() : options.cancelId
      if (options.title === '系统工具' && !options.detail.startsWith(project + '\n')) {
        throw Error('Expected isolated tool directory')
      }
      return { response }
    },
  },
  shell: {
    beep() {},
    openExternal() {
      throw Error('Unexpected external operation')
    },
  },
  globalShortcut: { register: () => true, unregister() {}, unregisterAll() {}, isRegistered: () => false },
  Tray: class {
    setToolTip() {}
    setContextMenu() {}
    on() {}
    destroy() {}
  },
}
function lookup(name) {
  if (name === 'electron') return api
  if (name === 'node:child_process' || name === 'child_process') {
    const child = require(name)
    return {
      ...child,
      spawn(_binary, args, options) {
        if (options?.env?.ASSISTANT_SCROLL_BOX)
          return require('./exercise-regions.cjs').scrollStub(args, options)
        throw Error('No native app launches in tests')
      },
      execFile(binary, args, options, callback) {
        assert.equal(binary, process.execPath)
        assert.equal(options.cwd, project)
        assert.equal(args[0], path.join(project, 'tools/toolbox/scripts/assistant.mjs'))
        assert.equal(options.env.ELECTRON_RUN_AS_NODE, '1')
        assert.equal(options.env.CAPTURE_DATA_DIR, undefined)
        requests.push(args.slice(1))
        return child.execFile(binary, args, options, callback)
      },
    }
  }
  return isolatedRequire(name)
}
async function until(fn, message) {
  for (let i = 0; i < 190; i++) {
    if (await fn()) return
    await wait(55)
  }
  throw Error('Timed out waiting for ' + message)
}

async function load() {
  const mod = { exports: {} }
  const main = vm.runInThisContext(wrap(fs.readFileSync(filename, 'utf8')), { filename })
  main(mod.exports, lookup, mod, filename, path.dirname(filename))
  await app.whenReady()
  await until(() => windows.some(item => item.options.width === 1000), 'main window')
  const win = windows.find(item => item.options.width === 1000).window
  const js = code => win.webContents.executeJavaScript(code)
  const has = sel => js('!!document.querySelector(' + JSON.stringify(sel) + ')')
  const click = sel => js('document.querySelector(' + JSON.stringify(sel) + ').click()')
  const call = (...args) => js('window.electronAPI.systemTools(...' + JSON.stringify(args) + ')')
  const view = () => win.contentView.children.find(v => v instanceof WebContentsView)
  const go = async selector => {
    await click(selector)
    await until(async () => view() || (await has('.hub9-notice button')), 'embedded tool or error')
    if (!view()) throw Error(await js('document.querySelector(".hub9-notice").innerText'))
    return view()
  }
  await until(() => !win.webContents.isLoading() && has('.capture-prefs[open]'), 'first paint')
  await click('.prefs-actions button')
  await click('.sidebar-nav .nav-item:nth-child(4)')
  await until(() => has('.hub9-card'), 'system tools hub')
  return { win, js, has, click, call, view, go }
}

const identity = { id: 'pdf-kit', installation: 'c'.repeat(64), version: '1.2.3' }
const server = http.createServer((req, res) => {
  if (req.url === '/api/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    return res.end(JSON.stringify(identity))
  }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
  res.end(
    '<script>document.documentElement.dataset.fileInbox="pdf-kit";window.addEventListener("message",e=>{window.arrival=e.data})</script><title>Tool</title><input id="draft"><a href="/other" id="navigate">test</a>'
  )
})
async function fixture() {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const file = path.join(project, 'tools/toolbox/scripts/assistant.mjs')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(
    path.join(project, 'tools.json'),
    JSON.stringify([
      { id: 'toolbox', path: 'tools/toolbox' },
      { id: 'pdf-kit', path: 'tools/pdf-kit' },
    ])
  )
  const reply = { ...identity, port: server.address().port }
  fs.writeFileSync(
    file,
    'const id = process.argv[2]\nconst mode = process.argv[3]\n' +
      'const info = ' +
      JSON.stringify(reply) +
      '\n' +
      'if (id === "image-studio") console.log(JSON.stringify({ needsInstall: true }))\n' +
      'else console.log(JSON.stringify(mode === "separate" ? { opened: "native" } : info))\n'
  )
}
async function run() {
  await fixture()
  const { js, has, click, call, view, go, win } = await load()
  if (process.argv.includes('--ocr'))
    return require('./check-ocr.cjs')({ win, js, until, click, has, output })
  if (process.argv.includes('--demo'))
    return require('./demo-workbench.cjs')({ win, js, until, click, has, output })
  await click('.sidebar-nav .nav-item:nth-child(1)')
  await until(() => has('.capture-grid'), 'returned to gallery')
  await wait(230)
  assert.equal(await has('.capture-prefs[open]'), false, 'one-shot settings command')
  await click('.sidebar-nav .nav-item:nth-child(4)')
  await until(() => has('.hub9-card'), 'return to system tools')
  await require('./exercise-regions.cjs').exercise({ js, until, api, windows })
  await require('./exercise-workbench.cjs')({
    js,
    click,
    win,
    has,
    until,
    output,
    windows,
    api,
    handleFileDrop,
  })
  simulateLanguage = true
  await js(`(async()=>{
    const [image]= (await window.electronAPI.capturesGet()).records
    await window.electronAPI.handoff('gallery',[image.id],'screen-text')
  })()`)
  await until(() => languageTrace.includes('load'), 'automatic translation with delayed model status')
  assert.deepEqual(languageTrace.slice(-3), ['ready', 'ocr', 'load'])
  await until(() => has('.model10[data-ready=true] button:enabled'), 'ready to repair')
  await click('.model10 button')
  await until(() => languageTrace.includes('install'), 'language pack repair')
  await click('.bench10 .back10')
  await until(() => languageTrace.includes('cancel'), 'leave cancels install')
  simulateLanguage = false
  await until(() => has('.hub9-card'), 'tools list after canceled install')
  console.log('Delayed OCR translation and cancel on navigation passed.')
  const count = () => js('document.querySelectorAll(".hub9-card").length')
  const find = term =>
    js(
      '(()=>{const input=document.querySelector(".hub9-search input");' +
        'Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,' +
        JSON.stringify(term) +
        ');input.dispatchEvent(new Event("input",{bubbles:true}))})()'
    )
  assert.equal(await count(), 20)
  assert.deepEqual((await call('status')).open, [])
  await find('trENDing')
  await until(async () => (await count()) === 1, 'filtering')
  assert.ok(await has('[data-tool=github-radar]'))
  await find('no-results-please')
  await until(() => has('.hub9-empty'), 'empty state')
  await click('.hub9-empty button')
  await until(async () => (await count()) === 20, 'clear')
  await click('[data-tool=notes]')
  await until(() => has('.btn-back'), 'built-in notes')
  await click('.btn-back')
  await until(() => has('.hub9-head'), 'return from built-in')
  await assert.rejects(call('open', 'unknown'))
  answers.push(2)
  await call('choose')
  assert.equal(fs.existsSync(path.join(output, 'assistant-tools.json')), false)
  answers.push(0)
  assert.equal((await call('choose')).source, 'linked')
  assert.equal(requests.length, 0)
  answers.push(1)
  assert.equal((await call('open', 'image-studio')).result, 'cancelled')
  assert.deepEqual(requests, [['image-studio', 'embed']])
  await assert.rejects(call('open', 'inspiration'))
  const tool = await go('[data-tool=pdf-kit]')
  const page = tool.webContents
  const probe = code => page.executeJavaScript(code)
  assert.equal(await probe('typeof window.electronAPI'), 'undefined')
  assert.equal(await probe('typeof require'), 'undefined')
  assert.equal(await probe('typeof process'), 'undefined')
  assert.equal(await probe('location.search'), '?assistant=dark')
  assert.notEqual(page.session, win.webContents.session)
  assert.equal(page.session.getStoragePath(), null)
  assert.deepEqual((await call('status')).open, ['pdf-kit'])
  await assert.rejects(call('forget'))
  assert.equal((await call('separate', 'pdf-kit')).result, 'native')
  const frame = await js('document.querySelector(".hub9-slot").getBoundingClientRect().toJSON()')
  const bounds = tool.getBounds()
  assert.ok(bounds.y >= 72 && bounds.width > 400 && bounds.height > 200)
  assert.ok(Math.abs(frame.x - bounds.x) <= 1 && Math.abs(frame.y - bounds.y) <= 1)
  win.setSize(896, 618)
  await until(() => tool.getBounds().width !== bounds.width, 'window resize')
  await probe('document.querySelector("#draft").value="keep";document.querySelector("#navigate").click()')
  await wait(120)
  assert.equal(await probe('location.pathname'), '/')
  await click('.hub9-bar button')
  await until(() => !view(), 'return without closing')
  assert.ok(await has('.hub9-dot'))
  assert.equal(await go('[data-tool=pdf-kit]'), tool)
  assert.equal(await probe('document.querySelector("#draft").value'), 'keep')
  assert.equal(requests.filter(([id, mode]) => id === 'pdf-kit' && mode === 'embed').length, 1)
  const ids = await js('window.electronAPI.groups("list").then(groups=>groups[0].ids)')
  await js('window.electronAPI.handoff("gallery",' + JSON.stringify(ids) + ',"pdf-kit")')
  await until(() => probe('window.arrival?.files.length===2'), 'one-way file delivery')
  assert.deepEqual(
    await probe('window.arrival.files.map(f=>f.name)'),
    ids.map(id => id + '.png')
  )
  assert.ok(await probe('window.arrival.files.every(f=>f.type==="image/png"&&f.bytes[0]===137&&!f.path)'))
  await until(() => view() === tool, 'retained page after transfer')
  assert.equal(await probe('document.querySelector("#draft").value'), 'keep')
  const back = { preventDefault() {} }
  page.emit('before-input-event', back, { type: 'keyDown', alt: true, key: 'ArrowLeft' })
  await until(() => !view(), 'keyboard navigation')
  await js('document.documentElement.dataset.theme="light"')
  await js('window.electronAPI.petCommand("打开 PDF 工具")')
  await until(() => view() === tool, 'pet command opens the retained page')
  await until(() => probe('document.documentElement.dataset.assistant === "light"'), 'theme switch')
  assert.equal(await probe('document.querySelector("#draft").value'), 'keep')
  await click('.sidebar-nav .nav-item:nth-child(5)')
  await until(() => !view(), 'leave tools')
  await click('.sidebar-nav .nav-item:nth-child(4)')
  await until(() => has('.hub9-card'), 'no command replay on tab return')
  assert.ok(!view())
  await go('[data-tool=pdf-kit]')
  answers.push(1, 0)
  await call('close', 'pdf-kit')
  assert.ok(view())
  await click('.hub9-bar [aria-label="关闭页面"]')
  await until(() => page.isDestroyed() && !view(), 'explicit close')
  assert.deepEqual((await call('status')).open, [])
  assert.notEqual((await call('forget')).source, 'linked')
  assert.equal(answers.length, 0)
  assert.equal(confirmations.filter(name => name === '关闭工具页面').length, 2)
  console.log(
    'System tools passed: 20 cards, isolated views, trust, install consent, resize, reuse, pet commands, themes, keyboard and close.'
  )
}

const timeout = setTimeout(() => {
  console.error('System tools test timed out')
  app.exit(1)
}, 110000)
run()
  .then(
    () => 0,
    err => {
      console.error(err.stack)
      return 1
    }
  )
  .then(code => {
    clearTimeout(timeout)
    for (const { window } of windows) if (!window.isDestroyed()) window.destroy()
    server.close()
    app.exit(code)
  })
