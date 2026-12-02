@echo off
title UI test frontend (5176 -> API 5012)
cd /d "%~dp0..\frontend"
set API_PORT=5012
call npx vite --port 5176 --strictPort > "%TEMP%\ui-vite.log" 2>&1
echo Vite stopped. See %TEMP%\ui-vite.log
pause
