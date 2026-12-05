@echo off
setlocal EnableExtensions DisableDelayedExpansion
title Check JGTC Connection
pushd "%~dp0" || exit /b 1
if exist "runtime\node.exe" goto portable
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "scripts\windows\Start-JgtcObserver.ps1" -AppRoot "."
goto finished
:portable
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "runtime\Start-JgtcObserver.ps1" -AppRoot "runtime"
:finished
if errorlevel 1 goto failed
popd
exit /b 0
:failed
echo Check the message above, then press any key to close.
pause >nul
popd
exit /b 1
