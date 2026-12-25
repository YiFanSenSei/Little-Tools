@echo off
cd /d "%~dp0"
for %%I in ("%~dp0.") do if /i "%%~nxI"=="github-radar" (
  if exist "%~dp0..\..\tools.json" if exist "%~dp0..\..\scripts\bootstrap.ps1" goto toolbox
)
where node >nul 2>nul
if errorlevel 1 (
  echo Please install Node.js 22.21 or newer: https://nodejs.org
  pause
  exit /b 1
)
node scripts/launch.mjs
if errorlevel 1 pause
exit /b
:toolbox
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0..\..\scripts\bootstrap.ps1" -Tool github-radar
if errorlevel 1 pause
exit /b
