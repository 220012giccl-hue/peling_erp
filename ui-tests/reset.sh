#!/bin/bash
# Fresh UI test database + backend on 5012 (vite 5176 keeps running).
B="$(cd "$(dirname "$0")/../backend" && pwd)"
PID=$(netstat -ano | grep ":5012 " | grep LISTEN | head -1 | awk '{print $5}')
[ -n "$PID" ] && powershell -NoProfile -Command "Stop-Process -Id $PID -Force" >/dev/null 2>&1
sleep 1
/c/xampp/mysql/bin/mysql.exe -u root -e "DROP DATABASE IF EXISTS erp_paneling_ui"
cd "$B" && export DB_NAME=erp_paneling_ui && npm run db:setup >/dev/null 2>&1 && npm run seed:demo 2>&1 | tail -2
PORT=5012 DB_NAME=erp_paneling_ui CORS_ORIGIN=http://localhost:5176,http://localhost:5173 node server.js > "$TMP/ui-backend.log" 2>&1 &
sleep 4; curl -s -o /dev/null -w "backend 5012: %{http_code}\n" http://localhost:5012/api/business/public
