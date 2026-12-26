import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
// The image path is never interpolated into PowerShell source or arguments.
const script = String.raw`
$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType=WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType=WindowsRuntime]
$null = [Windows.Storage.Streams.IRandomAccessStreamWithContentType, Windows.Storage.Streams, ContentType=WindowsRuntime]
$method = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetGenericArguments().Count -eq 1 -and
  $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation' + [char]96 + '1'
} | Select-Object -First 1
function Wait-Operation($operation, [Type] $resultType) {
  $task = $method.MakeGenericMethod($resultType).Invoke($null, @($operation))
  return $task.GetAwaiter().GetResult()
}
$engine = $null
if ($env:LOCAL_CAPTURE_LANGUAGE) {
  $null = [Windows.Globalization.Language, Windows.Globalization, ContentType=WindowsRuntime]
  $language = [Windows.Globalization.Language]::new($env:LOCAL_CAPTURE_LANGUAGE)
  $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($language)
}
if (!$engine) { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages() }
if (!$engine) { [Console]::Write("NO_LANGUAGE"); exit 0 }
$file = Wait-Operation ([Windows.Storage.StorageFile]::GetFileFromPathAsync($env:LOCAL_CAPTURE_OCR)) ([Windows.Storage.StorageFile])
$stream = Wait-Operation ($file.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType])
try {
  $decoder = Wait-Operation ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
  $limit = [Windows.Media.Ocr.OcrEngine]::MaxImageDimension
  if ($decoder.PixelWidth -gt $limit -or $decoder.PixelHeight -gt $limit) {
    [Console]::Write("TOO_LARGE"); exit 0
  }
  $bitmap = Wait-Operation ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
  try {
    $result = Wait-Operation ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
    $lines = @($result.Lines | ForEach-Object { $_.Text })
    $boxes = @($result.Lines | ForEach-Object {
      $words = @($_.Words | ForEach-Object {
        $b=$_.BoundingRect
        @{x=[int]$b.X;y=[int]$b.Y;width=[int]$b.Width;height=[int]$b.Height}
      })
      if($words.Count){
        $x=($words | ForEach-Object {$_.x} | Measure-Object -Minimum).Minimum
        $y=($words | ForEach-Object {$_.y} | Measure-Object -Minimum).Minimum
        $right=($words | ForEach-Object {$_.x+$_.width} | Measure-Object -Maximum).Maximum
        $bottom=($words | ForEach-Object {$_.y+$_.height} | Measure-Object -Maximum).Maximum
        @{text=$_.Text;x=$x;y=$y;width=$right-$x;height=$bottom-$y}
      }
    })
    [Console]::Write((ConvertTo-Json -Depth 5 -Compress -InputObject @{language=$engine.RecognizerLanguage.LanguageTag; text=($lines -join [Environment]::NewLine); boxes=$boxes}))
  } finally { $bitmap.Dispose() }
} finally { $stream.Dispose() }
`

export async function recognize(file, language='') {
  if (process.platform !== 'win32') throw new Error('本机文字识别需要 Windows 10 或更高版本。')
  let result
  try {
    const powershell = join(process.env.SystemRoot || '', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    const { stdout } = await run(powershell, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], {
      env: { ...process.env, LOCAL_CAPTURE_OCR: file, LOCAL_CAPTURE_LANGUAGE: ['en-US','zh-Hans-CN'].includes(language)?language:'' }, windowsHide: true, timeout: 30000, maxBuffer: 1024 * 1024
    })
    result = stdout.trim()
    if (!['NO_LANGUAGE', 'TOO_LARGE'].includes(result)) {
      const parsed = JSON.parse(result)
      if (typeof parsed.text !== 'string') throw new Error()
      return { text: parsed.text, language: String(parsed.language || ''), boxes:Array.isArray(parsed.boxes)?parsed.boxes:[] }
    }
  } catch {
    throw new Error('本机 OCR 无法运行。请检查原图、Windows 语言包和 PowerShell 权限，也可裁剪后重试。')
  }
  if (result === 'TOO_LARGE') throw new Error('图片超过系统识别尺寸，请先裁剪需要的区域。')
  throw new Error('系统未安装可用的 OCR 语言，请在 Windows 语言设置中添加文字识别组件。')
}
