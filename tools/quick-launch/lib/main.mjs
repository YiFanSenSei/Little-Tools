import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { lstat, realpath } from 'node:fs/promises';
import { readJson, saveJson, win, pick, windows, problem } from '../../../shared/local.mjs';

export const commands = Object.freeze({
  calculator: { label: '计算器', file: 'System32/calc.exe' },
  notepad: { label: '记事本', file: 'System32/notepad.exe' },
  explorer: { label: '文件资源管理器', file: 'explorer.exe' },
  task: { label: '任务管理器', file: 'System32/Taskmgr.exe' },
  paint: { label: '画图', file: 'System32/mspaint.exe' },
  settings: { label: '系统设置', file: 'ms-settings:' },
  sound: { label: '声音设置', file: 'ms-settings:sound' },
  display: { label: '显示设置', file: 'ms-settings:display' },
  bluetooth: { label: '蓝牙与设备', file: 'ms-settings:bluetooth' },
});
const valid = id => typeof id === 'string' && /^[a-f0-9-]{36}$/.test(id);
export function safeTarget(target) {
  if (
    typeof target !== 'string' ||
    !path.isAbsolute(target) ||
    target.startsWith('\\\\') ||
    /[\r\n\0]/.test(target) ||
    target.slice(2).includes(':')
  )
    throw problem('请选择本地文件。');
  if (
    /\.(?:ps1|psm1|bat|cmd|sh|vbs|hta|js|jse|wsf|url|pif|scr|msi|reg|com|cpl|jar|scf|msc|dll)$/i.test(target)
  )
    throw problem('请使用应用程序或普通文件。脚本、安装器与系统配置文件不受支持。');
  return target;
}
export function validateStore(obj) {
  if (
    !obj ||
    !Array.isArray(obj.list) ||
    obj.list.length > 350 ||
    obj.list.some(x => !valid(x?.id) || typeof x.label !== 'string' || !safeTarget(x.file))
  )
    throw problem('快捷方式记录损坏，已保留文件。');
  return obj;
}
async function launch(file) {
  if (!win) throw problem('此工具启动应用需要 Windows。');
  const system = String(file).startsWith('ms-settings:');
  if (!system) {
    safeTarget(file);
    const info = await lstat(file).catch(() => null);
    if (!info || info.isSymbolicLink() || (!info.isFile() && !info.isDirectory()))
      throw problem('文件已移动，或它是一个目录链接。');
  }
  await windows(
    String.raw`
    $start=New-Object System.Diagnostics.ProcessStartInfo
    $start.FileName=$env:LT_TARGET
    $start.UseShellExecute=$true
    [void][System.Diagnostics.Process]::Start($start)`,
    { LT_TARGET: file },
    20000
  );
}
export async function initialize(tool) {
  const db = path.join(tool.data, 'shortcuts.json');
  const store = validateStore(await readJson(db, { list: [], hotkey: 'Control+Alt+Space' }));
  let menu = [],
    locked = false;
  function view() {
    return {
      hotkey: store.hotkey,
      items: [
        ...store.list.map(({ id, label, file }) => ({ id, label, file, owned: true })),
        ...Object.entries(commands).map(([id, c]) => ({ id, label: c.label, system: true })),
        ...menu,
      ],
    };
  }
  async function commit(patch) {
    const next = validateStore({ ...store, ...patch });
    await saveJson(db, next);
    Object.assign(store, next);
    return view();
  }
  return {
    busy: () => locked,
    async call(op, { id, label, key, folder }) {
      if (op === 'list') return view();
      if (locked) throw problem('请等待上次操作结束。');
      locked = true;
      try {
        if (op === 'key') {
          if (!['Control+Alt+Space', 'Control+Shift+Space', 'Control+Alt+K', 'Alt+Space'].includes(key))
            throw problem('快捷键组合无效。');
          return await commit({ hotkey: key });
        }
        if (op === 'choose') {
          const selected = await pick(folder ? 'folder' : 'file');
          if (!selected) return view();
          const file = await realpath(safeTarget(selected));
          if (store.list.some(v => v.file === file)) return view();
          return await commit({
            list: [{ id: randomUUID(), label: path.basename(file), file }, ...store.list],
          });
        }
        if (op === 'menu') {
          const result = await windows(String.raw`
          $dirs=@([Environment]::GetFolderPath('CommonPrograms'),[Environment]::GetFolderPath('Programs'))
          $apps=@(foreach($root in $dirs){
            if($root){Get-ChildItem -LiteralPath $root -Filter *.lnk -File -Recurse -ErrorAction SilentlyContinue | Where-Object {!($_.Attributes -band [IO.FileAttributes]::ReparsePoint)} | Select-Object -First 500 -ExpandProperty FullName}
          })
          [Console]::Write((ConvertTo-Json -Compress -InputObject $apps))`);
          menu = JSON.parse(result)
            .filter(file => !file.startsWith('\\\\') && /\.lnk$/i.test(file) && !/unins|卸载/i.test(file))
            .map(file => ({ label: path.basename(file, '.lnk'), id: randomUUID(), file, menu: true }));
          return view();
        }
        const known = store.list.find(item => item.id === id),
          program = menu.find(item => item.id === id);
        if (op === 'launch') {
          if (typeof id !== 'string') throw problem('无效操作。');
          if (Object.hasOwn(commands, id)) {
            const target = commands[id].file;
            await launch(
              target.startsWith('ms-settings:') ? target : path.join(process.env.SystemRoot || '', target)
            );
          } else if (known || program) await launch((known || program).file);
          else throw problem('请从已添加的启动项中选择。');
          return { ok: true };
        }
        if (op === 'pin' && program) {
          if (!store.list.some(row => row.file === program.file))
            return await commit({
              list: [{ id: randomUUID(), label: program.label, file: program.file }, ...store.list],
            });
          return view();
        }
        if (op === 'rename' && known && typeof label === 'string' && label.trim())
          return await commit({
            list: store.list.map(x => (x.id === id ? { ...x, label: label.trim().slice(0, 80) } : x)),
          });
        if (op === 'remove' && known) return await commit({ list: store.list.filter(x => x.id !== id) });
        throw problem('无效操作。');
      } finally {
        locked = false;
      }
    },
  };
}
