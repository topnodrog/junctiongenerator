@echo off
setlocal
set "NODE_OPTIONS="
set "NODE_PATH="
set "NODE_DEBUG="
set "NODE_TLS_REJECT_UNAUTHORIZED="
set "NODE_EXTRA_CA_CERTS="
"%~dp0node.exe" "%~dp0scripts\guide-pilot\start.mjs"
set "status=%errorlevel%"
pause
exit /b %status%
