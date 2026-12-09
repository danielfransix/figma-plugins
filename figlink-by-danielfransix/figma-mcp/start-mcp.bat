@echo off
setlocal enabledelayedexpansion
chcp 65001 >nul
cd /d "%~dp0"

echo.
echo   ============================================================
echo     Figlink MCP -- Expose Figma to Web AI Models
echo   ============================================================
echo.

:: Check Node.js is installed
where node >nul 2>&1
if %errorlevel% neq 0 (
    echo   Node.js is not installed.
    echo   Download from https://nodejs.org/en/download then try again.
    pause
    exit /b 1
)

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
