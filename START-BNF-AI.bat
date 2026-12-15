@echo off
setlocal
cd /d "%~dp0"
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0deployment\windows\run.ps1"
set "EXIT_CODE=%ERRORLEVEL%"
echo.
if "%EXIT_CODE%"=="0" echo Startup finished. The dashboard and background services remain running.
if not "%EXIT_CODE%"=="0" echo Startup failed with exit code %EXIT_CODE%. Read the error above and the logs folder.
pause
exit /b %EXIT_CODE%
