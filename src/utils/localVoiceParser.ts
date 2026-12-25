import type { UiCommandDirective } from '../types/pos';

export interface LocalFallbackResult {
  matched: boolean;
  replyLao: string;
  uiDirectives: UiCommandDirective[];
  standbyRequested?: boolean;
}

/**
 * Matches Lao / Thai / English phrases asking to switch on / enter Gemini Live (Real-Time) voice mode.
 * Handles common Lao spelling variations such as "ເປິດໄລ້ສົດ", "ເປີດໄລ້ສົດ", "ເປີດໄລຟ໌ສົດ", "ສະຫຼັບ live ສົດ".
 */
export function isOpenLiveVoiceCommand(rawText: string): boolean {
  const t = rawText.trim().toLowerCase();
  if (!t) return false;
  if (/^(?:ປິດ|ຢຸດ|ບໍ່|ບໍ|ເຊົາ)/.test(t)) return false;
  return /(?:ເປີດ|ເປິດ|ສະຫຼັບ|ສະຫລັບ|ປ່ຽນເປັນ|ໃຊ້|ເຂົ້າ|ເລີ່ມ|ເປີດໃຊ້|ເປິດໃຊ້)\s*(?:ໂໝດ|ໂຫມດ)?\s*(?:ໄລ້\s*ສົດ|ໄລ\s*ສົດ|ໄລຟ໌?\s*ສົດ|ລາຍ\s*ສົດ|live\s*ສົດ|live\s*voice|live\s*mode|live|(?:ສັ່ງ\s*)?ສຽງ\s*ສົດ|real[\s-]*time)|^(?:ໄລ້\s*ສົດ|ໄລຟ໌?\s*ສົດ|live\s*ສົດ|ເປີດໄລ້|ເປິດໄລ້)(?:ເລີຍ|ແດ່|ເດີ|ເດີ້|ເຈົ້າ)?$/i.test(
    t
  );
}

/**
 * Zero-network local POS voice command parser used ONLY as a fallback
 * when Gemini Live API / central backend is unreachable or not configured.
 * Supports core navigation, scrolling, panel controls, live-mode switch, and standby.
 */
export function parseLocalFallbackCommand(rawText: string): LocalFallbackResult | null {
  const t = rawText.trim().toLowerCase();
  if (!t) return null;

  // Switch to Real-Time Live voice mode
  if (isOpenLiveVoiceCommand(t)) {
    return {
      matched: true,
      replyLao: 'ເປີດໂໝດ Live ສົດ (Real-Time) ໃຫ້ແລ້ວເຈົ້າ',
      uiDirectives: [{ voiceLiveMode: 'live' }],
    };
  }

  // Standby / rest
  if (/ພັກກ່ອນ|ພັກຜ່ອນ|ນອນກ່ອນ|ຢຸດຟັງກ່ອນ|standby/.test(t)) {
    return {
      matched: true,
      replyLao: 'ຂອບໃຈ ມີຫຍັງລະບອກໄດ້ຕະຫຼອດ ຫຼື ຮ້ອງຊື່ກໍໄດ້ເດີ',
      uiDirectives: [],
      standbyRequested: true,
    };
  }

  // Voice panel fullscreen / minimize / close / open
  if (/ເປີດໂໝດເຕັມຈໍ|ຂະຫຍາຍເຕັມຈໍ|ເຕັມຈໍ|fullscreen/.test(t)) {
    return {
      matched: true,
      replyLao: 'ເປີດໂໝດເຕັມຈໍໃຫ້ແລ້ວ (ໂໝດສຳຮອງພາຍໃນເຄື່ອງ)',
      uiDirectives: [{ voicePanelMode: 'fullscreen' }],
    };
  }
  if (/ພັກໜ້າຈໍລາຍງານ|ພັກໜ້າຈໍ|minimize|ຫຍໍ້ລົງ/.test(t)) {
    return {
      matched: true,
      replyLao: 'ພັກໜ້າຈໍລາຍງານລົງໃຫ້ແລ້ວ',
      uiDirectives: [{ voicePanelMode: 'minimize' }],
    };
  }

  // Scroll commands
  if (/ເລື່ອນຂຶ້ນສຸດ|ຂຶ້ນເທິງສຸດ|scroll\s*top/.test(t)) {
    return {
      matched: true,
      replyLao: 'ເລື່ອນຂຶ້ນເທິງສຸດແລ້ວ',
      uiDirectives: [{ scrollAction: { direction: 'top', target: 'auto', amount: 'large' } }],
    };
  }
  if (/ເລື່ອນລົງສຸດ|ລົງລຸ່ມສຸດ|scroll\s*bottom/.test(t)) {
    return {
      matched: true,
      replyLao: 'ເລື່ອນລົງລຸ່ມສຸດແລ້ວ',
      uiDirectives: [{ scrollAction: { direction: 'bottom', target: 'auto', amount: 'large' } }],
    };
  }
  if (/ເລື່ອນລົງ|scroll\s*down/.test(t)) {
    return {
      matched: true,
      replyLao: 'ເລື່ອນລົງແລ້ວ',
      uiDirectives: [{ scrollAction: { direction: 'down', target: 'auto', amount: 'normal' } }],
    };
  }
  if (/ເລື່ອນຂຶ້ນ|scroll\s*up/.test(t)) {
    return {
      matched: true,
      replyLao: 'ເລື່ອນຂຶ້ນແລ້ວ',
      uiDirectives: [{ scrollAction: { direction: 'up', target: 'auto', amount: 'normal' } }],
    };
  }

  // Page navigation
  if (/ເປີດໜ້າຮ້ານ|ເຂົ້າໜ້າຮ້ານ|ຂາຍໜ້າຮ້ານ|ໜ້າຂາຍ|pos/.test(t)) {
    return {
      matched: true,
      replyLao: 'ເປີດໜ້າຮ້ານໃຫ້ແລ້ວ (ໂໝດສຳຮອງ)',
      uiDirectives: [{ page: 'pos' }],
    };
  }
  if (/ປະຫວັດບິນ|ລາຍການບິນ|ບິນຕິດໜີ້|ໃບຮັບເງິນ|receipts/.test(t)) {
    const debts = /ໜີ້|debt/.test(t);
    return {
      matched: true,
      replyLao: debts ? 'ເປີດລາຍການຕິດໜີ້ໃຫ້ແລ້ວ (ໂໝດສຳຮອງ)' : 'ເປີດປະຫວັດບິນໃຫ້ແລ້ວ (ໂໝດສຳຮອງ)',
      uiDirectives: [{ page: 'receipts', receiptsSubTab: debts ? 'debts' : 'sales' }],
    };
  }
  if (/ຈໍລູກຄ້າ|customer\s*display/.test(t)) {
    return {
      matched: true,
      replyLao: 'ເປີດຈໍລູກຄ້າໃຫ້ແລ້ວ (ໂໝດສຳຮອງ)',
      uiDirectives: [{ page: 'customer' }],
    };
  }
  if (/ໜ້າຫຼັກ|ກັບໜ້າຫຼັກ|home/.test(t)) {
    return {
      matched: true,
      replyLao: 'ກັບໜ້າຫຼັກແລ້ວ',
      uiDirectives: [{ page: 'home' }],
    };
  }
  if (/ຕັ້ງຄ່າ|settings/.test(t)) {
    return {
      matched: true,
      replyLao: 'ເປີດໜ້າຕັ້ງຄ່າໃຫ້ແລ້ວ (ໂໝດສຳຮອງ)',
      uiDirectives: [{ page: 'settings' }],
    };
  }

  return null;
}
