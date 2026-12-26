@echo off
setlocal DisableDelayedExpansion
set "NODE_OPTIONS="
set "NODE_PATH="
set "NODE_DEBUG="
set "NODE_DEBUG_NATIVE="
set "NODE_TLS_REJECT_UNAUTHORIZED="
set "NODE_EXTRA_CA_CERTS="
set "NODE_USE_ENV_PROXY="
set "SSLKEYLOGFILE="
set "WS_NO_BUFFER_UTIL=1"
set "WS_NO_UTF_8_VALIDATE=1"
"%~dp0node.exe" --no-global-search-paths "%~dp0scripts\soak\start.mjs"
set "status=%errorlevel%"
pause
exit /b %status%
