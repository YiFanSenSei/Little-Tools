// Run with the installed Electron runtime. No personal files, clipboard, hotkeys or LAN listeners.
const { app, BrowserWindow, ipcMain } = require('electron');
const { setTimeout: wait } = require('node:timers/promises');
const { once } = require('node:events');
const { strict: assert } = require('node:assert');
const { join, resolve } = require('node:path');
const { mkdirSync, mkdtempSync } = require('node:fs');
const { writeFile, readFile } = require('node:fs/promises');
const { pathToFileURL } = require('node:url');
const root = resolve(__dirname, '..'),
  dir = join(root, 'data/tests');
mkdirSync(dir, { recursive: true });
const work = mkdtempSync(join(dir, 'ui-'));
app.setPath('userData', join(work, 'profile'));
app.on('window-all-closed', () => {});
const imp = file => import(pathToFileURL(join(root, file)).href);
app
  .whenReady()
  .then(async () => {
    const { configFor } = await imp('shared/local.mjs');
    const { localServer } = await imp('shared/server.mjs');
    const items = JSON.parse(await readFile(join(root, 'tools.json'), 'utf8'));
    const nativeCalls = [];
    ipcMain.handle('native-action', (_event, action, value) => {
      nativeCalls.push([action, value]);
      return true;
    });
    const errors = [];
    const cases = [];
    const win = new BrowserWindow({
      show: false,
      width: 1024,
      height: 810,
      useContentSize: true,
      webPreferences: {
        preload: join(root, 'shared/window/preload.cjs'),
        sandbox: true,
        contextIsolation: true,
        backgroundThrottling: false,
        partition: 'utility-qa',
      },
    });
    const web = win.webContents;
    web.on('console-message', event => {
      if (event.level === 'error' || event.level === 'warning') {
        const msg = event.message.slice(0, 260);
        if (!/Electron Security Warning|404.*favicon/i.test(msg)) errors.push(msg);
      }
    });
    const js = src => web.executeJavaScript(src, true);
    const click = selector => js('document.querySelector(' + JSON.stringify(selector) + ').click()');
    const until = async (src, delay = 6500) => {
      for (let n = 0; n < delay / 50; n++) {
        if (await js(src)) return;
        await wait(50);
      }
      throw Error(
        src + ' timed out. ' + (await js('document.body.innerText.slice(0,600)')) + ' / ' + errors.join('|')
      );
    };
    const open = async (server, embedded = false) => {
      server.listen(0, '127.0.0.1');
      await once(server, 'listening');
      await win.loadURL('http://127.0.0.1:' + server.address().port + '/' + (embedded?'?assistant=dark':''));
      await js(`window.confirm=()=>true;window.prompt=()=> 'Synthetic';window.results=[];
      HTMLAnchorElement.prototype.click=async function(){if(this.download){const blob=await(await fetch(this.href)).blob();
        results.push({name:this.download,blob,bytes:new Uint8Array(await blob.arrayBuffer())})}};
      window.put=(query,value)=>{const el=document.querySelector(query);el.value=value;el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));};
      window.putFiles=(query,files)=>{const dt=new DataTransfer();for(const f of files)dt.items.add(f);
        const el=document.querySelector(query);el.files=dt.files;el.dispatchEvent(new Event('change',{bubbles:true}));};
      window.picture=async()=>{
        const c=document.createElement('canvas');c.width=640;c.height=320;
        const ctx=c.getContext('2d');ctx.fillStyle='#137e8f';ctx.fillRect(0,0,640,320);
        ctx.fillStyle='white';ctx.font='32px Arial';ctx.fillText('EXAMPLE',120,120);
        const png=await new Promise(resolve=>c.toBlob(resolve));
        return new File([png],'示例.png',{type:'image/png'});
      };true;`);
    };
    const check = async name => {
      for (const width of [1050, 390, 320]) {
        win.setContentSize(width, 840);
        await wait(100);
        const data = await js(`({width:innerWidth,overflow:document.documentElement.scrollWidth-innerWidth,
        selectors:[...document.querySelectorAll('*')].filter(el=>el.getBoundingClientRect().right>innerWidth+1).map(el=>el.id||el.className||el.tagName).slice(0,8)})`);
        assert.ok(data.overflow <= 1, name + ' ' + JSON.stringify(data));
        if (process.env.LT_SCREENSHOTS === '1' && width !== 320)
          await writeFile(join(work, name + '-' + width + '.png'), (await web.capturePage()).toPNG());
      }
      win.setContentSize(1024, 810);
      cases.push(name);
    };
    const close = async server => {
      await win.loadURL('about:blank');
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    };
    try {
      for (const item of items.filter(i => i.runtime === 'utility')) {
        const tool = await configFor(join(root, item.path));
        tool.data = join(work, item.id);
        const lib = await imp(item.path + '/lib/main.mjs');
        let service, mobileUrl;
        if (item.id === 'system-widget') {
          service = {
            call: async () => ({
              at: Date.now(),
              cpu: 34.5,
              ram: 75.3,
              used: 1200000000,
              total: 1600000000,
              up: 512,
              down: 91522,
              gpu: null,
            }),
          };
        } else service = await lib.initialize(tool);
        if (item.id === 'file-organizer') {
          service.call = async op =>
            op === 'status'
              ? { folder: 'synthetic', rules: {} }
              : op === 'preview'
                ? {
                    rows: lib.plan(
                      [
                        { name: 'example.dxf', size: 12, mtime: Date.now() },
                        { name: 'hello.txt', size: 46, mtime: Date.now() },
                      ],
                      { group: 'kind' }
                    ),
                  }
                : {};
        } else if (item.id === 'lan-drop') {
          const transfer = await lib.session(join(work, 'loopback'), '127.0.0.1', 5, { testing: true });
          mobileUrl = transfer.url;
          service.call = async op => ({
            addresses: ['127.0.0.1'],
            link: op === 'open' ? transfer.url : null,
          });
          service.raw = (req, res, url) => transfer.transfer(req, res, url, '电脑端');
          service.close = () => transfer.close();
        }
        const server = localServer(tool, service);
        const delivery = ['image-studio', 'pdf-kit', 'lan-drop'].includes(item.id);
        await open(server, delivery);
        await until('!!document.querySelector("#app>*")');
        if (delivery) {
          await until('document.documentElement.dataset.fileInbox===' + JSON.stringify(item.id));
          await js(`window.sendTestFiles=async()=>{
            const file=await picture();
            const entry={name:file.name,bytes:new Uint8Array(await file.arrayBuffer()),type:file.type};
            window.postMessage({ kind:'little-tools-inbox', files:[entry,entry] },location.origin);
          };true`);
          await js('sendTestFiles()');
          await until({
            'image-studio':'document.querySelector("#summary").textContent.includes("已选 2 张")',
            'pdf-kit':'document.querySelector("#mode").value==="images" && document.querySelectorAll("#list .tile").length===2',
            'lan-drop':'document.querySelector("#waiting strong").textContent.includes("待发送 2 项")'
          }[item.id]);
          await js('sendTestFiles()');
          await until('document.documentElement.dataset.inboxState==="waiting"');
          await click('#assistant-inbox button:last-child');
          await until('document.documentElement.dataset.inboxState==="ready"');
          cases.push(item.id+'-delivery');
        }
        await wait(200);
        if (item.id === 'file-organizer') {
          await click('#preview');
          await until('document.querySelectorAll("tbody tr").length===2');
          assert.ok(await js('document.body.textContent.includes("设计图/example.dxf")'));
        }
        if (item.id === 'image-studio') {
          assert.equal(await js('document.querySelectorAll("#results .tile").length'),2);
          await js(`put('#scale',50);put('#format','jpg')`);
          // Restore normal background scheduling in the hidden test window.
          // HTMLImageElement.decode can otherwise pass in QA but stall when a tab is detached.
          web.setBackgroundThrottling(true);
          try {
            await click('#process');
            await until('document.querySelectorAll("[data-save]").length===2');
            cases.push('image-studio-background');
          } finally {
            web.setBackgroundThrottling(false);
          }
          await click('[data-save]');
          await until('results.length===1');
          assert.equal(await js('results[0].bytes[0]'), 255);
          assert.equal(await js('(async()=>(await createImageBitmap(results[0].blob)).width)()'), 320);
          await click('#archive');
          await until('results.length===2');
          assert.deepEqual(await js('Array.from(results[1].bytes.slice(0,4))'), [80, 75, 3, 4]);
          await writeFile(join(work, 'sample.zip'), Buffer.from(await js('Array.from(results[1].bytes)')));
        }
        if (item.id === 'quick-launch') {
          if (process.platform === 'win32')
            await until('document.querySelector("#tip").textContent.includes("可随时呼出")');
          await js(`put('#query','记事本')`);
          await until('document.querySelectorAll(".hot-list button").length===1');
          assert.equal(await js('document.querySelector(".hot-list button").dataset.id'), 'notepad');
        }
        if (item.id === 'pdf-kit') {
          await until('!!window.PDFLib');
          assert.equal(await js('document.querySelector("#mode").value'),'images');
          await until('document.querySelectorAll("#list .tile").length===2');
          web.setBackgroundThrottling(true);
          try {
            await click('#build');
            await until('!document.querySelector("#result").hidden');
            cases.push('pdf-kit-background');
          } finally {
            web.setBackgroundThrottling(false);
          }
          await click('#save');
          await until('results.length===1');
          await js(
            `window.pdfFile=new File([results[0].blob],'sample.pdf',{type:'application/pdf'});window.pdfCount=async i=>(await PDFLib.PDFDocument.load(results[i].bytes)).getPageCount();true`
          );
          assert.equal(await js('pdfCount(0)'), 2);
          await js(`put('#mode','combine');putFiles('#files',[pdfFile,pdfFile])`);
          await until('document.querySelectorAll("[data-range]").length===2');
          await js(`put('[data-range="0"]','2')`);
          await click('#build');
          await until('!document.querySelector("#result").hidden');
          await click('#save');
          await until('results.length===2');
          assert.equal(await js('pdfCount(1)'), 3);
          await js(`put('#mode','split')`);
          await click('#build');
          await until('!document.querySelector("#result").hidden');
          await click('#save');
          await until('results.length===3');
          assert.deepEqual(await js('Array.from(results[2].bytes.slice(0,4))'), [80, 75, 3, 4]);
          await js(`put('#mode','compress')`);
          await click('#build');
          await until('!document.querySelector("#result").hidden', 15000);
          await click('#save');
          await until('results.length===4');
          assert.equal(await js('pdfCount(3)'), 3);
          await click('#clear');
          await js(`put('#mode','optimize');putFiles('#files',[pdfFile])`);
          await until('document.querySelectorAll("[data-range]").length===1');
          await click('#build');
          await until('!document.querySelector("#result").hidden');
          await click('#save');
          await until('results.length===5');
          assert.equal(await js('pdfCount(4)'), 2);
        }
        if (item.id === 'lan-drop') {
          assert.equal(await js('document.querySelector("#live").hidden'),true);
          await click('#open');
          await until('document.querySelector("#qr").naturalWidth>0');
          await until('document.querySelector("#transfer-files").files.length===2');
          assert.equal(await js('document.querySelectorAll("#entries button").length'),0);
          await js(`put('#message','loopback sample')`);
          await click('#send');
          await until('document.querySelector("#entries textarea")?.value==="loopback sample"');
          // A second isolated renderer runs the actual mobile page on loopback.
          const phone = new BrowserWindow({
            show: false,
            width: 360,
            height: 680,
            useContentSize: true,
            webPreferences: {
              sandbox: true,
              contextIsolation: true,
              backgroundThrottling: false,
              partition: 'test-phone',
              nodeIntegration: false,
            },
          });
          try {
            const mobile = src => phone.webContents.executeJavaScript(src, true);
            await phone.loadURL(mobileUrl);
            for (let i = 0; i < 80 && !(await mobile('!!document.querySelector("#entries textarea")')); i++)
              await wait(50);
            assert.equal(await mobile('location.hash'), '');
            assert.equal(await mobile('document.querySelectorAll("#entries button").length'), 2);
            assert.equal(await js('document.querySelector("#waiting").hidden'),true);
            assert.equal(
              await mobile('document.querySelector("#entries textarea")?.value'),
              'loopback sample'
            );
            assert.ok(await mobile('document.documentElement.scrollWidth<=innerWidth+1'));
            await mobile(`document.querySelector('#message').value='mobile reply';
            const data=new DataTransfer();
            data.items.add(new File(['from mobile'],'示例.txt',{type:'text/plain'}));
            document.querySelector('#transfer-files').files=data.files;
            document.querySelector('#send').click();true`);
            await until('document.querySelector("#entries textarea")?.value==="mobile reply"');
            await click('#entries button');
            await until('results.length===1');
            assert.equal(await js('new TextDecoder().decode(results[0].bytes)'), 'from mobile');
            assert.equal(await js('results[0].name'), '示例.txt');
            cases.push('mobile-loopback');
          } finally {
            phone.destroy();
          }
        }
        if (item.id === 'inspiration') {
          await js(
            `put('#title','Example <img src=x>');put('#url','https://example.org/');put('#text','MOCK INPUT');put('#tags','one,测试');(async()=>putFiles('#image',[await picture()]))()`
          );
          await until('!document.querySelector("#preview").hidden');
          await click('#store');
          await until('!!document.querySelector("[data-img]")');
          assert.equal(await js('document.querySelectorAll("#clips img").length'), 1);
          await js(`put('#search','mock 测试')`);
          assert.equal(await js('document.querySelectorAll("#clips article").length'), 1);
          await click('#export');
          await until('results.length===1');
          await until('document.querySelector("[data-img]").naturalWidth>0');
          await click('[data-photo]');
          await until('document.querySelector("#photo").open');
          await click('#photo-save');
          await until('results.length===2');
          await click('#photo-close');
          assert.ok(await js('results[1].bytes.length>100'));
        }
        if (item.id === 'system-widget') await until('document.querySelector("#cpu").textContent==="34.5%"');
        await check(item.id);
        await close(server);
        console.log('PASS', item.id);
      }
      const { createServer } = await imp('tools/toolbox/server.mjs');
      let simulatedJob;
      const api = {
        run: input => {
          assert.equal(input.id,'pdf-kit');
          assert.equal(input.type,'repair');
          simulatedJob = {message:'已修复',running:false,nonce:17};
          return 17;
        },
        state: async () => ({
          job: simulatedJob,
          app: 'little-tools',
          node: '24',
          nodeReady: true,
          git: 'test',
          windows: true,
          native: true,
          repository: { mode: 'archive', message: '测试版' },
          radar: { status: 'ready' },
          items: items
            .filter(t => t.id !== 'toolbox')
            .map(item => ({
              ...item,
              version: '1',
              supported: true,
              installed: true,
              repairable: ['desktop-assistant','pdf-kit','lan-drop'].includes(item.id),
              backup: true,
              status: 'ready',
              port: item.defaultPort,
            })),
          backups: ['github-radar-1760000000000-123456ab.locked'],
        }),
        preview: async () => ({
          id: 'github-radar',
          count: 2,
          bytes: 256,
          groups: { settings: { count: 2, bytes: 256 } },
          canApply: false,
        }),
        usage: async () => ({ stats: { toolbox: { cpu: 12, rss: 90000000 } }, disk: {} }),
      };
      const server = createServer(api);
      await open(server);
      await until('document.querySelectorAll("#tools article").length===9');
      assert.equal(
        await js('document.querySelector("#toolbox-version").textContent.trim()'),
        require('../tools/toolbox/package.json').version
      );
      await check('toolbox-home');
      assert.equal(await js('document.querySelectorAll("[data-run=repair]").length'),3);
      simulatedJob = {running:true,message:'安装依赖',progress:{step:2,total:4}};
      await click('#refresh');
      await until('document.querySelector("#stage").textContent.includes("2 / 4")');
      assert.equal(await js('document.querySelector("[data-run=repair]").disabled'),true);
      simulatedJob = {...simulatedJob,running:false,failed:true,retry:{type:'repair',id:'pdf-kit'},message:'磁盘空间不足'};
      await until('!!document.querySelector("#retry [data-run=repair]")');
      await check('toolbox-retry');
      await click('#retry button');
      await until('document.querySelector("#notice").textContent==="已修复"');
      assert.equal(await js('document.querySelector("#progress").hidden'), true);
      await click('#meter');
      await until('document.querySelectorAll("#stats tr").length===11');
      await check('toolbox');
      if (process.platform === 'win32')
        assert.ok(nativeCalls.some(([id, value]) => id === 'hotkey' && value === 'Control+Alt+Space'));
      await click('[data-run="preview"]');
      await js(`put('#password','fixture-only')`);
      await click('#proceed');
      await until('!document.querySelector("#choices").hidden');
      assert.ok(await js('document.querySelector("#apply-data").disabled'));
      await click('#cancel');
      await close(server);
      console.log(JSON.stringify({ cases, errors, run: work.split(/[\\\\/]/).pop() }));
      if (errors.length) process.exitCode = 1;
      app.exit(process.exitCode || 0);
    } finally {
      if (!win.isDestroyed()) win.destroy();
    }
  })
  .catch(e => {
    console.error(e);
    app.exit(1);
  });
