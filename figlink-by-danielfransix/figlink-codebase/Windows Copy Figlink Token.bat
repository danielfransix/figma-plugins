@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>&1
if errorlevel 1 (
  echo Node.js was not found. Install Node.js 22.13 or newer and reopen this file.
  pause
  exit /b 1
)
call node -e "const [major, minor] = process.versions.node.split('.').map(Number); process.exit(major > 22 || major === 22 && minor >= 13 ? 0 : 1)" >nul 2>&1
if errorlevel 1 (
  echo Node.js 22.13 or newer is required. Install a supported release and reopen this file.
  pause
  exit /b 1
)
call node agent-host\pairing.js --copy
set "figlink_pairing_status=%errorlevel%"
if not "%figlink_pairing_status%"=="0" pause
exit /b %figlink_pairing_status%
