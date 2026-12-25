param(
  [Parameter(Mandatory = $true)]
  [string]$ProjectRoot
)

$ErrorActionPreference = 'Stop'
$AppName = 'Mini Hot Pot Shop'
$InstallDir = Join-Path $env:LOCALAPPDATA 'MiniHotPotShop'
$LogFile = Join-Path $InstallDir 'install.log'

New-Item -ItemType Directory -Force -Path $InstallDir -ErrorAction SilentlyContinue | Out-Null
function Write-InstallLog([string]$Message) {
  try {
    $line = "[{0}] {1}" -f (Get-Date).ToString('yyyy-MM-dd HH:mm:ss'), $Message
    Add-Content -LiteralPath $LogFile -Value $line -Encoding UTF8 -ErrorAction SilentlyContinue
  } catch {
    # ignore logging failures
  }
}

try {
Write-InstallLog '=== Starting Mini Hot Pot Shop installation ==='
$ProjectRoot = $ProjectRoot.Trim().Trim('"')
if (-not (Test-Path -LiteralPath $ProjectRoot)) {
  throw "Project folder not found: $ProjectRoot"
}
$ProjectRoot = (Resolve-Path -LiteralPath $ProjectRoot).Path
if ($ProjectRoot.Length -gt 3) {
  $ProjectRoot = $ProjectRoot.TrimEnd('\')
}
Write-InstallLog "ProjectRoot: $ProjectRoot"
$IconDest = Join-Path $InstallDir 'MiniHotPotShop.ico'
$LauncherPs1Dest = Join-Path $InstallDir 'Launch-Mini-Hot-Pot-Shop.ps1'
$LauncherVbsDest = Join-Path $InstallDir 'Launch-Mini-Hot-Pot-Shop.vbs'
$InstallMetaPath = Join-Path $InstallDir 'install-meta.json'
$DesktopConfigPath = Join-Path $env:APPDATA 'Mini Hot Pot Shop\desktop-config.json'
$DataDir = Join-Path $ProjectRoot 'data'
$DbPath = Join-Path $DataDir 'pos-state.json'

# Default install-time Creator Passcode hash (domain-separated SHA-256: "mhp-install-v1:<code>").
# Plaintext passcode is NEVER stored in scripts, logs, or installer output.
$DefaultInstallHash = '11f165c01f1c6edea0f8b3fa58facbb9db69d7b530b21d7ca77857f90f1f8e24'

function Get-Sha256Hex([string]$Value) {
  $sha = [System.Security.Cryptography.SHA256]::Create()
  try {
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($Value)
    $hashBytes = $sha.ComputeHash($bytes)
    return ([BitConverter]::ToString($hashBytes) -replace '-', '').ToLowerInvariant()
  } finally {
    $sha.Dispose()
  }
}

function Get-InstallPasscodeHash([string]$Code) {
  return Get-Sha256Hex "mhp-install-v1:$($Code.Trim())"
}

function Get-LicensePasscodeHash([string]$Code) {
  return Get-Sha256Hex "counter-pos:$($Code.Trim())"
}

function Read-PlainSecret([string]$Prompt) {
  $SecureInput = Read-Host -Prompt $Prompt -AsSecureString
  $Bstr = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($SecureInput)
  try {
    return [System.Runtime.InteropServices.Marshal]::PtrToStringAuto($Bstr)
  } finally {
    [System.Runtime.InteropServices.Marshal]::ZeroFreeBSTR($Bstr)
  }
}

function Test-PasscodeEquals([string]$LeftHex, [string]$RightHex) {
  if (-not $LeftHex -or -not $RightHex) { return $false }
  $a = $LeftHex.Trim().ToLowerInvariant()
  $b = $RightHex.Trim().ToLowerInvariant()
  if ($a.Length -ne $b.Length) { return $false }
  $diff = 0
  for ($i = 0; $i -lt $a.Length; $i++) {
    $diff = $diff -bor ([int][char]$a[$i] -bxor [int][char]$b[$i])
  }
  return ($diff -eq 0)
}

# 1. Install-Time Creator Passcode Gate (separate from build-time verification; max 3 attempts)
$ExpectedInstallHash = $DefaultInstallHash
$HashMode = 'install'

if ($env:INSTALLER_PASSCODE_HASH) {
  $ExpectedInstallHash = $env:INSTALLER_PASSCODE_HASH.Trim().ToLowerInvariant()
  $HashMode = 'install'
} elseif ($env:INSTALLER_PASSCODE) {
  $ExpectedInstallHash = Get-InstallPasscodeHash $env:INSTALLER_PASSCODE
  $HashMode = 'install'
} elseif (Test-Path $InstallMetaPath) {
  try {
    $MetaObj = Get-Content -Path $InstallMetaPath -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($MetaObj.installPasscodeHash) {
      $ExpectedInstallHash = [string]$MetaObj.installPasscodeHash
      $HashMode = 'install'
    }
  } catch {
    # Ignore unreadable metadata and fall back to default install hash
  }
}

Write-Host '====================================================' -ForegroundColor DarkGray
Write-Host '  Creator Passcode Verification Required' -ForegroundColor Yellow
Write-Host '  (Max 3 attempts; typing is hidden; use EN keyboard)' -ForegroundColor Gray
Write-Host '====================================================' -ForegroundColor DarkGray

$Verified = $false
$VerifiedPlainCode = $null
for ($attempt = 1; $attempt -le 3; $attempt++) {
  $PlainInput = Read-PlainSecret "Creator Passcode (Attempt $attempt/3)"
  if ([string]::IsNullOrWhiteSpace($PlainInput)) {
    Write-Host 'Passcode cannot be empty.' -ForegroundColor Red
    continue
  }
  $CandidateHash = if ($HashMode -eq 'install') {
    Get-InstallPasscodeHash $PlainInput
  } else {
    Get-Sha256Hex $PlainInput.Trim()
  }
  if (Test-PasscodeEquals $CandidateHash $ExpectedInstallHash) {
    $Verified = $true
    $VerifiedPlainCode = $PlainInput.Trim()
    break
  }
  Write-Host "Incorrect Creator Passcode ($attempt/3)." -ForegroundColor Red
}

if (-not $Verified) {
  Write-Host 'Installation cancelled after 3 failed passcode attempts.' -ForegroundColor Red
  exit 1
}
$VerifiedLicenseHash = Get-LicensePasscodeHash $VerifiedPlainCode
$VerifiedPlainCode = $null

Write-Host 'Creator Passcode verified!' -ForegroundColor Green
Write-Host ''

# 2. Check Internet Connectivity & Optional Central Backend URL Health
Write-Host '[Diagnostics] Checking network connectivity...' -ForegroundColor Cyan
$HasInternet = $false
try {
  $PingReq = Invoke-WebRequest -Uri 'https://www.gstatic.com/generate_204' -UseBasicParsing -TimeoutSec 5
  $HasInternet = ($PingReq.StatusCode -eq 204 -or $PingReq.StatusCode -eq 200)
} catch {
  $HasInternet = $false
}
if ($HasInternet) {
  Write-Host '  Internet connection: OK' -ForegroundColor Green
} else {
  Write-Host '  Internet connection: Offline or restricted (fallback local voice commands remain available).' -ForegroundColor Yellow
}

$ConfiguredBackend = ''
if ($env:MINI_HOT_POT_VOICE_BACKEND_URL) {
  $ConfiguredBackend = $env:MINI_HOT_POT_VOICE_BACKEND_URL.Trim().TrimEnd('/')
} elseif ($env:MINI_HOT_POT_BACKEND_URL) {
  $ConfiguredBackend = $env:MINI_HOT_POT_BACKEND_URL.Trim().TrimEnd('/')
} elseif (Test-Path $DesktopConfigPath) {
  try {
    $CfgObj = Get-Content -Path $DesktopConfigPath -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($CfgObj.voiceBackendUrl) {
      $ConfiguredBackend = [string]$CfgObj.voiceBackendUrl
    } elseif ($CfgObj.backendUrl) {
      $ConfiguredBackend = [string]$CfgObj.backendUrl
    }
  } catch {
    # ignore invalid desktop config
  }
}

if ($ConfiguredBackend) {
  Write-Host "[Diagnostics] Checking central voice backend: $ConfiguredBackend" -ForegroundColor Cyan
  try {
    $HealthResp = Invoke-RestMethod -Uri "$ConfiguredBackend/api/voice/health" -TimeoutSec 6
    if ($HealthResp.hasGeminiKey) {
      Write-Host "  Backend Gemini Live ready (model: $($HealthResp.liveModel), auth: $($HealthResp.authMode))" -ForegroundColor Green
    } else {
      Write-Host '  WARNING: Backend reachable, but GEMINI_API_KEY is NOT configured on the backend.' -ForegroundColor Yellow
    }
  } catch {
    Write-Host "  WARNING: Could not reach central backend ($ConfiguredBackend)." -ForegroundColor Yellow
    Write-Host '  You can update the Voice Backend URL anytime inside the Electron app.' -ForegroundColor Gray
  }
} else {
  Write-Host '  Optional: Published Online App URL (auto-updates after Publish on F5 / Ctrl+R).' -ForegroundColor Cyan
  Write-Host '  Press Enter to skip and run directly in built-in Local Mode (no browser bar).' -ForegroundColor Gray
  $OptionalAppUrl = Read-Host -Prompt '  Published HTTPS App URL (optional, Enter = Local Mode)'
  if (-not [string]::IsNullOrWhiteSpace($OptionalAppUrl)) {
    $CleanAppUrl = $OptionalAppUrl.Trim().TrimEnd('/')
    if ($CleanAppUrl -match '^https://ais-(dev|pre)-') {
      Write-Host '  [SKIP] AI Studio preview/shared URLs open the Studio login page — keeping Local Mode instead.' -ForegroundColor Yellow
    } elseif ($CleanAppUrl -match '^https://') {
      $CfgDir = Split-Path -Path $DesktopConfigPath -Parent
      New-Item -ItemType Directory -Force -Path $CfgDir | Out-Null
      $CfgPayload = [ordered]@{
        backendUrl = $CleanAppUrl
        voiceBackendUrl = $CleanAppUrl
        updatedAt = (Get-Date).ToUniversalTime().ToString('o')
      }
      [System.IO.File]::WriteAllText($DesktopConfigPath, ($CfgPayload | ConvertTo-Json -Depth 4), [System.Text.UTF8Encoding]::new($false))
      $ConfiguredBackend = $CleanAppUrl
      Write-Host "  Saved Published App URL: $CleanAppUrl (auto-falls back to Local Mode if unreachable)." -ForegroundColor Green
    } else {
      Write-Host '  [SKIP] URL must start with https:// — keeping Local Mode.' -ForegroundColor Yellow
    }
  } else {
    Write-Host '  Using built-in Local Mode (works offline and syncs automatically to Firebase when logged in).' -ForegroundColor Green
  }
}
Write-Host ''

# 3. Ensure Node.js is installed
$NodeCmd = Get-Command node -ErrorAction SilentlyContinue
if (-not $NodeCmd) {
  Write-Host 'Node.js is not installed. Trying winget to install Node.js LTS...' -ForegroundColor Yellow
  $WingetCmd = Get-Command winget -ErrorAction SilentlyContinue
  if ($WingetCmd) {
    & winget install --id OpenJS.NodeJS.LTS -e --accept-package-agreements --accept-source-agreements
    $env:PATH = [System.Environment]::GetEnvironmentVariable('PATH', 'Machine') + ';' + [System.Environment]::GetEnvironmentVariable('PATH', 'User')
    $NodeCmd = Get-Command node -ErrorAction SilentlyContinue
  }
  if (-not $NodeCmd) {
    Write-Host 'Please install Node.js 20 or 22 LTS from https://nodejs.org and re-run this installer.' -ForegroundColor Red
    exit 1
  }
}
Write-Host "Node.js detected: $(& node -v)" -ForegroundColor Cyan

$NpmCmd = Get-Command npm.cmd -ErrorAction SilentlyContinue
if (-not $NpmCmd) {
  $NpmCmd = Get-Command npm -ErrorAction SilentlyContinue
}
if (-not $NpmCmd) {
  throw 'npm was not found alongside Node.js. Please reinstall Node.js 20 or 22 LTS from https://nodejs.org'
}
$NpmExe = $NpmCmd.Source
Write-InstallLog "Node detected: $(& node -v) | npm: $NpmExe"

# 4. Install Dependencies & Build Standalone Electron Desktop App (NO .env or secrets packaged!)
Push-Location -LiteralPath $ProjectRoot
$PrevEap = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
try {
  $ViteBin = Join-Path $ProjectRoot 'node_modules\.bin\vite.cmd'
  $EsbuildBin = Join-Path $ProjectRoot 'node_modules\.bin\esbuild.cmd'
  if (-not ((Test-Path -LiteralPath $ViteBin) -and (Test-Path -LiteralPath $EsbuildBin))) {
    Write-Host 'Installing web & server dependencies (may take 1-3 minutes, please wait)...' -ForegroundColor Cyan
    Write-InstallLog 'Running npm install (root)...'
    & $NpmExe install --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) {
      Write-Host 'Retrying npm install with --legacy-peer-deps (please wait)...' -ForegroundColor Yellow
      Write-InstallLog 'Retrying root npm install with --legacy-peer-deps...'
      & $NpmExe install --no-audit --no-fund --legacy-peer-deps
      if ($LASTEXITCODE -ne 0) { throw 'npm install failed. Check your internet connection and retry.' }
    }
  }

  $ElectronPkgDir = Join-Path $ProjectRoot 'desktop\node_modules\electron'
  $ElectronDistDir = Join-Path $ElectronPkgDir 'dist'
  $ElectronPathTxt = Join-Path $ElectronPkgDir 'path.txt'
  $ElectronExeCheck = Join-Path $ElectronDistDir 'electron.exe'
  $ElectronInstallJs = Join-Path $ElectronPkgDir 'install.js'
  $ElectronPkgJson = Join-Path $ElectronPkgDir 'package.json'

  if (-not (Test-Path -LiteralPath $ElectronExeCheck)) {
    if (-not (Test-Path -LiteralPath $ElectronInstallJs)) {
      Write-Host 'Installing standalone Electron desktop runtime (may take 1-3 minutes, please wait)...' -ForegroundColor Cyan
      Write-InstallLog 'Running npm --prefix desktop install...'
      & $NpmExe --prefix desktop install --no-audit --no-fund
      if ($LASTEXITCODE -ne 0) {
        Write-Host 'Retrying desktop npm install with --legacy-peer-deps (please wait)...' -ForegroundColor Yellow
        Write-InstallLog 'Retrying desktop npm install with --legacy-peer-deps...'
        & $NpmExe --prefix desktop install --no-audit --no-fund --legacy-peer-deps
        if ($LASTEXITCODE -ne 0) { throw 'desktop npm install failed. Check your internet connection and retry.' }
      }
    }

    # Ensure Electron install script cannot short-circuit due to env vars or stale path.txt/dist
    $PrevSkipDownload = $env:ELECTRON_SKIP_BINARY_DOWNLOAD
    $PrevRunAsNode = $env:ELECTRON_RUN_AS_NODE
    Remove-Item Env:ELECTRON_SKIP_BINARY_DOWNLOAD -ErrorAction SilentlyContinue
    Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
    Remove-Item Env:npm_config_electron_skip_binary_download -ErrorAction SilentlyContinue
    try {
      if ((Test-Path -LiteralPath $ElectronPkgDir) -and (-not (Test-Path -LiteralPath $ElectronExeCheck))) {
        if (Test-Path -LiteralPath $ElectronPathTxt) {
          Remove-Item -LiteralPath $ElectronPathTxt -Force -ErrorAction SilentlyContinue
        }
        if (Test-Path -LiteralPath $ElectronDistDir) {
          Remove-Item -LiteralPath $ElectronDistDir -Recurse -Force -ErrorAction SilentlyContinue
        }
      }

      if (Test-Path -LiteralPath $ElectronInstallJs) {
        Write-Host 'Downloading Electron desktop binary (npm blocked postinstall script - running install.js directly)...' -ForegroundColor Yellow
        Write-InstallLog 'Running node install.js for Electron...'
        Push-Location -LiteralPath $ElectronPkgDir
        try {
          $nodeOut = & node 'install.js' 2>&1
          $nodeExit = $LASTEXITCODE
          foreach ($ln in $nodeOut) {
            $txt = "$ln"
            if ($txt) {
              Write-Host "  $txt" -ForegroundColor Gray
              Write-InstallLog "electron/install.js: $txt"
            }
          }
          Write-InstallLog "electron/install.js exit code: $nodeExit"
        } catch {
          Write-InstallLog "electron/install.js error: $($_.Exception.Message)"
        } finally {
          Pop-Location
        }
      }

      # Fallback: direct download from official GitHub Releases via Windows native TLS 1.2
      if ((-not (Test-Path -LiteralPath $ElectronExeCheck)) -and (Test-Path -LiteralPath $ElectronPkgJson)) {
        $ElectronVer = ''
        try {
          $EPkgObj = Get-Content -LiteralPath $ElectronPkgJson -Raw -Encoding UTF8 | ConvertFrom-Json
          $ElectronVer = ([string]$EPkgObj.version).Trim().TrimStart('v')
        } catch {
          $ElectronVer = ''
        }
        if (-not $ElectronVer) { $ElectronVer = '35.7.5' }
        $Arch = if ([Environment]::Is64BitOperatingSystem) { 'x64' } else { 'ia32' }
        $ZipName = "electron-v$ElectronVer-win32-$Arch.zip"
        $DownloadUrl = "https://github.com/electron/electron/releases/download/v$ElectronVer/$ZipName"
        $TempZip = Join-Path $env:TEMP $ZipName

        Write-Host "Fallback: Downloading $ZipName directly from GitHub Releases..." -ForegroundColor Cyan
        Write-InstallLog "Direct download fallback: $DownloadUrl -> $TempZip"
        $PrevProgress = $ProgressPreference
        try {
          [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
          $ProgressPreference = 'SilentlyContinue'
          if (Test-Path -LiteralPath $TempZip) {
            Remove-Item -LiteralPath $TempZip -Force -ErrorAction SilentlyContinue
          }
          Invoke-WebRequest -Uri $DownloadUrl -OutFile $TempZip -UseBasicParsing -TimeoutSec 300
          $ZipSizeMb = [math]::Round(((Get-Item -LiteralPath $TempZip).Length / 1MB), 1)
          Write-Host "Downloaded $ZipName ($ZipSizeMb MB). Extracting..." -ForegroundColor Cyan
          Write-InstallLog "Downloaded $ZipName ($ZipSizeMb MB). Extracting to $ElectronDistDir"
          New-Item -ItemType Directory -Force -Path $ElectronDistDir | Out-Null
          Expand-Archive -LiteralPath $TempZip -DestinationPath $ElectronDistDir -Force
          [System.IO.File]::WriteAllText($ElectronPathTxt, 'electron.exe', [System.Text.UTF8Encoding]::new($false))
        } catch {
          Write-Host "  Direct download error: $($_.Exception.Message)" -ForegroundColor Red
          Write-InstallLog "Direct download error: $($_.Exception.Message)"
        } finally {
          $ProgressPreference = $PrevProgress
          if (Test-Path -LiteralPath $TempZip) {
            Remove-Item -LiteralPath $TempZip -Force -ErrorAction SilentlyContinue
          }
        }
      }
    } finally {
      if ($null -ne $PrevSkipDownload) { $env:ELECTRON_SKIP_BINARY_DOWNLOAD = $PrevSkipDownload }
      if ($null -ne $PrevRunAsNode) { $env:ELECTRON_RUN_AS_NODE = $PrevRunAsNode }
    }

    if (-not (Test-Path -LiteralPath $ElectronExeCheck)) {
      $distInfo = if (Test-Path -LiteralPath $ElectronDistDir) {
        ((Get-ChildItem -LiteralPath $ElectronDistDir -ErrorAction SilentlyContinue | Select-Object -First 10 -ExpandProperty Name) -join ', ')
      } else {
        'dist folder does not exist'
      }
      Write-InstallLog "Electron missing after install & fallback. dist contents: $distInfo"
      throw "Electron binary missing at: $ElectronExeCheck (dist: $distInfo). Check internet/firewall/antivirus (Windows Defender) and re-run the installer."
    }
    $ExeSizeMb = [math]::Round(((Get-Item -LiteralPath $ElectronExeCheck).Length / 1MB), 1)
    Write-Host "Electron desktop binary verified ($ExeSizeMb MB)." -ForegroundColor Green
    Write-InstallLog "Verified Electron binary: $ElectronExeCheck ($ExeSizeMb MB)"
  }

  Write-Host 'Building and staging production desktop bundle (secrets excluded)...' -ForegroundColor Cyan
  Write-InstallLog 'Running npm run desktop:prepare...'
  & $NpmExe run desktop:prepare
  if ($LASTEXITCODE -ne 0) { throw 'npm run desktop:prepare failed.' }
} finally {
  $ErrorActionPreference = $PrevEap
  Pop-Location
}

# 5. Initialize/Preserve Local POS Data (never overwrites existing shop data or credentials!)
New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
$MachineGuid = ($env:COMPUTERNAME + '-' + $env:USERNAME).ToUpperInvariant()
$ShortHash = (Get-Sha256Hex "counter-pos:$MachineGuid").Substring(0, 8).ToUpperInvariant()
$DeviceId = "WIN-$($ShortHash.Substring(0,4))-$($ShortHash.Substring(4,4))"

if (Test-Path $DbPath) {
  try {
    $DbObj = Get-Content -Path $DbPath -Raw -Encoding UTF8 | ConvertFrom-Json
    if (-not $DbObj.license) {
      $DbObj | Add-Member -NotePropertyName 'license' -NotePropertyValue ([PSCustomObject]@{}) -Force
    }
    $DbObj.license | Add-Member -NotePropertyName 'deviceId' -NotePropertyValue $DeviceId -Force
    $DbObj.license | Add-Member -NotePropertyName 'installed' -NotePropertyValue $true -Force
    $DbObj.license | Add-Member -NotePropertyName 'requireInstallGate' -NotePropertyValue $true -Force
    if (-not $DbObj.license.creatorPasscodeHash) {
      $DbObj.license | Add-Member -NotePropertyName 'creatorPasscodeHash' -NotePropertyValue $VerifiedLicenseHash -Force
    }
    if ($DbObj.license.PSObject.Properties['creatorPasscodePlain']) {
      $DbObj.license.PSObject.Properties.Remove('creatorPasscodePlain')
    }
    if (-not $DbObj.settings) {
      $DbObj | Add-Member -NotePropertyName 'settings' -NotePropertyValue ([PSCustomObject]@{}) -Force
    }
    $DbObj.settings | Add-Member -NotePropertyName 'shopName' -NotePropertyValue $AppName -Force
    $JsonOut = $DbObj | ConvertTo-Json -Depth 16
    [System.IO.File]::WriteAllText($DbPath, $JsonOut, [System.Text.UTF8Encoding]::new($false))
    Write-Host 'Existing POS data preserved during upgrade.' -ForegroundColor Green
  } catch {
    Write-Host 'Note: Local state will initialize safely on first launch.' -ForegroundColor Gray
  }
} else {
  $SeedObj = [ordered]@{
    settings = [ordered]@{
      shopName = $AppName
    }
    license = [ordered]@{
      deviceId = $DeviceId
      installed = $true
      requireInstallGate = $true
      creatorPasscodeHash = $VerifiedLicenseHash
    }
  }
  $JsonOut = $SeedObj | ConvertTo-Json -Depth 8
  [System.IO.File]::WriteAllText($DbPath, $JsonOut, [System.Text.UTF8Encoding]::new($false))
}

# 6. Install Standalone Electron Launcher, Icon, Metadata & Shortcuts
New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null

# Store only the hashed install passcode metadata (never plaintext)
$MetaOut = [ordered]@{
  appName = $AppName
  version = '1.0.0'
  projectRoot = $ProjectRoot
  installPasscodeHash = $ExpectedInstallHash
  installedAt = (Get-Date).ToUniversalTime().ToString('o')
}
[System.IO.File]::WriteAllText($InstallMetaPath, ($MetaOut | ConvertTo-Json -Depth 4), [System.Text.UTF8Encoding]::new($false))

$SourceIco = Join-Path $ProjectRoot 'build\icon.ico'
if (-not (Test-Path $SourceIco)) {
  $SourceIco = Join-Path $ProjectRoot 'public\app-icon.ico'
}
if (Test-Path $SourceIco) {
  Copy-Item -Path $SourceIco -Destination $IconDest -Force
}

$SourceLauncher = Join-Path $ProjectRoot 'windows\Launch-Mini-Hot-Pot-Shop.ps1'
Copy-Item -Path $SourceLauncher -Destination $LauncherPs1Dest -Force

$VbsLines = @(
  'Set WshShell = CreateObject("WScript.Shell")',
  "Cmd = `"powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"`"$LauncherPs1Dest`"`" -ProjectRoot `"`"$ProjectRoot`"`"`"",
  'WshShell.Run Cmd, 0, False'
)
Set-Content -LiteralPath $LauncherVbsDest -Value ($VbsLines -join "`r`n") -Encoding Unicode

$Wsh = New-Object -ComObject WScript.Shell
$DesktopDir = [Environment]::GetFolderPath('Desktop')
$StartMenuDir = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'

$ShortcutTargets = @(
  (Join-Path $DesktopDir "$AppName.lnk"),
  (Join-Path $StartMenuDir "$AppName.lnk")
)

foreach ($LinkPath in $ShortcutTargets) {
  $Sc = $Wsh.CreateShortcut($LinkPath)
  $Sc.TargetPath = Join-Path $env:WINDIR 'System32\wscript.exe'
  $Sc.Arguments = "`"$LauncherVbsDest`""
  $Sc.WorkingDirectory = $ProjectRoot
  $Sc.Description = $AppName
  if (Test-Path $IconDest) {
    $Sc.IconLocation = "$IconDest,0"
  }
  $Sc.Save()
}

# 7. Register in Windows Settings > Apps > Installed apps as "Mini Hot Pot Shop"
$RemovePs1Dest = Join-Path $InstallDir 'Remove-Mini-Hot-Pot-Shop.ps1'
$SourceRemovePs1 = Join-Path $ProjectRoot 'windows\Remove-Mini-Hot-Pot-Shop.ps1'
if (Test-Path $SourceRemovePs1) {
  Copy-Item -Path $SourceRemovePs1 -Destination $RemovePs1Dest -Force
}

$UninstallScriptDest = Join-Path $InstallDir 'Uninstall Mini Hot Pot Shop.bat'
$SourceUninstall = Join-Path $ProjectRoot 'Uninstall Mini Hot Pot Shop.bat'
if (-not (Test-Path $SourceUninstall)) {
  $SourceUninstall = Join-Path $ProjectRoot 'windows\Uninstall-Mini-Hot-Pot-Shop.bat'
}
if (Test-Path $SourceUninstall) {
  Copy-Item -Path $SourceUninstall -Destination $UninstallScriptDest -Force
}
$UninstallKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\MiniHotPotShop'
New-Item -Path $UninstallKey -Force | Out-Null
Set-ItemProperty -Path $UninstallKey -Name 'DisplayName' -Value $AppName
Set-ItemProperty -Path $UninstallKey -Name 'Publisher' -Value $AppName
Set-ItemProperty -Path $UninstallKey -Name 'DisplayVersion' -Value '1.0.0'
Set-ItemProperty -Path $UninstallKey -Name 'InstallLocation' -Value $InstallDir
if (Test-Path $IconDest) {
  Set-ItemProperty -Path $UninstallKey -Name 'DisplayIcon' -Value "$IconDest,0"
}
if (Test-Path $UninstallScriptDest) {
  Set-ItemProperty -Path $UninstallKey -Name 'UninstallString' -Value "cmd.exe /c `"`"$UninstallScriptDest`"`""
}
Set-ItemProperty -Path $UninstallKey -Name 'NoModify' -Value 1 -Type DWord
Set-ItemProperty -Path $UninstallKey -Name 'NoRepair' -Value 1 -Type DWord

try {
  Start-Process -FilePath 'ie4uinit.exe' -ArgumentList '-show' -WindowStyle Hidden -ErrorAction SilentlyContinue | Out-Null
} catch {
  # ignore
}

Write-Host ''
Write-Host 'Mini Hot Pot Shop installed as a standalone Electron desktop app!' -ForegroundColor Green
Write-Host " - Desktop Shortcut: $AppName (no Chrome/Edge required)" -ForegroundColor White
Write-Host " - Windows Start Menu: $AppName" -ForegroundColor White
Write-Host " - Uninstaller (Installed Apps): $AppName" -ForegroundColor White
Write-Host ' - Existing POS data & Firebase cloud data preserved.' -ForegroundColor Gray
Write-Host ''
Write-Host 'Launching Mini Hot Pot Shop...' -ForegroundColor Cyan
Write-InstallLog 'Installation completed successfully.'
Start-Process (Join-Path $DesktopDir "$AppName.lnk")
} catch {
  $errMsg = $_.Exception.Message
  Write-InstallLog "ERROR: $errMsg"
  if ($_.ScriptStackTrace) {
    Write-InstallLog $_.ScriptStackTrace
  }
  Write-Host ''
  Write-Host '====================================================' -ForegroundColor DarkRed
  Write-Host '  [ERROR] Installation failed:' -ForegroundColor Red
  Write-Host "  $errMsg" -ForegroundColor Red
  Write-Host "  Log saved to: $LogFile" -ForegroundColor Gray
  Write-Host '====================================================' -ForegroundColor DarkRed
  exit 1
}
