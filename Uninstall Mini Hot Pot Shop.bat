@echo off
setlocal EnableExtensions
title Uninstall Mini Hot Pot Shop
chcp 65001 >nul

set "SCRIPT_DIR=%~dp0"
if "%SCRIPT_DIR:~-1%"=="\" set "SCRIPT_DIR=%SCRIPT_DIR:~0,-1%"

set "REMOVE_PS1=%SCRIPT_DIR%\windows\Remove-Mini-Hot-Pot-Shop.ps1"
if not exist "%REMOVE_PS1%" set "REMOVE_PS1=%SCRIPT_DIR%\Remove-Mini-Hot-Pot-Shop.ps1"
if not exist "%REMOVE_PS1%" set "REMOVE_PS1=%LOCALAPPDATA%\MiniHotPotShop\Remove-Mini-Hot-Pot-Shop.ps1"

set "APP_DIR=%LOCALAPPDATA%\MiniHotPotShop"

echo.
echo ====================================================
echo   Mini Hot Pot Shop - Windows Uninstaller
echo ====================================================
echo.

where powershell >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Windows PowerShell was not found on this computer.
  pause
  exit /b 1
)

if exist "%REMOVE_PS1%" (
  powershell -NoProfile -ExecutionPolicy Bypass -File "%REMOVE_PS1%" -ProjectRoot "%SCRIPT_DIR%"
) else (
  echo [WARN] Remove-Mini-Hot-Pot-Shop.ps1 not found; removing shortcuts safely and preserving all data...
  powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-Process -Name 'Mini Hot Pot Shop' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue; Remove-Item (Join-Path ([Environment]::GetFolderPath('Desktop')) 'Mini Hot Pot Shop.lnk') -Force -ErrorAction SilentlyContinue; Remove-Item (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Mini Hot Pot Shop.lnk') -Force -ErrorAction SilentlyContinue; Remove-Item (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Mini Hot Pot Shop') -Recurse -Force -ErrorAction SilentlyContinue; Remove-Item 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\MiniHotPotShop' -Recurse -Force -ErrorAction SilentlyContinue; Write-Host 'Shortcuts removed. Local and cloud Firebase data preserved.' -ForegroundColor Green"
)

echo.
pause
if exist "%APP_DIR%" start "" /b cmd /c "timeout /t 2 /nobreak >nul & rmdir /s /q "%APP_DIR%""
exit /b 0
