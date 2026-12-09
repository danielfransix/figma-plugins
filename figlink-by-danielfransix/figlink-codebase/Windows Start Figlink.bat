@echo off
setlocal
chcp 65001 >nul
title Figlink
cd /d "%~dp0"

:: Validate the runtime before the JavaScript launcher can start any services.
where node >nul 2>&1
if errorlevel 1 goto missing_node
call node -e "const [major, minor] = process.versions.node.split('.').map(Number); process.exit(major > 22 || major === 22 && minor >= 13 ? 0 : 1)" >nul 2>&1
if errorlevel 1 goto old_node
call npm --version >nul 2>&1
if errorlevel 1 goto missing_npm

:: Run the launcher
call node start.js
set "FIGLINK_EXIT_CODE=%errorlevel%"

:: Keep window open if it exits unexpectedly
echo.
pause
exit /b %FIGLINK_EXIT_CODE%

:missing_node
echo.
echo   Node.js was not found in this terminal.
goto node_help

:old_node
echo.
echo   Node.js could not run or is older than 22.13.
goto node_help

:missing_npm
echo.
echo   npm could not run. The Node.js installation may be incomplete.

:node_help
echo   Install a supported Node.js LTS release ^(minimum 22.13^) from:
echo   https://nodejs.org/en/download
echo.
echo   Close and reopen your terminal after installation, then rerun this file.
echo.
pause
exit /b 1
