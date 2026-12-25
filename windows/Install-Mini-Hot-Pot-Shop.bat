@echo off
setlocal EnableExtensions
title Mini Hot Pot Shop - Windows Installer
chcp 65001 >nul

set "WIN_DIR=%~dp0"
if "%WIN_DIR:~-1%"=="\" set "WIN_DIR=%WIN_DIR:~0,-1%"
for %%I in ("%WIN_DIR%\..") do set "ROOT_DIR=%%~fI"
if "%ROOT_DIR:~-1%"=="\" set "ROOT_DIR=%ROOT_DIR:~0,-1%"
set "SETUP_PS1=%WIN_DIR%\Setup-Mini-Hot-Pot-Shop.ps1"
set "LOG_FILE=%LOCALAPPDATA%\MiniHotPotShop\install.log"

echo.
echo ====================================================
echo   Mini Hot Pot Shop - Windows Desktop Setup
echo ====================================================
echo.

if not exist "%SETUP_PS1%" goto :MISSING_PS1

powershell -NoProfile -ExecutionPolicy Bypass -File "%SETUP_PS1%" -ProjectRoot "%ROOT_DIR%"
set "EXIT_CODE=%ERRORLEVEL%"

echo.
if not "%EXIT_CODE%"=="0" goto :FAILED

echo Setup finished successfully!
echo.
pause
exit /b 0

:MISSING_PS1
echo [ERROR] Missing "%SETUP_PS1%".
echo Please extract the entire ZIP archive before running this file.
echo.
pause
exit /b 1

:FAILED
echo [FAILED] Setup did not complete. Exit code: %EXIT_CODE%
if exist "%LOG_FILE%" echo Log file: "%LOG_FILE%"
echo.
pause
exit /b %EXIT_CODE%
