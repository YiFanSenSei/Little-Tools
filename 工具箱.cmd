@echo off
setlocal
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\bootstrap.ps1" -Tool toolbox
if errorlevel 1 (
  echo Unable to start. Check the message above.
  pause
  exit /b 1
)
