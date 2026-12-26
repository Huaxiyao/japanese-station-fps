@echo off
rem ===================================================================
rem  JAPANESE STATION - TACTICAL FPS  ::  one-click launcher
rem
rem  Picks a runtime (Node.js, else Python), finds a free port in
rem  3000-3009, starts the server, and opens your browser once the
rem  socket is actually bound.
rem
rem  Keep this window open while playing. Press Ctrl+C (or just close
rem  the window) to stop the server.
rem ===================================================================
setlocal enabledelayedexpansion
chcp 65001 >nul 2>&1
title JAPANESE STATION - TACTICAL FPS
cd /d "%~dp0"

echo.
echo   ==============================================
echo     JAPANESE STATION  //  TACTICAL FPS
echo   ==============================================
echo.

rem --- 1. find a runtime --------------------------------------------
set "RUNNER="
where node >nul 2>&1 && set "RUNNER=node"
if not defined RUNNER where py     >nul 2>&1 && set "RUNNER=py"
if not defined RUNNER where python >nul 2>&1 && set "RUNNER=python"

if not defined RUNNER (
  echo   [X]  No runtime found.
  echo.
  echo       Install either one, then double-click this file again:
  echo         Node.js   https://nodejs.org     ^(recommended^)
  echo         Python    https://python.org
  echo.
  pause
  exit /b 1
)

rem --- 2. find a free port in 3000-3009 -----------------------------
set "PORT="
for %%p in (3000 3001 3002 3003 3004 3005 3006 3007 3008 3009) do (
  if not defined PORT (
    netstat -ano -p tcp | find "127.0.0.1:%%p " | find "LISTENING" >nul 2>&1 || set "PORT=%%p"
  )
)

if not defined PORT (
  echo   [X]  No free port between 3000 and 3009.
  echo       Close whatever is using them, then try again.
  echo.
  pause
  exit /b 1
)

echo   Runtime  :  %RUNNER%
echo   Port     :  %PORT%
echo   Folder   :  %CD%
echo.
echo   Opening http://localhost:%PORT%/ in your browser...
echo   Keep this window open while playing.  Ctrl+C to stop.
echo.

if /i "%RUNNER%"=="node" (
  node serve.js %PORT% --open
  goto :done
)

rem --- Python fallback: no --open support, so start it in its own
rem     window, wait for the socket, then open the browser. -----------
start "JAPANESE STATION server" %RUNNER% -m http.server %PORT%
timeout /t 2 /nobreak >nul
start "" "http://localhost:%PORT%/"
echo   The server is running in a separate window.
echo   Close that window to stop it.
echo.
pause

:done
echo.
echo   Server stopped.  Bye.
timeout /t 2 /nobreak >nul
endlocal
