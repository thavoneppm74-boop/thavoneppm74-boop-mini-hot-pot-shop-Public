@echo off
chcp 65001 >nul
setlocal EnableExtensions

cd /d "%~dp0\.."

echo ============================================================
echo   Mini Hot Pot Shop - Windows Desktop Installer Builder
echo   Target: Windows 10 / 11 (64-bit NSIS .exe)
echo ============================================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] ບໍ່ພົບ Node.js ໃນເຄື່ອງນີ້. ກະລຸນາຕິດຕັ້ງ Node.js 20 ຫຼື 22 LTS ກ່ອນ.
  pause
  exit /b 1
)

if "%INSTALLER_CREATOR_PASSCODE%"=="" if "%INSTALLER_CREATOR_PASSCODE_HASH%"=="" (
  echo [INFO] ຍັງບໍ່ໄດ້ຕັ້ງ INSTALLER_CREATOR_PASSCODE ໃນ Environment.
  echo ຕົວຢ່າງ: set INSTALLER_CREATOR_PASSCODE=YOUR-CREATOR-CODE
  echo ກະລຸນາຕັ້ງຄ່າກ່ອນແລ້ວຣັນໄຟລ໌ນີ້ໃໝ່.
  echo.
  pause
  exit /b 1
)

echo [1/4] ຢືນຢັນລະຫັດຜູ້ສ້າງ (Creator Passcode)...
call npm run desktop:verify-passcode
if errorlevel 1 (
  pause
  exit /b 1
)

if not exist "build\icon.ico" (
  if exist "public\app-icon.ico" (
    if not exist "build" mkdir "build"
    copy /y "public\app-icon.ico" "build\icon.ico" >nul
  ) else (
    echo [ERROR] ບໍ່ພົບ build\icon.ico — ກະລຸນາຣັນ windows\Change-Icon.bat ກ່ອນ.
    pause
    exit /b 1
  )
)

if not exist "build\installer.nsh" (
  if exist "windows\installer.nsh" (
    if not exist "build" mkdir "build"
    copy /y "windows\installer.nsh" "build\installer.nsh" >nul
  ) else (
    echo [ERROR] ບໍ່ພົບ windows\installer.nsh ຫຼື build\installer.nsh ທີ່ຕ້ອງໃຊ້ສຳລັບ NSIS Installer.
    pause
    exit /b 1
  )
)

echo [2/4] ຕິດຕັ້ງ Dependencies ສຳລັບ Web App ແລະ Electron Builder...
call npm install
if errorlevel 1 (
  echo [ERROR] ຕິດຕັ້ງ root dependencies ບໍ່ສຳເລັດ.
  pause
  exit /b 1
)
call npm --prefix desktop install
if errorlevel 1 (
  echo [ERROR] ຕິດຕັ້ງ desktop dependencies ບໍ່ສຳເລັດ.
  pause
  exit /b 1
)

echo [3/4] Build React Web App + Server Bundle + Stage Desktop Files...
call npm run desktop:prepare
if errorlevel 1 (
  echo [ERROR] Build ຫຼື Stage ບໍ່ສຳເລັດ.
  pause
  exit /b 1
)

echo [4/4] ສ້າງ Windows Installer (.exe) ດ້ວຍ Electron Builder...
call npm --prefix desktop run dist:win
if errorlevel 1 (
  echo [ERROR] Electron Builder ບໍ່ສຳເລັດ.
  pause
  exit /b 1
)

echo.
echo ============================================================
echo   ສຳເລັດແລ້ວ! ໄຟລ໌ Installer ຢູ່ໃນໂຟນເດີ: release\
echo   (Mini Hot Pot Shop Setup 1.0.0.exe)
echo ============================================================
pause
