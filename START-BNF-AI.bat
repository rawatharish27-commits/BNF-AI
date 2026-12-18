@echo off
setlocal
title BNF-AI Read-Only Market Terminal
cd /d "%~dp0"
echo [BNF-AI] Launching read-only research terminal and Setup Wizard...
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0deployment\windows\run.ps1"
set "EXIT_CODE=%ERRORLEVEL%"
echo.
if "%EXIT_CODE%"=="0" echo Startup finished. If the terminal closed cleanly, check logs\bnf_terminal.log for details.
if not "%EXIT_CODE%"=="0" echo Startup failed with exit code %EXIT_CODE%. Review the message above or logs\bnf_terminal.log.
pause
exit /b %EXIT_CODE%
