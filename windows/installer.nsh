; Custom NSIS hooks for Mini Hot Pot Shop Windows Installer
; Preserves %APPDATA%\Mini Hot Pot Shop (POS data, settings, backend URL config) during upgrades & uninstall.

!macro customInit
  nsExec::ExecToLog 'taskkill /F /IM "Mini Hot Pot Shop.exe" /T'
!macroend

!macro customUnInit
  nsExec::ExecToLog 'taskkill /F /IM "Mini Hot Pot Shop.exe" /T'
!macroend

!macro customUnInstall
  Delete "$DESKTOP\Mini Hot Pot Shop.lnk"
  Delete "$SMPROGRAMS\Mini Hot Pot Shop.lnk"
  RMDir /r "$SMPROGRAMS\Mini Hot Pot Shop"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\MiniHotPotShop"
  nsExec::ExecToLog 'ie4uinit.exe -show'
!macroend
