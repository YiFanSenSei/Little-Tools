const { app, BrowserWindow, globalShortcut, Menu, shell, ipcMain, Tray, nativeImage } = require('electron');
const { join } = require('node:path');
const { mkdirSync } = require('node:fs');
const read = (key, args = process.argv) =>
  args.find(s => s.startsWith('--lt-' + key + '='))?.slice(key.length + 6);
const id = read('id'),
  url = read('url');
if (!/^[a-z0-9-]{1,64}$/.test(id || '') || !/^http:\/\/127\.0\.0\.1:\d{1,5}\/(?:#settings)?$/.test(url || ''))
  process.exit(2);
const profile = join(app.getPath('appData'), 'LittleTools', 'Windows', id + '-' + new URL(url).port);
mkdirSync(profile, { recursive: true });
app.setPath('userData', profile);
const launcher = id === 'quick-launch',
  widget = id === 'system-widget';
let win,
  key = '',
  leaving = false,
  tray;
const show = () => {
  if (win && !win.isDestroyed()) {
    win.show();
    win.focus();
    win.webContents.send('active');
  }
};
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', (_e, args) => {
    if (!win || win.isDestroyed()) return;
    const target = read('url', args);
    if (target === url.split('#')[0] + '#settings') win.loadURL(target);
    show();
  });
  const register = accelerator => {
    if (
      !launcher ||
      !['Control+Alt+Space', 'Control+Alt+K', 'Control+Shift+Space', 'Alt+Space'].includes(accelerator)
    )
      return false;
    if (accelerator === key) return true;
    try {
      if (
        !globalShortcut.register(accelerator, () => {
          if (win.isVisible() && win.isFocused()) win.hide();
          else show();
        })
      )
        return false;
      if (key) globalShortcut.unregister(key);
      key = accelerator;
      return true;
    } catch {
      return false;
    }
  };
  app.on('before-quit', () => {
    leaving = true;
    globalShortcut.unregisterAll();
  });
  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    const w = widget ? 400 : launcher ? 710 : 1150,
      h = widget ? 510 : launcher ? 620 : 820;
    win = new BrowserWindow({
      width: w,
      height: h,
      minWidth: widget ? 330 : 390,
      minHeight: widget ? 340 : 420,
      show: false,
      title: 'Little Tools',
      alwaysOnTop: widget,
      backgroundColor: '#f5f7f6',
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        webSecurity: true,
        backgroundThrottling: !launcher,
        preload: join(__dirname, 'preload.cjs'),
      },
    });
    const web = win.webContents;
    web.session.setPermissionRequestHandler((_web, _perm, done) => done(false));
    web.session.setPermissionCheckHandler(() => false);
    web.setWindowOpenHandler(({ url: target }) => {
      if (/^https?:\/\//i.test(target)) void shell.openExternal(target).catch(() => {});
      return { action: 'deny' };
    });
    web.on('will-navigate', (event, target) => {
      if (target.split('#')[0] !== url.split('#')[0]) event.preventDefault();
    });
    web.on('will-attach-webview', e => e.preventDefault());
    ipcMain.handle('native-action', (event, cmd, value) => {
      if (event.sender !== web || event.senderFrame !== web.mainFrame) return false;
      if (cmd === 'hotkey') return register(value);
      if (cmd === 'top' && widget) {
        win.setAlwaysOnTop(!!value);
        return win.isAlwaysOnTop();
      }
      if (cmd === 'hide' && key) {
        win.hide();
        return true;
      }
      if (cmd === 'quit') {
        app.quit();
        return true;
      }
      return false;
    });
    win.on('closed', () => {
      tray?.destroy();
      app.quit();
    });
    web.on('will-redirect', (event, target) => {
      if (target.split('#')[0] !== url.split('#')[0]) event.preventDefault();
    });
    if (launcher) {
      const image = await app
        .getFileIcon(process.execPath, { size: 'small' })
        .catch(() => nativeImage.createEmpty());
      if (!image.isEmpty()) {
        tray = new Tray(image);
        tray.setToolTip('快捷启动');
        tray.setContextMenu(
          Menu.buildFromTemplate([
            { label: '快捷启动', click: show },
            { label: '退出', click: () => app.quit() },
          ])
        );
        tray.on('click', show);
      }
      win.on('close', e => {
        if (!leaving && key && tray) {
          e.preventDefault();
          win.hide();
        }
      });
    }
    win.once('ready-to-show', show);
    try {
      await win.loadURL(url);
      show();
    } catch {
      await shell.openExternal(url);
      app.quit();
    }
  });
}
