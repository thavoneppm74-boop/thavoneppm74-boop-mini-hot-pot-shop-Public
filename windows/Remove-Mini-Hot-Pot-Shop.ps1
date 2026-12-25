param(
  [string]$ProjectRoot = ''
)

$ErrorActionPreference = 'Continue'
$AppName = 'Mini Hot Pot Shop'
$InstallDir = Join-Path $env:LOCALAPPDATA 'MiniHotPotShop'
$AppDataDir = Join-Path $env:APPDATA 'Mini Hot Pot Shop'
$InstallMetaPath = Join-Path $InstallDir 'install-meta.json'

if ($ProjectRoot) {
  $ProjectRoot = $ProjectRoot.Trim().Trim('"')
  if ($ProjectRoot.Length -gt 3) {
    $ProjectRoot = $ProjectRoot.TrimEnd('\')
  }
}

# Recover original ProjectRoot from install metadata when launched from Windows Settings > Installed apps
if ((-not $ProjectRoot -or -not (Test-Path $ProjectRoot)) -and (Test-Path $InstallMetaPath)) {
  try {
    $Meta = Get-Content -Path $InstallMetaPath -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($Meta.projectRoot) {
      $ProjectRoot = ([string]$Meta.projectRoot).Trim().TrimEnd('\')
    }
  } catch {
    # ignore unreadable metadata
  }
}

Write-Host ''
Write-Host '====================================================' -ForegroundColor DarkGray
Write-Host '  Mini Hot Pot Shop - Uninstaller' -ForegroundColor Cyan
Write-Host '====================================================' -ForegroundColor DarkGray
Write-Host ''
Write-Host 'Note: Your CLOUD Firebase / Firestore data will NEVER be deleted.' -ForegroundColor Green
Write-Host ''

# 1. Stop running app & local server safely
Write-Host '[1/4] Stopping running Mini Hot Pot Shop processes...' -ForegroundColor Yellow
Get-Process -Name 'Mini Hot Pot Shop' -ErrorAction SilentlyContinue | ForEach-Object {
  Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue
}

# Stop Electron processes running this app's desktop folder
try {
  Get-CimInstance Win32_Process -Filter "Name = 'electron.exe'" -ErrorAction SilentlyContinue | ForEach-Object {
    $cmd = [string]$_.CommandLine
    if ($cmd -and ($cmd -match 'Mini Hot Pot Shop' -or $cmd -match 'MiniHotPotShop' -or ($ProjectRoot -and $cmd.ToLowerInvariant().Contains($ProjectRoot.ToLowerInvariant())))) {
      Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
    }
  }
} catch {
  # ignore CIM query failure on restricted systems
}

# Stop bundled local POS server on port 3000 only if it belongs to node/electron
try {
  $conns = Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue
  foreach ($conn in $conns) {
    $proc = Get-Process -Id $conn.OwningProcess -ErrorAction SilentlyContinue
    if ($proc -and ($proc.ProcessName -in @('node', 'electron', 'Mini Hot Pot Shop'))) {
      Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
    }
  }
} catch {
  # ignore if Get-NetTCPConnection is unavailable
}
Write-Host '      Done.' -ForegroundColor Gray

# 2. Remove Desktop & Start Menu shortcuts and Installed Apps registry entry
Write-Host '[2/4] Removing Desktop and Start Menu shortcuts...' -ForegroundColor Yellow
$DesktopShortcut = Join-Path ([Environment]::GetFolderPath('Desktop')) "$AppName.lnk"
$StartMenuShortcut = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\$AppName.lnk"
$StartMenuFolder = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\$AppName"
$UninstallKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\MiniHotPotShop'

if (Test-Path $DesktopShortcut) { Remove-Item -Path $DesktopShortcut -Force -ErrorAction SilentlyContinue }
if (Test-Path $StartMenuShortcut) { Remove-Item -Path $StartMenuShortcut -Force -ErrorAction SilentlyContinue }
if (Test-Path $StartMenuFolder) { Remove-Item -Path $StartMenuFolder -Recurse -Force -ErrorAction SilentlyContinue }
if (Test-Path $UninstallKey) { Remove-Item -Path $UninstallKey -Recurse -Force -ErrorAction SilentlyContinue }

try {
  Start-Process -FilePath 'ie4uinit.exe' -ArgumentList '-show' -WindowStyle Hidden -ErrorAction SilentlyContinue | Out-Null
} catch {
  # ignore shell refresh failure
}
Write-Host '      Shortcuts and Windows app registration removed.' -ForegroundColor Gray

# 3. Ask user whether to KEEP (default) or DELETE local application data
Write-Host ''
Write-Host '[3/4] Local application data:' -ForegroundColor Yellow
Write-Host "      - Settings/AppData: $AppDataDir" -ForegroundColor Gray
if ($ProjectRoot) {
  Write-Host "      - Local POS Data : $(Join-Path $ProjectRoot 'data')" -ForegroundColor Gray
}
Write-Host '      Cloud Firebase data is NOT affected either way.' -ForegroundColor Green
Write-Host ''
$DeleteChoice = Read-Host 'Delete local application data too? Type Y to delete, or press Enter to KEEP (Default: N - Keep)'
$ShouldDeleteLocal = $DeleteChoice -and ($DeleteChoice.Trim().ToUpperInvariant() -in @('Y', 'YES'))

if ($ShouldDeleteLocal) {
  Write-Host '      Deleting local application data as requested...' -ForegroundColor Yellow
  if (Test-Path $AppDataDir) {
    Remove-Item -Path $AppDataDir -Recurse -Force -ErrorAction SilentlyContinue
  }
  if ($ProjectRoot) {
    $LocalDataDir = Join-Path $ProjectRoot 'data'
    if (Test-Path $LocalDataDir) {
      Remove-Item -Path $LocalDataDir -Recurse -Force -ErrorAction SilentlyContinue
    }
  }
  Write-Host '      Local application data deleted. Cloud Firebase data was preserved.' -ForegroundColor Green
} else {
  Write-Host '      Local application data PRESERVED (safe default).' -ForegroundColor Green
}

# 4. Report completion (calling .bat handles delayed deletion of %LOCALAPPDATA%\MiniHotPotShop)
Write-Host ''
Write-Host '[4/4] Cleaning up installed launcher files...' -ForegroundColor Yellow
Write-Host ''
Write-Host '====================================================' -ForegroundColor DarkGray
Write-Host '  Mini Hot Pot Shop has been uninstalled!' -ForegroundColor Green
Write-Host '  - Program shortcuts & registration: Removed' -ForegroundColor White
if ($ShouldDeleteLocal) {
  Write-Host '  - Local data: Deleted by user choice' -ForegroundColor White
} else {
  Write-Host '  - Local data: Preserved (safe default)' -ForegroundColor White
}
Write-Host '  - Cloud Firebase data: Preserved' -ForegroundColor White
Write-Host '====================================================' -ForegroundColor DarkGray
Write-Host ''
exit 0
