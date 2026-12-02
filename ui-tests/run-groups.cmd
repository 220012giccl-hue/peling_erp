@echo off
rem Runs chosen UI test groups in their own window: run-groups.cmd ownerFlows,newUserFlow  (log: ui-run.log)
title UI tests %~1
cd /d "%~dp0"
set ONLY=%~1
node full.js > ui-run.log 2>&1
echo DONE>> ui-run.log
