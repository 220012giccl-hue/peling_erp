@echo off
title Ghousia ERP backend (5002)
cd /d "%~dp0"
set DB_NAME=erp_ghousia_local
set TZ=Asia/Karachi
set PORT=5002
node server.js >> local-run.log 2>&1
echo Backend stopped. See local-run.log
pause
