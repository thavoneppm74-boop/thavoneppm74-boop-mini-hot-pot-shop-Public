@echo off
chcp 65001 >nul
setlocal EnableExtensions
title Mini Hot Pot Shop - Change Application Icon

cd /d "%~dp0\.."

echo ============================================================
echo   Mini Hot Pot Shop - Change Windows Icon (.ico / .png)
echo ============================================================
echo.

set "ICON_SRC=%~1"
if "%ICON_SRC%"=="" (
  set /p "ICON_SRC=Drag & drop a .ico or .png file here, then press Enter: "
)
set "ICON_SRC=%ICON_SRC:"=%"

if "%ICON_SRC%"=="" (
  echo [ERROR] ບໍ່ໄດ້ເລືອກໄຟລ໌ໄອຄອນ.
  pause
  exit /b 1
)

call node scripts/set-desktop-icon.mjs "%ICON_SRC%"
if errorlevel 1 (
  pause
  exit /b 1
)

echo.
echo [DONE] ປ່ຽນໄອຄອນສຳເລັດແລ້ວ!
echo ເພື່ອໃຫ້ Installer (.exe) ແລະ Shortcuts ໃຊ້ໄອຄອນໃໝ່ ໃຫ້ຣັນ windows\Build-Windows-Installer.bat ໃໝ່ເຈົ້າ.
pause
