param([switch]$Preview)
$ErrorActionPreference = 'Stop'
$projectDir = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
. (Join-Path $PSScriptRoot 'task-location.ps1')
$location = Get-RadarTaskLocation $projectDir
$recordPath = $location.Record
if (Test-Path -LiteralPath $recordPath -PathType Leaf) {
  $record = Get-Content -LiteralPath $recordPath -Raw -Encoding UTF8 | ConvertFrom-Json
  if ($record.name -ne $location.Name) { throw 'The saved task name does not belong to this installation.' }
  $existing = Get-ScheduledTask -TaskName $location.Name -TaskPath '\' -ErrorAction Stop
  Assert-RadarTaskOwner $existing $location $projectDir
  if ($Preview) { Write-Output 'Owned weekly task found. Preview only, no changes.'; exit 0 }
  Unregister-ScheduledTask -TaskName $location.Name -TaskPath '\' -Confirm:$false -ErrorAction Stop
  Remove-Item -LiteralPath $recordPath
  Write-Host 'Weekly task removed.'
} else {
  Write-Host 'No weekly task record found for this data directory.'
}
