param(
  [Parameter(Mandatory = $true)]
  [string]$ProjectRoot
)

$ErrorActionPreference = 'Stop'
$InstallDir = Join-Path $env:LOCALAPPDATA 'MiniHotPotShop'
$LogFile = Join-Path $InstallDir 'electron-launch.log'
New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null

function Write-LaunchLog([string]$Message) {
  try {
    $line = "[{0}] {1}" -f (Get-Date).ToString('yyyy-MM-dd HH:mm:ss'), $Message
    Add-Content -LiteralPath $LogFile -Value $line -Encoding UTF8 -ErrorAction SilentlyContinue
  } catch {
    # ignore log errors
  }
}

function Show-LaunchError([string]$Message) {
  Write-LaunchLog "ERROR: $Message"
  try {
    Add-Type -AssemblyName System.Windows.Forms -ErrorAction Stop
    [System.Windows.Forms.MessageBox]::Show(
      "$Message`r`n`r`nLog: $LogFile",
      'Mini Hot Pot Shop',
      [System.Windows.Forms.MessageBoxButtons]::OK,
      [System.Windows.Forms.MessageBoxIcon]::Error
    ) | Out-Null
  } catch {
    Write-Host $Message -ForegroundColor Red
  }
}

try {
  $ProjectRoot = $ProjectRoot.Trim().Trim('"')
  if (-not (Test-Path -LiteralPath $ProjectRoot)) {
    Show-LaunchError "Project folder not found: $ProjectRoot"
    exit 1
  }
  $ProjectRoot = (Resolve-Path -LiteralPath $ProjectRoot).Path
  if ($ProjectRoot.Length -gt 3) {
    $ProjectRoot = $ProjectRoot.TrimEnd('\')
  }
  $DesktopDir = Join-Path $ProjectRoot 'desktop'

  # Clear ELECTRON_RUN_AS_NODE in case parent shell set it so Electron always opens a real desktop window.
  Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue

  # 1. Prefer packaged native Windows executable if already built
  $PackagedExeCandidates = @(
    (Join-Path $ProjectRoot 'release\win-unpacked\Mini Hot Pot Shop.exe'),
    (Join-Path $env:LOCALAPPDATA 'Programs\mini-hot-pot-shop-desktop\Mini Hot Pot Shop.exe'),
    (Join-Path $env:LOCALAPPDATA 'Programs\Mini Hot Pot Shop\Mini Hot Pot Shop.exe')
  )
  foreach ($ExePath in $PackagedExeCandidates) {
    if (Test-Path -LiteralPath $ExePath) {
      Write-LaunchLog "Launching packaged exe: $ExePath"
      Start-Process -FilePath $ExePath -WorkingDirectory (Split-Path $ExePath -Parent)
      exit 0
    }
  }

  # 2. Launch standalone Electron window directly from staged desktop/ bundle (no Chrome/Edge required!)
  $ElectronExe = Join-Path $DesktopDir 'node_modules\electron\dist\electron.exe'
  $ElectronInstallJs = Join-Path $DesktopDir 'node_modules\electron\install.js'

  if (-not (Test-Path -LiteralPath $ElectronExe)) {
    if (Test-Path -LiteralPath $ElectronInstallJs) {
      Write-LaunchLog 'electron.exe missing - attempting automatic download via node install.js...'
      $NodeCmd = Get-Command node -ErrorAction SilentlyContinue
      if ($NodeCmd) {
        Push-Location -LiteralPath (Split-Path $ElectronInstallJs -Parent)
        try {
          & $NodeCmd.Source 'install.js' *>> $LogFile
        } finally {
          Pop-Location
        }
      }
    }
  }

  if (Test-Path -LiteralPath $ElectronExe) {
    Write-LaunchLog "Launching Electron: $ElectronExe `"$DesktopDir`""
    Start-Process -FilePath $ElectronExe -ArgumentList "`"$DesktopDir`"" -WorkingDirectory $DesktopDir
    exit 0
  }

  Show-LaunchError "Electron binary is missing (npm may have blocked its postinstall script).`r`nPlease re-run 'Install Mini Hot Pot Shop.bat' with internet enabled.`r`nExpected: $ElectronExe"
  exit 1
} catch {
  Show-LaunchError "Failed to launch Mini Hot Pot Shop: $($_.Exception.Message)"
  exit 1
}
