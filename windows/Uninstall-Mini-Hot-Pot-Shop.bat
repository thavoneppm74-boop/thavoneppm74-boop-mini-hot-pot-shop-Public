@echo off
chcp 65001 >nul
title Uninstall Mini Hot Pot Shop
echo.
echo Removing Mini Hot Pot Shop program, shortcuts, and background runner...
powershell -NoProfile -ExecutionPolicy Bypass -Command "$p = Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty OwningProcess; if ($p) { Stop-Process -Id $p -Force -ErrorAction SilentlyContinue }; Get-Process -Name 'Mini Hot Pot Shop' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue; Remove-Item (Join-Path ([Environment]::GetFolderPath('Desktop')) 'Mini Hot Pot Shop.lnk') -Force -ErrorAction SilentlyContinue; Remove-Item (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Mini Hot Pot Shop.lnk') -Force -ErrorAction SilentlyContinue; Remove-Item (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Mini Hot Pot Shop') -Recurse -Force -ErrorAction SilentlyContinue; Remove-Item 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\MiniHotPotShop' -Recurse -Force -ErrorAction SilentlyContinue; Start-Process -FilePath 'ie4uinit.exe' -ArgumentList '-show' -WindowStyle Hidden -ErrorAction SilentlyContinue | Out-Null; Write-Host 'Mini Hot Pot Shop uninstalled cleanly (Firebase and local POS data preserved).' -ForegroundColor Green"
set "APP_DIR=%LOCALAPPDATA%\MiniHotPotShop"
echo.
pause
if exist "%APP_DIR%" start /b cmd /c "timeout /t 2 /nobreak >nul & rmdir /s /q "%APP_DIR%""
exit /b 0
