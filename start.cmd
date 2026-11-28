@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Install Node.js, then open this file again.
  pause
  exit /b 1
)
if not exist "node_modules\@ffmpeg\core\dist\esm\ffmpeg-core.wasm" (
  call npm.cmd ci --ignore-scripts --no-audit --no-fund
  if errorlevel 1 (
    pause
    exit /b 1
  )
)
node scripts\serve.mjs --open
if errorlevel 1 pause
