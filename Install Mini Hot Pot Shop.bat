@echo off
setlocal EnableExtensions
title Install Mini Hot Pot Shop
chcp 65001 >nul

set "ROOT_DIR=%~dp0"
if "%ROOT_DIR:~-1%"=="\" set "ROOT_DIR=%ROOT_DIR:~0,-1%"
set "SETUP_PS1=%ROOT_DIR%\windows\Setup-Mini-Hot-Pot-Shop.ps1"
set "LOG_FILE=%LOCALAPPDATA%\MiniHotPotShop\install.log"

echo.
echo ====================================================
echo   Mini Hot Pot Shop - Windows 10/11 Installer
echo ====================================================
echo.
echo Project folder: "%ROOT_DIR%"
echo.

REM Pre-flight file checks (no secrets or .env required)
if not exist "%SETUP_PS1%" goto :ERR_NO_SETUP
if not exist "%ROOT_DIR%\package.json" goto :ERR_NO_PKG
if not exist "%ROOT_DIR%\electron\main.cjs" goto :ERR_NO_ELECTRON
if not exist "%ROOT_DIR%\desktop\package.json" goto :ERR_NO_DESKTOP
if not exist "%ROOT_DIR%\build\installer.nsh" (
  if exist "%ROOT_DIR%\windows\installer.nsh" (
    if not exist "%ROOT_DIR%\build" mkdir "%ROOT_DIR%\build"
    copy /y "%ROOT_DIR%\windows\installer.nsh" "%ROOT_DIR%\build\installer.nsh" >nul
  ) else (
    goto :ERR_NO_NSH
  )
)
if not exist "%ROOT_DIR%\build\icon.ico" (
  if exist "%ROOT_DIR%\public\app-icon.ico" (
    if not exist "%ROOT_DIR%\build" mkdir "%ROOT_DIR%\build"
    copy /y "%ROOT_DIR%\public\app-icon.ico" "%ROOT_DIR%\build\icon.ico" >nul
  )
)

where powershell >nul 2>&1
if errorlevel 1 goto :ERR_NO_PS

echo [OK] Required installer files verified.
echo [INFO] Starting standalone Electron setup...
echo.

powershell -NoProfile -ExecutionPolicy Bypass -File "%SETUP_PS1%" -ProjectRoot "%ROOT_DIR%"
set "EXIT_CODE=%ERRORLEVEL%"

echo.
if not "%EXIT_CODE%"=="0" goto :FAILED

echo [SUCCESS] Mini Hot Pot Shop is installed and ready!
echo You can open it anytime from the Desktop or Start Menu shortcut.
echo.
pause
exit /b 0

:ERR_NO_SETUP
echo [ERROR] Missing required installer script:
echo         "%SETUP_PS1%"
echo Please extract the ENTIRE ZIP archive first before running this installer.
goto :FAIL

:ERR_NO_PKG
echo [ERROR] Missing package.json in "%ROOT_DIR%".
echo Please extract the entire Mini Hot Pot Shop ZIP folder first.
goto :FAIL

:ERR_NO_ELECTRON
echo [ERROR] Missing Electron app file: "%ROOT_DIR%\electron\main.cjs".
goto :FAIL

:ERR_NO_DESKTOP
echo [ERROR] Missing desktop\package.json.
goto :FAIL

:ERR_NO_NSH
echo [ERROR] Missing windows\installer.nsh (and build\installer.nsh).
goto :FAIL

:ERR_NO_PS
echo [ERROR] Windows PowerShell was not found on this computer.
goto :FAIL

:FAILED
echo [FAILED] Installation did not finish. Exit code: %EXIT_CODE%
echo Please read the error message above.
if exist "%LOG_FILE%" echo Log file: "%LOG_FILE%"
echo.
pause
exit /b %EXIT_CODE%

:FAIL
echo.
pause
exit /b 1
