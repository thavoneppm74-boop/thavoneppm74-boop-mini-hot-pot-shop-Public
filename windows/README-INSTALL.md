# Mini Hot Pot Shop — ຄູ່ມືຕິດຕັ້ງ Windows Desktop (Electron) ແບບບໍ່ຕ້ອງໃຊ້ Browser

## ຈຸດເດັ່ນຫຼັງປັບປຸງ
- ເປີດເປັນໂປຣແກຣມ **Windows Desktop (Electron)** ແຍກຕ່າງຫາກ **ບໍ່ຕ້ອງເປີດ Chrome ຫຼື Edge**
- ຮອງຮັບສິດໄມໂຄຣໂຟນໃນ Electron ແບບກຳນົດ Origin ສະເພາະແອັບ + ປຸ່ມເປີດ **Windows Microphone Privacy Settings** ໂດຍກົງ
- ຮອງຮັບ **Gemini Live API (`gemini-4-live`)** ສຽງສົດ 2 ທາງຜ່ານ `WSS` + Auto-Reconnect ເມື່ອອິນເຕີເນັດຫຼຸດ ແລະ ກັບມາເຊື່ອມຕໍ່ອັດຕະໂນມັດ
- ມີ **ໂໝດສຳຮອງ (Hybrid Fallback)**: Web Speech API + ຕົວແປຄຳສັ່ງພາຍໃນເຄື່ອງ + TTS (ສະແດງສະຖານະແຍກຊັດເຈນ)
- **ບໍ່ຝັງ `GEMINI_API_KEY` ຫຼື `.env`** ໄວ້ໃນຕົວຕິດຕັ້ງ `.exe` ຫຼື ໂຄດ Electron

## 1. ຂັ້ນຕອນຕິດຕັ້ງຜ່ານ `windows\Install-Mini-Hot-Pot-Shop.bat`
1. ແຕກໄຟລ໌ ZIP ໂປຣເຈັກໄວ້ເທິງ Windows 10/11 (ເຊັ່ນ `C:\MiniHotPotShop`).
2. ເປີດໂຟນເດີ `windows` ແລ້ວດັບເບີ້ນຄລິກ **`Install-Mini-Hot-Pot-Shop.bat`**.
3. **ປ້ອນລະຫັດຜູ້ສ້າງ (Creator Install Passcode)**:
   - ລະບົບອະນຸຍາດໃຫ້ປ້ອນຜິດໄດ້ສູງສຸດ **3 ຄັ້ງ** (ຖ້າຜິດຄົບ 3 ຄັ້ງ ຈະຍົກເລີກການຕິດຕັ້ງທັນທີ).
   - ລະບົບເກັບສະເພາະ **SHA-256 Hash** ເທົ່ານັ້ນ (ບໍ່ເກັບລະຫັດແບບຂໍ້ຄວາມເປົ່າ).
   - ລະຫັດເລີ່ມຕົ້ນແມ່ນລະຫັດທີ່ຜູ້ສ້າງກຳນົດໄວ້ຕາມຄຳຂໍ (ກະລຸນາປ່ຽນຫຼັງຕິດຕັ້ງ).
4. ຕົວຕິດຕັ້ງຈະກວດອິນເຕີເນັດ, ກວດສະຖານະ Backend URL (`/api/voice/health`), ຕິດຕັ້ງ Node.js/Electron runtime, Build ແອັບ (ໂດຍບໍ່ລວມ `.env` ຫຼື keys) ແລະ ສ້າງ:
   - Shortcut **`Mini Hot Pot Shop`** ເທິງ **Desktop**
   - Shortcut **`Mini Hot Pot Shop`** ໃນ **Start Menu**
   - ລາຍການ Uninstall ໃນ **Windows Settings > Apps > Installed apps**
   - ຮັກສາຂໍ້ມູນ POS ແລະ Firebase ເດີມໄວ້ທັງໝົດເມື່ອອັບເກຣດ.

## 2. ການເຊື່ອມຕໍ່ Central Backend (ສຳລັບ Gemini Live ສົດ)
- ຕັ້ງຄ່າ Central Backend HTTPS ຕາມຄູ່ມື **`BACKEND-DEPLOY.md`** (ເກັບ `GEMINI_API_KEY` ໃນ Google Secret Manager ແລະ ເປີດ `REQUIRE_FIREBASE_AUTH=true`).
- ໃນເຄື່ອງ Windows ສາມາດຕັ້ງຕົວແປ `MINI_HOT_POT_BACKEND_URL=https://<your-backend-domain>` ຫຼື ປ້ອນ URL ໃນໜ້າຕັ້ງຄ່າຂອງແອັບ Electron ເມື່ອຕ້ອງການເຊື່ອມຕໍ່ Server ກາງ.
- ໝາຍເຫດ: ຖ້າໃຊ້ Local Mode ໂດຍຍັງບໍ່ໄດ້ຕັ້ງ `GEMINI_API_KEY` ເທິງ Backend, ແອັບຈະແຈ້ງຢ່າງຊັດເຈນ ແລະ ໃຊ້ໂໝດຄຳສັ່ງພື້ນຖານສຳຮອງໄດ້.

## 3. ການກວດສິດໄມໂຄຣໂຟນເທິງ Windows
1. ເປີດ **Windows Settings > Privacy & security > Microphone**
2. ເປີດ **Microphone access** ແລະ **Let desktop apps access your microphone**.
3. ໃນແອັບ Mini Hot Pot Shop > ກົດ **ເປີດປັອບອັບ** > ກົດ **ກວດໄມ / ເປີດສິດ** (ຫຼື ກົດປຸ່ມ **ຕັ້ງຄ່າໄມ Windows** ຖ້າຖືກປິດໄວ້).

## 4. ການປ່ຽນລະຫັດ Creator Install Passcode
- ດັບເບີ້ນຄລິກ **`windows\Change-Creator-Passcode.bat`** ເພື່ອຕັ້ງລະຫັດໃໝ່ (ລະບົບຈະແປງເປັນ SHA-256 Hash ໂດຍບໍ່ແຕະຕ້ອງ source code).
- ຫຼື ຕັ້ງຕົວແປ `INSTALLER_PASSCODE_HASH` ໃນເຄື່ອງ Windows ກ່ອນຕິດຕັ້ງ.
- ລະຫັດ **Build-time** (`INSTALLER_CREATOR_PASSCODE` ສຳລັບ `windows\Build-Windows-Installer.bat`) ແຍກອອກຈາກລະຫັດ **Install-time** ຢ່າງຊັດເຈນ.

## 5. ການສ້າງໄຟລ໌ `.exe` (NSIS Installer) ເທິງ Windows
1. ຕັ້ງ `INSTALLER_CREATOR_PASSCODE` (ຫຼື `INSTALLER_CREATOR_PASSCODE_HASH`) ໃນ Windows CMD/PowerShell.
2. ລັນ **`windows\Build-Windows-Installer.bat`**.
3. ໄຟລ໌ຕິດຕັ້ງຈະອອກມາຢູ່ **`release\Mini Hot Pot Shop Setup 1.0.0.exe`**.

## 6. ການຖອນການຕິດຕັ້ງ (Uninstall)
- ໄປທີ່ **Windows Settings > Apps > Installed apps > Mini Hot Pot Shop > Uninstall** ຫຼື ລັນ `windows\Uninstall-Mini-Hot-Pot-Shop.bat`.
- ຂໍ້ມູນການຂາຍ ແລະ Firebase ຈະຍັງຖືກຮັກສາໄວ້ຄືເກົ່າ.
