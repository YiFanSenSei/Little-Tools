import { spawn } from 'node:child_process'
import { join } from 'node:path'

// One short-lived helper per scroll session. Bind to the foreground top-level
// window on the first sample. Never activate a window or move the cursor.
const script = String.raw`
$ErrorActionPreference='Stop'
Add-Type -TypeDefinition 'using System;
using System.Runtime.InteropServices;
public static class LocalScroll10 {
  [StructLayout(LayoutKind.Sequential)] struct Point {public int x,y;}
  [StructLayout(LayoutKind.Sequential)] struct Box {public int x,y,r,b;}
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h,out Box b);
  [DllImport("user32.dll")] static extern bool GetCursorPos(out Point p);
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Point p);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h,uint flags);
  [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
  [DllImport("user32.dll")] static extern void mouse_event(uint flags,int x,int y,int delta,UIntPtr extra);
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
  static IntPtr target=IntPtr.Zero;
  static Box before;
  public static bool Sample(bool step,int left,int top,int right,int bottom){
    try{SetThreadDpiAwarenessContext(new IntPtr(-4));}catch{}
    Point p;Box rect;
    IntPtr h=GetForegroundWindow();
    if(h==IntPtr.Zero||!GetCursorPos(out p)||!GetWindowRect(h,out rect))return false;
    if(p.x<left||p.x>=right||p.y<top||p.y>=bottom||GetAncestor(WindowFromPoint(p),2)!=h)return false;
    if(target==IntPtr.Zero){
      if(step||left<rect.x-2||right>rect.r+2||top<rect.y-2||bottom>rect.b+2)return false;
      target=h;before=rect;
    }
    if(h!=target||!rect.Equals(before))return false;
    if(step){
      foreach(int key in new int[]{16,17,18,91,92,1,2,27})if(GetAsyncKeyState(key)<0)return false;
      mouse_event(0x0800,0,0,-120,UIntPtr.Zero);
    }
    return true;
  }
}'
$box=$env:ASSISTANT_SCROLL_BOX.Split(',') | ForEach-Object { [int]$_ }
while(($line=[Console]::ReadLine()) -ne $null) {
  if($line -ne 'sample' -and $line -ne 'step'){break}
  $ok=[LocalScroll10]::Sample(($line -eq 'step'),$box[0],$box[1],$box[2],$box[3])
  if($ok){[Console]::WriteLine('ok')}else{[Console]::WriteLine('stop');break}
}
`
export function scrollWheel(box: Electron.Rectangle) {
  if (process.platform !== 'win32' || !process.env.SystemRoot) throw Error('滚动截图需要 Windows。')
  const ps = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const proc = spawn(
    ps,
    [
      '-NoProfile',
      '-NoLogo',
      '-NonInteractive',
      '-EncodedCommand',
      Buffer.from(script, 'utf16le').toString('base64'),
    ],
    {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore'],
      env: {
        ...process.env,
        ASSISTANT_SCROLL_BOX: [box.x, box.y, box.x + box.width, box.y + box.height].join(','),
      },
    }
  )
  let answer: ((next: boolean) => void) | undefined,
    closed = false,
    pending = ''
  function close() {
    if (closed) return
    closed = true
    answer?.(false)
    proc.stdin.end()
    if (!proc.killed) proc.kill()
  }
  proc.on('error', close)
  proc.on('exit', close)
  proc.stdin.on('error', close)
  proc.stdout.setEncoding('utf8')
  proc.stdout.on('data', (s: string) => {
    pending += s
    if (pending.includes('\n')) {
      const ok = pending.trim() === 'ok'
      pending = ''
      answer?.(ok)
    }
  })
  return {
    close,
    check: (step: boolean) =>
      new Promise<boolean>(resolve => {
        if (closed || answer) return resolve(false)
        const timer = setTimeout(close, 7500)
        answer = ok => {
          answer = undefined
          clearTimeout(timer)
          resolve(ok)
        }
        proc.stdin.write(step ? 'step\n' : 'sample\n')
      }),
  }
}
