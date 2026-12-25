import { spawn, type ChildProcess } from 'node:child_process'
import { join } from 'node:path'
import { screen } from 'electron'

// Sample only geometry. Neither window titles nor process names leave the OS.
const script = String.raw`
$ErrorActionPreference='Stop'
Add-Type -TypeDefinition 'using System;
using System.Text;
using System.Runtime.InteropServices;
public static class DesktopRect8 {
 [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h,out Box b);
 [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h,StringBuilder name,int n);
 [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr h);
 [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr ctx);
 struct Box {public int left,top,right,bottom;}
 public static string Sample(int except){
   try{SetThreadDpiAwarenessContext(new IntPtr(-4));}catch{}
   uint owner;Box b;
   var h=GetForegroundWindow();
   if(h==IntPtr.Zero||GetWindowThreadProcessId(h,out owner)==0||owner==except||!GetWindowRect(h,out b)) return "-";
   var name=new StringBuilder(96);GetClassName(h,name,96);
   if(name.ToString()=="WorkerW"||name.ToString()=="Progman"||name.ToString().StartsWith("Shell_"))return "-";
   if(IsZoomed(h))return "-";
   return b.left+","+b.top+","+(b.right-b.left)+","+(b.bottom-b.top);
 }
}'
$parent=[System.Diagnostics.Process]::GetProcessById(${process.pid})
while(!$parent.HasExited){[Console]::WriteLine([DesktopRect8]::Sample(${process.pid}));Start-Sleep -Milliseconds 850}
`
export function observeForeground(change: (bounds: Electron.Rectangle | null) => void) {
  let child: ChildProcess | null = null,
    buffer = ''
  return (enabled: boolean) => {
    if (!enabled || process.platform !== 'win32') {
      const old = child
      child = null
      old?.kill()
      change(null)
      return
    }
    if (child) return
    buffer = ''
    if (!process.env.SystemRoot) return
    const ps = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    const worker = spawn(
      ps,
      [
        '-NoLogo',
        '-NonInteractive',
        '-NoProfile',
        '-EncodedCommand',
        Buffer.from(script, 'utf16le').toString('base64'),
      ],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }
    )
    child = worker
    worker.stdout.setEncoding('utf8')
    worker.stdout.on('data', (data: string) => {
      if (child !== worker) return
      buffer += data
      const lines = buffer.split(/\r?\n/)
      buffer = lines.pop()!.slice(-100)
      for (const line of lines) {
        const values = line.split(',').map(Number)
        if (values.length !== 4 || !values.every(Number.isSafeInteger)) {
          change(null)
          continue
        }
        const [x, y, width, height] = values
        change(screen.screenToDipRect(null, { x, y, width, height }))
      }
    })
    const stop = () => {
      if (child === worker) {
        child = null
        change(null)
      }
    }
    worker.on('error', stop)
    worker.on('exit', stop)
  }
}
