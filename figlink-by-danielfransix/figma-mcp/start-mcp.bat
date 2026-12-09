@echo off
setlocal enabledelayedexpansion
chcp 65001 >nul
cd /d "%~dp0"

echo.
echo   ============================================================
echo     Figlink MCP -- Expose Figma to Web AI Models
echo   ============================================================
echo.

:: Validate Node.js and npm before opening servers or tunnels.
where node >nul 2>&1
if errorlevel 1 goto missing_node
call node -e "const [major, minor] = process.versions.node.split('.').map(Number); process.exit(major > 22 || major === 22 && minor >= 13 ? 0 : 1)" >nul 2>&1
if errorlevel 1 goto old_node
call npm --version >nul 2>&1
if errorlevel 1 goto missing_npm

:: -- 1. Start Figlink link-server (ws://localhost:9001) ----------
set "FIGLINK_DIR=%~dp0..\figlink-codebase"
pushd "%FIGLINK_DIR%"

if not exist "link-server\node_modules" (
    echo   Installing Figlink dependencies...
    cd link-server
    call npm install
    cd ..
)

echo   Starting Figlink server on ws://localhost:9001...
start "Figlink Server" /D "%FIGLINK_DIR%" cmd /c "node start.js"

popd

:: -- 2. Install MCP deps if needed -------------------------------
if not exist "node_modules" (
    echo   Installing MCP dependencies...
    call npm install
    echo.
)

:: -- 3. Start ngrok tunnel ---------------------------------------
set "TUNNEL=0"
where ngrok >nul 2>&1
if %errorlevel% equ 0 (
    set "TUNNEL=1"
    rem A public tunnel needs an access token, otherwise anyone with the URL controls your Figma file.
    if not defined FIGLINK_MCP_TOKEN (
        for /f "usebackq delims=" %%i in (`node -p "require('crypto').randomBytes(24).toString('hex')"`) do set "FIGLINK_MCP_TOKEN=%%i"
    )
    echo   Starting ngrok tunnel on port 39399...
    start "ngrok Figlink" cmd /c "ngrok http 127.0.0.1:39399"
) else (
    echo   ngrok not found in PATH -- skipping tunnel.
    echo   Install from https://ngrok.com then run: ngrok http 127.0.0.1:39399
)

:: -- 4. Start MCP server -----------------------------------------
echo.
echo   Starting MCP server on http://localhost:39399
echo.
echo   ------------------------------------------------------------
echo.
if "!TUNNEL!"=="1" (
    echo   Copy the ngrok "Forwarding" URL (e.g. https://xxxx.ngrok-free.app)
    echo   from the ngrok terminal, add this to the end, and paste the result
    echo   into your web AI's MCP endpoint field:
    echo.
    echo       /?token=!FIGLINK_MCP_TOKEN!
    echo.
    echo   Anyone with that token can control your open Figma file. Keep it private.
) else (
    echo   The server accepts local connections only. To use it from a web AI,
    echo   install ngrok and run this script again.
)
echo.
echo   ------------------------------------------------------------
echo.

start "Figlink MCP" /D "%~dp0" cmd /c "node server.js && pause"
exit /b 0

:missing_node
echo   Node.js was not found in this terminal.
goto node_help

:old_node
echo   Node.js could not run or is older than 22.13.
goto node_help

:missing_npm
echo   npm could not run. The Node.js installation may be incomplete.

:node_help
echo   Install a supported Node.js LTS release ^(minimum 22.13^) from:
echo   https://nodejs.org/en/download
echo.
echo   Close and reopen your terminal after installation, then rerun this file.
echo.
pause
exit /b 1
