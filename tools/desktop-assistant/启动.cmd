@echo off
setlocal
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0..\..\scripts\bootstrap.ps1" -Tool desktop-assistant
if errorlevel 1 (
  echo Unable to start. Check the message above.
  pause
  exit /b 1
)
