@echo off
setlocal
cd /d "%~dp0restaurant-os"
set "MAWALL_NODE_BIN=%LOCALAPPDATA%\fnm\node-versions\v22.23.4\installation"
if not exist "%MAWALL_NODE_BIN%\node.exe" set "MAWALL_NODE_BIN=%CD%\.tools\node-v22.23.4-win-x64"
if not exist "%MAWALL_NODE_BIN%\node.exe" (
  echo Node 22.23.4 nao foi encontrado. Prepare o ambiente local do MaWall.
  pause
  exit /b 1
)
set "PATH=%MAWALL_NODE_BIN%;%PATH%"
call pnpm local:open
if errorlevel 1 (
  echo Nao foi possivel abrir o MaWall. Consulte restaurant-os\.local\dev.
  pause
  exit /b 1
)
