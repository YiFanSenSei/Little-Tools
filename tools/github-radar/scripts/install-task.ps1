param([switch]$UpdateOnly,[ValidateRange(-1,6)][int]$Weekday=-1,[string]$Time='',[switch]$Preview)
$ErrorActionPreference = 'Stop'
$projectDir = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
. (Join-Path $PSScriptRoot 'task-location.ps1')
$location = Get-RadarTaskLocation $projectDir
$nodePath = $location.Node
$taskName = $location.Name
if ((Get-TimeZone).Id -ne 'China Standard Time') { throw 'This installer expects Windows timezone China Standard Time (Beijing). Set the timezone or configure a Task Scheduler trigger manually.' }
$dataPath = $location.Data
$settingsPath = Join-Path $dataPath 'settings.json'
if (Test-Path -LiteralPath $settingsPath) {
  $stored = Get-Content -LiteralPath $settingsPath -Raw -Encoding UTF8 | ConvertFrom-Json
  if ($Weekday -eq -1 -and $null -ne $stored.weekday) { $Weekday = [int]$stored.weekday }
  if (!$Time -and $stored.time) { $Time = $stored.time }
}
if ($Weekday -eq -1) { $Weekday = 1 }
if (!$Time) { $Time = '09:00' }
if ($Weekday -lt 0 -or $Weekday -gt 6 -or $Time -notmatch '^(?:[01]\d|2[0-3]):[0-5]\d$') { throw 'Invalid weekly schedule.' }
$day = [DayOfWeek]$Weekday
if ($Preview) { Write-Output "Every $day at $Time in Asia/Shanghai"; exit 0 }
$existing = Get-ScheduledTask -TaskName $taskName -TaskPath '\' -ErrorAction SilentlyContinue
if ($UpdateOnly -and !$existing) { throw 'This weekly task no longer exists. Run the installer again.' }
if ($existing) { Assert-RadarTaskOwner $existing $location $projectDir }
$action = New-ScheduledTaskAction -Execute $nodePath -Argument $location.Arguments -WorkingDirectory $projectDir
$trigger = New-ScheduledTaskTrigger -Weekly -DaysOfWeek $day -At ([DateTime]::ParseExact($Time, 'HH:mm', [Globalization.CultureInfo]::InvariantCulture))
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 20) -RestartCount 2 -RestartInterval (New-TimeSpan -Minutes 15)
$principal = New-ScheduledTaskPrincipal -UserId ([System.Security.Principal.WindowsIdentity]::GetCurrent().Name) -LogonType Interactive -RunLevel Limited
if ($UpdateOnly) {
  Set-ScheduledTask -TaskName $taskName -TaskPath '\' -Trigger $trigger | Out-Null
} else {
  Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Description 'Scan GitHub Trending weekly in Beijing time. Run missed schedules when available.' -Force | Out-Null
}
[IO.Directory]::CreateDirectory($dataPath) | Out-Null
$record = @{ name = $taskName; installedAt = [DateTime]::UtcNow.ToString('o'); weekday = $Weekday; time = $Time; timezone = 'Asia/Shanghai' } | ConvertTo-Json
[System.IO.File]::WriteAllText($location.Record, $record, (New-Object System.Text.UTF8Encoding($false)))
Write-Host "Installed: $taskName. Every $day $Time Beijing time; missed runs start when available."
Get-ScheduledTaskInfo -TaskName $taskName | Select-Object NextRunTime, LastTaskResult
