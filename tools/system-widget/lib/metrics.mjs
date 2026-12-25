import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { environment } from '../../../shared/local.mjs';
const rounded = n => Math.round(n * 10) / 10;
export function cpuCounters(cpu = os.cpus()) {
  return cpu.reduce(
    (r, v) => {
      r.idle += v.times.idle;
      r.total += Object.values(v.times).reduce((s, n) => s + n, 0);
      return r;
    },
    { idle: 0, total: 0 }
  );
}
export function utilization(previous, current) {
  const total = current.total - previous.total;
  return total > 0
    ? Math.min(100, Math.max(0, rounded(100 * (1 - (current.idle - previous.idle) / total))))
    : null;
}
export function bandwidth(prev, current, delta) {
  if (!prev || !current || delta <= 0) return { down: null, up: null };
  return {
    down: Math.max(0, Math.round(((current.rx - prev.rx) * 1000) / delta)),
    up: Math.max(0, Math.round(((current.tx - prev.tx) * 1000) / delta)),
  };
}
// Collect aggregate counters only. Do not emit device or process names.
const counterScript = String.raw`
$ErrorActionPreference='SilentlyContinue'
$parent=[Diagnostics.Process]::GetProcessById(${process.pid})
while(!$parent.HasExited){
 $rx=0L;$tx=0L;$ok=$false
 foreach($n in [Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces()){
   if($n.OperationalStatus -eq 'Up' -and $n.NetworkInterfaceType -ne 'Loopback'){
     $s=$n.GetIPv4Statistics()
     if($s){$rx+=$s.BytesReceived;$tx+=$s.BytesSent;$ok=$true}
   }
 }
 $gpu=-1
 $engines=Get-CimInstance -ClassName Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine
 if($engines){
   $totals=@{}
   foreach($engine in $engines){
     $k=$engine.Name -replace '^pid_\d+_',''
     $totals[$k]+=[int]$engine.UtilizationPercentage
   }
   $gpu=[Math]::Min(100,[int](($totals.Values|Measure-Object -Maximum).Maximum))
 }
 if(!$ok){$rx=-1;$tx=-1}
 [Console]::WriteLine("$rx,$tx,$gpu")
 Start-Sleep -Milliseconds 1800
}
`;
export function sampleMonitor() {
  let prev = cpuCounters(),
    net = null,
    child = null,
    device = { up: null, down: null, gpu: null },
    ts = 0,
    buffer = '',
    cache = null;
  const update = (rx, tx, gpu) => {
    const now = Date.now(),
      fresh = rx >= 0 && tx >= 0 ? { rx, tx } : null;
    device = { ...bandwidth(net, fresh, now - ts), gpu: gpu >= 0 ? Math.min(100, gpu) : null };
    net = fresh;
    ts = now;
  };
  if (process.platform === 'win32' && process.env.SystemRoot) {
    const exe = path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
    child = spawn(
      exe,
      [
        '-NonInteractive',
        '-NoProfile',
        '-EncodedCommand',
        Buffer.from(counterScript, 'utf16le').toString('base64'),
      ],
      { env: environment(), stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }
    );
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => {
      buffer += chunk;
      const rows = buffer.split(/\r?\n/);
      buffer = rows.pop().slice(-160);
      for (const line of rows) {
        const values = line.split(',').map(Number);
        if (values.length === 3 && values.every(Number.isFinite)) update(...values);
      }
    });
    child.on('error', () => {});
    child.on('exit', () => {
      child = null;
    });
  }
  return {
    close: () => child?.kill(),
    async read() {
      const now = Date.now();
      if (cache && now - cache.at < 750) return cache;
      if (process.platform === 'linux') {
        try {
          let rx = 0,
            tx = 0;
          for (const line of (await readFile('/proc/net/dev', 'utf8')).split('\n').slice(2)) {
            const [name, rest] = line.split(':');
            if (rest && name.trim() !== 'lo') {
              const values = rest.trim().split(/\s+/).map(Number);
              rx += values[0];
              tx += values[8];
            }
          }
          update(rx, tx, -1);
        } catch {
          /* Unsupported network counters. */
        }
      }
      const cpu = cpuCounters(),
        busy = utilization(prev, cpu);
      prev = cpu;
      const total = os.totalmem(),
        used = total - os.freemem();
      const data = now - ts < 8500 ? device : { gpu: null, up: null, down: null };
      return (cache = { at: now, cpu: busy, ram: rounded((100 * used) / total), used, total, ...data });
    },
  };
}
export async function brief() {
  const service = sampleMonitor();
  try {
    await service.read();
    await new Promise(resolve => setTimeout(resolve, process.platform === 'win32' ? 3500 : 950));
    const { cpu, ram, gpu, up, down } = await service.read();
    const pct = x => (x == null ? '待采样' : x + '%');
    const speed = x => (x == null ? '待采样' : Math.round(x / 1024) + ' KB/s');
    return (
      'CPU ' +
      pct(cpu) +
      ' · 内存 ' +
      pct(ram) +
      ' · GPU ' +
      pct(gpu) +
      '\n下载 ' +
      speed(down) +
      ' · 上传 ' +
      speed(up)
    );
  } finally {
    service.close();
  }
}
