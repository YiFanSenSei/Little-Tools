# Keep task ownership tied to this checkout, even after moving or restoring data.
function Get-RadarTaskLocation([string]$ProjectDir) {
  $executable = (Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source
  $parent = Split-Path -Parent $ProjectDir
  if ((Split-Path -Leaf $ProjectDir) -eq 'github-radar' -and (Split-Path -Leaf $parent) -eq 'tools') {
    $collection = Split-Path -Parent $parent
    $arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64' -or $env:PROCESSOR_ARCHITEW6432 -eq 'ARM64') { 'arm64' } else { 'x64' }
    $portable = Join-Path $collection ('.runtime\node-v24.24.0-win-' + $arch + '\node.exe')
    if ((Test-Path -LiteralPath (Join-Path $collection 'tools.json')) -and (Test-Path -LiteralPath $portable -PathType Leaf)) {
      if (!$executable -or [version](& $executable -p "process.versions.node") -lt [version]'22.21.0') { $executable = $portable }
    }
  }
  if (!$executable) { throw 'Install Node.js 22.21+ or run the toolbox installer first.' }
  $hash = [System.Security.Cryptography.SHA256]::Create()
  try { $digest = $hash.ComputeHash([Text.Encoding]::UTF8.GetBytes($ProjectDir)) }
  finally { $hash.Dispose() }
  $name = 'GitHubRadar-Weekly-' + [BitConverter]::ToString($digest).Replace('-', '').Substring(0, 8)
  Push-Location -LiteralPath $ProjectDir
  try {
    # Use Node's own environment parser. Base64 keeps non-ASCII paths intact
    # through the Windows PowerShell 5.1 native stdout decoding boundary.
    $encoded = & $executable --env-file-if-exists=.env --input-type=module -e "import {dataDir} from './lib/storage.mjs'; process.stdout.write(Buffer.from(dataDir,'utf8').toString('base64'))"
    if ($LASTEXITCODE -ne 0 -or !$encoded) { throw 'Could not resolve the local data directory.' }
    $directory = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([string]$encoded))
    if (-not [IO.Path]::IsPathRooted($directory)) { throw 'Missing data directory.' }
  } finally { Pop-Location }
  [pscustomobject]@{
    Name = $name
    Node = $executable
    Data = $directory
    Record = Join-Path $directory 'windows-task.json'
    Arguments = '--env-file-if-exists=.env "' + (Join-Path $ProjectDir 'server.mjs') + '" --scan'
    LegacyArguments = '"' + (Join-Path $ProjectDir 'server.mjs') + '" --scan'
  }
}

function Assert-RadarTaskOwner($Task, $Location, [string]$ProjectDir) {
  if (!$Task -or $Task.TaskName -ne $Location.Name -or $Task.TaskPath -ne '\' -or
      @($Task.Actions).Count -ne 1 -or $Task.Actions[0].WorkingDirectory -ne $ProjectDir -or
      ($Task.Actions[0].Arguments -cne $Location.Arguments -and $Task.Actions[0].Arguments -cne $Location.LegacyArguments) -or
      $Task.Actions[0].Execute -ne $Location.Node -or
      [IO.Path]::GetFileName($Task.Actions[0].Execute) -ne 'node.exe') {
    throw 'This task does not belong to this installation.'
  }
}
