@echo off
chcp 65001 >nul
title Mini Hot Pot Shop - Change Creator Install Passcode
echo.
echo ====================================================
echo   Change Creator Install Passcode (SHA-256 Hash)
echo ====================================================
echo.
powershell -NoProfile -ExecutionPolicy Bypass -Command "$metaDir = Join-Path $env:LOCALAPPDATA 'MiniHotPotShop'; New-Item -ItemType Directory -Force -Path $metaDir | Out-Null; $metaPath = Join-Path $metaDir 'install-meta.json'; $s1 = Read-Host 'New Creator Passcode (min 4 chars)' -AsSecureString; $b1 = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s1); try { $c1 = [Runtime.InteropServices.Marshal]::PtrToStringAuto($b1).Trim() } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b1) }; if ($c1.Length -lt 4) { Write-Host 'Passcode must be at least 4 characters.' -ForegroundColor Red; exit 1 }; $s2 = Read-Host 'Confirm New Creator Passcode' -AsSecureString; $b2 = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s2); try { $c2 = [Runtime.InteropServices.Marshal]::PtrToStringAuto($b2).Trim() } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b2) }; if ($c1 -ne $c2) { Write-Host 'Passcodes do not match.' -ForegroundColor Red; exit 1 }; $sha = [Security.Cryptography.SHA256]::Create(); try { $h = ([BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes('mhp-install-v1:' + $c1))) -replace '-','').ToLowerInvariant() } finally { $sha.Dispose() }; $obj = if (Test-Path $metaPath) { Get-Content $metaPath -Raw -Encoding UTF8 | ConvertFrom-Json } else { [PSCustomObject]@{} }; $obj | Add-Member -NotePropertyName 'installPasscodeHash' -NotePropertyValue $h -Force; [IO.File]::WriteAllText($metaPath, ($obj | ConvertTo-Json -Depth 4), [Text.UTF8Encoding]::new($false)); Write-Host 'Creator Install Passcode updated securely (hash only).' -ForegroundColor Green"
echo.
pause
