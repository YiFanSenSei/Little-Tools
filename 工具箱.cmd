@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Please install Node.js 22.21 or newer first.
  pause
  exit /b 1
)
node tools\toolbox\server.mjs --open
if errorlevel 1 pause
