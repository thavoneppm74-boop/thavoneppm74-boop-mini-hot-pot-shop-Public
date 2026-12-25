# Mini Hot Pot Shop — Windows Desktop App (Electron + Electron Builder)

ຄູ່ມືສະບັບສົມບູນສຳລັບການ **Build**, **Install**, **Run**, **Update**, ແລະ **Uninstall** ໂປຣແກຣມ **Mini Hot Pot Shop** ເທິງ **Windows 10 ແລະ Windows 11 (64-bit)**.

---

## ຂໍ້ມູນຫຼັກຂອງໂປຣແກຣມ
- **Application Name:** `Mini Hot Pot Shop`
- **Application ID:** `com.minihotpotshop.pos`
- **Version:** `1.0.0` (ແກ້ໃນ `desktop/package.json` ເພື່ອອອກ Version ໃໝ່)
- **Windows Icon:** `build/icon.ico` (6 ຂະໜາດ, 256×256 32-bit, ສຳເນົາຈາກ `public/app-icon.ico`)
- **Output Installer:** `release/Mini Hot Pot Shop Setup 1.0.0.exe`
- **Firebase Project:** `mini-hot-pot-shop` (Firestore DB: `ai-studio-e9812940-0092-4dcc-af05-c95303806c5f`) — **ໃຊ້ໂຄງການເດີມ, ບໍ່ສ້າງໂຄງການໃໝ່ ແລະ ບໍ່ລຶບຂໍ້ມູນເກົ່າ**

---

## ໝາຍເຫດສຳຄັນກ່ຽວກັບການສ້າງ `.exe` ໃນ AI Studio
- Environment ປັດຈຸບັນຂອງ AI Studio ເປັນ **Linux container (ບໍ່ມີ `wine` / `makensis`)** ຈຶ່ງບໍ່ສາມາດຄອມໄພລ໌ໄຟລ໌ Windows Installer `.exe` ໂດຍກົງຢູ່ໃນ AI Studio ໄດ້.
- **ທຸກໄຟລ໌ Source Code, Electron Main/Preload, Icon `.ico`, Build Scripts, NSIS Script, Passcode Gate ແລະ `electron-builder.yml` ສ້າງໄວ້ຄົບຖ້ວນແລ້ວ** — ເມື່ອ Export ໄປເປີດເທິງຄອມພິວເຕີ Windows 10/11 ສາມາດ Build `.exe` ໄດ້ທັນທີໂດຍບໍ່ຕ້ອງຂຽນໂຄດໃໝ່.

---

## ວິທີ Build Windows Installer `.exe` (ເທິງເຄື່ອງ Windows)
1. ຕິດຕັ້ງ **Node.js 20 ຫຼື 22 LTS (64-bit)** ເທິງຄອມພິວເຕີ Windows.
2. Export ໂຄງການນີ້ໄວ້ໃນໂຟນເດີ ເຊັ່ນ `C:\MiniHotPotShop`.
3. **ຕັ້ງຄ່າລະຫັດຜູ້ສ້າງ (Creator Passcode)** ໃນ Terminal ກ່ອນ Build (ຫ້າມຝັງລະຫັດລັບໄວ້ໃນໂຄດ):
   - **CMD:**
     ```bat
     set INSTALLER_CREATOR_PASSCODE=YOUR-CREATOR-CODE
     windows\Build-Windows-Installer.bat
     ```
   - **ຫຼື PowerShell:**
     ```powershell
     $env:INSTALLER_CREATOR_PASSCODE="YOUR-CREATOR-CODE"
     .\windows\Build-Windows-Installer.bat
     ```
   *(ຫຼື ໃຊ້ `INSTALLER_CREATOR_PASSCODE_HASH` ເປັນຄ່າ SHA-256 hex ແທນກໍໄດ້; ລະຫັດທີ່ຕັ້ງຈະຖືກຖາມກ່ອນເລີ່ມ Build ທຸກຄັ້ງ).*
4. ເມື່ອ Build ສຳເລັດ ຈະໄດ້ໄຟລ໌ຕິດຕັ້ງຢູ່ທີ່:
   ```text
   release\Mini Hot Pot Shop Setup 1.0.0.exe
   ```

---

## ວິທີ Install ແລະ Run
1. ດັບເບີ້ນຄລິກ **`release\Mini Hot Pot Shop Setup 1.0.0.exe`**.
2. ເລືອກໂຟນເດີຕິດຕັ້ງແລ້ວກົດ **Install**.
3. ຕົວຕິດຕັ້ງຈະສ້າງ:
   - **Desktop Shortcut:** `Mini Hot Pot Shop` (ພ້ອມໄອຄ້ອນ `.ico`)
   - **Start Menu Shortcut:** `Mini Hot Pot Shop`
   - **Taskbar & Window Icon:** `Mini Hot Pot Shop`
   - **Uninstaller:** ຢູ່ໃນ `Windows Settings > Apps > Installed apps` ແລະ `Control Panel`
4. ຮອງຮັບ **Resize, Minimize, Maximize, Close** ແລະ ຮັກສາ Responsive UI ເດີມຄົບຖ້ວນ.
5. **ການໃຊ້ຫຼາຍຈໍ (`Win+P` → Extend):** ເມື່ອກົດເປີດ **ຈໍບິນລູກຄ້າ**, **ຈໍເງິນໂອນ**, ຫຼື **ຈໍເມນູ** ພາຍໃນ Desktop App, Electron ຈະເປີດເປັນ **ໜ້າຕ່າງແຍກອິດສະຫຼະ** ແລະ ວາງໄປທີ່ຈໍທີ 2/3 ອັດຕະໂນມັດຖ້າມີຈໍຕໍ່ເພີ່ມ.

---

## ການເຊື່ອມຕໍ່ Firebase & AI Voice Assistant (ຄວາມປອດໄພ)
- **Firebase & Google Sign-In:** ໃຊ້ `firebase-applet-config.json` ຂອງໂຄງການເດີມ (`mini-hot-pot-shop`). Popup ຂອງ `accounts.google.com` ແລະ `*.firebaseapp.com` ຖືກອະນຸຍາດແບບປອດໄພ (`contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`).
- **Local Mode (ຄ່າເລີ່ມຕົ້ນ):** ແອັບຈະເປີດ Local Loopback Server (`http://localhost:3000`) ພາຍໃນຕົວເອງ ແລະ ເກັບຂໍ້ມູນຊົ່ວຄາວໄວ້ທີ່ `%APPDATA%\Mini Hot Pot Shop\data` (ບໍ່ລຶບຕອນ Uninstall).
- **AI Voice Assistant & `GEMINI_API_KEY`:**
  - **ຫ້າມຝັງ `GEMINI_API_KEY` ໄວ້ໃນຕົວຕິດຕັ້ງ `.exe` ຫຼື JavaScript Bundle ໂດຍເດັດຂາດ.**
  - `electron-builder.yml` ແລະ `scripts/prepare-desktop.mjs` **ຕັດໄຟລ໌ `.env`, `.env.*`, `data/`, `*.pem`, `*.key` ອອກທັງໝົດ**.
  - **ຂໍ້ຈຳກັດປັດຈຸບັນ:** ຍັງບໍ່ມີ URL Backend HTTPS ພາຍນອກແບບຖາວອນທີ່ຕັ້ງຄ່າໄວ້ (ບໍ່ໄດ້ສ້າງ URL ປອມ). ດັ່ງນັ້ນເພື່ອໃຊ້ AI Voice ໃນ Desktop App:
    1. **ແນະນຳ:** Deploy `server.ts` ໄປ Backend HTTPS ທີ່ທ່ານເປັນເຈົ້າຂອງ (ເກັບ `GEMINI_API_KEY` ໄວ້ໃນ Server env) ແລ້ວຕັ້ງຄ່າ `MINI_HOT_POT_BACKEND_URL` ຫຼື ໃສ່ URL ໃນໜ້າຕັ້ງຄ່າການເຊື່ອມຕໍ່ຂອງ Desktop App.
    2. **ຫຼື Local Testing ເທິງເຄື່ອງເຈົ້າຂອງ:** ຕັ້ງ `GEMINI_API_KEY` ໃນ OS Environment Variable ຂອງເຄື່ອງ Windows ນັ້ນກ່ອນເປີດແອັບ (ແອັບຈະບໍ່ຝັງ Key ໄວ້ໃນ `.exe`).
- **ໄມໂຄຣໂຟນ:** Desktop App ອະນຸຍາດສິດ `media` / `audioCapture` ສະເພາະກັບ Origin ຂອງແອັບເທົ່ານັ້ນ.

---

## ວິທີປ່ຽນໄອຄອນໃນອະນາຄົດ
- **ວິທີງ່າຍສຸດ (Drag & Drop):** ລາກໄຟລ໌ `.ico` ຫຼື `.png` ໃໝ່ມາວາງໃສ່ **`windows\Change-Icon.bat`** (ຫຼື ຣັນ `npm run desktop:set-icon -- path/to/logo.png`).
- ລະບົບຈະອັບເດດ **`build/icon.ico`**, **`public/app-icon.ico`**, ແລະ **`desktop/electron/icon.ico`** ພ້ອມກັນທັນທີ — ແລ້ວຣັນ `windows\Build-Windows-Installer.bat` ໃໝ່ເພື່ອປ່ຽນທັງ Window, Taskbar, Desktop Shortcut, Start Menu, Installer ແລະ Uninstaller.

---

## ວິທີ Update Version ແລະ Uninstall
- **Update:** ປັບ `"version"` ໃນ `desktop/package.json` (ເຊັ່ນ `1.0.1`) ແລ້ວ Build `.exe` ໃໝ່ ແລະ ຕິດຕັ້ງທັບໄດ້ເລີຍ (ຂໍ້ມູນເດີມບໍ່ສູນຫາຍ).
- **Uninstall:** ໄປທີ່ `Windows Settings > Apps > Installed apps > Mini Hot Pot Shop > Uninstall`.
  - ຕົວຕິດຕັ້ງກຳນົດ **`deleteAppDataOnUninstall: false`** ແລະ ມີ `build/installer.nsh` ປ້ອງກັນ:
    - ຖອນໂປຣແກຣມ ແລະ Shortcuts ອອກ.
    - **ບໍ່ລຶບຂໍ້ມູນໃນ Firebase / Firestore.**
    - **ບໍ່ລຶບຂໍ້ມູນຜູ້ໃຊ້ ແລະ ທຸລະກິດ.**
  - ເມື່ອຕິດຕັ້ງໃໝ່ ສາມາດ Login ດ້ວຍ Google ແລ້ວເຂົ້າເຖິງຂໍ້ມູນເກົ່າໄດ້ທັນທີ.

---

## ການສຳຮອງກ່ອນແກ້ໄຂ
- ໄຟລ໌ສຳຮອງໂຄງການກ່ອນເພີ່ມ Electron ຖືກເກັບໄວ້ທີ່: **`backups/pre-electron-backup.tar.gz`**.
