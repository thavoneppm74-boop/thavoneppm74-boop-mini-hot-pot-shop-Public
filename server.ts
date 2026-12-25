import 'dotenv/config';
import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import path from 'path';
import express, { type Request, type Response } from 'express';
import {
  GoogleGenAI,
  LiveServerMessage,
  Modality,
  Type,
  type FunctionDeclaration,
} from '@google/genai';
import { WebSocketServer, WebSocket } from 'ws';
import {
  AlignmentType,
  BorderStyle,
  Document as DocxDocument,
  HeadingLevel,
  Packer,
  Paragraph,
  ShadingType,
  Table as DocxTable,
  TableCell as DocxTableCell,
  TableRow as DocxTableRow,
  TextRun,
  WidthType,
} from 'docx';
import {
  DEFAULT_CATEGORIES,
  DEFAULT_MENU_ITEMS,
  DEFAULT_QR_PROFILES,
  DEFAULT_TABLES,
} from './src/data/defaultMenu.ts';
import type {
  BankCode,
  CategoryItem,
  CreditDebtRecord,
  CustomerDisplayState,
  IncomingTransfer,
  MenuCategory,
  MenuDisplayLang,
  MenuItem,
  OrderItem,
  PosStatePayload,
  ReplyLanguageCode,
  ReportDocumentType,
  ReportDraft,
  ReportPeriodType,
  ReportSummaryMetric,
  ReportTableRow,
  SalesReceipt,
  SavedReportDocument,
  ShopSettings,
  TableBill,
  TrialLicensePublicState,
  UiCommandDirective,
  VoiceCommandAction,
} from './src/types/pos.ts';
import {
  addDaysToKey,
  computeMonthlyBreakdownForRange,
  computePeriodComparisons,
  computeSalesStatsForRange,
  computeWeeklyBreakdownForMonth,
  getMonthRangeDates,
  getYearRangeDates,
  makeDateKey,
} from './src/utils/reporting.ts';
import {
  authenticateWsUpgrade,
  firebaseVoiceAuthMiddleware,
  getAuthMode,
  isAllowedOriginHeader,
  isFirebaseAuthRequired,
} from './server/firebaseAuth.ts';

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const DATA_DIR = path.resolve(process.env.POS_DATA_DIR || path.join(process.cwd(), 'data'));
const DB_FILE = path.join(DATA_DIR, 'pos-state.json');

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

const liveAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

interface InternalLicenseState {
  installed: boolean;
  requireInstallGate: boolean;
  isPermanent: boolean;
  deviceId: string;
  creatorPasscodeHash: string;
  totalDays: number;
  startDateIso: string;
  lastSeenTimestamp: number;
  simulatedDayOffset: number;
  clockTampered: boolean;
  warningMode: 'interval' | 'specific';
  intervalDays: number;
  maxWarnings: number;
  specificWarningDays: number[];
  dismissedWarningDays: number[];
}

interface InternalDatabase {
  categories: CategoryItem[];
  menu: MenuItem[];
  menuCustomized?: boolean;
  tables: TableBill[];
  debts: CreditDebtRecord[];
  transfers: IncomingTransfer[];
  receipts: SalesReceipt[];
  settings: ShopSettings;
  customerDisplay: CustomerDisplayState;
  license: InternalLicenseState;
  usedReferenceIds: string[];
  receiptCounter: number;
  debtCounter: number;
}

function hashPasscode(code: string): string {
  return crypto.createHash('sha256').update(`counter-pos:${code.trim()}`).digest('hex');
}

function createInitialDb(): InternalDatabase {
  const now = Date.now();
  return {
    categories: DEFAULT_CATEGORIES,
    menu: DEFAULT_MENU_ITEMS,
    tables: DEFAULT_TABLES,
    debts: [],
    transfers: [],
    receipts: [],
    settings: {
      shopName: 'Mini Hot Pot Shop',
      shopLogoDataUrl: '/src/assets/images/shop_logo_emblem_1797500080699.jpg',
      assistantName: 'ເຄົາເຕີ້',
      assistantVoice: 'Kore',
      assistantReplyLanguage: 'lo-LA',
      menuDisplayLanguage: 'lo',
      billDisplayLanguage: 'lo',
      defaultDiscountType: 'PERCENT',
      defaultDiscountValue: 0,
      requireWakeWord: false,
      voiceSpeakReply: true,
      voiceAssistantEnabled: false,
      autoQuotaSaver: false,
      webhookSecret: 'shop-pos-2026',
      qrProfiles: DEFAULT_QR_PROFILES,
    },
    customerDisplay: {
      activeTableId: 'T1',
      activeTableLabel: 'ໂຕະ 1',
      items: [],
      totalAmount: 0,
      selectedBank: 'BCEL',
      latestPayment: null,
      updatedAt: new Date(now).toISOString(),
    },
    license: {
      installed: false,
      requireInstallGate: true,
      isPermanent: false,
      deviceId: `DEV-${crypto.randomBytes(2).toString('hex').toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
      // SHA-256('counter-pos:' + default creator passcode); never stored in plaintext.
      creatorPasscodeHash: process.env.INSTALLER_CREATOR_PASSCODE
        ? hashPasscode(process.env.INSTALLER_CREATOR_PASSCODE)
        : '91e0631ec2db1b3455c6a0eb0a0a28ece49fd8c7a401eb25d0b27b2abe8aa799',
      totalDays: 30,
      startDateIso: new Date(now).toISOString(),
      lastSeenTimestamp: now,
      simulatedDayOffset: 0,
      clockTampered: false,
      warningMode: 'interval',
      intervalDays: 10,
      maxWarnings: 3,
      specificWarningDays: [20, 25],
      dismissedWarningDays: [],
    },
    usedReferenceIds: [],
    receiptCounter: 1001,
    debtCounter: 2001,
  };
}

function pickNaturalStockDishPhoto(dishName: string, category: MenuCategory): string {
  const q = `${dishName} ${category}`.toLowerCase();
  if (/ເຝີ|pho/.test(q)) return '/src/assets/images/dish_pho_lao_1797487243532.jpg';
  if (/ເຂົ້າປຽກ|piak/.test(q)) return '/src/assets/images/dish_khao_piak_1797487241175.jpg';
  if (/ໝີ່|ຕົ້ມ|ແກງ|noodle|soup|mee|noodles/.test(q)) {
    return '/src/assets/images/dish_mee_jin_1797487243569.jpg';
  }
  if (/ໝູກອບ|crispy|ເຂົ້າໝູ|ເຂົ້າຜັດ|ເຂົ້າ/.test(q)) {
    return '/src/assets/images/dish_crispy_pork_rice_1797500081589.jpg';
  }
  if (/ປີ້ງ|ຊີ້ນ|ໄກ່|ປາ|ຕຳ|ລາບ|grill|bbq/.test(q)) {
    return '/src/assets/images/dish_ping_jin_1797490560650.jpg';
  }
  if (/ປັ້ນ|ປັ່ນ|smoothie|shake/.test(q)) {
    if (/ຖົ່ວ|ຂຽວ|bean|matcha/.test(q)) {
      return '/src/assets/images/dish_bean_smoothie_1797490559355.jpg';
    }
    return '/src/assets/images/dish_fruit_smoothie_1797490560703.jpg';
  }
  if (/ນ້ຳດື່ມ|ນ້ຳກ້ອນ|water/.test(q)) {
    return '/src/assets/images/dish_drinking_water_1797500081826.jpg';
  }
  if (/ປ໋ອງ|ປ້ອງ|can|ຊ້າງ|ຮາຍນີ|ໄຮເນ|heineken|tiger|ເບຍ/.test(q)) {
    return '/src/assets/images/dish_beer_cans_1797490557778.jpg';
  }
  if (/ເຫຼົ້າ|ເຫລົ້າ|ນ້ຳ|ກາເຟ|ຊາ|alcohol|drink|drinks|tea|coffee/.test(q)) {
    return '/src/assets/images/dish_cold_drinks_1797487240384.jpg';
  }
  return '/src/assets/images/dish_rice_custom_plate_1797500082265.jpg';
}

function loadDb(): InternalDatabase {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (fs.existsSync(DB_FILE)) {
      const raw = fs.readFileSync(DB_FILE, 'utf-8').replace(/^\uFEFF/, '');
      const parsed = JSON.parse(raw) as Partial<InternalDatabase>;
      const base = createInitialDb();
      const hasSavedMenu = Array.isArray(parsed.menu);
      const loadedMenu = (hasSavedMenu ? (parsed.menu as MenuItem[]) : base.menu).map((m) => {
        if (!m.imageUrl || m.imageUrl.startsWith('data:image/svg+xml')) {
          return { ...m, imageUrl: pickNaturalStockDishPhoto(m.name, m.category) };
        }
        return m;
      });
      const loadedCategories =
        Array.isArray(parsed.categories) && parsed.categories.length > 0
          ? parsed.categories
          : base.categories;
      const rawLicense = { ...(parsed.license || {}) } as Record<string, unknown>;
      const hadLegacyPlain = 'creatorPasscodePlain' in rawLicense;
      delete rawLicense.creatorPasscodePlain;

      const loaded: InternalDatabase = {
        ...base,
        ...parsed,
        categories: loadedCategories,
        menu: loadedMenu,
        menuCustomized: Boolean(parsed.menuCustomized),
        debts: Array.isArray(parsed.debts) ? parsed.debts : [],
        debtCounter: typeof parsed.debtCounter === 'number' ? parsed.debtCounter : 2001,
        settings: {
          ...base.settings,
          ...(parsed.settings || {}),
          assistantReplyLanguage:
            parsed.settings?.assistantReplyLanguage || base.settings.assistantReplyLanguage || 'lo-LA',
          menuDisplayLanguage: parsed.settings?.menuDisplayLanguage || 'lo',
          billDisplayLanguage:
            parsed.settings?.billDisplayLanguage ||
            parsed.settings?.menuDisplayLanguage ||
            'lo',
          defaultDiscountType: 'PERCENT',
          defaultDiscountValue: Math.min(
            100,
            Math.max(0, Number(parsed.settings?.defaultDiscountValue || 0))
          ),
          voiceAssistantEnabled:
            typeof parsed.settings?.voiceAssistantEnabled === 'boolean'
              ? parsed.settings.voiceAssistantEnabled
              : false,
          autoQuotaSaver:
            typeof parsed.settings?.autoQuotaSaver === 'boolean'
              ? parsed.settings.autoQuotaSaver
              : false,
          shopLogoDataUrl: parsed.settings?.shopLogoDataUrl || base.settings.shopLogoDataUrl,
        },
        customerDisplay: { ...base.customerDisplay, ...(parsed.customerDisplay || {}) },
        license: {
          ...base.license,
          ...(rawLicense as Partial<InternalDatabase['license']>),
          isPermanent: Boolean(rawLicense.isPermanent),
        },
        usedReferenceIds: parsed.usedReferenceIds || [],
      };
      if (hadLegacyPlain) {
        saveDb(loaded);
      }
      return loaded;
    }
  } catch (err) {
    console.error('Failed to load DB, initializing fresh state:', err);
  }
  const fresh = createInitialDb();
  saveDb(fresh);
  return fresh;
}

function saveDb(data: InternalDatabase): boolean {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const tmpFile = `${DB_FILE}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(data, null, 2), 'utf-8');
    fs.renameSync(tmpFile, DB_FILE);
    return true;
  } catch (err) {
    console.error('Failed to persist DB:', err);
    return false;
  }
}

const db: InternalDatabase = loadDb();

const sseClients = new Set<Response>();

function computeTableTotal(items: OrderItem[]): number {
  return items.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0);
}

function computeDiscountFromSpec(
  subtotal: number,
  discountType?: 'AMOUNT' | 'PERCENT',
  discountValue?: number
): number {
  const safeSub = Math.max(0, Math.round(subtotal || 0));
  const rawVal = Math.max(0, Number(discountValue || 0));
  if (safeSub === 0 || rawVal <= 0) return 0;
  if (discountType === 'PERCENT') {
    return Math.round((safeSub * Math.min(100, rawVal)) / 100);
  }
  return Math.min(safeSub, Math.round(rawVal));
}

function computeBillSummary(table: TableBill) {
  const subtotal = computeTableTotal(table.items);
  const percentDiscountValue =
    table.discountType === 'PERCENT' && table.discountValue !== undefined && table.discountValue > 0
      ? Math.min(100, Math.max(0, Number(table.discountValue)))
      : 0;
  const percentDiscountAmount =
    percentDiscountValue > 0
      ? computeDiscountFromSpec(subtotal, 'PERCENT', percentDiscountValue)
      : 0;
  let kipDiscountAmount = 0;
  if (table.discountType === 'AMOUNT' && table.discountValue !== undefined && table.discountValue > 0) {
    kipDiscountAmount = Math.max(0, Math.round(table.discountValue));
  } else if (table.extraDiscountAmount !== undefined && table.extraDiscountAmount > 0) {
    kipDiscountAmount = Math.max(0, Math.round(table.extraDiscountAmount));
  } else if (
    percentDiscountValue === 0 &&
    (table.discountValue === undefined || table.discountValue <= 0) &&
    (table.discountAmount || 0) > 0
  ) {
    kipDiscountAmount = Math.max(0, Math.round(table.discountAmount || 0));
  }
  const discountAmount = Math.min(subtotal, percentDiscountAmount + kipDiscountAmount);
  const afterDiscount = Math.max(0, subtotal - discountAmount);
  const prepaidAmount = Math.max(0, Math.round(table.prepaidAmount || 0));
  const netDue = Math.max(0, afterDiscount - prepaidAmount);
  return {
    subtotal,
    percentDiscountValue,
    percentDiscountAmount,
    kipDiscountAmount,
    discountAmount,
    afterDiscount,
    prepaidAmount,
    netDue,
  };
}

function isTakeawayTableId(tableId: string): boolean {
  return tableId === 'TAKEAWAY' || /^TAKEAWAY-\d+$/i.test(tableId);
}

function getTakeawayQueueNumber(tableId: string): number {
  if (tableId === 'TAKEAWAY') return 1;
  const match = tableId.match(/^TAKEAWAY-(\d+)$/i);
  if (match) return Math.max(1, Number(match[1]));
  return 0;
}

function ensureTakeawayQueue(queueNum: number): TableBill {
  const safeNum = Math.max(1, Math.round(queueNum || 1));
  const targetId = safeNum === 1 ? 'TAKEAWAY' : `TAKEAWAY-${safeNum}`;
  const existing = db.tables.find((t) => t.tableId === targetId);
  if (existing) return existing;

  const newTable: TableBill = {
    tableId: targetId,
    label: safeNum === 1 ? 'ຊື້ກັບບ້ານ' : `ກັບບ້ານ ${safeNum}`,
    items: [],
    updatedAt: new Date().toISOString(),
  };
  db.tables.push(newTable);
  return newTable;
}

function createNextTakeawayQueue(): TableBill {
  const used = new Set(
    db.tables
      .filter((t) => isTakeawayTableId(t.tableId))
      .map((t) => getTakeawayQueueNumber(t.tableId))
  );
  // Queue 1 is always TAKEAWAY; find first unused slot >= 2 (or 1 if TAKEAWAY somehow missing)
  if (!used.has(1)) return ensureTakeawayQueue(1);
  let nextNum = 2;
  while (used.has(nextNum)) nextNum++;
  return ensureTakeawayQueue(nextNum);
}

function cleanupEmptyExtraTakeawayQueues() {
  const removedIds = new Set<string>();
  db.tables = db.tables.filter((t) => {
    if (isTakeawayTableId(t.tableId) && t.tableId !== 'TAKEAWAY' && t.items.length === 0) {
      removedIds.add(t.tableId);
      return false;
    }
    return true;
  });
  if (db.customerDisplay.activeTableId && removedIds.has(db.customerDisplay.activeTableId)) {
    const primaryTa = db.tables.find((t) => t.tableId === 'TAKEAWAY') || db.tables[0];
    if (primaryTa) {
      db.customerDisplay.activeTableId = primaryTa.tableId;
      db.customerDisplay.activeTableLabel = primaryTa.label;
      db.customerDisplay.items = [...primaryTa.items];
      const s = computeBillSummary(primaryTa);
      db.customerDisplay.subtotalAmount = s.subtotal;
      db.customerDisplay.discountAmount = s.discountAmount;
      db.customerDisplay.prepaidAmount = s.prepaidAmount;
      db.customerDisplay.prepaidNotes = primaryTa.prepaidNotes || [];
      db.customerDisplay.totalAmount = s.netDue;
      db.customerDisplay.updatedAt = new Date().toISOString();
    }
  }
}

function resetTableBilling(table: TableBill) {
  table.items = [];
  table.discountType = undefined;
  table.discountValue = undefined;
  table.discountAmount = undefined;
  table.extraDiscountAmount = undefined;
  table.prepaidAmount = undefined;
  table.prepaidNotes = undefined;
  table.updatedAt = new Date().toISOString();
}

function computeLicenseState(): TrialLicensePublicState {
  const now = Date.now();
  const lic = db.license;
  const isPermanent = Boolean(lic.isPermanent);

  // Anti-rollback check: if system clock moved backward by > 5 minutes (skip when approved permanent)
  if (!isPermanent && now + 5 * 60 * 1000 < lic.lastSeenTimestamp) {
    lic.clockTampered = true;
    saveDb(db);
  } else if (now > lic.lastSeenTimestamp) {
    lic.lastSeenTimestamp = now;
  }

  const startMs = new Date(lic.startDateIso).getTime();
  const realElapsedDays = Math.max(0, Math.floor((now - startMs) / (1000 * 60 * 60 * 24)));
  const elapsedDays = realElapsedDays + Math.max(0, lic.simulatedDayOffset || 0);
  const remainingDays = isPermanent ? 99999 : Math.max(0, lic.totalDays - elapsedDays);
  const isExpired =
    !isPermanent && (lic.clockTampered || (lic.totalDays > 0 && elapsedDays >= lic.totalDays));

  let activeWarningDay: number | null = null;
  let activeWarningMessage: string | null = null;

  if (!isPermanent && !isExpired && elapsedDays > 0) {
    const warningPoints: number[] = [];
    if (lic.warningMode === 'interval' && lic.intervalDays > 0) {
      for (let i = 1; i <= lic.maxWarnings; i++) {
        const day = i * lic.intervalDays;
        if (day < lic.totalDays) {
          warningPoints.push(day);
        }
      }
    } else if (lic.warningMode === 'specific') {
      for (const day of lic.specificWarningDays) {
        if (day > 0 && day < lic.totalDays) {
          warningPoints.push(day);
        }
      }
    }

    const reachedDays = warningPoints
      .filter((d) => elapsedDays >= d && !lic.dismissedWarningDays.includes(d))
      .sort((a, b) => b - a);

    if (reachedDays.length > 0) {
      activeWarningDay = reachedDays[0];
      activeWarningMessage = `ແຈ້ງເຕືອນຮອບວັນທີ ${activeWarningDay}: ຍັງເຫຼືອເວລາໃຊ້ງານອີກ ${remainingDays} ວັນ (ຈາກທັງໝົດ ${lic.totalDays} ວັນ). ກະລຸນາຕິດຕໍ່ຕໍ່ອາຍຸກ່ອນໝົດກຳນົດ.`;
    }
  }

  return {
    installed: lic.installed,
    requireInstallGate: lic.requireInstallGate,
    isPermanent,
    deviceId: lic.deviceId,
    totalDays: lic.totalDays,
    startDateIso: lic.startDateIso,
    elapsedDays,
    remainingDays,
    isExpired,
    clockTampered: isPermanent ? false : lic.clockTampered,
    simulatedDayOffset: lic.simulatedDayOffset,
    warningMode: lic.warningMode,
    intervalDays: lic.intervalDays,
    maxWarnings: lic.maxWarnings,
    specificWarningDays: lic.specificWarningDays,
    activeWarningDay,
    activeWarningMessage,
  };
}

function getPublicState(): PosStatePayload {
  return {
    categories: db.categories,
    menu: db.menu,
    tables: db.tables,
    debts: db.debts.slice(0, 150),
    transfers: db.transfers.slice(0, 50),
    receipts: db.receipts.slice(0, 100),
    settings: db.settings,
    customerDisplay: db.customerDisplay,
    license: computeLicenseState(),
  };
}

function broadcastEvent(eventName: string, payload: unknown) {
  const chunk = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const client of sseClients) {
    try {
      client.write(chunk);
    } catch {
      sseClients.delete(client);
    }
  }
}

function syncCustomerDisplayFromTable(tableId: string) {
  const table = db.tables.find((t) => t.tableId === tableId);
  if (!table) return;
  const summary = computeBillSummary(table);
  db.customerDisplay = {
    ...db.customerDisplay,
    activeTableId: table.tableId,
    activeTableLabel: table.label,
    items: [...table.items],
    subtotalAmount: summary.subtotal,
    discountAmount: summary.discountAmount,
    prepaidAmount: summary.prepaidAmount,
    prepaidNotes: table.prepaidNotes ? [...table.prepaidNotes] : [],
    totalAmount: summary.netDue,
    updatedAt: new Date().toISOString(),
  };
}

function requireActiveLicense(res: Response): boolean {
  const lic = computeLicenseState();
  if (lic.requireInstallGate && !lic.installed) {
    res.status(403).json({
      code: 'INSTALL_REQUIRED',
      error: 'ລະບົບຍັງບໍ່ທັນໄດ້ຮັບອະນຸຍາດຕິດຕັ້ງ ກະລຸນາປ້ອນລະຫັດຜູ້ສ້າງ',
    });
    return false;
  }
  if (lic.isExpired) {
    res.status(403).json({
      code: 'LICENSE_LOCKED',
      error: 'ບໍ່ສາມາດໃຊ້ການໄດ້ ຈົ່ງຕໍ່ອາຍຸແອັບ',
    });
    return false;
  }
  return true;
}

function detectBankFromText(text: string, hint?: string): BankCode {
  const combined = `${hint || ''} ${text}`.toLowerCase();
  if (combined.includes('bcel') || combined.includes('onepay') || combined.includes('ການຄ້າ')) {
    return 'BCEL';
  }
  if (combined.includes('ldb') || combined.includes('ພັດທະນາ')) {
    return 'LDB';
  }
  if (combined.includes('jdb')) {
    return 'JDB';
  }
  return 'OTHER';
}

function parseAmountFromText(text: string): number {
  const normalized = text.replace(/\u00a0/g, ' ');
  const patterns = [
    /([\d.,]+)\s*(?:lak|kip|ກີບ|ກິບ)/i,
    /(?:received|ໄດ້ຮັບ|ຈຳນວນ|amount|ໂອນເຂົ້າ|ເງິນເຂົ້າ)[^\d]*([\d.,]+)/i,
    /([\d]{1,3}(?:[.,][\d]{3})+)/,
  ];
  for (const regex of patterns) {
    const match = normalized.match(regex);
    if (match?.[1]) {
      const digitsOnly = match[1].replace(/[.,\s]/g, '');
      const val = Number(digitsOnly);
      if (Number.isFinite(val) && val >= 1000) {
        return val;
      }
    }
  }
  return 0;
}

function applyDefaultDiscountIfUnset(table: TableBill) {
  const defaultPct = Math.min(100, Math.max(0, Number(db.settings.defaultDiscountValue || 0)));
  const subtotal = computeTableTotal(table.items);
  if (subtotal <= 0) return;
  if (table.discountType !== 'AMOUNT' && table.discountValue === undefined && defaultPct > 0) {
    table.discountType = 'PERCENT';
    table.discountValue = defaultPct;
  }
  const summary = computeBillSummary(table);
  table.discountAmount = summary.discountAmount > 0 ? summary.discountAmount : undefined;
}

function applyOrderItemAdd(
  table: TableBill,
  menuItem: MenuItem | null,
  customName: string,
  unitPrice: number,
  quantity: number,
  note?: string
) {
  const qty = Math.max(1, Math.round(quantity));
  const itemId = menuItem ? menuItem.id : `custom-${customName.trim().toLowerCase()}`;
  const itemName = menuItem ? menuItem.name : customName.trim();
  const price = menuItem ? menuItem.price : Math.max(0, unitPrice);
  const cleanNote = note?.trim() || undefined;

  const existing = table.items.find(
    (it) =>
      it.menuItemId === itemId &&
      it.unitPrice === price &&
      (it.note || undefined) === cleanNote
  );
  if (existing) {
    existing.quantity += qty;
  } else {
    table.items.push({
      id: `oi-${crypto.randomUUID().slice(0, 8)}`,
      menuItemId: itemId,
      name: itemName,
      unitPrice: price,
      quantity: qty,
      note: cleanNote,
      translations: menuItem?.translations ? { ...menuItem.translations } : undefined,
    });
  }
  applyDefaultDiscountIfUnset(table);
  table.updatedAt = new Date().toISOString();
}

function normalizeMenuMatchText(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[-_./,()]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/ຫມ/g, 'ໝ')
    .replace(/ຫນ/g, 'ໜ')
    .replace(/ຫລ/g, 'ຫຼ')
    .replace(/ເຝິ/g, 'ເຝີ')
    .replace(/ຈິນ/g, 'ຈີນ')
    .replace(/ປ້ອງ/g, 'ປ໋ອງ')
    .replace(/bear/g, 'beer')
    .replace(/lao/g, 'ລາວ');
}

function expandPhoneticTokens(raw: string): string[] {
  const base = normalizeMenuMatchText(raw);
  const synonymMap: Array<[RegExp, string]> = [
    [/\b(?:beer|bear|bia)\b/g, 'ເບຍ'],
    [/\bcan\b/g, 'ປ໋ອງ'],
    [/\bpho\b/g, 'ເຝີ'],
    [/\bsmall\b/g, 'ນ້ອຍ'],
    [/\blarge\b|\bbig\b/g, 'ໃຫຍ່'],
    [/\b(?:mee|mi)\b/g, 'ໝີ່'],
    [/\b(?:jin|chin|chinese)\b/g, 'ຈີນ'],
    [/\b(?:khao ?piak|piak)\b/g, 'ເຂົ້າປຽກ'],
    [/\bchicken\b/g, 'ໄກ່'],
    [/\bpork\b/g, 'ໝູ'],
    [/\bbeef\b/g, 'ງົວ'],
    [/\bwater\b/g, 'ນ້ຳດື່ມ'],
    [/\bpepsi\b/g, 'ແປັບຊີ'],
  ];
  let expanded = base;
  for (const [re, target] of synonymMap) {
    expanded = expanded.replace(re, target);
  }
  return Array.from(
    new Set(
      expanded
        .split(' ')
        .map((t) => t.trim())
        .filter((t) => t.length >= 2)
    )
  );
}

function findMenuItemFuzzy(queryName?: string, menuItemId?: string): MenuItem | null {
  if (menuItemId) {
    const rawId = menuItemId.trim().toLowerCase();
    const compactId = rawId.replace(/[-_\s]+/g, '');
    const byId = db.menu.find(
      (m) =>
        m.id.toLowerCase() === rawId ||
        m.id.toLowerCase().replace(/[-_\s]+/g, '') === compactId
    );
    if (byId) return byId;
  }

  const candidateStrings = [queryName, menuItemId]
    .map((v) => (v || '').trim())
    .filter(Boolean);
  if (candidateStrings.length === 0) return null;

  for (const raw of candidateStrings) {
    const q = normalizeMenuMatchText(raw);
    const qCompact = q.replace(/\s+/g, '');

    const exact = db.menu.find((m) => {
      const mName = normalizeMenuMatchText(m.name);
      if (mName === q || mName.replace(/\s+/g, '') === qCompact) return true;
      if (m.id.toLowerCase().replace(/[-_\s]+/g, '') === qCompact) return true;
      if (m.aliases.some((a) => normalizeMenuMatchText(a) === q)) return true;
      if (
        m.translations &&
        Object.values(m.translations).some((t) => t && normalizeMenuMatchText(t) === q)
      ) {
        return true;
      }
      return false;
    });
    if (exact) return exact;

    const partial = db.menu.find((m) => {
      const mName = normalizeMenuMatchText(m.name);
      if (mName.includes(q) || q.includes(mName)) return true;
      if (
        m.aliases.some((a) => {
          const al = normalizeMenuMatchText(a);
          return al.length >= 2 && (al.includes(q) || q.includes(al));
        })
      ) {
        return true;
      }
      if (
        m.translations &&
        Object.values(m.translations).some((t) => {
          if (!t) return false;
          const tr = normalizeMenuMatchText(t);
          return tr.length >= 2 && (tr.includes(q) || q.includes(tr));
        })
      ) {
        return true;
      }
      return false;
    });
    if (partial) return partial;
  }

  // Phonetic & token overlap fallback (handles romanized strings like "Bear lao", "mee-jin", "pho-small")
  const qTokens = expandPhoneticTokens(candidateStrings.join(' '));
  if (qTokens.length > 0) {
    let bestItem: MenuItem | null = null;
    let bestScore = 0;
    for (const m of db.menu) {
      const haystack = normalizeMenuMatchText(
        [
          m.id,
          m.name,
          ...m.aliases,
          ...(m.translations ? Object.values(m.translations).filter(Boolean) : []),
        ].join(' ')
      );
      let hits = 0;
      for (const tok of qTokens) {
        if (haystack.includes(tok)) hits += 1;
      }
      if (hits > bestScore) {
        bestScore = hits;
        bestItem = m;
      }
    }
    if (bestItem && bestScore >= 1) {
      // If query has 2+ tokens and matched at least 2 (or 1 exact dish-specific token), accept it
      if (bestScore >= 2 || qTokens.length === 1) {
        return bestItem;
      }
      // Single match on a 2-token query: verify the dish id/name shares at least one strong Lao token
      const mName = normalizeMenuMatchText(bestItem.name);
      if (qTokens.some((tok) => tok.length >= 3 && mName.includes(tok))) {
        return bestItem;
      }
    }
  }

  return null;
}

function completeTableCheckout(
  tableId: string,
  paymentMethod: 'CASH' | 'TRANSFER' | 'SPLIT',
  opts?: {
    bank?: BankCode;
    referenceId?: string;
    slipImageDataUrl?: string;
    transferId?: string;
    customerName?: string;
    customerPhone?: string;
    dueDate?: string;
    note?: string;
    cashAmount?: number;
    transferAmount?: number;
    debtAmount?: number;
  }
): { receipt: SalesReceipt; debt?: CreditDebtRecord } | null {
  const table = db.tables.find((t) => t.tableId === tableId);
  if (!table || table.items.length === 0) return null;

  const summary = computeBillSummary(table);
  const netDue = summary.netDue;
  const cleanCustomer = opts?.customerName?.trim() || undefined;
  const cleanNote = opts?.note?.trim() || undefined;
  const nowIso = new Date().toISOString();
  const receiptNumber = `INV-${db.receiptCounter++}`;

  let cashAmount: number | undefined;
  let transferAmount: number | undefined;
  let debtAmount: number | undefined;
  let linkedDebt: CreditDebtRecord | undefined;

  if (paymentMethod === 'SPLIT') {
    cashAmount = Math.max(0, Math.round(opts?.cashAmount || 0));
    transferAmount = Math.max(0, Math.round(opts?.transferAmount || 0));
    debtAmount = Math.max(0, Math.round(opts?.debtAmount || 0));
    const splitSum = cashAmount + transferAmount + debtAmount;
    if (splitSum !== netDue) {
      return null;
    }
    if (debtAmount > 0) {
      linkedDebt = {
        id: `dbt-${crypto.randomUUID().slice(0, 8)}`,
        debtNumber: `DBT-${db.debtCounter++}`,
        tableId: table.tableId,
        tableLabel: table.label,
        customerName: cleanCustomer || 'ລູກຄ້າແຍກຈ່າຍ (ຕິດໜີ້)',
        customerPhone: opts?.customerPhone?.trim() || undefined,
        dueDate: opts?.dueDate?.trim() || undefined,
        note: cleanNote
          ? `ສ່ວນຄ້າງຈາກແຍກຈ່າຍ ${receiptNumber} · ${cleanNote}`
          : `ສ່ວນຄ້າງຈາກແຍກຈ່າຍ ${receiptNumber}`,
        items: [
          {
            id: `oi-${crypto.randomUUID().slice(0, 8)}`,
            menuItemId: 'split-debt-balance',
            name: `ຍອດຄ້າງຈ່າຍຈາກບິນ ${receiptNumber} (${table.label})`,
            unitPrice: debtAmount,
            quantity: 1,
          },
        ],
        totalAmount: debtAmount,
        createdAt: nowIso,
        status: 'unpaid',
      };
      db.debts.unshift(linkedDebt);
    }
  }

  const receipt: SalesReceipt = {
    id: `rcp-${crypto.randomUUID().slice(0, 8)}`,
    receiptNumber,
    tableId: table.tableId,
    tableLabel: table.label,
    customerName: cleanCustomer,
    note: cleanNote,
    items: [...table.items],
    subtotalAmount: summary.subtotal,
    discountAmount: summary.discountAmount || undefined,
    prepaidAmount: summary.prepaidAmount || undefined,
    prepaidNotes: table.prepaidNotes && table.prepaidNotes.length > 0 ? [...table.prepaidNotes] : undefined,
    totalAmount: netDue,
    paymentMethod,
    cashAmount: paymentMethod === 'SPLIT' ? cashAmount : undefined,
    transferAmount: paymentMethod === 'SPLIT' ? transferAmount : undefined,
    debtAmount: paymentMethod === 'SPLIT' ? debtAmount : undefined,
    linkedDebtId: linkedDebt?.id,
    receiptKind: 'TABLE_BILL',
    bank:
      paymentMethod === 'TRANSFER' || (paymentMethod === 'SPLIT' && (transferAmount || 0) > 0)
        ? opts?.bank || 'BCEL'
        : undefined,
    referenceId: opts?.referenceId,
    slipImageDataUrl: opts?.slipImageDataUrl,
    paidAt: nowIso,
  };

  db.receipts.unshift(receipt);
  resetTableBilling(table);

  if (opts?.transferId) {
    const transfer = db.transfers.find((tr) => tr.id === opts.transferId);
    if (transfer) {
      transfer.status = 'matched';
      transfer.matchedTableId = tableId;
    }
  }

  if (db.customerDisplay.activeTableId === tableId) {
    db.customerDisplay.items = [];
    db.customerDisplay.subtotalAmount = 0;
    db.customerDisplay.discountAmount = 0;
    db.customerDisplay.prepaidAmount = 0;
    db.customerDisplay.prepaidNotes = [];
    db.customerDisplay.totalAmount = 0;
    db.customerDisplay.updatedAt = nowIso;
  }

  cleanupEmptyExtraTakeawayQueues();
  saveDb(db);
  return { receipt, debt: linkedDebt };
}

function recordTableDebt(
  tableId: string,
  info: { customerName?: string; customerPhone?: string; dueDate?: string; note?: string }
): CreditDebtRecord | null {
  const table = db.tables.find((t) => t.tableId === tableId);
  if (!table || table.items.length === 0) return null;

  const summary = computeBillSummary(table);
  const cleanDue = info.dueDate?.trim() || undefined;
  const noteParts = [
    info.note?.trim(),
    summary.discountAmount > 0 ? `ສ່ວນຫຼຸດ ${summary.discountAmount.toLocaleString()} ₭` : '',
    summary.prepaidAmount > 0 ? `ຈ່າຍຊ່ວຍແລ້ວ ${summary.prepaidAmount.toLocaleString()} ₭` : '',
  ].filter(Boolean);

  const debt: CreditDebtRecord = {
    id: `dbt-${crypto.randomUUID().slice(0, 8)}`,
    debtNumber: `DBT-${db.debtCounter++}`,
    tableId: table.tableId,
    tableLabel: table.label,
    customerName: info.customerName?.trim() || 'ລູກຄ້າຕິດໜີ້',
    customerPhone: info.customerPhone?.trim() || undefined,
    dueDate: cleanDue,
    note: noteParts.length > 0 ? noteParts.join(' · ') : undefined,
    items: [...table.items],
    totalAmount: summary.netDue,
    createdAt: new Date().toISOString(),
    status: 'unpaid',
  };

  db.debts.unshift(debt);
  resetTableBilling(table);

  if (db.customerDisplay.activeTableId === tableId) {
    db.customerDisplay.items = [];
    db.customerDisplay.subtotalAmount = 0;
    db.customerDisplay.discountAmount = 0;
    db.customerDisplay.prepaidAmount = 0;
    db.customerDisplay.prepaidNotes = [];
    db.customerDisplay.totalAmount = 0;
    db.customerDisplay.updatedAt = new Date().toISOString();
  }

  cleanupEmptyExtraTakeawayQueues();
  saveDb(db);
  return debt;
}

function settleDebtRecord(
  debtIdOrName: string,
  paymentMethod: 'CASH' | 'TRANSFER',
  opts?: { bank?: BankCode; referenceId?: string }
): { debt: CreditDebtRecord; receipt: SalesReceipt } | null {
  let debt = db.debts.find((d) => d.id === debtIdOrName && d.status === 'unpaid');
  if (!debt) {
    const q = debtIdOrName.trim().toLowerCase();
    debt = db.debts.find(
      (d) =>
        d.status === 'unpaid' &&
        (d.customerName.toLowerCase().includes(q) ||
          q.includes(d.customerName.toLowerCase()) ||
          d.debtNumber.toLowerCase() === q)
    );
  }
  if (!debt) return null;

  const nowIso = new Date().toISOString();
  const receipt: SalesReceipt = {
    id: `rcp-${crypto.randomUUID().slice(0, 8)}`,
    receiptNumber: `INV-${db.receiptCounter++}`,
    tableId: debt.tableId,
    tableLabel: `${debt.tableLabel} (ຈ່າຍໜີ້: ${debt.customerName})`,
    customerName: debt.customerName,
    items: [...debt.items],
    totalAmount: debt.totalAmount,
    paymentMethod,
    linkedDebtId: debt.id,
    receiptKind: 'DEBT_PAYMENT',
    note: `ຕິດໜີ້ວັນທີ ${debt.createdAt.slice(0, 10)}`,
    bank: paymentMethod === 'TRANSFER' ? opts?.bank || 'BCEL' : undefined,
    referenceId: opts?.referenceId,
    paidAt: nowIso,
  };

  debt.status = 'paid';
  debt.paidAt = nowIso;
  debt.paymentMethod = paymentMethod;
  debt.bank = paymentMethod === 'TRANSFER' ? opts?.bank || 'BCEL' : undefined;
  debt.referenceId = opts?.referenceId;
  debt.receiptNumber = receipt.receiptNumber;

  db.receipts.unshift(receipt);
  saveDb(db);
  return { debt, receipt };
}

const REPLY_LANGUAGE_LABELS: Record<ReplyLanguageCode, string> = {
  'lo-LA': 'Lao (ພາສາລາວ)',
  'th-TH': 'Thai (ภาษาไทย)',
  'en-US': 'English',
  'zh-CN': 'Mandarin Chinese (中文)',
  'vi-VN': 'Vietnamese (Tiếng Việt)',
  'ko-KR': 'Korean (한국어)',
  'ja-JP': 'Japanese (日本語)',
  'fr-FR': 'French (Français)',
};

const THAI_SCRIPT_RE = /[\u0E00-\u0E7F]/;
const THAI_TRANSLITERATED_IN_LAO_RE =
  /(?:ຄຣັບ|ນະຄະ|ນະຄຣັບ|ຂອບຄຸນ|ສະວັດດີ|ເທົ່າໄຮ|ອະໄຣ|ອະຣ່ອຍ|ກະຣຸນາ|ຮຽບຣ້ອຍ|ໂປຣດ|ໄດ້ເລີຍຄະ|ໄດ້ເລີຍຄຣັບ|ບໍ່ເປັນໄຣ)/;

const LAO_PURE_STYLE_RULE =
  'Authentic native Vientiane Lao speaker speaking 100% pure Lao language only with a warm, cheerful, natural cashier tone. Strictly native Lao pronunciation, Lao cadence, and Lao vocabulary (never Thai accent, never Thai pronunciation, never Thai particles or Thai words).';

function hasThaiLeakInLao(text: string): boolean {
  if (!text) return false;
  return THAI_SCRIPT_RE.test(text) || THAI_TRANSLITERATED_IN_LAO_RE.test(text);
}

function deterministicThaiToLaoCleanup(text: string): string {
  return text
    .replace(/ครับผม|ค่ะ|นะคะ|นะครับ|ครับ|จ้า|จ๊ะ|คะ/g, 'ເຈົ້າ')
    .replace(/เท่าไหร่|เท่าไร/g, 'ເທົ່າໃດ')
    .replace(/ขอบคุณ/g, 'ຂອບໃຈ')
    .replace(/สวัสดี/g, 'ສະບາຍດີ')
    .replace(/โต๊ะ/g, 'ໂຕະ')
    .replace(/เรียบร้อย/g, 'ຮຽບຮ້ອຍ')
    .replace(/กรุณา/g, 'ກະລຸນາ')
    .replace(/อร่อย/g, 'ແຊບ')
    .replace(/ได้เลย/g, 'ໄດ້ເລີຍ')
    .replace(/อะไร/g, 'ຫຍັງ')
    .replace(/ไหม/g, 'ບໍ່')
    .replace(/ຄຣັບ|ນະຄະ|ນະຄຣັບ/g, 'ເຈົ້າ')
    .replace(/ຂອບຄຸນ/g, 'ຂອບໃຈ')
    .replace(/ສະວັດດີ/g, 'ສະບາຍດີ')
    .replace(/ເທົ່າໄຮ/g, 'ເທົ່າໃດ')
    .replace(/ອະໄຣ/g, 'ຫຍັງ')
    .replace(/ອະຣ່ອຍ/g, 'ແຊບ')
    .replace(/ກະຣຸນາ/g, 'ກະລຸນາ')
    .replace(/ຮຽບຣ້ອຍ/g, 'ຮຽບຮ້ອຍ')
    .replace(/[\u0E00-\u0E7F]+/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

async function ensurePureLaoReply(text: string): Promise<string> {
  if (!text.trim()) return text;
  if (!hasThaiLeakInLao(text)) return text;
  if (!process.env.GEMINI_API_KEY) {
    return deterministicThaiToLaoCleanup(text);
  }
  try {
    const interaction = await ai.interactions.create({
      model: 'gemini-3.5-flash-lite',
      input:
        'Rewrite this restaurant cashier message into 100% pure, natural Vientiane Lao (ພາສາລາວແທ້). ' +
        'Remove ALL Thai script, Thai words, Thai spellings, and Thai polite particles. ' +
        'Use natural Lao words ONLY (e.g. ເຈົ້າ, ໂດຍ, ເທົ່າໃດ, ໂຕະ, ຮຽບຮ້ອຍແລ້ວເຈົ້າ, ຂອບໃຈເຈົ້າ, ກະລຸນາ, ແຊບ, ຫຍັງ, ບໍ່, ສະບາຍດີ). ' +
        'Keep all numbers, LAK amounts, and table numbers exact. Output ONLY the pure Lao text.\n\n' +
        `"${text}"`,
      generation_config: { thinking_level: 'minimal' },
      store: false,
    });
    const out = (interaction.output_text || '').trim().replace(/^["']|["']$/g, '');
    if (out) {
      return hasThaiLeakInLao(out) ? deterministicThaiToLaoCleanup(out) : out;
    }
  } catch {
    // Fall through to deterministic cleanup
  }
  return deterministicThaiToLaoCleanup(text);
}

async function translateReplyText(
  textLao: string,
  targetLang: ReplyLanguageCode = 'lo-LA'
): Promise<string> {
  if (!textLao.trim()) return textLao;
  if (targetLang === 'lo-LA') {
    return ensurePureLaoReply(textLao);
  }
  if (!process.env.GEMINI_API_KEY) {
    return textLao;
  }
  const langName = REPLY_LANGUAGE_LABELS[targetLang] || targetLang;
  try {
    const interaction = await ai.interactions.create({
      model: 'gemini-3.5-flash-lite',
      input: `Translate this short Lao restaurant cashier response naturally into ${langName}. Keep all numbers, amounts, and table numbers exact. Output ONLY the translated text.\n\n"${textLao}"`,
      generation_config: { thinking_level: 'minimal' },
      store: false,
    });
    const out = (interaction.output_text || '').trim().replace(/^["']|["']$/g, '');
    return out || textLao;
  } catch {
    return textLao;
  }
}

function getTtsSpeechStyle(replyLang: ReplyLanguageCode, fast = false): string {
  if (replyLang === 'lo-LA') {
    return fast
      ? `${LAO_PURE_STYLE_RULE} Speak briskly and clearly.`
      : LAO_PURE_STYLE_RULE;
  }
  const langLabel = REPLY_LANGUAGE_LABELS[replyLang] || replyLang;
  return fast
    ? `Warm, cheerful, fast natural shop cashier speaking conversationally in ${langLabel}`
    : `Warm, cheerful, natural shop cashier speaking conversationally in ${langLabel}`;
}

function numberToLaoWordsUnder1000(n: number): string {
  const digits = ['', 'ໜຶ່ງ', 'ສອງ', 'ສາມ', 'ສີ່', 'ຫ້າ', 'ຫົກ', 'ເຈັດ', 'ແປດ', 'ເກົ້າ'];
  let out = '';
  const hundreds = Math.floor(n / 100);
  const rem = n % 100;
  if (hundreds > 0) {
    out += `${digits[hundreds]}ຮ້ອຍ`;
  }
  if (rem === 0) return out;
  const tens = Math.floor(rem / 10);
  const ones = rem % 10;
  if (tens === 0) {
    out += ones === 1 && hundreds > 0 ? 'ເອັດ' : digits[ones];
  } else if (tens === 1) {
    out += 'ສິບ';
    if (ones === 1) out += 'ເອັດ';
    else if (ones > 1) out += digits[ones];
  } else if (tens === 2) {
    out += 'ຊາວ';
    if (ones === 1) out += 'ເອັດ';
    else if (ones > 1) out += digits[ones];
  } else {
    out += `${digits[tens]}ສິບ`;
    if (ones === 1) out += 'ເອັດ';
    else if (ones > 1) out += digits[ones];
  }
  return out;
}

/**
 * Deterministic Lao spoken number converter specifically tuned for Kip amounts.
 * Prevents TTS misreads like 20,000 -> "ສອງແສນ" or 40,000 -> "ສີ່ແສນ".
 * Examples:
 *  - 20000 -> ຊາວພັນ
 *  - 40000 -> ສີ່ສິບພັນ
 *  - 100000 -> ໜຶ່ງແສນ
 *  - 140000 -> ໜຶ່ງແສນສີ່ສິບພັນ
 */
function numberToLaoWords(rawNum: number): string {
  const num = Math.round(Math.abs(rawNum));
  if (!Number.isFinite(num) || num === 0) return 'ສູນ';
  let remaining = num;
  const parts: string[] = [];

  if (remaining >= 1_000_000) {
    const millions = Math.floor(remaining / 1_000_000);
    parts.push(`${numberToLaoWords(millions)}ລ້ານ`);
    remaining %= 1_000_000;
  }
  if (remaining >= 100_000) {
    const hundredThousands = Math.floor(remaining / 100_000);
    parts.push(`${numberToLaoWordsUnder1000(hundredThousands)}ແສນ`);
    remaining %= 100_000;
  }
  if (remaining >= 1_000) {
    const thousands = Math.floor(remaining / 1_000);
    parts.push(`${numberToLaoWordsUnder1000(thousands)}ພັນ`);
    remaining %= 1_000;
  }
  if (remaining > 0) {
    parts.push(numberToLaoWordsUnder1000(remaining));
  }
  return parts.join('');
}

function convertLakNumbersToLaoSpeech(text: string): string {
  if (!text) return text;
  let out = text;

  // 1) Formatted thousands like "20.000k", "20,000 ₭", "40.000 ກີບ", "1,250,000", "20,000"
  // Note: In Lao shop shorthand, "20.000k" means 20,000 Kip (do NOT multiply by 1000 again).
  out = out.replace(
    /(?<![:/\-\d])(\d{1,3}(?:[.,]\d{3})+)\s*(k|K|₭|ກີບ)?/g,
    (_m, numStr: string, unit?: string) => {
      const value = Number(numStr.replace(/[.,]/g, ''));
      if (!Number.isFinite(value) || value <= 0) return _m;
      const suffix = unit ? 'ກີບ' : '';
      return `${numberToLaoWords(value)}${suffix}`;
    }
  );

  // 2) Short k-notation like "20k", "40K", "150k" -> multiply by 1000 Kip
  out = out.replace(
    /(?<![:/\-\da-zA-Z])(\d{1,3})\s*[kK](?![a-zA-Z\d])/g,
    (_m, numStr: string) => {
      const value = Number(numStr) * 1000;
      if (!Number.isFinite(value) || value <= 0) return _m;
      return `${numberToLaoWords(value)}ກີບ`;
    }
  );

  // 3) Unformatted 4-7 digit numbers explicitly tagged as Kip/₭ (e.g. "20000 ກີບ", "40000₭")
  out = out.replace(
    /(?<![:/\-\d])([1-9]\d{3,6})\s*(₭|ກີບ)/g,
    (_m, numStr: string) => {
      const value = Number(numStr);
      if (!Number.isFinite(value) || value <= 0) return _m;
      return `${numberToLaoWords(value)}ກີບ`;
    }
  );

  // 4) Standalone unformatted 4-7 digit Kip amounts (skip years preceded by ປີ)
  out = out.replace(
    /(?<!ປີ\s*)(?<![:/\-\d])([1-9]\d{3,6})(?![:/\-\d])/g,
    (match, numStr: string, offset: number, source: string) => {
      const before = source.slice(Math.max(0, offset - 8), offset);
      if (/ປີ\s*$/.test(before)) return match;
      const value = Number(numStr);
      if (!Number.isFinite(value) || value <= 0) return match;
      if (value >= 1990 && value <= 2099 && /ປີ|\/|-/.test(before + source.slice(offset + match.length, offset + match.length + 2))) {
        return match;
      }
      return numberToLaoWords(value);
    }
  );

  // 5) Any remaining currency symbol
  out = out.replace(/₭/g, ' ກີບ');
  return out.replace(/\s{2,}/g, ' ').trim();
}

// === Persistent Voice Memory & Seamless Multi-Provider TTS Chain ===
// Order: 1) Persistent Local Audio Memory (0 quota) -> 2) Azure Neural Speech (500k free chars/mo)
//        -> 3) Gemini TTS (gemini-3.8-flash-lite-tts) -> 4) Browser speechSynthesis (0 quota)
const VOICE_MEMORY_DIR = path.join(DATA_DIR, 'voice-memory');
const VOICE_CLIPS_DIR = path.join(VOICE_MEMORY_DIR, 'clips');
const VOICE_AUDIO_INDEX_FILE = path.join(VOICE_MEMORY_DIR, 'audio-index.json');
const VOICE_CMD_MEMORY_FILE = path.join(VOICE_MEMORY_DIR, 'command-memory.json');
const VOICE_AUDIO_MAX_CLIPS = 300;
const VOICE_CMD_MAX_ENTRIES = 250;

interface VoiceAudioMemoryEntry {
  hash: string;
  key: string;
  text: string;
  lang: ReplyLanguageCode;
  voice: string;
  provider: 'azure' | 'gemini';
  mimeType: string;
  file: string;
  sizeBytes: number;
  hits: number;
  createdAt: string;
  lastUsedAt: string;
}

interface VoiceCommandMemoryEntry {
  id: string;
  key: string;
  trigger: string;
  replyLao: string;
  source: 'owner' | 'learned';
  hits: number;
  createdAt: string;
  lastUsedAt: string;
}

let ttsRateLimitedUntil = 0;
let azureTtsRateLimitedUntil = 0;
let voiceAudioIndex: Record<string, VoiceAudioMemoryEntry> = {};
let voiceCommandMemory: Record<string, VoiceCommandMemoryEntry> = {};

function ensureVoiceMemoryDirs(): void {
  try {
    if (!fs.existsSync(VOICE_CLIPS_DIR)) {
      fs.mkdirSync(VOICE_CLIPS_DIR, { recursive: true });
    }
  } catch (err) {
    console.warn('Could not create voice-memory directory:', err);
  }
}

function normalizePhraseKey(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[.!?。！？]+$/g, '')
    .trim();
}

function loadVoiceMemory(): void {
  ensureVoiceMemoryDirs();
  try {
    if (fs.existsSync(VOICE_AUDIO_INDEX_FILE)) {
      const raw = JSON.parse(fs.readFileSync(VOICE_AUDIO_INDEX_FILE, 'utf-8'));
      if (raw && typeof raw === 'object') {
        voiceAudioIndex = raw;
      }
    }
  } catch {
    voiceAudioIndex = {};
  }
  try {
    if (fs.existsSync(VOICE_CMD_MEMORY_FILE)) {
      const raw = JSON.parse(fs.readFileSync(VOICE_CMD_MEMORY_FILE, 'utf-8'));
      if (raw && typeof raw === 'object') {
        voiceCommandMemory = raw;
      }
    }
  } catch {
    voiceCommandMemory = {};
  }
}

function saveVoiceAudioIndex(): void {
  ensureVoiceMemoryDirs();
  try {
    fs.writeFileSync(VOICE_AUDIO_INDEX_FILE, JSON.stringify(voiceAudioIndex, null, 2), 'utf-8');
  } catch (err) {
    console.warn('Failed to save voice audio index:', err);
  }
}

function saveVoiceCommandMemory(): void {
  ensureVoiceMemoryDirs();
  try {
    fs.writeFileSync(VOICE_CMD_MEMORY_FILE, JSON.stringify(voiceCommandMemory, null, 2), 'utf-8');
  } catch (err) {
    console.warn('Failed to save voice command memory:', err);
  }
}

loadVoiceMemory();

function makeAudioMemoryKey(
  lang: ReplyLanguageCode,
  voiceName: string,
  cleanText: string
): string {
  return `${lang}|${voiceName}|${normalizePhraseKey(cleanText)}`;
}

function getAudioFromMemory(
  lang: ReplyLanguageCode,
  voiceName: string,
  cleanText: string
): { data: string; mimeType: string; provider: 'azure' | 'gemini' } | null {
  const key = makeAudioMemoryKey(lang, voiceName, cleanText);
  const entry = voiceAudioIndex[key];
  if (!entry) return null;
  const clipPath = path.join(VOICE_CLIPS_DIR, entry.file);
  if (!fs.existsSync(clipPath)) {
    delete voiceAudioIndex[key];
    saveVoiceAudioIndex();
    return null;
  }
  try {
    const buf = fs.readFileSync(clipPath);
    if (buf.length === 0) return null;
    entry.hits = (entry.hits || 0) + 1;
    entry.lastUsedAt = new Date().toISOString();
    saveVoiceAudioIndex();
    return {
      data: buf.toString('base64'),
      mimeType: entry.mimeType,
      provider: entry.provider,
    };
  } catch {
    return null;
  }
}

function saveAudioToMemory(
  lang: ReplyLanguageCode,
  voiceName: string,
  cleanText: string,
  audioBuf: Buffer,
  mimeType: string,
  provider: 'azure' | 'gemini'
): VoiceAudioMemoryEntry | null {
  if (!audioBuf || audioBuf.length === 0 || cleanText.length > 260) return null;
  ensureVoiceMemoryDirs();
  const key = makeAudioMemoryKey(lang, voiceName, cleanText);
  const hash = crypto.createHash('sha256').update(key).digest('hex').slice(0, 20);
  const file = `${hash}.bin`;
  const clipPath = path.join(VOICE_CLIPS_DIR, file);
  try {
    fs.writeFileSync(clipPath, audioBuf);
    const nowIso = new Date().toISOString();
    const existing = voiceAudioIndex[key];
    const entry: VoiceAudioMemoryEntry = {
      hash,
      key,
      text: cleanText.trim(),
      lang,
      voice: voiceName,
      provider,
      mimeType,
      file,
      sizeBytes: audioBuf.length,
      hits: existing?.hits || 0,
      createdAt: existing?.createdAt || nowIso,
      lastUsedAt: nowIso,
    };
    voiceAudioIndex[key] = entry;

    // LRU eviction beyond VOICE_AUDIO_MAX_CLIPS
    const entries = Object.values(voiceAudioIndex);
    if (entries.length > VOICE_AUDIO_MAX_CLIPS) {
      entries.sort((a, b) => a.lastUsedAt.localeCompare(b.lastUsedAt));
      const toRemove = entries.slice(0, entries.length - VOICE_AUDIO_MAX_CLIPS);
      for (const old of toRemove) {
        delete voiceAudioIndex[old.key];
        try {
          const oldPath = path.join(VOICE_CLIPS_DIR, old.file);
          if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
        } catch {
          // ignore
        }
      }
    }
    saveVoiceAudioIndex();
    return entry;
  } catch (err) {
    console.warn('Failed to write voice audio clip:', err);
    return null;
  }
}

function getCommandFromMemory(rawText: string): VoiceCommandMemoryEntry | null {
  const key = normalizePhraseKey(rawText);
  if (!key) return null;
  const entry = voiceCommandMemory[key];
  if (!entry) return null;
  entry.hits = (entry.hits || 0) + 1;
  entry.lastUsedAt = new Date().toISOString();
  saveVoiceCommandMemory();
  return entry;
}

function isSafeCacheableConversation(trigger: string, replyLao: string): boolean {
  const t = trigger.trim();
  const r = replyLao.trim();
  if (t.length < 2 || t.length > 80 || r.length < 2 || r.length > 220) return false;
  if (/ກ່ຽວກັບລະບົບ|ປັບປຸງລະບົບ|ຕໍ່ອາຍຸ|ລະຫັດຜູ້ສ້າງ|license|passcode/i.test(t)) return false;
  const dynamicPattern =
    /ມື້ນີ້|ເດືອນນີ້|ປີນີ້|ຍອດຂາຍ|ລວມທັງໝົດ|ກີບ|ໜີ້|ບິນ|ໂຕະ|inv-|dbt-|ເທົ່າໃດ|ຈັກບິນ|ຈັກຖ້ວຍ|ຈັກປ໋ອງ|ເງິນສົດ|ເງິນໂອນ|ສ່ວນຫຼຸດ|ລາຍງານ|ກຳໄລ|ຕິດໜີ້|ແຍກຈ່າຍ|bcel|ldb|jdb|\d{3,}/i;
  if (dynamicPattern.test(t) || dynamicPattern.test(r)) return false;
  return true;
}

function saveCommandToMemory(
  trigger: string,
  replyLao: string,
  source: 'owner' | 'learned'
): VoiceCommandMemoryEntry | null {
  const cleanTrigger = trigger.trim();
  const cleanReply = replyLao.trim();
  if (!cleanTrigger || !cleanReply) return null;
  if (source === 'learned' && !isSafeCacheableConversation(cleanTrigger, cleanReply)) return null;
  const key = normalizePhraseKey(cleanTrigger);
  if (!key) return null;
  const nowIso = new Date().toISOString();
  const existing = voiceCommandMemory[key];
  // Never overwrite an owner-taught phrase with auto-learned reply
  if (existing?.source === 'owner' && source === 'learned') return existing;
  const entry: VoiceCommandMemoryEntry = {
    id: existing?.id || crypto.createHash('sha256').update(key).digest('hex').slice(0, 12),
    key,
    trigger: cleanTrigger,
    replyLao: cleanReply,
    source,
    hits: existing?.hits || 0,
    createdAt: existing?.createdAt || nowIso,
    lastUsedAt: nowIso,
  };
  voiceCommandMemory[key] = entry;

  // Evict only oldest auto-learned entries if over limit
  const learned = Object.values(voiceCommandMemory).filter((e) => e.source === 'learned');
  const totalCount = Object.keys(voiceCommandMemory).length;
  if (totalCount > VOICE_CMD_MAX_ENTRIES && learned.length > 0) {
    learned.sort((a, b) => a.lastUsedAt.localeCompare(b.lastUsedAt));
    const excess = totalCount - VOICE_CMD_MAX_ENTRIES;
    for (const old of learned.slice(0, excess)) {
      delete voiceCommandMemory[old.key];
    }
  }
  saveVoiceCommandMemory();
  return entry;
}

function isAzureTtsConfigured(): boolean {
  return Boolean(process.env.AZURE_SPEECH_KEY?.trim() && process.env.AZURE_SPEECH_REGION?.trim());
}

function pickAzureNeuralVoice(
  replyLang: ReplyLanguageCode,
  voiceName: 'Kore' | 'Zephyr' | 'Puck' | 'Charon'
): string {
  const isMale = voiceName === 'Puck' || voiceName === 'Charon';
  const map: Record<ReplyLanguageCode, { female: string; male: string }> = {
    'lo-LA': { female: 'lo-LA-KeomanyNeural', male: 'lo-LA-ChanthavongNeural' },
    'th-TH': { female: 'th-TH-PremwadeeNeural', male: 'th-TH-NiwatNeural' },
    'en-US': { female: 'en-US-JennyNeural', male: 'en-US-GuyNeural' },
    'zh-CN': { female: 'zh-CN-XiaoxiaoNeural', male: 'zh-CN-YunxiNeural' },
    'vi-VN': { female: 'vi-VN-HoaiMyNeural', male: 'vi-VN-NamMinhNeural' },
    'ko-KR': { female: 'ko-KR-SunHiNeural', male: 'ko-KR-InJoonNeural' },
    'ja-JP': { female: 'ja-JP-NanamiNeural', male: 'ja-JP-KeitaNeural' },
    'fr-FR': { female: 'fr-FR-DeniseNeural', male: 'fr-FR-HenriNeural' },
  };
  const chosen = map[replyLang] || map['lo-LA'];
  return isMale ? chosen.male : chosen.female;
}

function escapeXmlForSsml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

async function synthesizeAzureSpeech(
  cleanText: string,
  voiceName: 'Kore' | 'Zephyr' | 'Puck' | 'Charon',
  replyLang: ReplyLanguageCode
): Promise<{ data: string; buffer: Buffer; mimeType: string } | null> {
  if (!isAzureTtsConfigured() || Date.now() < azureTtsRateLimitedUntil) return null;
  const key = process.env.AZURE_SPEECH_KEY!.trim();
  const region = process.env.AZURE_SPEECH_REGION!.trim();
  const neuralVoice = pickAzureNeuralVoice(replyLang, voiceName);
  const ssml = `<speak version="1.0" xml:lang="${replyLang}"><voice name="${neuralVoice}">${escapeXmlForSsml(
    cleanText
  )}</voice></speak>`;

  try {
    const resp = await fetch(`https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`, {
      method: 'POST',
      headers: {
        'Ocp-Apim-Subscription-Key': key,
        'Content-Type': 'application/ssml+xml',
        'X-Microsoft-OutputFormat': 'audio-16khz-64kbitrate-mono-mp3',
        'User-Agent': 'MiniHotPotShopPOS/1.0',
      },
      body: ssml,
      signal: AbortSignal.timeout(10000),
    });

    if (resp.status === 429 || resp.status === 401 || resp.status === 403) {
      const waitMs = resp.status === 429 ? 30 * 60 * 1000 : 2 * 60 * 60 * 1000;
      const wasActive = Date.now() < azureTtsRateLimitedUntil;
      azureTtsRateLimitedUntil = Math.max(azureTtsRateLimitedUntil, Date.now() + waitMs);
      if (!wasActive) {
        console.warn(
          `Azure TTS unavailable (${resp.status}) — switching to next voice provider until ${new Date(
            azureTtsRateLimitedUntil
          ).toISOString()}`
        );
      }
      return null;
    }

    if (!resp.ok) {
      console.warn(`Azure TTS HTTP ${resp.status} — falling through to next voice provider`);
      return null;
    }

    const arrayBuf = await resp.arrayBuffer();
    const buffer = Buffer.from(arrayBuf);
    if (buffer.length === 0) return null;
    return {
      data: buffer.toString('base64'),
      buffer,
      mimeType: 'audio/mpeg',
    };
  } catch (err) {
    console.warn(
      'Azure TTS fallback to next provider:',
      err instanceof Error ? err.message : err
    );
    return null;
  }
}

function parseRetryDelayMs(err: unknown): number {
  const msg = String(err instanceof Error ? err.message : err || '');
  const h = msg.match(/(\d+)\s*h/i);
  const m = msg.match(/(\d+)\s*m/i);
  const s = msg.match(/(\d+)\s*s/i);
  if (h || m || s) {
    const ms =
      (Number(h?.[1] || 0) * 3600 + Number(m?.[1] || 0) * 60 + Number(s?.[1] || 0)) * 1000;
    if (ms > 0) return Math.min(24 * 60 * 60 * 1000, Math.max(60 * 1000, ms));
  }
  return 30 * 60 * 1000;
}

function isRateLimitError(err: unknown): boolean {
  const anyErr = err as { status?: number; statusCode?: number; message?: string; name?: string } | null;
  const msg = String(anyErr?.message || err || '').toLowerCase();
  return (
    anyErr?.status === 429 ||
    anyErr?.statusCode === 429 ||
    anyErr?.name === 'RateLimitError' ||
    msg.includes('429') ||
    msg.includes('rate limit') ||
    msg.includes('quota')
  );
}

function markTtsRateLimited(err: unknown): void {
  const wasActive = Date.now() < ttsRateLimitedUntil;
  const delayMs = parseRetryDelayMs(err);
  ttsRateLimitedUntil = Math.max(ttsRateLimitedUntil, Date.now() + delayMs);
  if (!wasActive) {
    console.warn(
      `Gemini TTS quota reached — falling back to next voice provider until ${new Date(
        ttsRateLimitedUntil
      ).toISOString()}`
    );
  }
}

function mapReplyLangToGoogleTts(replyLang: ReplyLanguageCode): string {
  switch (replyLang) {
    case 'lo-LA':
      return 'lo';
    case 'th-TH':
      return 'th';
    case 'en-US':
      return 'en';
    case 'zh-CN':
      return 'zh-CN';
    case 'vi-VN':
      return 'vi';
    case 'ko-KR':
      return 'ko';
    case 'ja-JP':
      return 'ja';
    case 'fr-FR':
      return 'fr';
    default:
      return 'lo';
  }
}

function splitTextForGoogleTts(text: string, maxLen = 180): string[] {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (!cleaned) return [];
  if (cleaned.length <= maxLen) return [cleaned];

  const chunks: string[] = [];
  let remaining = cleaned;
  while (remaining.length > 0) {
    if (remaining.length <= maxLen) {
      chunks.push(remaining);
      break;
    }
    const windowStr = remaining.slice(0, maxLen);
    let cut = Math.max(
      windowStr.lastIndexOf(' '),
      windowStr.lastIndexOf('·'),
      windowStr.lastIndexOf(','),
      windowStr.lastIndexOf('.'),
      windowStr.lastIndexOf('?'),
      windowStr.lastIndexOf('!')
    );
    if (cut < Math.floor(maxLen * 0.45)) {
      cut = maxLen;
    }
    const part = remaining.slice(0, cut).trim();
    if (part) chunks.push(part);
    remaining = remaining.slice(cut).trim();
  }
  return chunks;
}

async function synthesizeGoogleTranslateTts(
  text: string,
  replyLang: ReplyLanguageCode = 'lo-LA'
): Promise<{ buffer: Buffer; data: string; mimeType: 'audio/mpeg' } | null> {
  const chunks = splitTextForGoogleTts(text, 180);
  if (chunks.length === 0) return null;
  const tl = mapReplyLangToGoogleTts(replyLang);
  // Google's free translate_tts endpoint does not provide Lao (lo) audio (returns HTTP 400).
  // Skip the doomed network call so Lao falls back immediately to browser speechSynthesis.
  if (tl === 'lo') return null;
  const buffers: Buffer[] = [];

  try {
    for (const chunk of chunks) {
      const url = `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${encodeURIComponent(tl)}&q=${encodeURIComponent(chunk)}`;
      const resp = await fetch(url, {
        method: 'GET',
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          Referer: 'https://translate.google.com/',
        },
        signal: AbortSignal.timeout(7000),
      });
      if (!resp.ok) return null;
      const contentType = (resp.headers.get('content-type') || '').toLowerCase();
      if (!contentType.includes('audio')) return null;
      const ab = await resp.arrayBuffer();
      const buf = Buffer.from(ab);
      if (buf.length < 100) return null;
      buffers.push(buf);
    }
    if (buffers.length === 0) return null;
    const merged = Buffer.concat(buffers);
    return {
      buffer: merged,
      data: merged.toString('base64'),
      mimeType: 'audio/mpeg',
    };
  } catch (err) {
    console.warn('Google Translate TTS fallback failed:', err instanceof Error ? err.message : err);
    return null;
  }
}

async function synthesizeLaoSpeech(
  text: string,
  voiceName: 'Kore' | 'Zephyr' | 'Puck' | 'Charon' = 'Kore',
  replyLang: ReplyLanguageCode = 'lo-LA'
): Promise<{
  data: string;
  mimeType: string;
  source: 'memory' | 'azure' | 'gemini' | 'google-translate';
} | null> {
  if (!text.trim()) return null;
  const cleanText =
    replyLang === 'lo-LA'
      ? convertLakNumbersToLaoSpeech(await ensurePureLaoReply(text))
      : text;
  if (!cleanText.trim()) return null;

  // 1) Persistent Local Audio Memory (0 quota, instant!)
  const remembered = getAudioFromMemory(replyLang, voiceName, cleanText);
  if (remembered) {
    return { data: remembered.data, mimeType: remembered.mimeType, source: 'memory' };
  }

  // 2) Microsoft Azure Neural Speech (500,000 free chars/mo when configured)
  const azureAudio = await synthesizeAzureSpeech(cleanText, voiceName, replyLang);
  if (azureAudio) {
    saveAudioToMemory(replyLang, voiceName, cleanText, azureAudio.buffer, azureAudio.mimeType, 'azure');
    return { data: azureAudio.data, mimeType: azureAudio.mimeType, source: 'azure' };
  }

  // 3) Google Gemini TTS (gemini-3.8-flash-lite-tts)
  if (process.env.GEMINI_API_KEY && Date.now() >= ttsRateLimitedUntil) {
    try {
      const interaction = await audioAi.interactions.create({
        model: 'gemini-3.8-flash-lite-tts',
        input: [
          {
            type: 'text',
            text: cleanText,
            annotations: [
              {
                type: 'speech_metadata',
                style: getTtsSpeechStyle(replyLang, false),
              },
            ],
          },
        ],
        response_format: { type: 'audio' },
        generation_config: {
          speech_config: [
            {
              language: replyLang || 'lo-LA',
              voice: voiceName,
            },
          ],
        },
        store: false,
      });
      if (interaction.output_audio?.data) {
        const mimeType = interaction.output_audio.mime_type || 'audio/wav';
        const buf = Buffer.from(interaction.output_audio.data, 'base64');
        saveAudioToMemory(replyLang, voiceName, cleanText, buf, mimeType, 'gemini');
        return {
          data: interaction.output_audio.data,
          mimeType,
          source: 'gemini',
        };
      }
    } catch (err) {
      if (isRateLimitError(err)) {
        markTtsRateLimited(err);
      } else {
        console.warn(
          'Gemini TTS fallback to Google Translate TTS:',
          err instanceof Error ? err.message : err
        );
      }
    }
  }

  // 4) Free Google Translate TTS fallback (0 AI quota; last resort before browser speechSynthesis)
  const gtts = await synthesizeGoogleTranslateTts(cleanText, replyLang);
  if (gtts) {
    return {
      data: gtts.data,
      mimeType: gtts.mimeType,
      source: 'google-translate',
    };
  }
  return null;
}

const STANDBY_REPLY_LAO =
  'ຂອບໃຈ ມີຫຍັງລະບອກໄດ້ຕະຫຼອດ ຫຼື ຮ້ອງຊື່ກໍໄດ້ເດີ';

const COMMON_DAILY_SHOP_PHRASES: string[] = [
  'ສະບາຍດີ ມີຫຍັງໃຫ້ບໍລິການບໍເຈົ້າ?',
  STANDBY_REPLY_LAO,
  'ຖ້າໜ້ອຍໜຶ່ງ ຖ້າເຫັນແລ້ວບອກເດີ້ ວ່າຈິໃຫ້ບັນທຶກບິນລະບໍເຈົ້າ',
  'ເຫັນລາຍການໂອນເງິນຄົບລະບໍເຈົ້າ? ແນ່ໃຈລະບໍ ໃຫ້ຂ້ອຍບັນທຶກບິນເລີຍເດີ້?',
  'ກວດເບິ່ງເງິນສົດຄົບລະບໍເຈົ້າ? ແນ່ໃຈລະບໍ ໃຫ້ຂ້ອຍບັນທຶກບິນເລີຍເດີ້?',
  'ປິດໜ້າຍອດຕ້ອງໂອນໃຫ້ແລ້ວເຈົ້າ.',
  'ຍິນດີເຈົ້າ ມີຫຍັງໃຫ້ຊ່ວຍອີກບອກໄດ້ເລີຍເດີ້',
  'ໄດ້ຍິນຊັດເຈນເຈົ້າ ພ້ອມຊ່ວຍບັນທຶກບິນແລ້ວເຈົ້າ',
];

// === Persistent Report Document Archive (ONLY saved when explicitly exported!) ===
const DOCUMENTS_DIR = path.join(DATA_DIR, 'documents');
const DOCUMENTS_FILES_DIR = path.join(DOCUMENTS_DIR, 'files');
const DOCUMENTS_INDEX_FILE = path.join(DOCUMENTS_DIR, 'index.json');

interface StoredDocumentRecord extends SavedReportDocument {
  storedFile: string;
  mimeType: string;
}

let savedDocumentsIndex: StoredDocumentRecord[] = [];

function ensureDocumentsDirs(): void {
  try {
    if (!fs.existsSync(DOCUMENTS_FILES_DIR)) {
      fs.mkdirSync(DOCUMENTS_FILES_DIR, { recursive: true });
    }
  } catch (err) {
    console.warn('Could not create documents archive directory:', err);
  }
}

function loadDocumentsIndex(): void {
  ensureDocumentsDirs();
  try {
    if (fs.existsSync(DOCUMENTS_INDEX_FILE)) {
      const raw = JSON.parse(fs.readFileSync(DOCUMENTS_INDEX_FILE, 'utf-8'));
      if (Array.isArray(raw)) {
        savedDocumentsIndex = raw;
      }
    }
  } catch {
    savedDocumentsIndex = [];
  }
}

function saveDocumentsIndex(): void {
  ensureDocumentsDirs();
  try {
    fs.writeFileSync(DOCUMENTS_INDEX_FILE, JSON.stringify(savedDocumentsIndex, null, 2), 'utf-8');
  } catch (err) {
    console.warn('Failed to save documents archive index:', err);
  }
}

loadDocumentsIndex();

function formatLaoDateShort(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

function formatLakPlain(amount: number): string {
  return `${Math.round(amount || 0).toLocaleString('en-US')} ₭`;
}

function sanitizeFileSlug(raw: string): string {
  const safe = raw
    .trim()
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/\s+/g, '_')
    .slice(0, 60);
  return safe || 'report';
}

function buildReportDraftData(opts: {
  reportType?: ReportDocumentType;
  period?: ReportPeriodType;
  overdueDays?: number;
  title?: string;
  customerFilter?: string;
  note?: string;
  sourceText?: string;
}): ReportDraft {
  const reportType: ReportDocumentType = opts.reportType || 'sales';
  const period: ReportPeriodType = opts.period || 'today';
  const now = new Date();
  const nowIso = now.toISOString();
  const shopName = db.settings.shopName || 'Mini Hot Pot Shop';

  const periodLabels: Record<ReportPeriodType, string> = {
    today: 'ລາຍວັນ (ມື້ນີ້)',
    month: 'ລາຍເດືອນ (ເດືອນນີ້)',
    year: 'ລາຍປີ (ປີນີ້)',
    all: 'ທັງໝົດ',
  };

  if (reportType === 'debts' || reportType === 'overdue_notice') {
    const minDays =
      typeof opts.overdueDays === 'number' && opts.overdueDays >= 0
        ? Math.floor(opts.overdueDays)
        : 0;
    const customerQuery = (opts.customerFilter || '').trim().toLowerCase();

    const unpaid = (db.debts || [])
      .filter((d) => d.status === 'unpaid')
      .map((d) => {
        const createdMs = new Date(d.createdAt).getTime();
        const daysAgo = Number.isNaN(createdMs)
          ? 0
          : Math.max(0, Math.floor((Date.now() - createdMs) / 86400000));
        return { ...d, daysAgo };
      })
      .filter((d) => d.daysAgo >= minDays)
      .filter((d) => {
        if (!customerQuery) return true;
        return (
          d.customerName.toLowerCase().includes(customerQuery) ||
          (d.debtNumber || '').toLowerCase().includes(customerQuery) ||
          (d.customerPhone || '').toLowerCase().includes(customerQuery)
        );
      })
      .sort((a, b) => b.daysAgo - a.daysAgo);

    const totalUnpaid = unpaid.reduce((s, d) => s + (d.totalAmount || 0), 0);
    const maxDays = unpaid.reduce((m, d) => Math.max(m, d.daysAgo), 0);
    const qrList = (db.settings.qrProfiles || [])
      .filter((q) => q.accountNumber?.trim())
      .map((q) => `${q.bank}: ${q.accountNumber} (${q.accountName || shopName})`)
      .join(' | ');

    const isNotice = reportType === 'overdue_notice';
    const defaultTitle = isNotice
      ? minDays > 0
        ? `ໜັງສືແຈ້ງເຕືອນບິນຕິດໜີ້ (ເກີນ ${minDays} ວັນ)`
        : 'ໜັງສືແຈ້ງເຕືອນບິນທີ່ຍັງບໍ່ທັນມາຊຳລະ'
      : 'ບົດລາຍງານບິນຕິດໜີ້ທີ່ຍັງບໍ່ທັນຈ່າຍ';

    const defaultNote = isNotice
      ? `ຮຽນທ່ານລູກຄ້າທີ່ນັບຖື, ຮ້ານ ${shopName} ຂໍແຈ້ງເຕືອນລາຍການບິນທີ່ຍັງຄ້າງຊຳລະຕາມລາຍການດ້ານເທິງ. ກະລຸນາດຳເນີນການຊຳລະຜ່ານເງິນສົດ ຫຼື ໂອນບັນຊີ${
          qrList ? ` (${qrList})` : ''
        }. ຖ້າທ່ານຊຳລະແລ້ວຂໍອະໄພມາ ນະ ໂອກາດນີ້ດ້ວຍເຈົ້າ.`
      : `ລວມບິນຕິດໜີ້ທີ່ຍັງບໍ່ທັນຊຳລະທັງໝົດ ${unpaid.length} ລາຍການ ເປັນເງິນ ${formatLakPlain(
          totalUnpaid
        )}.`;

    return {
      id: `draft-${crypto.randomUUID().slice(0, 8)}`,
      reportType,
      period,
      title: opts.title?.trim() || defaultTitle,
      subtitle: `${shopName} · ວັນທີ ${formatLaoDateShort(nowIso)}${
        opts.customerFilter ? ` · ລູກຄ້າ: ${opts.customerFilter}` : ''
      }`,
      overdueDays: minDays || undefined,
      customerFilter: opts.customerFilter?.trim() || undefined,
      note: opts.note?.trim() || defaultNote,
      summaryMetrics: [
        { label: 'ຈຳນວນບິນຄ້າງຈ່າຍ', value: `${unpaid.length} ບິນ` },
        { label: 'ຍອດຄ້າງຊຳລະລວມ', value: formatLakPlain(totalUnpaid) },
        { label: 'ຄ້າງດົນສຸດ', value: `${maxDays} ວັນ` },
        { label: 'ເກນກຳນົດວັນ', value: minDays > 0 ? `${minDays}+ ວັນ` : 'ທັງໝົດ' },
      ],
      headers: ['ເລກບິນ / ວັນທີ', 'ລູກຄ້າ / ເບີໂທ', 'ຄ້າງຈັກວັນ', 'ຍອດເງິນຄ້າງ'],
      rows: unpaid.map((d) => ({
        col1: `${d.debtNumber} (${formatLaoDateShort(d.createdAt)})${
          d.dueDate ? ` · ນັດຈ່າຍ: ${d.dueDate}` : ''
        }`,
        col2: `${d.customerName}${d.customerPhone ? ` · ${d.customerPhone}` : ''}`,
        col3: `${d.daysAgo} ວັນ`,
        col4: formatLakPlain(d.totalAmount),
      })),
      generatedAt: nowIso,
      sourceText: opts.sourceText,
    };
  }

  if (reportType === 'custom') {
    return {
      id: `draft-${crypto.randomUUID().slice(0, 8)}`,
      reportType: 'custom',
      period,
      title: opts.title?.trim() || 'ເອກະສານລາຍງານກຳນົດເອງ',
      subtitle: `${shopName} · ວັນທີ ${formatLaoDateShort(nowIso)}`,
      note: opts.note?.trim() || 'ກະລຸນາປ້ອນ ຫຼື ສັ່ງດ້ວຍສຽງເພື່ອປັບເນື້ອຫາທີ່ຕ້ອງການກ່ອນບັນທຶກເປັນໄຟລ໌ PDF ຫຼື Word.',
      summaryMetrics: [
        { label: 'ຮ້ານ', value: shopName },
        { label: 'ວັນທີ', value: formatLaoDateShort(nowIso) },
      ],
      headers: ['ລາຍການ', 'ລາຍລະອຽດ', 'ໝາຍເຫດ', 'ມູນຄ່າ'],
      rows: [],
      generatedAt: nowIso,
      sourceText: opts.sourceText,
    };
  }

  // Default: Sales report
  const filteredReceipts = (db.receipts || []).filter((r) => {
    const dt = new Date(r.paidAt);
    if (Number.isNaN(dt.getTime())) return false;
    if (period === 'today') {
      return (
        dt.getFullYear() === now.getFullYear() &&
        dt.getMonth() === now.getMonth() &&
        dt.getDate() === now.getDate()
      );
    }
    if (period === 'month') {
      return dt.getFullYear() === now.getFullYear() && dt.getMonth() === now.getMonth();
    }
    if (period === 'year') {
      return dt.getFullYear() === now.getFullYear();
    }
    return true;
  });

  let cashTotal = 0;
  let transferTotal = 0;
  let splitTotal = 0;
  let discountTotal = 0;
  let revenueTotal = 0;

  for (const r of filteredReceipts) {
    revenueTotal += r.totalAmount || 0;
    discountTotal += r.discountAmount || 0;
    if (r.paymentMethod === 'CASH') cashTotal += r.totalAmount || 0;
    else if (r.paymentMethod === 'TRANSFER') transferTotal += r.totalAmount || 0;
    else if (r.paymentMethod === 'SPLIT') {
      cashTotal += r.cashAmount || 0;
      transferTotal += r.transferAmount || 0;
      splitTotal += r.totalAmount || 0;
    }
  }

  const unpaidDebtTotal = (db.debts || [])
    .filter((d) => d.status === 'unpaid')
    .reduce((s, d) => s + (d.totalAmount || 0), 0);

  const summaryMetrics: ReportSummaryMetric[] = [
    { label: 'ຈຳນວນບິນທີ່ຂາຍ', value: `${filteredReceipts.length} ບິນ` },
    { label: 'ຍອດຂາຍລວມ', value: formatLakPlain(revenueTotal) },
    { label: 'ເງິນສົດ / ເງິນໂອນ', value: `${formatLakPlain(cashTotal)} / ${formatLakPlain(transferTotal)}` },
    { label: 'ສ່ວນຫຼຸດ / ໜີ້ຄ້າງ', value: `${formatLakPlain(discountTotal)} / ${formatLakPlain(unpaidDebtTotal)}` },
  ];

  const rows: ReportTableRow[] = filteredReceipts.slice(0, 120).map((r) => {
    const methodText =
      r.paymentMethod === 'CASH'
        ? 'ເງິນສົດ'
        : r.paymentMethod === 'TRANSFER'
          ? `ໂອນ ${r.bank || ''}`.trim()
          : `ແຍກຈ່າຍ${splitTotal > 0 ? '' : ''}`;
    const itemSummary = r.items.map((it) => `${it.name} x${it.quantity}`).join(', ');
    return {
      col1: `${r.receiptNumber} (${formatLaoDateShort(r.paidAt)})`,
      col2: `${r.tableLabel}${r.customerName ? ` · ${r.customerName}` : ''}`,
      col3: `${methodText}${itemSummary ? ` — ${itemSummary.slice(0, 42)}` : ''}`,
      col4: formatLakPlain(r.totalAmount),
    };
  });

  return {
    id: `draft-${crypto.randomUUID().slice(0, 8)}`,
    reportType: 'sales',
    period,
    title: opts.title?.trim() || `ບົດລາຍງານຍອດຂາຍ — ${periodLabels[period]}`,
    subtitle: `${shopName} · ສະຫຼຸບວັນທີ ${formatLaoDateShort(nowIso)}`,
    note:
      opts.note?.trim() ||
      `ສະຫຼຸບຍອດຂາຍ ${periodLabels[period]} ຈຳນວນ ${filteredReceipts.length} ບິນ ລວມ ${formatLakPlain(
        revenueTotal
      )} (ເງິນສົດ ${formatLakPlain(cashTotal)}, ເງິນໂອນ ${formatLakPlain(transferTotal)}, ສ່ວນຫຼຸດ ${formatLakPlain(
        discountTotal
      )}).`,
    summaryMetrics,
    headers: ['ເລກບິນ / ວັນທີ', 'ໂຕະ / ລູກຄ້າ', 'ຊ່ອງທາງ / ລາຍການ', 'ມູນຄ່າ'],
    rows,
    generatedAt: nowIso,
    sourceText: opts.sourceText,
  };
}

function escapeHtmlDoc(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function generatePrintableHtmlReport(draft: ReportDraft): string {
  const shopName = escapeHtmlDoc(db.settings.shopName || 'Mini Hot Pot Shop');
  const metricsHtml = draft.summaryMetrics
    .map(
      (m) => `
      <div class="metric">
        <div class="metric-label">${escapeHtmlDoc(m.label)}</div>
        <div class="metric-value">${escapeHtmlDoc(m.value)}</div>
      </div>`
    )
    .join('');

  const rowsHtml =
    draft.rows.length > 0
      ? draft.rows
          .map(
            (r) => `
        <tr>
          <td>${escapeHtmlDoc(r.col1)}</td>
          <td>${escapeHtmlDoc(r.col2)}</td>
          <td>${escapeHtmlDoc(r.col3)}</td>
          <td class="num">${escapeHtmlDoc(r.col4)}</td>
        </tr>`
          )
          .join('')
      : `<tr><td colspan="4" class="empty">ບໍ່ມີລາຍການໃນຊ່ວງເວລາທີ່ເລືອກ</td></tr>`;

  return `<!doctype html>
<html lang="lo">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtmlDoc(draft.title)}</title>
  <style>
    @page { size: A4; margin: 15mm; }
    * { box-sizing: border-box; }
    body {
      font-family: "Noto Sans Lao", "Phetsarath OT", "Saysettha OT", sans-serif;
      color: #0f172a;
      margin: 0;
      padding: 20px;
      background: #ffffff;
      font-size: 13px;
      line-height: 1.55;
    }
    .header {
      border-bottom: 2px solid #059669;
      padding-bottom: 12px;
      margin-bottom: 18px;
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
      gap: 12px;
    }
    .shop { font-size: 12px; color: #059669; font-weight: 700; margin-bottom: 2px; }
    h1 { font-size: 20px; margin: 0; color: #0f172a; }
    .subtitle { font-size: 12px; color: #475569; margin-top: 4px; }
    .metrics {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 10px;
      margin-bottom: 18px;
    }
    .metric {
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      padding: 10px 12px;
      background: #f8fafc;
    }
    .metric-label { font-size: 11px; color: #64748b; }
    .metric-value { font-size: 14px; font-weight: 700; color: #0f172a; margin-top: 3px; }
    table { width: 100%; border-collapse: collapse; margin-top: 8px; }
    th, td { border: 1px solid #cbd5e1; padding: 8px 10px; text-align: left; vertical-align: top; }
    th { background: #f1f5f9; font-weight: 700; font-size: 12px; }
    td.num { text-align: right; white-space: nowrap; font-weight: 600; }
    td.empty { text-align: center; color: #64748b; padding: 20px; }
    .note {
      margin-top: 18px;
      padding: 12px 14px;
      background: #f0fdf4;
      border: 1px solid #bbf7d0;
      border-radius: 8px;
      font-size: 13px;
      white-space: pre-wrap;
    }
    .footer {
      margin-top: 28px;
      display: flex;
      justify-content: space-between;
      font-size: 12px;
      color: #475569;
    }
    .sig { text-align: center; min-width: 180px; }
    .sig-line { margin-top: 38px; border-top: 1px solid #94a3b8; padding-top: 4px; }
    @media print {
      body { padding: 0; }
    }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <div class="shop">${shopName}</div>
      <h1>${escapeHtmlDoc(draft.title)}</h1>
      <div class="subtitle">${escapeHtmlDoc(draft.subtitle)}</div>
    </div>
    <div style="font-size:11px;color:#64748b;text-align:right;">
      ວັນທີອອກເອກະສານ:<br />${escapeHtmlDoc(formatLaoDateShort(new Date().toISOString()))}
    </div>
  </div>
  <div class="metrics">${metricsHtml}</div>
  <table>
    <thead>
      <tr>
        <th>${escapeHtmlDoc(draft.headers[0])}</th>
        <th>${escapeHtmlDoc(draft.headers[1])}</th>
        <th>${escapeHtmlDoc(draft.headers[2])}</th>
        <th style="text-align:right;">${escapeHtmlDoc(draft.headers[3])}</th>
      </tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
  </table>
  ${draft.note ? `<div class="note"><strong>ໝາຍເຫດ / ຂໍ້ຄວາມແຈ້ງເຕືອນ:</strong>\n${escapeHtmlDoc(draft.note)}</div>` : ''}
  <div class="footer">
    <div>ອອກໂດຍລະບົບ POS ${shopName}</div>
    <div class="sig">
      <div>ຜູ້ຈັດທຳ / ເຈົ້າຂອງຮ້ານ</div>
      <div class="sig-line">ລາຍເຊັນ &amp; ວັນທີ</div>
    </div>
  </div>
</body>
</html>`;
}

async function generateWordDocxBuffer(draft: ReportDraft): Promise<Buffer> {
  const fontFamily = 'Noto Sans Lao';
  const shopName = db.settings.shopName || 'Mini Hot Pot Shop';

  const makeCell = (text: string, opts?: { bold?: boolean; fill?: string; right?: boolean }) =>
    new DocxTableCell({
      shading: opts?.fill ? { type: ShadingType.CLEAR, fill: opts.fill } : undefined,
      margins: { top: 80, bottom: 80, left: 100, right: 100 },
      children: [
        new Paragraph({
          alignment: opts?.right ? AlignmentType.RIGHT : AlignmentType.LEFT,
          children: [
            new TextRun({
              text: text || '',
              bold: Boolean(opts?.bold),
              size: 20,
              font: fontFamily,
            }),
          ],
        }),
      ],
    });

  const tableRows: DocxTableRow[] = [
    new DocxTableRow({
      tableHeader: true,
      children: [
        makeCell(draft.headers[0], { bold: true, fill: 'F1F5F9' }),
        makeCell(draft.headers[1], { bold: true, fill: 'F1F5F9' }),
        makeCell(draft.headers[2], { bold: true, fill: 'F1F5F9' }),
        makeCell(draft.headers[3], { bold: true, fill: 'F1F5F9', right: true }),
      ],
    }),
  ];

  if (draft.rows.length > 0) {
    for (const r of draft.rows) {
      tableRows.push(
        new DocxTableRow({
          children: [
            makeCell(r.col1),
            makeCell(r.col2),
            makeCell(r.col3),
            makeCell(r.col4, { right: true, bold: true }),
          ],
        })
      );
    }
  } else {
    tableRows.push(
      new DocxTableRow({
        children: [
          new DocxTableCell({
            columnSpan: 4,
            margins: { top: 140, bottom: 140, left: 100, right: 100 },
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [
                  new TextRun({
                    text: 'ບໍ່ມີລາຍການໃນຊ່ວງເວລາທີ່ເລືອກ',
                    size: 20,
                    font: fontFamily,
                  }),
                ],
              }),
            ],
          }),
        ],
      })
    );
  }

  const children: Array<Paragraph | DocxTable> = [
    new Paragraph({
      children: [
        new TextRun({
          text: shopName,
          bold: true,
          size: 22,
          color: '059669',
          font: fontFamily,
        }),
      ],
      spacing: { after: 60 },
    }),
    new Paragraph({
      heading: HeadingLevel.HEADING_1,
      children: [
        new TextRun({
          text: draft.title,
          bold: true,
          size: 32,
          color: '0F172A',
          font: fontFamily,
        }),
      ],
      spacing: { after: 80 },
    }),
    new Paragraph({
      children: [
        new TextRun({
          text: `${draft.subtitle} · ອອກເອກະສານວັນທີ ${formatLaoDateShort(new Date().toISOString())}`,
          size: 20,
          color: '475569',
          font: fontFamily,
        }),
      ],
      spacing: { after: 200 },
    }),
  ];

  if (draft.summaryMetrics.length > 0) {
    children.push(
      new DocxTable({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [
          new DocxTableRow({
            children: draft.summaryMetrics.map((m) =>
              new DocxTableCell({
                shading: { type: ShadingType.CLEAR, fill: 'F8FAFC' },
                margins: { top: 80, bottom: 80, left: 100, right: 100 },
                children: [
                  new Paragraph({
                    children: [
                      new TextRun({
                        text: `${m.label}\n`,
                        size: 18,
                        color: '64748B',
                        font: fontFamily,
                      }),
                      new TextRun({
                        text: m.value,
                        bold: true,
                        size: 22,
                        color: '0F172A',
                        font: fontFamily,
                      }),
                    ],
                  }),
                ],
              })
            ),
          }),
        ],
      }),
      new Paragraph({ text: '', spacing: { after: 160 } })
    );
  }

  children.push(
    new DocxTable({
      width: { size: 100, type: WidthType.PERCENTAGE },
      borders: {
        top: { style: BorderStyle.SINGLE, size: 1, color: 'CBD5E1' },
        bottom: { style: BorderStyle.SINGLE, size: 1, color: 'CBD5E1' },
        left: { style: BorderStyle.SINGLE, size: 1, color: 'CBD5E1' },
        right: { style: BorderStyle.SINGLE, size: 1, color: 'CBD5E1' },
        insideHorizontal: { style: BorderStyle.SINGLE, size: 1, color: 'CBD5E1' },
        insideVertical: { style: BorderStyle.SINGLE, size: 1, color: 'CBD5E1' },
      },
      rows: tableRows,
    })
  );

  if (draft.note) {
    children.push(
      new Paragraph({ text: '', spacing: { after: 160 } }),
      new Paragraph({
        children: [
          new TextRun({
            text: 'ໝາຍເຫດ / ຂໍ້ຄວາມແຈ້ງເຕືອນ: ',
            bold: true,
            size: 21,
            font: fontFamily,
          }),
          new TextRun({
            text: draft.note,
            size: 21,
            font: fontFamily,
          }),
        ],
      })
    );
  }

  children.push(
    new Paragraph({ text: '', spacing: { after: 320 } }),
    new Paragraph({
      alignment: AlignmentType.RIGHT,
      children: [
        new TextRun({
          text: `ຜູ້ຈັດທຳ / ເຈົ້າຂອງຮ້ານ\n\n______________________\nວັນທີ ${formatLaoDateShort(new Date().toISOString())}`,
          size: 20,
          color: '475569',
          font: fontFamily,
        }),
      ],
    })
  );

  const doc = new DocxDocument({
    sections: [
      {
        children,
      },
    ],
  });

  return Packer.toBuffer(doc);
}

async function saveReportDocumentToArchive(
  draft: ReportDraft,
  format: 'word' | 'pdf'
): Promise<StoredDocumentRecord> {
  ensureDocumentsDirs();
  const id = `doc-${crypto.randomUUID().slice(0, 10)}`;
  const dateStamp = new Date().toISOString().slice(0, 10);
  const slug = sanitizeFileSlug(draft.reportType === 'overdue_notice' ? 'overdue-notice' : draft.title);
  const ext = format === 'word' ? 'docx' : 'html';
  const downloadFileName =
    format === 'word' ? `${slug}-${dateStamp}.docx` : `${slug}-${dateStamp}-print-pdf.html`;
  const storedFile = `${id}.${ext}`;
  const fullPath = path.join(DOCUMENTS_FILES_DIR, storedFile);

  let buf: Buffer;
  let mimeType: string;
  if (format === 'word') {
    buf = await generateWordDocxBuffer(draft);
    mimeType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  } else {
    buf = Buffer.from(generatePrintableHtmlReport(draft), 'utf-8');
    mimeType = 'text/html; charset=utf-8';
  }

  fs.writeFileSync(fullPath, buf);

  const record: StoredDocumentRecord = {
    id,
    title: draft.title,
    reportType: draft.reportType,
    format,
    fileName: downloadFileName,
    storedFile,
    mimeType,
    fileSizeBytes: buf.length,
    period: draft.period,
    createdAt: new Date().toISOString(),
    note: draft.note,
  };
  savedDocumentsIndex.unshift(record);
  if (savedDocumentsIndex.length > 200) {
    const removed = savedDocumentsIndex.splice(200);
    for (const old of removed) {
      try {
        const oldPath = path.join(DOCUMENTS_FILES_DIR, old.storedFile);
        if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
      } catch {
        // ignore
      }
    }
  }
  saveDocumentsIndex();
  return record;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '15mb' }));

  // Scoped CORS for /api/voice/* so packaged Electron Local POS (http://localhost:*)
  // can securely call a separate central HTTPS production backend with Bearer tokens.
  app.use('/api/voice', (req: Request, res: Response, next) => {
    const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
    const hostHeader = typeof req.headers.host === 'string' ? req.headers.host : undefined;
    const forwardedHostHeader = req.headers['x-forwarded-host'];
    if (originHeader && isAllowedOriginHeader(originHeader, hostHeader, forwardedHostHeader)) {
      res.setHeader('Access-Control-Allow-Origin', originHeader);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
      res.setHeader('Access-Control-Expose-Headers', 'X-TTS-Fallback');
    }
    if (req.method === 'OPTIONS') {
      if (originHeader && !isAllowedOriginHeader(originHeader, hostHeader, forwardedHostHeader)) {
        res.status(403).end();
        return;
      }
      res.status(204).end();
      return;
    }
    next();
  });

  // SSE stream for real-time updates (POS + Customer Screen + Bank Webhook)
  app.get('/api/events', (req: Request, res: Response) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    sseClients.add(res);
    res.write(`event: state:sync\ndata: ${JSON.stringify(getPublicState())}\n\n`);

    const heartbeat = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(heartbeat);
        sseClients.delete(res);
      }
    }, 25000);

    req.on('close', () => {
      clearInterval(heartbeat);
      sseClients.delete(res);
    });
  });

  app.get('/api/state', (_req: Request, res: Response) => {
    res.json(getPublicState());
  });

  // Table items management
  app.post('/api/tables/:tableId/items', (req: Request, res: Response) => {
    if (!requireActiveLicense(res)) return;
    const { tableId } = req.params;
    const table = db.tables.find((t) => t.tableId === tableId);
    if (!table) {
      res.status(404).json({ error: 'ບໍ່ພົບໂຕະທີ່ເລືອກ' });
      return;
    }

    const { menuItemId, customName, unitPrice, quantity = 1, delta } = req.body as {
      menuItemId?: string;
      customName?: string;
      unitPrice?: number;
      quantity?: number;
      delta?: number;
    };

    if (typeof delta === 'number' && menuItemId) {
      const idx = table.items.findIndex((it) => it.id === menuItemId || it.menuItemId === menuItemId);
      if (idx !== -1) {
        table.items[idx].quantity += delta;
        if (table.items[idx].quantity <= 0) {
          table.items.splice(idx, 1);
        }
        table.updatedAt = new Date().toISOString();
      }
    } else {
      const found = findMenuItemFuzzy(customName, menuItemId);
      if (!found && (!customName || typeof unitPrice !== 'number')) {
        res.status(400).json({ error: 'ກະລຸນາລະບຸລາຍການ ແລະ ລາຄາ' });
        return;
      }
      applyOrderItemAdd(
        table,
        found,
        customName || found?.name || 'ລາຍການຕາມສັ່ງ',
        typeof unitPrice === 'number' ? unitPrice : found?.price || 0,
        quantity
      );
    }

    if (db.customerDisplay.activeTableId === tableId) {
      syncCustomerDisplayFromTable(tableId);
    }
    saveDb(db);
    const state = getPublicState();
    broadcastEvent('state:updated', state);
    res.json(state);
  });

  app.post('/api/tables/:tableId/clear', (req: Request, res: Response) => {
    if (!requireActiveLicense(res)) return;
    const { tableId } = req.params;
    const table = db.tables.find((t) => t.tableId === tableId);
    if (!table) {
      res.status(404).json({ error: 'ບໍ່ພົບໂຕະ' });
      return;
    }
    table.items = [];
    resetTableBilling(table);
    if (db.customerDisplay.activeTableId === tableId) {
      syncCustomerDisplayFromTable(tableId);
    }
    cleanupEmptyExtraTakeawayQueues();
    saveDb(db);
    const state = getPublicState();
    broadcastEvent('state:updated', state);
    res.json(state);
  });

  // Apply or clear bill-level discount on a table
  app.post('/api/tables/:tableId/discount', (req: Request, res: Response) => {
    if (!requireActiveLicense(res)) return;
    const { tableId } = req.params;
    const table = db.tables.find((t) => t.tableId === tableId);
    if (!table) {
      res.status(404).json({ error: 'ບໍ່ພົບໂຕະ' });
      return;
    }
    const { discountType, discountValue, extraDiscountAmount } = req.body as {
      discountType?: 'AMOUNT' | 'PERCENT';
      discountValue?: number;
      extraDiscountAmount?: number;
    };
    const defaultPct = Math.min(100, Math.max(0, Number(db.settings.defaultDiscountValue || 0)));
    if (extraDiscountAmount !== undefined) {
      if (table.discountType === 'AMOUNT') {
        if (defaultPct > 0) {
          table.discountType = 'PERCENT';
          table.discountValue = defaultPct;
        } else {
          table.discountType = undefined;
          table.discountValue = undefined;
        }
      } else if (table.discountValue === undefined && defaultPct > 0) {
        table.discountType = 'PERCENT';
        table.discountValue = defaultPct;
      }
      const extraVal = Math.max(0, Math.round(Number(extraDiscountAmount) || 0));
      table.extraDiscountAmount = extraVal > 0 ? extraVal : undefined;
    } else {
      const val = Math.max(0, Number(discountValue || 0));
      const mode = discountType === 'PERCENT' ? 'PERCENT' : 'AMOUNT';
      if (mode === 'PERCENT') {
        if (val <= 0) {
          table.discountType = undefined;
          table.discountValue = undefined;
        } else {
          table.discountType = 'PERCENT';
          table.discountValue = Math.min(100, val);
        }
      } else {
        if (table.discountType === 'AMOUNT') {
          if (defaultPct > 0) {
            table.discountType = 'PERCENT';
            table.discountValue = defaultPct;
          } else {
            table.discountType = undefined;
            table.discountValue = undefined;
          }
        }
        table.extraDiscountAmount = val > 0 ? Math.round(val) : undefined;
      }
    }
    const updatedSummary = computeBillSummary(table);
    table.discountAmount = updatedSummary.discountAmount > 0 ? updatedSummary.discountAmount : undefined;
    table.updatedAt = new Date().toISOString();
    if (db.customerDisplay.activeTableId === tableId) {
      syncCustomerDisplayFromTable(tableId);
    }
    saveDb(db);
    const state = getPublicState();
    broadcastEvent('state:updated', state);
    res.json(state);
  });

  function hasOriginOrPurposeTag(note?: string): boolean {
    if (!note) return false;
    return /ກ່ອນໂຮມ|ຍ້າຍມາຈາກ|ໂຮມມາຈາກ|ສັ່ງໃຫ້|ໃຫ້\s*ໂຕະ|ຈ່າຍຊ່ວຍ/.test(note);
  }

  /**
   * Merges `fromTable` into `destTable` while preserving crystal-clear origin tags:
   * - If `destTable` ALREADY had items before merge, pre-existing untagged items on `destTable`
   *   are tagged "ກ່ອນໂຮມ · <destLabel>", and incoming untagged items are tagged "ກ່ອນໂຮມ · <fromLabel>".
   * - If `destTable` was empty, incoming untagged items are tagged "ຍ້າຍມາຈາກ <fromLabel>".
   * - Any item ordered for another table ("ສັ່ງໃຫ້ ...") or sponsor item ("ຈ່າຍຊ່ວຍ ...") keeps its exact tag.
   * - Discounts and prepaid/sponsor amounts & notes are preserved and combined cleanly.
   */
  function mergeTablesWithOriginTags(fromTable: TableBill, destTable: TableBill) {
    const destHadOwnItems = destTable.items.length > 0;
    const fromSummary = computeBillSummary(fromTable);
    const destSummary = computeBillSummary(destTable);

    if (destHadOwnItems) {
      for (const d of destTable.items) {
        if (!hasOriginOrPurposeTag(d.note)) {
          const base = d.note?.trim();
          d.note = base
            ? `ກ່ອນໂຮມ · ${destTable.label} (${base})`
            : `ກ່ອນໂຮມ · ${destTable.label}`;
        }
      }
    }

    for (const it of fromTable.items) {
      const baseNote = it.note?.trim();
      const note = hasOriginOrPurposeTag(baseNote)
        ? baseNote
        : destHadOwnItems
          ? baseNote
            ? `ກ່ອນໂຮມ · ${fromTable.label} (${baseNote})`
            : `ກ່ອນໂຮມ · ${fromTable.label}`
          : baseNote
            ? `ຍ້າຍມາຈາກ ${fromTable.label} (${baseNote})`
            : `ຍ້າຍມາຈາກ ${fromTable.label}`;

      const existing = destTable.items.find(
        (d) =>
          d.menuItemId === it.menuItemId &&
          d.unitPrice === it.unitPrice &&
          (d.note || undefined) === note
      );
      if (existing) {
        existing.quantity += it.quantity;
      } else {
        destTable.items.push({ ...it, id: `oi-${crypto.randomUUID().slice(0, 8)}`, note });
      }
    }

    const combinedDiscount = fromSummary.discountAmount + destSummary.discountAmount;
    if (combinedDiscount > 0) {
      destTable.discountType = 'AMOUNT';
      destTable.discountValue = combinedDiscount;
      destTable.discountAmount = combinedDiscount;
      destTable.extraDiscountAmount = undefined;
    }

    const combinedPrepaid = fromSummary.prepaidAmount + destSummary.prepaidAmount;
    if (combinedPrepaid > 0) {
      destTable.prepaidAmount = combinedPrepaid;
      const fromNotes = (fromTable.prepaidNotes || []).map((n) =>
        n.includes(fromTable.label) ? n : `[${fromTable.label}] ${n}`
      );
      const destNotes = destTable.prepaidNotes || [];
      destTable.prepaidNotes = [...destNotes, ...fromNotes];
    }

    resetTableBilling(fromTable);
    destTable.updatedAt = new Date().toISOString();
    syncCustomerDisplayFromTable(destTable.tableId);
  }

  function buildSpokenBillSummary(table: TableBill): string {
    const summary = computeBillSummary(table);
    const originBuckets = new Map<string, number>();
    let orderForTotal = 0;
    let sponsorItemTotal = 0;
    let afterMergeTotal = 0;
    let hasSpecial = false;

    for (const it of table.items) {
      const lineTotal = it.unitPrice * it.quantity;
      const note = (it.note || '').trim();
      if (/ຈ່າຍຊ່ວຍ/.test(note)) {
        hasSpecial = true;
        sponsorItemTotal += lineTotal;
      } else if (/ສັ່ງໃຫ້|ໃຫ້\s*ໂຕະ/.test(note)) {
        hasSpecial = true;
        orderForTotal += lineTotal;
      } else {
        const m = note.match(/(ກ່ອນໂຮມ\s*·\s*[^\(\)]+|ຍ້າຍມາຈາກ\s*[^\(\)]+|ໂຮມມາຈາກ\s*[^\(\)]+)/);
        if (m) {
          hasSpecial = true;
          const lbl = m[1].trim();
          originBuckets.set(lbl, (originBuckets.get(lbl) || 0) + lineTotal);
        } else {
          afterMergeTotal += lineTotal;
        }
      }
    }

    if (!hasSpecial && summary.prepaidAmount <= 0) {
      return `ລວມ ${summary.netDue.toLocaleString()} ກີບ`;
    }

    const parts: string[] = [];
    for (const [lbl, amt] of originBuckets.entries()) {
      parts.push(`${lbl} ${amt.toLocaleString()} ກີບ`);
    }
    if (afterMergeTotal > 0) {
      parts.push(`ລາຍການໃໝ່ ${afterMergeTotal.toLocaleString()} ກີບ`);
    }
    if (orderForTotal > 0) {
      parts.push(`ສັ່ງໃຫ້ໂຕະອື່ນ ${orderForTotal.toLocaleString()} ກີບ`);
    }
    if (sponsorItemTotal > 0) {
      parts.push(`ຈ່າຍຊ່ວຍໂຕະອື່ນ ${sponsorItemTotal.toLocaleString()} ກີບ`);
    }
    if (summary.prepaidAmount > 0) {
      parts.push(`ຫັກຈ່າຍຊ່ວຍແລ້ວ ${summary.prepaidAmount.toLocaleString()} ກີບ`);
    }
    parts.push(`ຍອດຄົງເຫຼືອຕ້ອງຊຳລະ ${summary.netDue.toLocaleString()} ກີບ`);
    return parts.join(', ');
  }

  // Merge/Move entire table bill into another table
  app.post('/api/tables/:tableId/merge', (req: Request, res: Response) => {
    if (!requireActiveLicense(res)) return;
    const { tableId } = req.params;
    const { toTableId } = req.body as { toTableId: string };
    const fromTable = db.tables.find((t) => t.tableId === tableId);
    const destTable = db.tables.find((t) => t.tableId === toTableId);
    if (!fromTable || !destTable) {
      res.status(404).json({ error: 'ບໍ່ພົບໂຕະທີ່ລະບຸ' });
      return;
    }
    if (fromTable.tableId === destTable.tableId) {
      res.status(400).json({ error: 'ກະລຸນາເລືອກໂຕະປາຍທາງທີ່ຕ່າງກັນ' });
      return;
    }
    if (fromTable.items.length === 0) {
      res.status(400).json({ error: `${fromTable.label} ຍັງບໍ່ມີລາຍການອາຫານ` });
      return;
    }

    mergeTablesWithOriginTags(fromTable, destTable);
    saveDb(db);
    const state = getPublicState();
    broadcastEvent('state:updated', state);
    res.json({ state, fromLabel: fromTable.label, toLabel: destTable.label });
  });

  // Move specific items (or partial qty) from one table to another table
  app.post('/api/tables/:tableId/move-items', (req: Request, res: Response) => {
    if (!requireActiveLicense(res)) return;
    const { tableId } = req.params;
    const { toTableId, items } = req.body as {
      toTableId: string;
      items: Array<{ orderItemId: string; quantity: number }>;
    };
    const fromTable = db.tables.find((t) => t.tableId === tableId);
    const destTable = db.tables.find((t) => t.tableId === toTableId);
    if (!fromTable || !destTable || fromTable.tableId === destTable.tableId) {
      res.status(400).json({ error: 'ກະລຸນາເລືອກໂຕະຕົ້ນທາງ ແລະ ປາຍທາງທີ່ຖືກຕ້ອງ' });
      return;
    }
    if (!Array.isArray(items) || items.length === 0) {
      res.status(400).json({ error: 'ກະລຸນາເລືອກລາຍການທີ່ຈະຍ້າຍ' });
      return;
    }

    let movedCount = 0;
    for (const sel of items) {
      const idx = fromTable.items.findIndex((it) => it.id === sel.orderItemId);
      if (idx === -1) continue;
      const src = fromTable.items[idx];
      const moveQty = Math.min(src.quantity, Math.max(0, Math.round(sel.quantity || 0)));
      if (moveQty <= 0) continue;

      const movedNote = `ໃຫ້ ${fromTable.label} (${destTable.label} ຈ່າຍ)`;
      const existing = destTable.items.find(
        (d) =>
          d.menuItemId === src.menuItemId &&
          d.unitPrice === src.unitPrice &&
          (d.note || undefined) === movedNote
      );
      if (existing) {
        existing.quantity += moveQty;
      } else {
        destTable.items.push({
          ...src,
          id: `oi-${crypto.randomUUID().slice(0, 8)}`,
          quantity: moveQty,
          note: movedNote,
        });
      }

      src.quantity -= moveQty;
      if (src.quantity <= 0) {
        fromTable.items.splice(idx, 1);
      }
      movedCount += moveQty;
    }

    if (movedCount === 0) {
      res.status(400).json({ error: 'ບໍ່ມີຈຳນວນລາຍການໃຫ້ຍ້າຍ' });
      return;
    }

    fromTable.updatedAt = new Date().toISOString();
    destTable.updatedAt = new Date().toISOString();
    if (fromTable.items.length === 0) {
      fromTable.discountType = undefined;
      fromTable.discountValue = undefined;
      fromTable.discountAmount = undefined;
    }
    if (db.customerDisplay.activeTableId === fromTable.tableId) {
      syncCustomerDisplayFromTable(fromTable.tableId);
    } else if (db.customerDisplay.activeTableId === destTable.tableId) {
      syncCustomerDisplayFromTable(destTable.tableId);
    }
    saveDb(db);
    const state = getPublicState();
    broadcastEvent('state:updated', state);
    res.json({ state, movedCount });
  });

  // Add/order a menu item onto payer table's bill tagged "ສັ່ງໃຫ້ <targetTable>"
  app.post('/api/tables/:tableId/assign-item-for', (req: Request, res: Response) => {
    if (!requireActiveLicense(res)) return;
    const { tableId } = req.params;
    const { targetTableId, menuItemId, customName, unitPrice, quantity = 1 } = req.body as {
      targetTableId: string;
      menuItemId?: string;
      customName?: string;
      unitPrice?: number;
      quantity?: number;
    };
    const payerTable = db.tables.find((t) => t.tableId === tableId);
    const targetTable = db.tables.find((t) => t.tableId === targetTableId);
    if (!payerTable || !targetTable) {
      res.status(404).json({ error: 'ບໍ່ພົບໂຕະທີ່ລະບຸ' });
      return;
    }
    const found = findMenuItemFuzzy(customName, menuItemId);
    if (!found && (!customName?.trim() || typeof unitPrice !== 'number')) {
      res.status(400).json({ error: 'ກະລຸນາເລືອກເມນູ ຫຼື ໃສ່ຊື່ ແລະ ລາຄາ' });
      return;
    }
    const noteTag = `ສັ່ງໃຫ້ ${targetTable.label} (${payerTable.label} ຈ່າຍ)`;
    applyOrderItemAdd(
      payerTable,
      found,
      customName || found?.name || 'ລາຍການສັ່ງໃຫ້ໂຕະອື່ນ',
      typeof unitPrice === 'number' ? unitPrice : found?.price || 0,
      quantity,
      noteTag
    );
    if (db.customerDisplay.activeTableId === payerTable.tableId) {
      syncCustomerDisplayFromTable(payerTable.tableId);
    }
    saveDb(db);
    const state = getPublicState();
    broadcastEvent('state:updated', state);
    res.json({ state, noteTag });
  });

  // Pay combined bill across 1 or more tables (e.g. Table 1 pays Table 2, or walk-in sponsor pays Table 1 + Table 2)
  app.post('/api/tables/pay-combined', (req: Request, res: Response) => {
    if (!requireActiveLicense(res)) return;
    const {
      tableIds,
      payerLabel,
      paymentMethod,
      bank,
      cashAmount,
      transferAmount,
      debtAmount,
      discountType,
      discountValue,
      customerName,
      customerPhone,
      dueDate,
      note,
    } = req.body as {
      tableIds: string[];
      payerLabel?: string;
      paymentMethod: 'CASH' | 'TRANSFER' | 'SPLIT' | 'DEBT';
      bank?: BankCode;
      cashAmount?: number;
      transferAmount?: number;
      debtAmount?: number;
      discountType?: 'AMOUNT' | 'PERCENT';
      discountValue?: number;
      customerName?: string;
      customerPhone?: string;
      dueDate?: string;
      note?: string;
    };

    const uniqueIds = Array.from(new Set(tableIds || []));
    const selectedTables = uniqueIds
      .map((id) => db.tables.find((t) => t.tableId === id))
      .filter((t): t is TableBill => Boolean(t && t.items.length > 0));

    if (selectedTables.length === 0) {
      res.status(400).json({ error: 'ກະລຸນາເລືອກໂຕະທີ່ມີລາຍການອາຫານຢ່າງໜ້ອຍ 1 ໂຕະ' });
      return;
    }

    let combinedSubtotal = 0;
    let existingDiscounts = 0;
    let existingPrepaids = 0;
    const combinedItems: OrderItem[] = [];
    for (const t of selectedTables) {
      const s = computeBillSummary(t);
      combinedSubtotal += s.subtotal;
      existingDiscounts += s.discountAmount;
      existingPrepaids += s.prepaidAmount;
      for (const it of t.items) {
        combinedItems.push({
          ...it,
          id: `oi-${crypto.randomUUID().slice(0, 8)}`,
          note: it.note ? `${t.label} · ${it.note}` : selectedTables.length > 1 ? t.label : undefined,
        });
      }
    }

    const extraDisc =
      discountValue && discountValue > 0
        ? computeDiscountFromSpec(
            Math.max(0, combinedSubtotal - existingDiscounts),
            discountType,
            discountValue
          )
        : 0;
    const totalDiscount = Math.min(combinedSubtotal, existingDiscounts + extraDisc);
    const netDue = Math.max(0, combinedSubtotal - totalDiscount - existingPrepaids);
    const tableLabels = selectedTables.map((t) => t.label).join(' + ');
    const combinedLabel = payerLabel?.trim()
      ? `${payerLabel.trim()} ຈ່າຍໃຫ້ ${tableLabels}`
      : tableLabels;
    const nowIso = new Date().toISOString();
    const cleanCustomer = customerName?.trim() || payerLabel?.trim() || undefined;
    const cleanNote = note?.trim() || undefined;

    if (paymentMethod === 'DEBT') {
      const debt: CreditDebtRecord = {
        id: `dbt-${crypto.randomUUID().slice(0, 8)}`,
        debtNumber: `DBT-${db.debtCounter++}`,
        tableId: selectedTables.map((t) => t.tableId).join(','),
        tableLabel: combinedLabel,
        customerName: cleanCustomer || 'ລູກຄ້າຕິດໜີ້ລວມບິນ',
        customerPhone: customerPhone?.trim() || undefined,
        dueDate: dueDate?.trim() || undefined,
        note: cleanNote,
        items: combinedItems,
        totalAmount: netDue,
        createdAt: nowIso,
        status: 'unpaid',
      };
      db.debts.unshift(debt);
      for (const t of selectedTables) resetTableBilling(t);
      cleanupEmptyExtraTakeawayQueues();
      saveDb(db);
      const state = getPublicState();
      broadcastEvent('state:updated', state);
      res.json({ debt, receipt: null, state });
      return;
    }

    const receiptNumber = `INV-${db.receiptCounter++}`;
    let splitCash: number | undefined;
    let splitTransfer: number | undefined;
    let splitDebt: number | undefined;
    let linkedDebt: CreditDebtRecord | undefined;

    if (paymentMethod === 'SPLIT') {
      splitCash = Math.max(0, Math.round(cashAmount || 0));
      splitTransfer = Math.max(0, Math.round(transferAmount || 0));
      splitDebt = Math.max(0, Math.round(debtAmount || 0));
      if (splitCash + splitTransfer + splitDebt !== netDue) {
        res.status(400).json({
          error: `ຍອດແຍກຈ່າຍ (${(splitCash + splitTransfer + splitDebt).toLocaleString()}) ບໍ່ກົງກັບຍອດຕ້ອງຊຳລະ (${netDue.toLocaleString()})`,
        });
        return;
      }
      if (splitDebt > 0) {
        linkedDebt = {
          id: `dbt-${crypto.randomUUID().slice(0, 8)}`,
          debtNumber: `DBT-${db.debtCounter++}`,
          tableId: selectedTables.map((t) => t.tableId).join(','),
          tableLabel: combinedLabel,
          customerName: cleanCustomer || 'ລູກຄ້າແຍກຈ່າຍ (ຕິດໜີ້)',
          customerPhone: customerPhone?.trim() || undefined,
          note: cleanNote
            ? `ສ່ວນຄ້າງຈາກແຍກຈ່າຍ ${receiptNumber} · ${cleanNote}`
            : `ສ່ວນຄ້າງຈາກແຍກຈ່າຍ ${receiptNumber}`,
          items: [
            {
              id: `oi-${crypto.randomUUID().slice(0, 8)}`,
              menuItemId: 'split-debt-balance',
              name: `ຍອດຄ້າງຈ່າຍຈາກບິນ ${receiptNumber} (${tableLabels})`,
              unitPrice: splitDebt,
              quantity: 1,
            },
          ],
          totalAmount: splitDebt,
          createdAt: nowIso,
          status: 'unpaid',
        };
        db.debts.unshift(linkedDebt);
      }
    }

    const receipt: SalesReceipt = {
      id: `rcp-${crypto.randomUUID().slice(0, 8)}`,
      receiptNumber,
      tableId: selectedTables.map((t) => t.tableId).join(','),
      tableLabel: combinedLabel,
      customerName: cleanCustomer,
      note: cleanNote,
      items: combinedItems,
      subtotalAmount: combinedSubtotal,
      discountAmount: totalDiscount || undefined,
      prepaidAmount: existingPrepaids || undefined,
      totalAmount: netDue,
      paymentMethod,
      cashAmount: paymentMethod === 'SPLIT' ? splitCash : undefined,
      transferAmount: paymentMethod === 'SPLIT' ? splitTransfer : undefined,
      debtAmount: paymentMethod === 'SPLIT' ? splitDebt : undefined,
      linkedDebtId: linkedDebt?.id,
      receiptKind: 'TABLE_BILL',
      bank:
        paymentMethod === 'TRANSFER' || (paymentMethod === 'SPLIT' && (splitTransfer || 0) > 0)
          ? bank || 'BCEL'
          : undefined,
      paidAt: nowIso,
    };

    db.receipts.unshift(receipt);
    for (const t of selectedTables) {
      resetTableBilling(t);
      if (db.customerDisplay.activeTableId === t.tableId) {
        db.customerDisplay.items = [];
        db.customerDisplay.subtotalAmount = 0;
        db.customerDisplay.discountAmount = 0;
        db.customerDisplay.prepaidAmount = 0;
        db.customerDisplay.prepaidNotes = [];
        db.customerDisplay.totalAmount = 0;
        db.customerDisplay.updatedAt = nowIso;
      }
    }
    saveDb(db);
    const state = getPublicState();
    broadcastEvent('state:updated', state);
    res.json({ receipt, debt: linkedDebt, state });
  });

  // Partial amount sponsorship (e.g. Table 1 or walk-in sponsor pays 30,000 LAK toward Table 2's bill)
  app.post('/api/tables/sponsor-partial', (req: Request, res: Response) => {
    if (!requireActiveLicense(res)) return;
    const {
      tableIds,
      amount,
      paymentMethod,
      bank,
      payerTableId,
      customerName,
      note,
      putOnPayerBill,
    } = req.body as {
      tableIds: string[];
      amount: number;
      paymentMethod: 'CASH' | 'TRANSFER';
      bank?: BankCode;
      payerTableId?: string;
      customerName?: string;
      note?: string;
      putOnPayerBill?: boolean;
    };

    const uniqueIds = Array.from(new Set(tableIds || []));
    const targetTables = uniqueIds
      .map((id) => db.tables.find((t) => t.tableId === id))
      .filter((t): t is TableBill => Boolean(t && t.items.length > 0));

    if (targetTables.length === 0) {
      res.status(400).json({ error: 'ກະລຸນາເລືອກໂຕະປາຍທາງທີ່ມີບິນຄ້າງຢູ່' });
      return;
    }

    const totalRemaining = targetTables.reduce((sum, t) => sum + computeBillSummary(t).netDue, 0);
    const payAmt = Math.min(totalRemaining, Math.max(0, Math.round(Number(amount || 0))));
    if (payAmt <= 0) {
      res.status(400).json({ error: 'ກະລຸນາໃສ່ຈຳນວນເງິນຈ່າຍຊ່ວຍທີ່ຖືກຕ້ອງ' });
      return;
    }

    const payerTable = payerTableId ? db.tables.find((t) => t.tableId === payerTableId) : undefined;
    const payerName =
      customerName?.trim() || payerTable?.label || 'ຜູ້ມາຈ່າຍຊ່ວຍ (ບໍ່ນັ່ງໂຕະ)';
    const nowIso = new Date().toISOString();
    const receiptNumber = `INV-${db.receiptCounter++}`;
    const targetLabel = targetTables.map((t) => t.label).join(' + ');

    // Allocate partial amount sequentially across selected target tables
    let left = payAmt;
    const breakdownParts: string[] = [];
    for (const t of targetTables) {
      if (left <= 0) break;
      const beforeDue = computeBillSummary(t).netDue;
      if (beforeDue <= 0) continue;
      const take = Math.min(beforeDue, left);
      const remainingAfter = Math.max(0, beforeDue - take);
      t.prepaidAmount = (t.prepaidAmount || 0) + take;
      t.prepaidNotes = [
        ...(t.prepaidNotes || []),
        `${payerName} ຈ່າຍຊ່ວຍ ${take.toLocaleString()} ₭ · ຄົງເຫຼືອ ${remainingAfter.toLocaleString()} ₭ (${
          putOnPayerBill && payerTable ? `ລົງບິນ ${payerTable.label}` : receiptNumber
        })`,
      ];
      t.updatedAt = nowIso;
      const partText = `${t.label}: ກ່ອນຊ່ວຍ ${beforeDue.toLocaleString()} ₭ · ຈ່າຍຊ່ວຍ ${take.toLocaleString()} ₭ · ${t.label} ຄົງເຫຼືອ ${remainingAfter.toLocaleString()} ₭`;
      breakdownParts.push(partText);
      if (putOnPayerBill && payerTable && payerTable.tableId !== t.tableId) {
        payerTable.items.push({
          id: `oi-${crypto.randomUUID().slice(0, 8)}`,
          menuItemId: `sponsor-${t.tableId}`,
          name: `ຈ່າຍຊ່ວຍ ${t.label}`,
          unitPrice: take,
          quantity: 1,
          note: partText,
        });
        payerTable.updatedAt = nowIso;
      }
      left -= take;
      if (db.customerDisplay.activeTableId === t.tableId) {
        syncCustomerDisplayFromTable(t.tableId);
      }
    }

    if (putOnPayerBill && payerTable) {
      if (db.customerDisplay.activeTableId === payerTable.tableId) {
        syncCustomerDisplayFromTable(payerTable.tableId);
      }
      const syntheticReceipt: SalesReceipt = {
        id: `rcp-pending-${crypto.randomUUID().slice(0, 6)}`,
        receiptNumber: `SPN-${payerTable.tableId}`,
        tableId: payerTable.tableId,
        tableLabel: `${payerTable.label} (ລົງບິນຈ່າຍຊ່ວຍ ${targetLabel})`,
        customerName: payerName,
        note: note?.trim() ? `${note.trim()} · ${breakdownParts.join(' | ')}` : breakdownParts.join(' | '),
        items: [
          {
            id: `oi-${crypto.randomUUID().slice(0, 8)}`,
            menuItemId: 'sponsor-partial',
            name: `ຈ່າຍຊ່ວຍບາງສ່ວນໃຫ້ ${targetLabel}`,
            unitPrice: payAmt,
            quantity: 1,
            note: breakdownParts.join(' | '),
          },
        ],
        totalAmount: payAmt,
        paymentMethod: 'CASH',
        receiptKind: 'SPONSOR_PAYMENT',
        paidAt: nowIso,
      };
      saveDb(db);
      const state = getPublicState();
      broadcastEvent('state:updated', state);
      res.json({ receipt: syntheticReceipt, state, addedToPayerBill: true });
      return;
    }

    const receipt: SalesReceipt = {
      id: `rcp-${crypto.randomUUID().slice(0, 8)}`,
      receiptNumber,
      tableId: targetTables.map((t) => t.tableId).join(','),
      tableLabel: `${payerName} ຈ່າຍຊ່ວຍ ${targetLabel}`,
      customerName: payerName,
      note: note?.trim() ? `${note.trim()} · ${breakdownParts.join(' | ')}` : breakdownParts.join(' | '),
      items: [
        {
          id: `oi-${crypto.randomUUID().slice(0, 8)}`,
          menuItemId: 'sponsor-partial',
          name: `ຈ່າຍຊ່ວຍບາງສ່ວນໃຫ້ ${targetLabel}`,
          unitPrice: payAmt,
          quantity: 1,
          note: breakdownParts.join(' | '),
        },
      ],
      totalAmount: payAmt,
      paymentMethod: paymentMethod === 'TRANSFER' ? 'TRANSFER' : 'CASH',
      receiptKind: 'SPONSOR_PAYMENT',
      bank: paymentMethod === 'TRANSFER' ? bank || 'BCEL' : undefined,
      paidAt: nowIso,
    };

    db.receipts.unshift(receipt);
    saveDb(db);
    const state = getPublicState();
    broadcastEvent('state:updated', state);
    res.json({ receipt, state });
  });

  app.post('/api/tables/:tableId/checkout', (req: Request, res: Response) => {
    if (!requireActiveLicense(res)) return;
    const { tableId } = req.params;
    const {
      paymentMethod,
      bank,
      referenceId,
      slipImageDataUrl,
      transferId,
      customerName,
      customerPhone,
      note,
      cashAmount,
      transferAmount,
      debtAmount,
    } = req.body as {
      paymentMethod: 'CASH' | 'TRANSFER' | 'SPLIT';
      bank?: BankCode;
      referenceId?: string;
      slipImageDataUrl?: string;
      transferId?: string;
      customerName?: string;
      customerPhone?: string;
      note?: string;
      cashAmount?: number;
      transferAmount?: number;
      debtAmount?: number;
    };

    const table = db.tables.find((t) => t.tableId === tableId);
    if (!table || table.items.length === 0) {
      res.status(400).json({ error: 'ໂຕະນີ້ຍັງບໍ່ມີລາຍການອາຫານ' });
      return;
    }

    if (paymentMethod === 'SPLIT') {
      const due = computeBillSummary(table).netDue;
      const sum =
        Math.max(0, Math.round(cashAmount || 0)) +
        Math.max(0, Math.round(transferAmount || 0)) +
        Math.max(0, Math.round(debtAmount || 0));
      if (sum !== due) {
        res.status(400).json({
          error: `ຍອດແຍກຈ່າຍ (${sum.toLocaleString()}) ບໍ່ກົງກັບຍອດຕ້ອງຊຳລະ (${due.toLocaleString()})`,
        });
        return;
      }
    }

    const result = completeTableCheckout(tableId, paymentMethod, {
      bank,
      referenceId,
      slipImageDataUrl,
      transferId,
      customerName,
      customerPhone,
      note,
      cashAmount,
      transferAmount,
      debtAmount,
    });

    if (!result) {
      res.status(400).json({ error: 'ບໍ່ສາມາດປິດບິນໄດ້ ກະລຸນາກວດຍອດເງິນ' });
      return;
    }

    const state = getPublicState();
    broadcastEvent('state:updated', state);
    res.json({ receipt: result.receipt, debt: result.debt, state });
  });

  // Direct manual receipt entry (Cash or Transfer with Customer Name + Note)
  app.post('/api/receipts/manual', (req: Request, res: Response) => {
    if (!requireActiveLicense(res)) return;
    const { customerName, description, amount, paymentMethod, bank, referenceId, note } =
      req.body as {
        customerName?: string;
        description?: string;
        amount: number;
        paymentMethod: 'CASH' | 'TRANSFER';
        bank?: BankCode;
        referenceId?: string;
        note?: string;
      };

    const cleanAmount = Math.round(Number(amount) || 0);
    if (cleanAmount <= 0) {
      res.status(400).json({ error: 'ກະລຸນາໃສ່ຈຳນວນເງິນທີ່ຖືກຕ້ອງ' });
      return;
    }

    const cleanCustomer = customerName?.trim() || undefined;
    const cleanDesc = description?.trim() || 'ລົງບັນຊີຮັບເງິນໂດຍກົງ';
    const receipt: SalesReceipt = {
      id: `rcp-${crypto.randomUUID().slice(0, 8)}`,
      receiptNumber: `INV-${db.receiptCounter++}`,
      tableId: 'DIRECT',
      tableLabel: cleanCustomer ? `ຮັບເງິນ: ${cleanCustomer}` : 'ຮັບເງິນໜ້າເຄົາເຕີ້',
      customerName: cleanCustomer,
      note: note?.trim() || undefined,
      items: [
        {
          id: `item-${crypto.randomUUID().slice(0, 8)}`,
          menuItemId: 'direct',
          name: cleanDesc,
          unitPrice: cleanAmount,
          quantity: 1,
        },
      ],
      totalAmount: cleanAmount,
      paymentMethod: paymentMethod === 'TRANSFER' ? 'TRANSFER' : 'CASH',
      receiptKind: 'MANUAL',
      bank: paymentMethod === 'TRANSFER' ? bank || 'BCEL' : undefined,
      referenceId: referenceId?.trim() || undefined,
      paidAt: new Date().toISOString(),
    };

    db.receipts.unshift(receipt);
    saveDb(db);
    const state = getPublicState();
    broadcastEvent('state:updated', state);
    res.json({ receipt, state });
  });

  // Update Customer Display target table & bank
  app.post('/api/customer-display', (req: Request, res: Response) => {
    if (!requireActiveLicense(res)) return;
    const { tableId, selectedBank, clearLatestPayment } = req.body as {
      tableId?: string;
      selectedBank?: BankCode;
      clearLatestPayment?: boolean;
    };

    if (tableId) {
      syncCustomerDisplayFromTable(tableId);
    }
    if (selectedBank) {
      db.customerDisplay.selectedBank = selectedBank;
    }
    if (clearLatestPayment) {
      db.customerDisplay.latestPayment = null;
    }
    db.customerDisplay.updatedAt = new Date().toISOString();
    saveDb(db);
    const state = getPublicState();
    broadcastEvent('state:updated', state);
    res.json(state);
  });

  async function generateDishImageResult(
    dishName: string,
    category: MenuCategory,
    styleHint?: string
  ): Promise<{ imageUrl: string; isStockFallback: boolean }> {
    if (!process.env.GEMINI_API_KEY) {
      return { imageUrl: pickNaturalStockDishPhoto(dishName, category), isStockFallback: true };
    }

    try {
      const timeoutPromise = new Promise<null>((resolve) =>
        setTimeout(() => resolve(null), 16000)
      );
      const styleClause = styleHint?.trim() ? ` Extra styling note: ${styleHint.trim()}.` : '';
      const aiPromise = ai.interactions.create({
        model: 'gemini-3.1-flash-lite-image',
        input: `Real-life authentic candid DSLR photograph of the actual prepared dish/drink "${dishName}" (category: ${category}) at a genuine Lao family restaurant.${styleClause} Shot handheld on a real wooden dining table with natural window daylight, everyday ceramic bowl/plate/glass, authentic fresh herbs, natural steam, true-to-life meat/vegetable/liquid textures and natural imperfections, 50mm f/2.0 lens real-world food photography. CRITICAL: Must look 100% like a REAL camera photograph taken in real life. ABSOLUTELY NO cartoon, NO anime, NO illustration, NO drawing, NO painting, NO vector art, NO 3D render, NO CGI, NO plastic/toy look, NO text, NO logo, NO watermark.`,
        response_format: {
          type: 'image',
          aspect_ratio: '4:3',
        },
        store: false,
      });

      const interaction = await Promise.race([aiPromise, timeoutPromise]);
      const img = interaction?.output_image;
      if (img?.data) {
        const mimeType = img.mime_type || 'image/jpeg';
        return {
          imageUrl: `data:${mimeType};base64,${img.data}`,
          isStockFallback: false,
        };
      }
    } catch (err) {
      console.warn('Photorealistic AI dish image unavailable, using natural food photo fallback:', err);
    }

    return {
      imageUrl: pickNaturalStockDishPhoto(dishName, category),
      isStockFallback: true,
    };
  }

  async function generateDishImageDataUrl(
    dishName: string,
    category: MenuCategory,
    styleHint?: string
  ): Promise<string> {
    const res = await generateDishImageResult(dishName, category, styleHint);
    return res.imageUrl;
  }

  // Generate dish preview image from menu item name + optional styleHint
  app.post('/api/menu/generate-image', async (req: Request, res: Response) => {
    if (!requireActiveLicense(res)) return;
    const { name, category, styleHint } = req.body as {
      name?: string;
      category?: MenuCategory;
      styleHint?: string;
    };
    const safeName = (name || '').trim() || category || 'custom';
    const result = await generateDishImageResult(safeName, category || 'custom', styleHint);
    res.json(result);
  });

  const MENU_LANG_NAMES: Record<MenuDisplayLang, string> = {
    lo: 'Lao',
    th: 'Thai',
    en: 'English',
    zh: 'Simplified Chinese',
    ja: 'Japanese',
    fr: 'French',
  };

  async function applyMenuDisplayLanguage(
    lang: MenuDisplayLang,
    scope: 'menu' | 'bill' | 'both' = 'both'
  ): Promise<number> {
    const safeLang: MenuDisplayLang =
      lang in MENU_LANG_NAMES ? lang : 'lo';
    if (scope === 'menu' || scope === 'both') {
      db.settings.menuDisplayLanguage = safeLang;
    }
    if (scope === 'bill' || scope === 'both') {
      db.settings.billDisplayLanguage = safeLang;
    }
    let translatedCount = 0;

    if (safeLang !== 'lo' && process.env.GEMINI_API_KEY) {
      const missing = db.menu.filter(
        (m) => !m.translations || !m.translations[safeLang]?.trim()
      );
      if (missing.length > 0) {
        try {
          const payload = missing.map((m) => ({ id: m.id, name: m.name }));
          const resp = await ai.models.generateContent({
            model: 'gemini-3.5-flash-lite',
            contents: `Translate these Lao restaurant menu item names accurately and naturally into ${MENU_LANG_NAMES[safeLang]}. Return ONLY a JSON array of objects with keys "id" and "name". Keep it short and appetizing (menu style).\nItems: ${JSON.stringify(payload)}`,
            config: {
              responseMimeType: 'application/json',
              temperature: 0.1,
            },
          });
          const raw = (resp.text || '').trim();
          const parsed = JSON.parse(raw) as Array<{ id: string; name: string }>;
          if (Array.isArray(parsed)) {
            for (const row of parsed) {
              if (!row?.id || !row?.name?.trim()) continue;
              const target = db.menu.find((m) => m.id === row.id);
              if (!target) continue;
              if (!target.translations) target.translations = {};
              target.translations[safeLang] = row.name.trim();
              translatedCount += 1;
            }
          }
        } catch (err) {
          console.warn('Batch menu translation failed:', err);
        }
      }
      // Keep open table items & customer display synced with cached translations
      for (const tbl of db.tables) {
        for (const it of tbl.items) {
          const match = db.menu.find((m) => m.id === it.menuItemId);
          if (match?.translations) {
            it.translations = { ...match.translations };
          }
        }
      }
      if (db.customerDisplay.activeTableId) {
        syncCustomerDisplayFromTable(db.customerDisplay.activeTableId);
      }
    }

    saveDb(db);
    broadcastEvent('state:updated', getPublicState());
    return translatedCount;
  }

  // Translate & switch display language for menu items, bills, or both independently
  app.post('/api/menu/translate', async (req: Request, res: Response) => {
    if (!requireActiveLicense(res)) return;
    const { lang, scope } = req.body as {
      lang?: MenuDisplayLang;
      scope?: 'menu' | 'bill' | 'both';
    };
    if (!lang || !(lang in MENU_LANG_NAMES)) {
      res.status(400).json({ error: 'ພາສາທີ່ເລືອກບໍ່ຖືກຕ້ອງ' });
      return;
    }
    const safeScope: 'menu' | 'bill' | 'both' =
      scope === 'bill' ? 'bill' : scope === 'menu' ? 'menu' : 'both';
    const translatedCount = await applyMenuDisplayLanguage(lang, safeScope);
    res.json({ ok: true, lang, scope: safeScope, translatedCount, state: getPublicState() });
  });

  // Menu management (auto-generates dish image when imageUrl is not provided)
  app.post('/api/menu', async (req: Request, res: Response) => {
    if (!requireActiveLicense(res)) return;
    const { id, name, category, price, aliases, imageUrl, regenerateImage, styleHint } =
      req.body as {
        id?: string;
        name: string;
        category: MenuCategory;
        price: number;
        aliases?: string[];
        imageUrl?: string;
        regenerateImage?: boolean;
        styleHint?: string;
      };
    if (!name?.trim() || !Number.isFinite(price) || price < 0) {
      res.status(400).json({ error: 'ກະລຸນາໃສ່ຊື່ເມນູ ແລະ ລາຄາທີ່ຖືກຕ້ອງ' });
      return;
    }

    const cat = category || db.categories[0]?.id || 'custom';
    const cleanAliases =
      aliases && aliases.length > 0
        ? aliases.map((a) => a.trim()).filter(Boolean)
        : [name.trim()];

    if (id) {
      const existing = db.menu.find((m) => m.id === id);
      if (existing) {
        existing.name = name.trim();
        existing.category = cat;
        existing.price = Math.round(price);
        existing.aliases = cleanAliases.length > 0 ? cleanAliases : [name.trim()];
        if (imageUrl && imageUrl.trim()) {
          existing.imageUrl = imageUrl.trim();
        } else if (regenerateImage) {
          existing.imageUrl = await generateDishImageDataUrl(name.trim(), cat, styleHint);
        }
      }
    } else {
      const resolvedImage =
        imageUrl && imageUrl.trim()
          ? imageUrl.trim()
          : await generateDishImageDataUrl(name.trim(), cat, styleHint);
      db.menu.push({
        id: `menu-${crypto.randomUUID().slice(0, 8)}`,
        name: name.trim(),
        aliases: cleanAliases.length > 0 ? cleanAliases : [name.trim()],
        category: cat,
        price: Math.round(price),
        imageUrl: resolvedImage,
      });
    }

    db.menuCustomized = true;
    saveDb(db);
    const state = getPublicState();
    broadcastEvent('state:updated', state);
    res.json(state);
  });

  app.delete('/api/menu/:id', (req: Request, res: Response) => {
    if (!requireActiveLicense(res)) return;
    db.menu = db.menu.filter((m) => m.id !== req.params.id);
    db.menuCustomized = true;
    saveDb(db);
    const state = getPublicState();
    broadcastEvent('state:updated', state);
    res.json(state);
  });

  // Categories management
  app.post('/api/categories', (req: Request, res: Response) => {
    if (!requireActiveLicense(res)) return;
    const { id, label } = req.body as { id?: string; label: string };
    const cleanLabel = (label || '').trim();
    if (!cleanLabel) {
      res.status(400).json({ error: 'ກະລຸນາໃສ່ຊື່ໝວດໝູ່ອາຫານ' });
      return;
    }

    if (id) {
      const existing = db.categories.find((c) => c.id === id);
      if (!existing) {
        res.status(404).json({ error: 'ບໍ່ພົບໝວດໝູ່' });
        return;
      }
      existing.label = cleanLabel;
    } else {
      const newId = `cat-${crypto.randomUUID().slice(0, 6)}`;
      db.categories.push({ id: newId, label: cleanLabel });
    }

    db.menuCustomized = true;
    saveDb(db);
    const state = getPublicState();
    broadcastEvent('state:updated', state);
    res.json(state);
  });

  app.delete('/api/categories/:id', (req: Request, res: Response) => {
    if (!requireActiveLicense(res)) return;
    const { id } = req.params;
    if (db.categories.length <= 1) {
      res.status(400).json({ error: 'ຕ້ອງມີໝວດໝູ່ຢ່າງໜ້ອຍ 1 ໝວດໝູ່' });
      return;
    }
    const remaining = db.categories.filter((c) => c.id !== id);
    if (remaining.length === db.categories.length) {
      res.status(404).json({ error: 'ບໍ່ພົບໝວດໝູ່' });
      return;
    }
    const fallbackCategoryId =
      remaining.find((c) => c.id === 'custom')?.id || remaining[0].id;
    db.categories = remaining;
    for (const item of db.menu) {
      if (item.category === id) {
        item.category = fallbackCategoryId;
      }
    }
    db.menuCustomized = true;
    saveDb(db);
    const state = getPublicState();
    broadcastEvent('state:updated', state);
    res.json(state);
  });

  // Tables management (Add / Rename / Delete)
  app.post('/api/tables', (req: Request, res: Response) => {
    if (!requireActiveLicense(res)) return;
    const { tableId, label } = req.body as { tableId?: string; label?: string };

    if (tableId) {
      const existing = db.tables.find((t) => t.tableId === tableId);
      if (!existing) {
        res.status(404).json({ error: 'ບໍ່ພົບໂຕະ' });
        return;
      }
      if (label?.trim()) {
        existing.label = label.trim();
        existing.updatedAt = new Date().toISOString();
        if (db.customerDisplay.activeTableId === existing.tableId) {
          db.customerDisplay.activeTableLabel = existing.label;
        }
      }
    } else {
      const usedNums = db.tables
        .map((t) => {
          const m = t.tableId.match(/^T(\d+)$/i);
          return m ? Number(m[1]) : 0;
        })
        .filter((n) => n > 0);
      let nextNum = 1;
      while (usedNums.includes(nextNum)) nextNum++;
      const newTableId = `T${nextNum}`;
      const newLabel = label?.trim() || `ໂຕະ ${nextNum}`;
      db.tables.push({
        tableId: newTableId,
        label: newLabel,
        items: [],
        updatedAt: new Date().toISOString(),
      });
    }

    saveDb(db);
    const state = getPublicState();
    broadcastEvent('state:updated', state);
    res.json(state);
  });

  app.post('/api/tables/takeaway/new', (req: Request, res: Response) => {
    if (!requireActiveLicense(res)) return;
    const queue = createNextTakeawayQueue();
    syncCustomerDisplayFromTable(queue.tableId);
    saveDb(db);
    const state = getPublicState();
    broadcastEvent('state:updated', state);
    res.json({ table: queue, state });
  });

  app.delete('/api/tables/:tableId', (req: Request, res: Response) => {
    if (!requireActiveLicense(res)) return;
    const { tableId } = req.params;
    if (tableId === 'TAKEAWAY') {
      res.status(400).json({ error: 'ບໍ່ສາມາດລຶບຊ່ອງ "ຊື້ກັບບ້ານ" ຫຼັກໄດ້' });
      return;
    }
    const table = db.tables.find((t) => t.tableId === tableId);
    if (!table) {
      res.status(404).json({ error: 'ບໍ່ພົບໂຕະ' });
      return;
    }
    if (table.items.length > 0) {
      res.status(400).json({ error: 'ໂຕະນີ້ຍັງມີລາຍການອາຫານຄ້າງຢູ່ ກະລຸນາປິດບິນ ຫຼື ລ້າງໂຕະກ່ອນ' });
      return;
    }
    if (!isTakeawayTableId(tableId) && db.tables.filter((t) => !isTakeawayTableId(t.tableId)).length <= 1) {
      res.status(400).json({ error: 'ຕ້ອງມີໂຕະນັ່ງຢ່າງໜ້ອຍ 1 ໂຕະ' });
      return;
    }

    db.tables = db.tables.filter((t) => t.tableId !== tableId);
    if (db.customerDisplay.activeTableId === tableId && db.tables[0]) {
      syncCustomerDisplayFromTable(db.tables[0].tableId);
    }

    saveDb(db);
    const state = getPublicState();
    broadcastEvent('state:updated', state);
    res.json(state);
  });

  // Credit / Debt Tab System ("ຕິດໜີ້ໃນລະບົບແລ້ວມາຈ່າຍນຳຫຼັງ")
  app.post('/api/tables/:tableId/credit', (req: Request, res: Response) => {
    if (!requireActiveLicense(res)) return;
    const { tableId } = req.params;
    const { customerName, customerPhone, dueDate, note, skipMissing } = req.body as {
      customerName?: string;
      customerPhone?: string;
      dueDate?: string;
      note?: string;
      skipMissing?: boolean;
    };

    const resolvedName = customerName?.trim() || (skipMissing ? 'ລູກຄ້າຕິດໜີ້' : '');
    if (!resolvedName) {
      res.status(400).json({ error: 'ກະລຸນາໃສ່ຊື່ລູກຄ້າທີ່ຕິດໜີ້' });
      return;
    }

    const debt = recordTableDebt(tableId, {
      customerName: resolvedName,
      customerPhone,
      dueDate,
      note,
    });
    if (!debt) {
      res.status(400).json({ error: 'ໂຕະນີ້ຍັງບໍ່ມີລາຍການອາຫານ' });
      return;
    }

    const state = getPublicState();
    broadcastEvent('state:updated', state);
    res.json({ debt, state });
  });

  app.post('/api/debts/:debtId/pay', (req: Request, res: Response) => {
    if (!requireActiveLicense(res)) return;
    const { debtId } = req.params;
    const { paymentMethod, bank, referenceId } = req.body as {
      paymentMethod: 'CASH' | 'TRANSFER';
      bank?: BankCode;
      referenceId?: string;
    };

    const result = settleDebtRecord(debtId, paymentMethod === 'TRANSFER' ? 'TRANSFER' : 'CASH', {
      bank,
      referenceId,
    });
    if (!result) {
      res.status(404).json({ error: 'ບໍ່ພົບບິນຕິດໜີ້ທີ່ຍັງບໍ່ຊຳລະ' });
      return;
    }

    const state = getPublicState();
    broadcastEvent('state:updated', state);
    res.json({ debt: result.debt, receipt: result.receipt, state });
  });

  // Shop settings & QR profiles
  app.post('/api/settings', (req: Request, res: Response) => {
    if (!requireActiveLicense(res)) return;
    const partial = req.body as Partial<ShopSettings>;
    const discountSettingChanged =
      partial.defaultDiscountValue !== undefined || partial.defaultDiscountType !== undefined;
    const nextDefaultPct =
      partial.defaultDiscountValue !== undefined
        ? Math.min(100, Math.max(0, Number(partial.defaultDiscountValue) || 0))
        : Math.min(100, Math.max(0, Number(db.settings.defaultDiscountValue || 0)));
    db.settings = {
      ...db.settings,
      ...partial,
      defaultDiscountType: 'PERCENT',
      defaultDiscountValue: nextDefaultPct,
      qrProfiles: partial.qrProfiles ?? db.settings.qrProfiles,
    };
    if (discountSettingChanged) {
      for (const table of db.tables) {
        if (table.items.length === 0) continue;
        if (table.discountType === 'AMOUNT') {
          const legacyAmt = Math.max(0, Math.round(table.discountValue || 0));
          table.extraDiscountAmount = legacyAmt > 0 ? legacyAmt : table.extraDiscountAmount;
        }
        if (nextDefaultPct > 0) {
          table.discountType = 'PERCENT';
          table.discountValue = nextDefaultPct;
        } else {
          table.discountType = undefined;
          table.discountValue = undefined;
        }
        const s = computeBillSummary(table);
        table.discountAmount = s.discountAmount > 0 ? s.discountAmount : undefined;
        table.updatedAt = new Date().toISOString();
      }
      if (db.customerDisplay.activeTableId) {
        syncCustomerDisplayFromTable(db.customerDisplay.activeTableId);
      }
    }
    saveDb(db);
    const state = getPublicState();
    broadcastEvent('state:updated', state);
    res.json(state);
  });

  // Real-time Bank Notification / Android MacroDroid Webhook
  app.post('/api/payments/webhook', async (req: Request, res: Response) => {
    const lic = computeLicenseState();
    if (lic.isExpired || (lic.requireInstallGate && !lic.installed)) {
      res.status(403).json({ error: 'License expired or locked' });
      return;
    }

    const secretHeader = req.headers['x-webhook-secret'] as string | undefined;
    const body = req.body as {
      secret?: string;
      bank?: string;
      amount?: number | string;
      senderName?: string;
      sender?: string;
      referenceId?: string;
      ref?: string;
      title?: string;
      text?: string;
      message?: string;
      package?: string;
      source?: 'webhook' | 'simulator';
      tableId?: string;
    };

    const providedSecret = secretHeader || body.secret;
    if (db.settings.webhookSecret && providedSecret !== db.settings.webhookSecret) {
      res.status(401).json({ error: 'Invalid webhook secret' });
      return;
    }

    const rawMessage = [body.title, body.text, body.message].filter(Boolean).join(' — ');
    const bank: BankCode = body.bank
      ? detectBankFromText(body.bank, body.package)
      : detectBankFromText(rawMessage, body.package);

    let amount = 0;
    if (typeof body.amount === 'number') {
      amount = Math.round(body.amount);
    } else if (typeof body.amount === 'string') {
      amount = Number(body.amount.replace(/[.,\s]/g, '')) || 0;
    }
    if (amount <= 0 && rawMessage) {
      amount = parseAmountFromText(rawMessage);
    }

    if (amount <= 0) {
      res.status(400).json({ error: 'ບໍ່ພົບຈຳນວນເງິນໃນຂໍ້ຄວາມແຈ້ງເຕືອນ' });
      return;
    }

    const referenceId =
      body.referenceId ||
      body.ref ||
      `${bank}-${Date.now().toString().slice(-6)}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

    if (db.usedReferenceIds.includes(referenceId)) {
      res.status(200).json({ duplicate: true, message: 'Already processed', state: getPublicState() });
      return;
    }
    db.usedReferenceIds.push(referenceId);

    // Try matching an open table with the exact same totalAmount (preferring active customerDisplay table)
    let matchedTable = body.tableId
      ? db.tables.find((t) => t.tableId === body.tableId && t.items.length > 0)
      : undefined;

    if (!matchedTable && db.customerDisplay.activeTableId) {
      const displayTable = db.tables.find((t) => t.tableId === db.customerDisplay.activeTableId);
      if (displayTable && computeBillSummary(displayTable).netDue === amount) {
        matchedTable = displayTable;
      }
    }
    if (!matchedTable) {
      matchedTable = db.tables.find((t) => t.items.length > 0 && computeBillSummary(t).netDue === amount);
    }

    const transfer: IncomingTransfer = {
      id: `tx-${crypto.randomUUID().slice(0, 8)}`,
      bank,
      amount,
      senderName: body.senderName || body.sender || 'ລູກຄ້າໂອນຜ່ານ QR',
      referenceId,
      rawMessage: rawMessage || `ຮັບເງິນໂອນເຂົ້າ ${bank} ຈຳນວນ ${amount.toLocaleString()} LAK`,
      receivedAt: new Date().toISOString(),
      matchedTableId: matchedTable?.tableId,
      status: 'new',
      source: body.source === 'simulator' ? 'simulator' : 'webhook',
    };

    db.transfers.unshift(transfer);
    db.customerDisplay.latestPayment = transfer;
    db.customerDisplay.updatedAt = new Date().toISOString();
    saveDb(db);

    const state = getPublicState();
    broadcastEvent('payment:received', { transfer, state });
    broadcastEvent('state:updated', state);

    res.json({ ok: true, transfer, state });
  });

  // Match an incoming transfer to a table & finalize receipt
  app.post('/api/payments/:transferId/match', (req: Request, res: Response) => {
    if (!requireActiveLicense(res)) return;
    const { transferId } = req.params;
    const { tableId, customerName, note } = req.body as {
      tableId: string;
      customerName?: string;
      note?: string;
    };
    const transfer = db.transfers.find((tr) => tr.id === transferId);
    if (!transfer) {
      res.status(404).json({ error: 'ບໍ່ພົບລາຍການໂອນເງິນ' });
      return;
    }

    const matchResult = completeTableCheckout(tableId, 'TRANSFER', {
      bank: transfer.bank,
      referenceId: transfer.referenceId,
      slipImageDataUrl: transfer.slipImageDataUrl,
      transferId: transfer.id,
      customerName: customerName || transfer.senderName,
      note,
    });

    if (!matchResult) {
      transfer.status = 'matched';
      transfer.matchedTableId = tableId;
      saveDb(db);
      const state = getPublicState();
      broadcastEvent('state:updated', state);
      res.json({ receipt: null, state });
      return;
    }

    const state = getPublicState();
    broadcastEvent('state:updated', state);
    res.json({ receipt: matchResult.receipt, state });
  });

  // AI Slip Verification (Upload BCEL / LDB / JDB bank slip image)
  app.post('/api/payments/verify-slip', async (req: Request, res: Response) => {
    if (!requireActiveLicense(res)) return;
    if (!process.env.GEMINI_API_KEY) {
      res.status(500).json({ error: 'GEMINI_API_KEY ຍັງບໍ່ໄດ້ຕັ້ງຄ່າໃນ Secrets panel' });
      return;
    }

    const { imageBase64, mimeType, tableId, autoCheckout } = req.body as {
      imageBase64: string;
      mimeType: string;
      tableId?: string;
      autoCheckout?: boolean;
    };

    if (!imageBase64 || !mimeType) {
      res.status(400).json({ error: 'ກະລຸນາແນບຮູບສະລິບໂອນເງິນ' });
      return;
    }

    try {
      const slipInput = [
        {
          type: 'image' as const,
          mime_type: mimeType,
          data: imageBase64,
        },
        {
          type: 'text' as const,
          text: 'Examine this image carefully. Determine if it is a Lao bank transfer slip (such as BCEL One, LDB Trust, JDB, APB, or LAOQR receipt). Extract the bank code (BCEL, LDB, JDB, or OTHER), exact transfer amount as an integer number in LAK, reference/transaction ID, sender name, receiver name, and date/time text.',
        },
      ];
      const slipSchema = {
        type: 'text' as const,
        mime_type: 'application/json' as const,
        schema: {
          type: 'object',
          properties: {
            isBankSlip: { type: 'boolean' },
            bank: { type: 'string', enum: ['BCEL', 'LDB', 'JDB', 'OTHER'] },
            amount: { type: 'number' },
            referenceId: { type: 'string' },
            senderName: { type: 'string' },
            receiverName: { type: 'string' },
            timestampText: { type: 'string' },
            summaryLao: { type: 'string' },
          },
          required: ['isBankSlip', 'bank', 'amount', 'referenceId', 'summaryLao'],
        },
      };

      const interaction = await ai.interactions.create({
        model: 'gemini-3.5-flash-lite',
        input: slipInput,
        generation_config: { thinking_level: 'minimal' },
        response_format: slipSchema,
        store: false,
      });

      const parsed = JSON.parse(interaction.output_text || '{}') as {
        isBankSlip: boolean;
        bank: BankCode;
        amount: number;
        referenceId: string;
        senderName?: string;
        receiverName?: string;
        timestampText?: string;
        summaryLao: string;
      };

      if (!parsed.isBankSlip || !parsed.amount || parsed.amount <= 0) {
        res.status(400).json({
          error: 'ຮູບພາບນີ້ບໍ່ແມ່ນສະລິບໂອນເງິນທະນາຄານ ຫຼື ບໍ່ສາມາດອ່ານຍອດເງິນໄດ້',
        });
        return;
      }

      const refId =
        parsed.referenceId?.trim() ||
        `SLIP-${Date.now().toString().slice(-6)}-${crypto.randomBytes(2).toString('hex')}`;

      if (db.usedReferenceIds.includes(refId)) {
        res.status(409).json({
          error: `ສະລິບເລກອ້າງອີງ "${refId}" ນີ້ເຄີຍໃຊ້ແລ້ວ! ກະລຸນາກວດສອບເພື່ອປ້ອງກັນສະລິບຊ້ຳ.`,
        });
        return;
      }

      db.usedReferenceIds.push(refId);
      const slipDataUrl = `data:${mimeType};base64,${imageBase64}`;

      const transfer: IncomingTransfer = {
        id: `tx-${crypto.randomUUID().slice(0, 8)}`,
        bank: parsed.bank || 'OTHER',
        amount: Math.round(parsed.amount),
        senderName: parsed.senderName || 'ລູກຄ້າໂອນຜ່ານສະລິບ',
        referenceId: refId,
        rawMessage: parsed.summaryLao,
        slipImageDataUrl: slipDataUrl,
        receivedAt: new Date().toISOString(),
        matchedTableId: tableId,
        status: autoCheckout && tableId ? 'matched' : 'new',
        source: 'slip_ai',
      };

      db.transfers.unshift(transfer);
      db.customerDisplay.latestPayment = transfer;
      db.customerDisplay.updatedAt = new Date().toISOString();

      let receipt: SalesReceipt | null = null;
      if (autoCheckout && tableId) {
        const resCheckout = completeTableCheckout(tableId, 'TRANSFER', {
          bank: transfer.bank,
          referenceId: transfer.referenceId,
          slipImageDataUrl: slipDataUrl,
          transferId: transfer.id,
        });
        receipt = resCheckout?.receipt || null;
      } else {
        saveDb(db);
      }

      const state = getPublicState();
      broadcastEvent('payment:received', { transfer, state });
      broadcastEvent('state:updated', state);

      res.json({ ok: true, transfer, receipt, parsed, state });
    } catch (err) {
      console.error('Slip verification error:', err);
      res.status(500).json({ error: 'ການກວດສອບສະລິບດ້ວຍ AI ຂັດຂ້ອງ ກະລຸນາລອງໃໝ່' });
    }
  });

  function normalizeTableId(raw?: string, fallback = 'TAKEAWAY'): string {
    if (!raw) return fallback;
    const trimmed = raw.trim();
    const upper = trimmed.toUpperCase();
    const byId = db.tables.find((t) => t.tableId.toUpperCase() === upper);
    if (byId) return byId.tableId;
    const taQueueMatch = upper.match(/^TAKEAWAY[-_\s]?(\d+)$/);
    if (taQueueMatch) {
      const q = Math.max(1, Number(taQueueMatch[1]));
      return ensureTakeawayQueue(q).tableId;
    }
    if (/ກັບບ້ານ|ຊື້ກັບ|ບໍ່ນັ່ງ|ໃສ່ຖົງ|takeaway|walk/i.test(trimmed)) {
      const qMatch = trimmed.match(/(?:ຜູ້ທີ|ຄົນທີ|ຄິວທີ|ຄິວ|ລຳດັບ|ເບີ|no\.?|#)?\s*(\d+)/i);
      if (qMatch) {
        const q = Math.max(1, Number(qMatch[1]));
        return ensureTakeawayQueue(q).tableId;
      }
      return ensureTakeawayQueue(1).tableId;
    }
    const byLabel = db.tables.find(
      (t) =>
        t.label.toLowerCase() === trimmed.toLowerCase() ||
        trimmed.toLowerCase().includes(t.label.toLowerCase()) ||
        t.label.toLowerCase().includes(trimmed.toLowerCase())
    );
    if (byLabel) return byLabel.tableId;
    const numMatch = trimmed.match(/(\d+)/);
    if (numMatch) {
      const candidate = `T${numMatch[1]}`;
      if (db.tables.some((t) => t.tableId === candidate)) return candidate;
    }
    return db.tables.some((t) => t.tableId === fallback)
      ? fallback
      : db.tables[0]?.tableId || 'T1';
  }

  function resolveCategoryId(rawCat?: string, autoCreateLabel?: string): string {
    if (rawCat) {
      const q = rawCat.trim().toLowerCase();
      const found = db.categories.find(
        (c) => c.id.toLowerCase() === q || c.label.toLowerCase().includes(q) || q.includes(c.label.toLowerCase())
      );
      if (found) return found.id;
    }
    if (autoCreateLabel?.trim()) {
      const clean = autoCreateLabel.trim();
      const foundByLabel = db.categories.find(
        (c) => c.label.toLowerCase() === clean.toLowerCase() || c.label.toLowerCase().includes(clean.toLowerCase())
      );
      if (foundByLabel) return foundByLabel.id;
      const newCat: CategoryItem = {
        id: `cat-${crypto.randomUUID().slice(0, 6)}`,
        label: clean,
      };
      db.categories.push(newCat);
      db.menuCustomized = true;
      return newCat.id;
    }
    return db.categories.find((c) => c.id === 'custom')?.id || db.categories[0]?.id || 'custom';
  }

  function resolveCategoryFilter(rawCat?: string): string {
    if (!rawCat || /all|ທັງໝົດ/i.test(rawCat.trim())) return 'all';
    const q = rawCat.trim().toLowerCase();
    const found = db.categories.find(
      (c) => c.id.toLowerCase() === q || c.label.toLowerCase().includes(q)
    );
    return found ? found.id : 'all';
  }

  function isForbiddenSystemAboutIntent(text: string): boolean {
    return /ກ່ຽວກັບລະບົບ|ປັບປຸງລະບົບ|ຕໍ່ອາຍຸແອັບ|ຕໍ່ອາຍຸລະບົບ|ລະຫັດຜູ້ສ້າງ|ລະຫັດຕິດຕັ້ງ|ອາຍຸການໃຊ້ງານ|about\s*system|license|renewal/i.test(
      text
    );
  }

  async function executePosActions(
    rawActions: VoiceCommandAction[],
    defaultTableId = 'T1',
    currentDraft?: ReportDraft | null
  ) {
    const executedSummary: string[] = [];
    const actionDetails: Array<Record<string, unknown>> = [];
    const uiDirectives: UiCommandDirective[] = [];
    let focusTableId: string | undefined;
    let workingDraft: ReportDraft | null = currentDraft || null;
    let dbDirty = false;
    const dirtyCustomerTableIds = new Set<string>();

    for (let i = 0; i < (rawActions || []).length; i++) {
      const action = rawActions[i];

      // STRICT SECURITY GUARD: Voice may NEVER enter or trigger Settings -> About System / License
      if (
        action.type === 'NAVIGATE_PAGE' &&
        (String(action.settingsSubTab || '').toLowerCase() === 'about' ||
          String(action.settingsSubTab || '').toLowerCase() === 'system' ||
          String(action.settingsSubTab || '').toLowerCase() === 'license')
      ) {
        uiDirectives.push({ blockedSystemAccess: true });
        actionDetails.push({
          action: 'NAVIGATE_PAGE',
          status: 'FORBIDDEN_SYSTEM_ABOUT',
          message: 'ບໍ່ອະນຸຍາດໃຫ້ສັ່ງສຽງເຂົ້າໜ້າ ກ່ຽວກັບລະບົບ',
        });
        continue;
      }

      if (action.type === 'NAVIGATE_PAGE') {
        const safeSubTab =
          action.settingsSubTab && action.settingsSubTab !== 'about'
            ? action.settingsSubTab
            : undefined;
        const directive: UiCommandDirective = {
          page: action.page,
          settingsSubTab: safeSubTab,
          receiptsSubTab: action.receiptsSubTab,
        };
        uiDirectives.push(directive);
        const pageLabel =
          action.page === 'home'
            ? 'ໜ້າຫຼັກລວມເມນູ'
            : action.page === 'customer'
              ? 'ຈໍລູກຄ້າ & QR'
              : action.page === 'receipts'
                ? action.receiptsSubTab === 'debts'
                  ? 'ບິນຕິດໜີ້'
                  : 'ປະຫວັດບິນ & ໜີ້'
                : action.page === 'settings'
                  ? `ຕັ້ງຄ່າ (${safeSubTab || 'ຮ້ານ'})`
                  : 'ໜ້າຮ້ານ';
        executedSummary.push(`ເປີດໜ້າ ${pageLabel}`);
        actionDetails.push({ action: 'NAVIGATE_PAGE', ...directive });
        continue;
      }

      if (action.type === 'SELECT_TABLE') {
        const targetId = normalizeTableId(action.tableId, defaultTableId);
        const tbl = db.tables.find((t) => t.tableId === targetId);
        if (tbl) {
          focusTableId = tbl.tableId;
          uiDirectives.push({ page: 'pos', selectedTableId: tbl.tableId });
          executedSummary.push(`ເລືອກ ${tbl.label}`);
          actionDetails.push({
            action: 'SELECT_TABLE',
            tableId: tbl.tableId,
            label: tbl.label,
            totalLak: computeTableTotal(tbl.items),
          });
        } else {
          actionDetails.push({
            action: 'SELECT_TABLE',
            status: 'NOT_FOUND',
            tableId: action.tableId,
          });
        }
        continue;
      }

      if (action.type === 'FILTER_MENU_CATEGORY') {
        const catId = resolveCategoryFilter(action.category || action.categoryName);
        uiDirectives.push({ page: 'pos', menuCategory: catId });
        const catLabel =
          catId === 'all'
            ? 'ທັງໝົດ'
            : db.categories.find((c) => c.id === catId)?.label || catId;
        executedSummary.push(`ກອງໝວດໝູ່: ${catLabel}`);
        actionDetails.push({ action: 'FILTER_MENU_CATEGORY', menuCategory: catId });
        continue;
      }

      if (action.type === 'OPEN_DISPLAY_SCREEN') {
        const mode: 'customer' | 'transfers' | 'menu' =
          action.screenMode === 'transfers'
            ? 'transfers'
            : action.screenMode === 'menu'
              ? 'menu'
              : 'customer';
        uiDirectives.push({ openDisplayScreen: mode });
        const screenLabel =
          mode === 'customer'
            ? 'ຈໍ 1: ບິນລູກຄ້າ'
            : mode === 'transfers'
              ? 'ຈໍ 2: ເງິນໂອນ'
              : 'ຈໍ 3: ເມນູ';
        executedSummary.push(`ເປີດ ${screenLabel}`);
        actionDetails.push({ action: 'OPEN_DISPLAY_SCREEN', status: 'OPENED', screenMode: mode });
        continue;
      }

      if (action.type === 'OPEN_MODAL') {
        const modalName = action.modal || 'none';
        uiDirectives.push({ openModal: modalName });
        executedSummary.push(`ຈັດການໜ້າຕ່າງ: ${modalName}`);
        if (modalName === 'cash_checkout') {
          const targetTbl = db.tables.find((t) => t.tableId === defaultTableId);
          const totalLak = targetTbl ? computeBillSummary(targetTbl).netDue : 0;
          actionDetails.push({
            action: 'OPEN_MODAL',
            modal: modalName,
            tableId: defaultTableId,
            tableLabel: targetTbl?.label || defaultTableId,
            totalLak,
            totalLao: `${numberToLaoWords(totalLak)}ກີບ`,
            mustAskBeforeCheckout: true,
            confirmationPromptLao: `ເປີດໜ້າຮັບເງິນສົດ ${targetTbl?.label || defaultTableId} (${numberToLaoWords(totalLak)}ກີບ) ແລ້ວເຈົ້າ. ໄດ້ຮັບເງິນສົດຄົບລະບໍເຈົ້າ? ຖ້າຄົບແລ້ວໃຫ້ຂ້ອຍບັນທຶກບິນເລີຍບໍ?`,
          });
        } else if (modalName === 'credit') {
          const targetTbl = db.tables.find((t) => t.tableId === defaultTableId);
          const totalLak = targetTbl ? computeBillSummary(targetTbl).netDue : 0;
          actionDetails.push({
            action: 'OPEN_MODAL',
            modal: modalName,
            tableId: defaultTableId,
            tableLabel: targetTbl?.label || defaultTableId,
            totalLak,
            totalLao: `${numberToLaoWords(totalLak)}ກີບ`,
            mustAskBeforeCheckout: true,
            confirmationPromptLao: `ເປີດໜ້າຕິດໜີ້ ${targetTbl?.label || defaultTableId} (${numberToLaoWords(totalLak)}ກີບ) ແລ້ວເຈົ້າ. ຂໍຊື່ລູກຄ້າ, ເບີໂທ ແລະ ກຳນົດມື້ຈະມາຈ່າຍແດ່ເຈົ້າ (ຖ້າບໍ່ມີບອກ ຂ້າມ ໄດ້). ກວດຄົບແລ້ວໃຫ້ຂ້ອຍບັນທຶກບິນຕິດໜີ້ເລີຍບໍ?`,
          });
        } else {
          actionDetails.push({ action: 'OPEN_MODAL', modal: modalName });
        }
        continue;
      }

      if (action.type === 'SELECT_BANK') {
        const bank = action.bank || 'BCEL';
        db.customerDisplay.selectedBank = bank;
        db.customerDisplay.updatedAt = new Date().toISOString();
        dbDirty = true;
        executedSummary.push(`ເລືອກ QR ${bank}`);
        actionDetails.push({ action: 'SELECT_BANK', bank });
        continue;
      }

      if (action.type === 'OPEN_QR_CHECKOUT') {
        const targetId = normalizeTableId(action.tableId, defaultTableId);
        const targetTbl = db.tables.find((t) => t.tableId === targetId);
        const totalLak = targetTbl ? computeBillSummary(targetTbl).netDue : 0;
        syncCustomerDisplayFromTable(targetId);
        if (action.bank) {
          db.customerDisplay.selectedBank = action.bank;
        }
        db.customerDisplay.latestPayment = null;
        db.customerDisplay.updatedAt = new Date().toISOString();
        dbDirty = true;
        focusTableId = targetId;
        const selectedBank = action.bank || db.customerDisplay.selectedBank;
        uiDirectives.push({
          page: 'pos',
          selectedTableId: targetId,
          openQrCheckout: true,
        });
        executedSummary.push(`ເປີດໜ້າສະແກນ QR ${selectedBank}`);
        actionDetails.push({
          action: 'OPEN_QR_CHECKOUT',
          tableId: targetId,
          tableLabel: targetTbl?.label || targetId,
          bank: selectedBank,
          totalLak,
          totalLao: `${numberToLaoWords(totalLak)}ກີບ`,
          mustAskBeforeCheckout: true,
          confirmationPromptLao: `ເປີດໜ້າຍອດຕ້ອງໂອນ ${targetTbl?.label || targetId} (${numberToLaoWords(totalLak)}ກີບ) ແລ້ວເຈົ້າ. ເຫັນລາຍການໂອນເຂົ້າຄົບລະບໍເຈົ້າ? ຖ້າຄົບແລ້ວໃຫ້ຂ້ອຍບັນທຶກບິນເລີຍບໍ?`,
          promptHint: 'ເຫັນລາຍການໂອນເຂົ້າຄົບລະບໍເຈົ້າ? ຖ້າຄົບແລ້ວໃຫ້ຂ້ອຍບັນທຶກບິນເລີຍບໍ?',
        });
        continue;
      }

      if (action.type === 'CLEAR_LATEST_PAYMENT') {
        db.customerDisplay.latestPayment = null;
        db.customerDisplay.updatedAt = new Date().toISOString();
        dbDirty = true;
        executedSummary.push('ປິດແຈ້ງເຕືອນເງິນໂອນຫຼ້າສຸດ');
        actionDetails.push({ action: 'CLEAR_LATEST_PAYMENT' });
        continue;
      }

      if (action.type === 'MATCH_TRANSFER') {
        const targetId = normalizeTableId(action.tableId, defaultTableId);
        const tx = action.transferId
          ? db.transfers.find((t) => t.id === action.transferId)
          : db.transfers.find((t) => t.status === 'new');
        if (!tx) {
          actionDetails.push({ action: 'MATCH_TRANSFER', status: 'NO_NEW_TRANSFER' });
          continue;
        }
        const matchRes = completeTableCheckout(targetId, 'TRANSFER', {
          bank: tx.bank,
          referenceId: tx.referenceId,
          slipImageDataUrl: tx.slipImageDataUrl,
          transferId: tx.id,
          customerName: action.customerName || tx.senderName,
          note: action.note,
        });
        if (!matchRes) {
          tx.status = 'matched';
          tx.matchedTableId = targetId;
        }
        dbDirty = true;
        focusTableId = targetId;
        executedSummary.push(`ຕັດຍອດໂອນ ${tx.bank} (+${tx.amount.toLocaleString()} ₭) → ${targetId}`);
        actionDetails.push({
          action: 'MATCH_TRANSFER',
          status: 'MATCHED',
          tableId: targetId,
          amount: tx.amount,
          bank: tx.bank,
        });
        continue;
      }

      if (action.type === 'SIMULATE_TRANSFER') {
        const bank: BankCode = action.bank || db.customerDisplay.selectedBank || 'BCEL';
        const targetId = normalizeTableId(action.tableId, defaultTableId);
        const targetTbl = db.tables.find((t) => t.tableId === targetId);
        const fallbackAmt = targetTbl ? computeTableTotal(targetTbl.items) : 0;
        const amount = Math.max(1000, Math.round(action.amount || action.unitPrice || fallbackAmt || 50000));
        const referenceId = `${bank}-SIM-${Date.now().toString().slice(-6)}`;
        const transfer: IncomingTransfer = {
          id: `tx-${crypto.randomUUID().slice(0, 8)}`,
          bank,
          amount,
          senderName: 'ທົດສອບລູກຄ້າໂອນ',
          referenceId,
          rawMessage: `ທົດສອບເງິນເຂົ້າ ${bank} ${amount.toLocaleString()} LAK`,
          receivedAt: new Date().toISOString(),
          matchedTableId: targetTbl && targetTbl.items.length > 0 ? targetTbl.tableId : undefined,
          status: 'new',
          source: 'simulator',
        };
        db.transfers.unshift(transfer);
        db.customerDisplay.latestPayment = transfer;
        db.customerDisplay.updatedAt = new Date().toISOString();
        dbDirty = true;
        saveDb(db);
        const simState = getPublicState();
        broadcastEvent('payment:received', { transfer, state: simState });
        executedSummary.push(`ຈຳລອງເງິນເຂົ້າ ${bank}: +${amount.toLocaleString()} ₭`);
        actionDetails.push({ action: 'SIMULATE_TRANSFER', bank, amount, referenceId });
        continue;
      }

      if (action.type === 'VIEW_RECEIPT') {
        const q = (action.receiptNumber || '').trim().toLowerCase();
        const found =
          !q || q === 'latest'
            ? db.receipts[0]
            : db.receipts.find((r) => r.receiptNumber.toLowerCase().includes(q));
        if (found) {
          uiDirectives.push({
            page: 'receipts',
            receiptsSubTab: 'sales',
            viewReceiptId: found.id,
          });
          executedSummary.push(`ເປີດເບິ່ງບິນ ${found.receiptNumber}`);
          actionDetails.push({ action: 'VIEW_RECEIPT', receiptNumber: found.receiptNumber });
        } else {
          actionDetails.push({ action: 'VIEW_RECEIPT', status: 'NOT_FOUND' });
        }
        continue;
      }

      if (action.type === 'UPDATE_SETTINGS') {
        if (action.shopName?.trim()) db.settings.shopName = action.shopName.trim();
        if (action.assistantName?.trim()) db.settings.assistantName = action.assistantName.trim();
        if (action.assistantVoice) db.settings.assistantVoice = action.assistantVoice;
        if (action.assistantReplyLanguage) {
          db.settings.assistantReplyLanguage = action.assistantReplyLanguage;
        }
        if (typeof action.voiceSpeakReply === 'boolean') {
          db.settings.voiceSpeakReply = action.voiceSpeakReply;
        }
        dbDirty = true;
        executedSummary.push('ອັບເດດການຕັ້ງຄ່າຮ້ານ/ຜູ້ຊ່ວຍສຽງ');
        actionDetails.push({ action: 'UPDATE_SETTINGS', settings: db.settings });
        continue;
      }

      if (action.type === 'UPDATE_QR_PROFILE') {
        const bank = action.bank || 'BCEL';
        const profile = db.settings.qrProfiles.find((p) => p.bank === bank);
        if (profile) {
          if (action.accountName?.trim()) profile.accountName = action.accountName.trim();
          if (action.accountNumber?.trim()) profile.accountNumber = action.accountNumber.trim();
          dbDirty = true;
          executedSummary.push(`ອັບເດດບັນຊີ ${bank}`);
          actionDetails.push({ action: 'UPDATE_QR_PROFILE', status: 'UPDATED', bank });
        } else {
          actionDetails.push({ action: 'UPDATE_QR_PROFILE', status: 'NOT_FOUND', bank });
        }
        continue;
      }

      if (action.type === 'UPDATE_MENU_ITEM') {
        const found = findMenuItemFuzzy(action.itemName, action.menuItemId);
        if (!found) {
          actionDetails.push({
            action: 'UPDATE_MENU_ITEM',
            status: 'NOT_FOUND',
            itemName: action.itemName,
          });
          continue;
        }
        if (action.newItemName?.trim()) found.name = action.newItemName.trim();
        if (typeof action.unitPrice === 'number' && action.unitPrice >= 0) {
          found.price = Math.round(action.unitPrice);
        }
        if (action.category) {
          found.category = resolveCategoryId(action.category);
        }
        if (Array.isArray(action.aliases) && action.aliases.length > 0) {
          found.aliases = action.aliases.map((a) => a.trim()).filter(Boolean);
        }
        let isStockFallback = false;
        if (action.regenerateImage) {
          const imgRes = await generateDishImageResult(
            found.name,
            found.category,
            action.imageStyleHint
          );
          found.imageUrl = imgRes.imageUrl;
          isStockFallback = imgRes.isStockFallback;
        }
        db.menuCustomized = true;
        dbDirty = true;
        executedSummary.push(
          action.regenerateImage
            ? `ປ່ຽນຮູບເມນູທຳມະຊາດ: ${found.name}`
            : `ແກ້ໄຂເມນູ: ${found.name} (${found.price.toLocaleString()} ₭)`
        );
        actionDetails.push({
          action: 'UPDATE_MENU_ITEM',
          status: 'UPDATED',
          menuItemId: found.id,
          name: found.name,
          priceLak: found.price,
          regeneratedImage: Boolean(action.regenerateImage),
          isStockFallback,
        });
        continue;
      }

      if (action.type === 'DELETE_MENU_ITEM') {
        const found = findMenuItemFuzzy(action.itemName, action.menuItemId);
        if (found) {
          db.menu = db.menu.filter((m) => m.id !== found.id);
          db.menuCustomized = true;
          dbDirty = true;
          executedSummary.push(`ລຶບເມນູ: ${found.name}`);
          actionDetails.push({ action: 'DELETE_MENU_ITEM', deleted: found.name });
        } else {
          actionDetails.push({ action: 'DELETE_MENU_ITEM', status: 'NOT_FOUND' });
        }
        continue;
      }

      if (action.type === 'CREATE_CATEGORY') {
        const cleanLabel = (action.categoryName || action.itemName || '').trim();
        if (!cleanLabel) continue;
        const dup = db.categories.find(
          (c) => c.label.toLowerCase() === cleanLabel.toLowerCase()
        );
        if (!dup) {
          const newCat: CategoryItem = {
            id: `cat-${crypto.randomUUID().slice(0, 6)}`,
            label: cleanLabel,
          };
          db.categories.push(newCat);
          db.menuCustomized = true;
          dbDirty = true;
          executedSummary.push(`+ ໝວດໝູ່: ${cleanLabel}`);
          actionDetails.push({ action: 'CREATE_CATEGORY', category: newCat });
        }
        continue;
      }

      if (action.type === 'UPDATE_CATEGORY') {
        const oldQ = (action.categoryName || action.category || '').trim().toLowerCase();
        const newLabel = (action.newCategoryName || '').trim();
        const found = db.categories.find(
          (c) => c.id.toLowerCase() === oldQ || c.label.toLowerCase().includes(oldQ)
        );
        if (found && newLabel) {
          const prev = found.label;
          found.label = newLabel;
          db.menuCustomized = true;
          dbDirty = true;
          executedSummary.push(`ປ່ຽນຊື່ໝວດໝູ່: ${prev} → ${newLabel}`);
          actionDetails.push({ action: 'UPDATE_CATEGORY', id: found.id, label: newLabel });
        }
        continue;
      }

      if (action.type === 'DELETE_CATEGORY') {
        const oldQ = (action.categoryName || action.category || '').trim().toLowerCase();
        const found = db.categories.find(
          (c) => c.id.toLowerCase() === oldQ || c.label.toLowerCase().includes(oldQ)
        );
        if (found && db.categories.length > 1) {
          const remaining = db.categories.filter((c) => c.id !== found.id);
          const fallbackCat = remaining.find((c) => c.id === 'custom')?.id || remaining[0].id;
          db.categories = remaining;
          for (const m of db.menu) {
            if (m.category === found.id) m.category = fallbackCat;
          }
          db.menuCustomized = true;
          dbDirty = true;
          executedSummary.push(`ລຶບໝວດໝູ່: ${found.label}`);
          actionDetails.push({ action: 'DELETE_CATEGORY', deleted: found.label });
        }
        continue;
      }

      if (action.type === 'CREATE_TABLE') {
        const existingNumbers = db.tables
          .map((t) => {
            const m = t.tableId.match(/^T(\d+)$/);
            return m ? Number(m[1]) : 0;
          })
          .filter((n) => n > 0);
        const nextNum = (existingNumbers.length > 0 ? Math.max(...existingNumbers) : 0) + 1;
        const newId = `T${nextNum}`;
        const newLabel = (action.tableLabel || '').trim() || `ໂຕະ ${nextNum}`;
        const takeawayIdx = db.tables.findIndex((t) => t.tableId === 'TAKEAWAY');
        const newTable: TableBill = {
          tableId: newId,
          label: newLabel,
          items: [],
          updatedAt: new Date().toISOString(),
        };
        if (takeawayIdx !== -1) db.tables.splice(takeawayIdx, 0, newTable);
        else db.tables.push(newTable);
        dbDirty = true;
        focusTableId = newId;
        executedSummary.push(`+ ເພີ່ມ ${newLabel}`);
        actionDetails.push({ action: 'CREATE_TABLE', tableId: newId, label: newLabel });
        continue;
      }

      if (action.type === 'UPDATE_TABLE') {
        const explicitQuery = (action.tableId || '').trim();
        const targetId = explicitQuery
          ? normalizeTableId(explicitQuery, '')
          : defaultTableId;
        const qLower = explicitQuery.toLowerCase();
        const tbl =
          db.tables.find((t) => t.tableId === targetId) ||
          (qLower
            ? db.tables.find(
                (t) =>
                  t.tableId.toLowerCase() === qLower ||
                  t.label.toLowerCase().includes(qLower)
              )
            : undefined);
        if (tbl && action.tableLabel?.trim()) {
          const prev = tbl.label;
          tbl.label = action.tableLabel.trim();
          tbl.updatedAt = new Date().toISOString();
          if (db.customerDisplay.activeTableId === tbl.tableId) {
            db.customerDisplay.activeTableLabel = tbl.label;
          }
          dbDirty = true;
          executedSummary.push(`ປ່ຽນຊື່ ${prev} → ${tbl.label}`);
          actionDetails.push({
            action: 'UPDATE_TABLE',
            status: 'UPDATED',
            tableId: tbl.tableId,
            label: tbl.label,
          });
        } else {
          actionDetails.push({
            action: 'UPDATE_TABLE',
            status: !tbl ? 'NOT_FOUND' : 'MISSING_NEW_LABEL',
            tableId: action.tableId,
          });
        }
        continue;
      }

      if (action.type === 'DELETE_TABLE') {
        const targetId = normalizeTableId(action.tableId, defaultTableId);
        const tbl = db.tables.find((t) => t.tableId === targetId);
        if (
          tbl &&
          tbl.tableId !== 'TAKEAWAY' &&
          tbl.items.length === 0 &&
          db.tables.filter((t) => t.tableId !== 'TAKEAWAY').length > 1
        ) {
          db.tables = db.tables.filter((t) => t.tableId !== tbl.tableId);
          dbDirty = true;
          executedSummary.push(`ລຶບ ${tbl.label}`);
          actionDetails.push({ action: 'DELETE_TABLE', deleted: tbl.label });
        } else {
          actionDetails.push({
            action: 'DELETE_TABLE',
            status: 'CANNOT_DELETE',
            message: tbl?.items.length ? 'ໂຕະຍັງມີບິນຄ້າງຢູ່' : 'ລຶບໂຕະນີ້ບໍ່ໄດ້',
          });
        }
        continue;
      }

      const targetId = normalizeTableId(action.tableId, defaultTableId);
      const table = db.tables.find((t) => t.tableId === targetId);

      if (action.type === 'SET_MENU_DISPLAY_LANGUAGE' && action.menuDisplayLanguage) {
        const lang = action.menuDisplayLanguage as MenuDisplayLang;
        if (lang in MENU_LANG_NAMES) {
          const count = await applyMenuDisplayLanguage(lang, 'menu');
          executedSummary.push(`ປ່ຽນພາສາຊື່ເມນູເປັນ ${MENU_LANG_NAMES[lang]}`);
          actionDetails.push({
            action: 'SET_MENU_DISPLAY_LANGUAGE',
            status: 'UPDATED',
            lang,
            translatedCount: count,
          });
        }
        continue;
      }

      if (
        action.type === 'SET_BILL_DISPLAY_LANGUAGE' &&
        (action.billDisplayLanguage || action.menuDisplayLanguage)
      ) {
        const lang = (action.billDisplayLanguage || action.menuDisplayLanguage) as MenuDisplayLang;
        if (lang in MENU_LANG_NAMES) {
          const count = await applyMenuDisplayLanguage(lang, 'bill');
          executedSummary.push(`ປ່ຽນພາສາບິນເປັນ ${MENU_LANG_NAMES[lang]}`);
          actionDetails.push({
            action: 'SET_BILL_DISPLAY_LANGUAGE',
            status: 'UPDATED',
            lang,
            translatedCount: count,
          });
        }
        continue;
      }

      if (action.type === 'VOICE_PANEL_MODE') {
        const mode = action.panelMode || 'fullscreen';
        uiDirectives.push({ voicePanelMode: mode });
        executedSummary.push(
          mode === 'fullscreen'
            ? 'ຂະຫຍາຍໜ້າຜູ້ຊ່ວຍສຽງເຕັມຈໍ'
            : mode === 'minimize'
              ? 'ພັກໜ້າຈໍລາຍງານລົງ'
              : mode === 'close'
                ? 'ປິດໜ້າຜູ້ຊ່ວຍສຽງ'
                : 'ເປີດໜ້າຜູ້ຊ່ວຍສຽງ'
        );
        actionDetails.push({ action: 'VOICE_PANEL_MODE', panelMode: mode });
        continue;
      }

      if (action.type === 'SCROLL_SCREEN') {
        const direction =
          action.scrollDirection === 'up' ||
          action.scrollDirection === 'top' ||
          action.scrollDirection === 'bottom'
            ? action.scrollDirection
            : 'down';
        const target =
          action.scrollTarget === 'page' ||
          action.scrollTarget === 'report' ||
          action.scrollTarget === 'chat' ||
          action.scrollTarget === 'bill' ||
          action.scrollTarget === 'modal'
            ? action.scrollTarget
            : 'auto';
        const amount =
          action.scrollAmount === 'small' || action.scrollAmount === 'large'
            ? action.scrollAmount
            : 'normal';
        uiDirectives.push({
          scrollAction: { direction, target, amount },
        });
        const label =
          direction === 'top'
            ? 'ເລື່ອນຂຶ້ນເທິງສຸດ'
            : direction === 'bottom'
              ? 'ເລື່ອນລົງລຸ່ມສຸດ'
              : direction === 'up'
                ? 'ເລື່ອນໜ້າຈໍຂຶ້ນ'
                : 'ເລື່ອນໜ້າຈໍລົງ';
        executedSummary.push(label);
        actionDetails.push({ action: 'SCROLL_SCREEN', direction, target, amount });
        continue;
      }

      if (action.type === 'CREATE_TAKEAWAY_QUEUE') {
        const queue = createNextTakeawayQueue();
        focusTableId = queue.tableId;
        dbDirty = true;
        dirtyCustomerTableIds.add(queue.tableId);
        uiDirectives.push({ page: 'pos', selectedTableId: queue.tableId });
        executedSummary.push(`ເປີດຄິວ ${queue.label}`);
        actionDetails.push({
          action: 'CREATE_TAKEAWAY_QUEUE',
          tableId: queue.tableId,
          label: queue.label,
        });
        continue;
      }

      if (action.type === 'DRAFT_REPORT') {
        const draft = buildReportDraftData({
          reportType: action.reportType || 'sales',
          period: action.reportPeriod || 'today',
          overdueDays: action.overdueDays,
          title: action.reportTitle,
          customerFilter: action.customerName,
          note: action.note,
        });
        workingDraft = draft;
        uiDirectives.push({
          voicePanelMode: 'fullscreen',
          reportDraft: draft,
        });
        executedSummary.push(`ຮ່າງບົດລາຍງານ: ${draft.title} (ຍັງບໍ່ທັນບັນທຶກເປັນໄຟລ໌)`);
        actionDetails.push({
          action: 'DRAFT_REPORT',
          status: 'DRAFT_READY',
          title: draft.title,
          rowCount: draft.rows.length,
          savedAsFile: false,
        });
        continue;
      }

      if (action.type === 'UPDATE_REPORT_DRAFT') {
        const base = workingDraft || buildReportDraftData({ reportType: 'sales', period: 'today' });
        const nextType = action.reportType || base.reportType;
        const nextPeriod = action.reportPeriod || base.period;
        const nextOverdueDays =
          typeof action.overdueDays === 'number' ? action.overdueDays : base.overdueDays;
        const nextCustomer =
          action.customerName !== undefined ? action.customerName : base.customerFilter;
        const rebuilt = buildReportDraftData({
          reportType: nextType,
          period: nextPeriod,
          overdueDays: nextOverdueDays,
          title: action.reportTitle?.trim() || base.title,
          customerFilter: nextCustomer,
          note: action.note?.trim() || base.note,
        });
        workingDraft = rebuilt;
        uiDirectives.push({
          voicePanelMode: 'fullscreen',
          reportDraft: rebuilt,
        });
        executedSummary.push(`ປັບຮ່າງລາຍງານ: ${rebuilt.title}`);
        actionDetails.push({
          action: 'UPDATE_REPORT_DRAFT',
          status: 'DRAFT_UPDATED',
          title: rebuilt.title,
          savedAsFile: false,
        });
        continue;
      }

      if (action.type === 'EXPORT_REPORT_DOCUMENT') {
        const fmt: 'word' | 'pdf' = action.documentFormat === 'word' ? 'word' : 'pdf';
        const draftToSave =
          workingDraft ||
          buildReportDraftData({
            reportType: action.reportType || 'sales',
            period: action.reportPeriod || 'today',
            title: action.reportTitle,
          });
        if (action.reportTitle?.trim()) {
          draftToSave.title = action.reportTitle.trim();
        }
        const saved = await saveReportDocumentToArchive(draftToSave, fmt);
        const publicDoc: SavedReportDocument = {
          id: saved.id,
          title: saved.title,
          reportType: saved.reportType,
          format: saved.format,
          fileName: saved.fileName,
          fileSizeBytes: saved.fileSizeBytes,
          period: saved.period,
          createdAt: saved.createdAt,
          note: saved.note,
        };
        uiDirectives.push({
          voicePanelMode: 'fullscreen',
          savedDocument: publicDoc,
          openArchiveTab: true,
        });
        executedSummary.push(
          `ບັນທຶກເອກະສານ ${fmt === 'word' ? 'Word (.docx)' : 'PDF'} ແລ້ວ: ${saved.title}`
        );
        actionDetails.push({
          action: 'EXPORT_REPORT_DOCUMENT',
          status: 'SAVED',
          format: fmt,
          documentId: saved.id,
          title: saved.title,
        });
        continue;
      }

      if (action.type === 'CREATE_MENU_ITEM') {
        const itemName = (action.itemName || '').trim();
        const price = Math.max(0, Math.round(action.unitPrice || 0));
        if (!itemName || price <= 0) {
          actionDetails.push({
            action: 'CREATE_MENU_ITEM',
            status: 'MISSING_PRICE_OR_NAME',
            itemName,
          });
          continue;
        }
        const categoryId = resolveCategoryId(
          action.category || action.categoryName,
          action.categoryName
        );
        const categoryLabel =
          db.categories.find((c) => c.id === categoryId)?.label || categoryId;
        let menuItem = findMenuItemFuzzy(itemName, action.menuItemId);
        let isStockFallback = false;
        if (!menuItem) {
          // Save immediately with a realistic natural food photo so voice creation is instant (never stalls!)
          const fastStockUrl = pickNaturalStockDishPhoto(itemName, categoryId);
          isStockFallback = true;
          const newId = `menu-${crypto.randomUUID().slice(0, 8)}`;
          menuItem = {
            id: newId,
            name: itemName,
            aliases: Array.from(new Set([itemName, ...(action.aliases || [])])),
            category: categoryId,
            price,
            imageUrl: fastStockUrl,
          };
          db.menu.push(menuItem);
          db.menuCustomized = true;
          dbDirty = true;
          uiDirectives.push({ page: 'pos', menuCategory: categoryId });
          executedSummary.push(
            `+ ສ້າງເມນູໃໝ່: ${itemName} (${price.toLocaleString()} ₭ · ໝວດ ${categoryLabel})`
          );
          actionDetails.push({
            action: 'CREATE_MENU_ITEM',
            status: 'CREATED',
            menuItemId: menuItem.id,
            itemName: menuItem.name,
            category: categoryId,
            categoryLabel,
            priceLak: menuItem.price,
            isStockFallback,
          });

          // Upgrade to photorealistic Gemini dish photo in background without blocking voice reply
          const styleHintCopy = action.imageStyleHint;
          const itemNameCopy = itemName;
          const categoryCopy = categoryId;
          void (async () => {
            try {
              const imgRes = await generateDishImageResult(
                itemNameCopy,
                categoryCopy,
                styleHintCopy
              );
              if (!imgRes.isStockFallback && imgRes.imageUrl) {
                const target = db.menu.find((m) => m.id === newId);
                if (target) {
                  target.imageUrl = imgRes.imageUrl;
                  saveDb(db);
                  broadcastEvent('state:updated', getPublicState());
                }
              }
            } catch {
              // Keep stock fallback photo
            }
          })();
        } else {
          menuItem.price = price;
          if (action.category || action.categoryName) menuItem.category = categoryId;
          if (action.regenerateImage || !menuItem.imageUrl) {
            const imgRes = await generateDishImageResult(
              menuItem.name,
              menuItem.category,
              action.imageStyleHint
            );
            menuItem.imageUrl = imgRes.imageUrl;
            isStockFallback = imgRes.isStockFallback;
          }
          db.menuCustomized = true;
          dbDirty = true;
          uiDirectives.push({ page: 'pos', menuCategory: menuItem.category });
          executedSummary.push(`ອັບເດດເມນູ: ${menuItem.name} (${price.toLocaleString()} ₭)`);
          actionDetails.push({
            action: 'CREATE_MENU_ITEM',
            status: 'UPDATED',
            menuItemId: menuItem.id,
            itemName: menuItem.name,
            category: menuItem.category,
            priceLak: menuItem.price,
            isStockFallback,
          });
        }

        // If quantity was requested alongside creating the item and no explicit ADD_ITEM follows for it, add to table
        const hasExplicitAddAfter = rawActions
          .slice(i + 1)
          .some(
            (next) =>
              next.type === 'ADD_ITEM' &&
              (next.menuItemId === menuItem?.id ||
                next.itemName?.trim().toLowerCase() === itemName.toLowerCase())
          );
        if (!hasExplicitAddAfter && table && action.quantity && action.quantity > 0) {
          const qty = Math.max(1, Math.round(action.quantity));
          applyOrderItemAdd(table, menuItem, menuItem.name, menuItem.price, qty);
          syncCustomerDisplayFromTable(table.tableId);
          focusTableId = table.tableId;
          dbDirty = true;
          executedSummary.push(`+ ${table.label}: ${menuItem.name} x${qty}`);
        }
        continue;
      }

      if (action.type === 'SETTLE_DEBT') {
        const query = (action.customerName || action.itemName || '').trim();
        if (!query) continue;
        const method = action.paymentMethod === 'TRANSFER' ? 'TRANSFER' : 'CASH';
        const settled = settleDebtRecord(query, method, { bank: action.bank });
        if (settled) {
          dbDirty = true;
          executedSummary.push(
            `ຮັບຊຳລະໜີ້ (${settled.debt.customerName}): ${settled.receipt.totalAmount.toLocaleString()} ₭`
          );
          actionDetails.push({
            action: 'SETTLE_DEBT',
            status: 'PAID',
            customerName: settled.debt.customerName,
            debtNumber: settled.debt.debtNumber,
            receiptNumber: settled.receipt.receiptNumber,
            totalLak: settled.receipt.totalAmount,
            method,
            bank: action.bank || null,
          });
        } else {
          actionDetails.push({
            action: 'SETTLE_DEBT',
            status: 'NOT_FOUND',
            customerName: query,
          });
        }
        continue;
      }

      if (!table) continue;

      if (action.type === 'ADD_ITEM') {
        const found = findMenuItemFuzzy(action.itemName, action.menuItemId);
        const qty = Math.max(1, Math.round(action.quantity || 1));
        if (!found) {
          // NEVER insert english slugs or invent a 50,000 kip price when a dish does not match the real menu!
          const hasExplicitCustomPrice =
            typeof action.unitPrice === 'number' &&
            action.unitPrice > 0 &&
            action.unitPrice !== 50000 &&
            /[\u0E80-\u0EFF]/.test(action.itemName || '');
          if (!hasExplicitCustomPrice) {
            actionDetails.push({
              action: 'ADD_ITEM',
              status: 'NOT_FOUND',
              requestedItem: action.itemName || action.menuItemId || '',
              message: `ບໍ່ພົບເມນູ "${action.itemName || action.menuItemId}" ໃນລະບົບ ກະລຸນາລະບຸຊື່ເມນູ ແລະ ລາຄາທີ່ຖືກຕ້ອງ`,
            });
            continue;
          }
          const customName = (action.itemName || '').trim();
          const unitPrice = Math.round(action.unitPrice!);
          applyOrderItemAdd(table, null, customName, unitPrice, qty);
          dirtyCustomerTableIds.add(table.tableId);
          focusTableId = table.tableId;
          dbDirty = true;
          const customTableTotal = computeBillSummary(table).netDue;
          executedSummary.push(`+ ${table.label}: ${customName} x${qty}`);
          actionDetails.push({
            action: 'ADD_ITEM',
            table: table.label,
            tableId: table.tableId,
            added: `${customName} x${qty}`,
            unitPriceLak: unitPrice,
            unitPriceLao: `${numberToLaoWords(unitPrice)}ກີບ`,
            tableTotalLak: customTableTotal,
            tableTotalLao: `${numberToLaoWords(customTableTotal)}ກີບ`,
          });
          continue;
        }
        applyOrderItemAdd(table, found, found.name, found.price, qty);
        dirtyCustomerTableIds.add(table.tableId);
        focusTableId = table.tableId;
        dbDirty = true;
        const total = computeBillSummary(table).netDue;
        executedSummary.push(`+ ${table.label}: ${found.name} x${qty} (${found.price.toLocaleString()} ₭)`);
        actionDetails.push({
          action: 'ADD_ITEM',
          table: table.label,
          tableId: table.tableId,
          menuItemId: found.id,
          added: `${found.name} x${qty}`,
          unitPriceLak: found.price,
          unitPriceLao: `${numberToLaoWords(found.price)}ກີບ`,
          tableTotalLak: total,
          tableTotalLao: `${numberToLaoWords(total)}ກີບ`,
        });
      } else if (action.type === 'REMOVE_ITEM') {
        const q = (action.itemName || '').toLowerCase();
        const idx = table.items.findIndex(
          (it) => it.menuItemId === action.menuItemId || (q && it.name.toLowerCase().includes(q))
        );
        if (idx !== -1) {
          const removedName = table.items[idx].name;
          const removeQty = action.quantity ? Math.round(action.quantity) : table.items[idx].quantity;
          table.items[idx].quantity -= removeQty;
          if (table.items[idx].quantity <= 0) {
            table.items.splice(idx, 1);
          }
          table.updatedAt = new Date().toISOString();
          syncCustomerDisplayFromTable(table.tableId);
          focusTableId = table.tableId;
          dbDirty = true;
          executedSummary.push(`- ${table.label}: ລຶບ ${removedName}`);
          actionDetails.push({
            action: 'REMOVE_ITEM',
            table: table.label,
            removed: removedName,
            tableTotalLak: computeTableTotal(table.items),
          });
        }
      } else if (action.type === 'TRANSFER_TABLE') {
        const destId = normalizeTableId(action.toTableId, defaultTableId);
        const destTable = db.tables.find((t) => t.tableId === destId);
        if (destTable && destTable.tableId !== table.tableId && table.items.length > 0) {
          const destHadItems = destTable.items.length > 0;
          mergeTablesWithOriginTags(table, destTable);
          focusTableId = destTable.tableId;
          dbDirty = true;
          const summaryText = buildSpokenBillSummary(destTable);
          executedSummary.push(
            destHadItems
              ? `ໂຮມບິນ ${table.label} + ${destTable.label} (${summaryText})`
              : `ຍ້າຍ ${table.label} → ${destTable.label} (${summaryText})`
          );
          actionDetails.push({
            action: 'TRANSFER_TABLE',
            from: table.label,
            to: destTable.label,
            mergedBothHadBills: destHadItems,
            billBreakdown: summaryText,
            tableTotalLak: computeBillSummary(destTable).netDue,
          });
        }
      } else if (action.type === 'APPLY_DISCOUNT') {
        const mode = action.discountType === 'PERCENT' ? 'PERCENT' : 'AMOUNT';
        const val = Math.max(0, Number(action.discountValue ?? action.amount ?? 0));
        if (val <= 0) {
          table.discountType = undefined;
          table.discountValue = undefined;
          table.extraDiscountAmount = undefined;
          table.discountAmount = undefined;
          executedSummary.push(`ລ້າງສ່ວນຫຼຸດ ${table.label}`);
        } else if (mode === 'PERCENT') {
          table.discountType = 'PERCENT';
          table.discountValue = Math.min(100, val);
          const s = computeBillSummary(table);
          table.discountAmount = s.discountAmount > 0 ? s.discountAmount : undefined;
          executedSummary.push(
            `ສ່ວນຫຼຸດ ${table.label}: ${table.discountValue}% (-${s.percentDiscountAmount.toLocaleString()} ₭)`
          );
        } else {
          if (table.discountType === 'AMOUNT') {
            const defPct = Math.min(100, Math.max(0, Number(db.settings.defaultDiscountValue || 0)));
            table.discountType = defPct > 0 ? 'PERCENT' : undefined;
            table.discountValue = defPct > 0 ? defPct : undefined;
          }
          table.extraDiscountAmount = Math.round(val);
          const s = computeBillSummary(table);
          table.discountAmount = s.discountAmount > 0 ? s.discountAmount : undefined;
          executedSummary.push(
            `ສ່ວນຫຼຸດ ${table.label}: -${table.extraDiscountAmount.toLocaleString()} ₭`
          );
        }
        table.updatedAt = new Date().toISOString();
        syncCustomerDisplayFromTable(table.tableId);
        focusTableId = table.tableId;
        dbDirty = true;
        actionDetails.push({
          action: 'APPLY_DISCOUNT',
          table: table.label,
          discountAmount: table.discountAmount || 0,
          netDueLak: computeBillSummary(table).netDue,
        });
      } else if (action.type === 'OPEN_SPLIT_PAYMENT') {
        const due = computeBillSummary(table).netDue;
        const cash = Math.max(0, Math.round(action.cashAmount || 0));
        const transfer = Math.max(0, Math.round(action.transferAmount || 0));
        const debt = Math.max(0, Math.round(action.debtAmount || 0));
        syncCustomerDisplayFromTable(table.tableId);
        focusTableId = table.tableId;
        dbDirty = true;
        uiDirectives.push({
          page: 'pos',
          selectedTableId: table.tableId,
          openModal: 'split_payment',
          splitPaymentPrefill: {
            tableId: table.tableId,
            cashAmount: cash,
            transferAmount: transfer,
            debtAmount: debt,
            bank: action.bank || 'BCEL',
            customerName: action.customerName,
            customerPhone: action.customerPhone,
            note: action.note,
          },
        });
        executedSummary.push(
          `ເປີດແຍກຈ່າຍ ${table.label}: ສົດ ${cash.toLocaleString()} · ໂອນ ${transfer.toLocaleString()} · ຕິດໜີ້ ${debt.toLocaleString()} ₭`
        );
        actionDetails.push({
          action: 'OPEN_SPLIT_PAYMENT',
          status: cash + transfer + debt === due ? 'READY_TO_CONFIRM' : 'AMOUNT_MISMATCH',
          table: table.label,
          dueLak: due,
          cashAmount: cash,
          transferAmount: transfer,
          debtAmount: debt,
        });
      } else if (action.type === 'SPLIT_PAYMENT') {
        const due = computeBillSummary(table).netDue;
        const cash = Math.max(0, Math.round(action.cashAmount || 0));
        const transfer = Math.max(0, Math.round(action.transferAmount || 0));
        const debt = Math.max(0, Math.round(action.debtAmount || 0));
        if (due <= 0) {
          actionDetails.push({
            action: 'SPLIT_PAYMENT',
            status: 'EMPTY',
            message: `${table.label} ຍັງບໍ່ມີລາຍການອາຫານເທື່ອ`,
          });
        } else if (cash + transfer + debt !== due) {
          actionDetails.push({
            action: 'SPLIT_PAYMENT',
            status: 'EMPTY',
            message: `ຍອດແຍກຈ່າຍ (${(cash + transfer + debt).toLocaleString()}) ບໍ່ກົງກັບຍອດຕ້ອງຊຳລະ (${due.toLocaleString()})`,
          });
        } else {
          const splitRes = completeTableCheckout(table.tableId, 'SPLIT', {
            bank: action.bank || 'BCEL',
            cashAmount: cash,
            transferAmount: transfer,
            debtAmount: debt,
            customerName: action.customerName || (debt > 0 ? `ລູກຄ້າແຍກຈ່າຍ (${table.label})` : undefined),
            customerPhone: action.customerPhone,
            note: action.note,
          });
          if (splitRes) {
            focusTableId = table.tableId;
            dbDirty = true;
            uiDirectives.push({ openModal: 'none' });
            executedSummary.push(
              `ແຍກຈ່າຍ ${table.label}: ສົດ ${cash.toLocaleString()} · ໂອນ ${transfer.toLocaleString()} · ຕິດໜີ້ ${debt.toLocaleString()} ₭`
            );
            actionDetails.push({
              action: 'SPLIT_PAYMENT',
              status: 'PAID',
              receiptNumber: splitRes.receipt.receiptNumber,
              totalLak: splitRes.receipt.totalAmount,
              debtNumber: splitRes.debt?.debtNumber || null,
            });
          }
        }
      } else if (action.type === 'SPONSOR_TABLE') {
        const beforeDue = computeBillSummary(table).netDue;
        const payAmt = Math.min(beforeDue, Math.max(0, Math.round(action.amount || 0)));
        if (payAmt <= 0) {
          actionDetails.push({ action: 'SPONSOR_TABLE', status: 'EMPTY', table: table.label });
        } else {
          const payerTable = action.toTableId
            ? db.tables.find((t) => t.tableId === normalizeTableId(action.toTableId, ''))
            : undefined;
          const payerName = action.customerName?.trim() || payerTable?.label || 'ຜູ້ຈ່າຍຊ່ວຍ';
          const receiptNum = `INV-${db.receiptCounter++}`;
          const method = action.paymentMethod === 'TRANSFER' ? 'TRANSFER' : 'CASH';
          const remainingAfter = Math.max(0, beforeDue - payAmt);
          const breakdownNote = `${table.label}: ກ່ອນຊ່ວຍ ${beforeDue.toLocaleString()} ₭ · ຈ່າຍຊ່ວຍ ${payAmt.toLocaleString()} ₭ · ຄົງເຫຼືອ ${remainingAfter.toLocaleString()} ₭`;
          table.prepaidAmount = (table.prepaidAmount || 0) + payAmt;
          table.prepaidNotes = [
            ...(table.prepaidNotes || []),
            `${payerName} ຈ່າຍຊ່ວຍ ${payAmt.toLocaleString()} ₭ · ຄົງເຫຼືອ ${remainingAfter.toLocaleString()} ₭ (${receiptNum})`,
          ];
          table.updatedAt = new Date().toISOString();
          db.receipts.unshift({
            id: `rcp-${crypto.randomUUID().slice(0, 8)}`,
            receiptNumber: receiptNum,
            tableId: table.tableId,
            tableLabel: `${payerName} ຈ່າຍຊ່ວຍ ${table.label}`,
            customerName: payerName,
            note: action.note ? `${action.note} · ${breakdownNote}` : breakdownNote,
            items: [
              {
                id: `oi-${crypto.randomUUID().slice(0, 8)}`,
                menuItemId: 'sponsor-partial',
                name: `ຈ່າຍຊ່ວຍບາງສ່ວນໃຫ້ ${table.label}`,
                unitPrice: payAmt,
                quantity: 1,
                note: breakdownNote,
              },
            ],
            totalAmount: payAmt,
            paymentMethod: method,
            receiptKind: 'SPONSOR_PAYMENT',
            bank: method === 'TRANSFER' ? action.bank || 'BCEL' : undefined,
            paidAt: new Date().toISOString(),
          });
          syncCustomerDisplayFromTable(table.tableId);
          focusTableId = table.tableId;
          dbDirty = true;
          executedSummary.push(
            `${payerName} ຈ່າຍຊ່ວຍ ${table.label} ${payAmt.toLocaleString()} ₭ · ${table.label} ຄົງເຫຼືອ ${remainingAfter.toLocaleString()} ₭`
          );
          actionDetails.push({
            action: 'SPONSOR_TABLE',
            status: 'PAID',
            receiptNumber: receiptNum,
            amountLak: payAmt,
            beforeDueLak: beforeDue,
            remainingDueLak: remainingAfter,
            targetTable: table.label,
            payer: payerName,
          });
        }
      } else if (action.type === 'ADD_ITEM_FOR_TABLE') {
        const destId = normalizeTableId(action.toTableId, defaultTableId);
        const destTable = db.tables.find((t) => t.tableId === destId);
        const found = findMenuItemFuzzy(action.itemName, action.menuItemId);
        const qty = Math.max(1, Math.round(action.quantity || 1));
        if (!found) {
          actionDetails.push({
            action: 'ADD_ITEM_FOR_TABLE',
            status: 'NOT_FOUND',
            requestedItem: action.itemName || action.menuItemId || '',
            message: `ບໍ່ພົບເມນູ "${action.itemName || action.menuItemId}" ໃນລະບົບ`,
          });
          continue;
        }
        const noteTag = destTable
          ? `ສັ່ງໃຫ້ ${destTable.label} (${table.label} ຈ່າຍ)`
          : action.note;
        applyOrderItemAdd(table, found, found.name, found.price, qty, noteTag);
        syncCustomerDisplayFromTable(table.tableId);
        focusTableId = table.tableId;
        dbDirty = true;
        executedSummary.push(`+ ${table.label}: ${found.name} x${qty} (${noteTag || ''})`);
        actionDetails.push({
          action: 'ADD_ITEM_FOR_TABLE',
          table: table.label,
          menuItemId: found.id,
          unitPriceLak: found.price,
          noteTag,
        });
      } else if (action.type === 'SHOW_BILL') {
        syncCustomerDisplayFromTable(table.tableId);
        focusTableId = table.tableId;
        dbDirty = true;
        const total = computeBillSummary(table).netDue;
        const breakdown = buildSpokenBillSummary(table);
        executedSummary.push(`ບິນ ${table.label}: ${breakdown}`);
        actionDetails.push({
          action: 'SHOW_BILL',
          table: table.label,
          tableId: table.tableId,
          items: table.items.map((i) =>
            i.note ? `${i.name} x${i.quantity} [${i.note}]` : `${i.name} x${i.quantity}`
          ),
          billBreakdown: breakdown,
          prepaidNotes: table.prepaidNotes || [],
          totalLak: total,
          totalLao: `${numberToLaoWords(total)}ກີບ`,
          mustAskBeforeCheckout: true,
          confirmationPromptLao: `${table.label} ລວມ ${numberToLaoWords(total)}ກີບ. ຖ້າເງິນສົດໄດ້ຮັບຄົບລະບໍ ຫຼື ຖ້າໂອນເຫັນລາຍການໂອນເຂົ້າຄົບລະບໍເຈົ້າ? ຖ້າຄົບແລ້ວໃຫ້ຂ້ອຍບັນທຶກບິນເລີຍບໍ?`,
        });
      } else if (action.type === 'CHECKOUT_TABLE') {
        const method: 'CASH' | 'TRANSFER' = action.paymentMethod === 'TRANSFER' ? 'TRANSFER' : 'CASH';
        const resolvedBank: BankCode | undefined =
          method === 'TRANSFER' ? action.bank || db.customerDisplay.selectedBank || 'BCEL' : undefined;
        const checkoutRes = completeTableCheckout(table.tableId, method, {
          bank: resolvedBank,
          customerName: action.customerName,
          note: action.note,
        });
        const receipt = checkoutRes?.receipt || null;
        focusTableId = table.tableId;
        if (receipt) {
          if (method === 'TRANSFER' && resolvedBank) {
            db.customerDisplay.selectedBank = resolvedBank;
            db.customerDisplay.latestPayment = null;
            db.customerDisplay.updatedAt = new Date().toISOString();
          }
          dbDirty = true;
          uiDirectives.push({ openModal: 'none', selectedTableId: table.tableId });
          executedSummary.push(
            `ຊຳລະ ${table.label} (${method === 'CASH' ? 'ເງິນສົດ' : resolvedBank || 'ໂອນ'}) ${receipt.totalAmount.toLocaleString()} ກີບ`
          );
          actionDetails.push({
            action: 'CHECKOUT_TABLE',
            status: 'PAID',
            receiptNumber: receipt.receiptNumber,
            table: table.label,
            method,
            bank: resolvedBank || null,
            totalLak: receipt.totalAmount,
            modalClosed: true,
          });
        } else {
          actionDetails.push({
            action: 'CHECKOUT_TABLE',
            status: 'EMPTY',
            table: table.label,
            message: 'ໂຕະນີ້ຍັງບໍ່ມີລາຍການອາຫານ',
          });
        }
      } else if (action.type === 'RECORD_DEBT') {
        const customerName = (action.customerName || '').trim() || 'ລູກຄ້າຕິດໜີ້';
        const debt = recordTableDebt(table.tableId, {
          customerName,
          customerPhone: action.customerPhone,
          dueDate: action.dueDate,
          note: action.note,
        });
        focusTableId = isTakeawayTableId(table.tableId) && table.tableId !== 'TAKEAWAY' ? 'TAKEAWAY' : table.tableId;
        if (debt) {
          dbDirty = true;
          uiDirectives.push({ openModal: 'none', selectedTableId: focusTableId });
          executedSummary.push(
            `ບັນທຶກຕິດໜີ້ (${debt.customerName}): ${debt.totalAmount.toLocaleString()} ₭${
              debt.dueDate ? ` · ນັດຈ່າຍ ${debt.dueDate}` : ''
            }`
          );
          actionDetails.push({
            action: 'RECORD_DEBT',
            status: 'RECORDED',
            debtNumber: debt.debtNumber,
            customerName: debt.customerName,
            customerPhone: debt.customerPhone || null,
            dueDate: debt.dueDate || null,
            totalLak: debt.totalAmount,
            modalClosed: true,
          });
        } else {
          actionDetails.push({
            action: 'RECORD_DEBT',
            status: 'EMPTY',
            table: table.label,
          });
        }
      } else if (action.type === 'CLEAR_TABLE') {
        resetTableBilling(table);
        syncCustomerDisplayFromTable(table.tableId);
        cleanupEmptyExtraTakeawayQueues();
        focusTableId = isTakeawayTableId(table.tableId) && table.tableId !== 'TAKEAWAY' ? 'TAKEAWAY' : table.tableId;
        dbDirty = true;
        executedSummary.push(`ລ້າງ ${table.label}`);
        actionDetails.push({ action: 'CLEAR_TABLE', table: table.label });
      }
    }

    for (const tableId of dirtyCustomerTableIds) {
      syncCustomerDisplayFromTable(tableId);
    }

    if (dbDirty) {
      saveDb(db);
    }
    const state = getPublicState();
    if (dbDirty) {
      broadcastEvent('state:updated', state);
    }
    return { executedSummary, focusTableId, actionDetails, uiDirectives, state };
  }

  function detectFastTableTarget(text: string): string | null {
    if (/ກັບບ້ານ|ຊື້ກັບ|ບໍ່ນັ່ງ|ໃສ່ຖົງ|ຊື້ແລ້ວກັບ/i.test(text)) {
      const qMatch = text.match(/(?:ກັບບ້ານ|ຊື້ກັບບ້ານ|ຊື້ກັບ|ໃສ່ຖົງ)\s*(?:ຜູ້ທີ|ຄົນທີ|ຄິວທີ|ຄິວ|ລຳດັບ|ເບີ|#)?\s*(\d+)/i);
      if (qMatch) {
        const q = Math.max(1, Number(qMatch[1]));
        return q === 1 ? 'TAKEAWAY' : `TAKEAWAY-${q}`;
      }
      return 'TAKEAWAY';
    }
    const m = text.match(/ໂຕະ\s*(\d+)/i);
    if (m) {
      const candidate = `T${m[1]}`;
      if (db.tables.some((t) => t.tableId === candidate)) return candidate;
    }
    return null;
  }

  function detectBankCode(text: string): BankCode | null {
    if (/\bbcel\b|ບີ\s*ຊີ\s*ເອວ|ການຄ້າ|ທຄຕລ|bcel\s*one/i.test(text)) return 'BCEL';
    if (/\bldb\b|ແອວ\s*ດີ\s*ບີ|ພັດທະນາ|ldb\s*trust/i.test(text)) return 'LDB';
    if (/\bjdb\b|ເຈ\s*ດີ\s*ບີ|ຮ່ວມພັດທະນາ/i.test(text)) return 'JDB';
    if (/ທະນາຄານອື່ນ|ບັນຊີອື່ນ|\bother\b|\bapb\b|ສົ່ງເສີມ/i.test(text)) return 'OTHER';
    return null;
  }

  function isWaitingTransferReply(text: string): boolean {
    return /ກຳລັງໂອນ|ຍັງບໍ່ທັນເຫັນ|ຍັງບໍທັນເຫັນ|ຍັງບໍ່ເຫັນ|ຍັງບໍເຫັນ|ຍັງບໍ່ເຂົ້າ|ຍັງບໍເຂົ້າ|ບໍ່ທັນເຫັນ|ບໍທັນເຫັນ|ບໍ່ທັນເຂົ້າ|ບໍທັນເຂົ້າ|ບໍ່ເຫັນ|ບໍເຫັນ|ບໍ່ເຂົ້າ|ບໍເຂົ້າ|ລໍຖ້າ|ຖ້າກ່ອນ|ຖ້າໜ້ອຍໜຶ່ງ|ແປັບໜຶ່ງ|ດຽວກ່ອນ|^(?:ຍັງ|ບໍ່ທັນ|ບໍທັນ|ລໍກ່ອນ)(?:ເດີ|ເດີ້|ເຈົ້າ)?$/i.test(
      text.trim()
    );
  }

  function isCancelTransferModalReply(text: string): boolean {
    return /ຍົກເລີກ|ປິດຟອມ|ປິດປັອບອັບ|ປິດໜ້າໂອນ|ປິດໜ້າຍອດ|ບໍ່ໂອນແລ້ວ|ບໍໂອນແລ້ວ|ປ່ຽນວິທີ/i.test(
      text.trim()
    );
  }

  function isConfirmTransferReply(text: string): boolean {
    const clean = text.trim();
    if (!clean || isWaitingTransferReply(clean) || isCancelTransferModalReply(clean)) {
      return false;
    }
    const explicitConfirm =
      /ເຂົ້າໂອນແລ້ວ|ໂອນເຂົ້າແລ້ວ|ເຂົ້າແລ້ວ|ເຫັນແລ້ວ|ຕົງແລ້ວ|ບັນທຶກເຂົ້າບິນ|ບັນທຶກເລີຍ|ບັນທຶກບິນ|ປິດບິນເລີຍ|ປິດບິນ|ຢືນຢັນ|ໄດ້ແລ້ວ|ແມ່ນແລ້ວ|ໂອເຄ|^(?:ໄດ້|ແມ່ນ|ເຫັນ|ເຂົ້າ|ໂອນແລ້ວ|ok|yes)(?:ເລີຍ|ເດີ|ເດີ້|ເຈົ້າ)?$/i.test(
        clean
      );
    if (explicitConfirm) return true;
    const bank = detectBankCode(clean);
    const wantsSwitchOnly = /ເປີດ|ສະແດງ|ເບິ່ງ|ປ່ຽນ\s*qr|ຂໍເບິ່ງ|ຂໍ\s*qr/i.test(clean);
    return Boolean(bank && !wantsSwitchOnly);
  }

  const TRANSFER_WAITING_REPLY_LAO =
    'ຖ້າໜ້ອຍໜຶ່ງ ຖ້າເຫັນແລ້ວບອກເດີ້ ວ່າຈິໃຫ້ບັນທຶກບິນລະບໍເຈົ້າ';

  function isConfirmCashReply(text: string): boolean {
    const clean = text.trim();
    if (!clean) return false;
    if (/ຍັງບໍ່|ຍັງບໍ|ກຳລັງນັບ|ລໍຖ້າ|ຖ້າກ່ອນ|ແປັບໜຶ່ງ|ຍົກເລີກ|ປິດຟອມ|ບໍ່ຄົບ|ບໍຄົບ/i.test(clean)) {
      return false;
    }
    return /ຄົບແລ້ວ|ຄົບລະ|ແນ່ໃຈແລ້ວ|ແນ່ໃຈລະ|ບັນທຶກເລີຍ|ບັນທຶກບິນ|ປິດບິນເລີຍ|ປິດບິນ|ຢືນຢັນ|ຕົກລົງ|ໂອເຄ|^(?:ຄົບ|ແນ່ໃຈ|ໄດ້|ແມ່ນ|ok|yes)(?:ເລີຍ|ເດີ|ເດີ້|ເຈົ້າ)?$/i.test(
      clean
    );
  }

  function tryFastLocalVoiceCommand(
    rawText: string,
    defaultTableId: string,
    activeModal?: string | null
  ): {
    actions: VoiceCommandAction[];
    replyLao: string;
    needsClarification?: boolean;
    standbyRequested?: boolean;
    uiDirectives?: UiCommandDirective[];
  } | null {
    const text = rawText.trim();
    if (!text) return null;

    // Switch to Real-Time Live voice mode (e.g. "ເປິດໄລ້ສົດ", "ເປີດໄລ້ສົດ", "ສະຫຼັບ Live ສົດ")
    if (
      !/^(?:ປິດ|ຢຸດ|ບໍ່|ບໍ|ເຊົາ)/.test(text) &&
      /(?:ເປີດ|ເປິດ|ສະຫຼັບ|ສະຫລັບ|ປ່ຽນເປັນ|ໃຊ້|ເຂົ້າ|ເລີ່ມ|ເປີດໃຊ້|ເປິດໃຊ້)\s*(?:ໂໝດ|ໂຫມດ)?\s*(?:ໄລ້\s*ສົດ|ໄລ\s*ສົດ|ໄລຟ໌?\s*ສົດ|ລາຍ\s*ສົດ|live\s*ສົດ|live\s*voice|live\s*mode|live|(?:ສັ່ງ\s*)?ສຽງ\s*ສົດ|real[\s-]*time)|^(?:ໄລ້\s*ສົດ|ໄລຟ໌?\s*ສົດ|live\s*ສົດ|ເປີດໄລ້|ເປິດໄລ້)(?:ເລີຍ|ແດ່|ເດີ|ເດີ້|ເຈົ້າ)?$/i.test(
        text
      )
    ) {
      return {
        actions: [],
        replyLao: 'ເປີດໂໝດ Live ສົດ (Real-Time) ໃຫ້ແລ້ວເຈົ້າ',
        uiDirectives: [{ voiceLiveMode: 'live' }],
      };
    }

    // Sleep / standby request
    if (/^(?:ພັກກ່ອນ|ພັກຜ່ອນ|ພັກຜ່ອນສາ|ພັກຜ່ອນໄດ້|ນອນກ່ອນ|ໄປພັກ|ພັກຊົ່ວຄາວ|sleep)$/i.test(text) || /ພັກຜ່ອນສາ|ພັກຜ່ອນໄດ້ເລີຍ/.test(text)) {
      return {
        actions: [],
        replyLao: STANDBY_REPLY_LAO,
        standbyRequested: true,
      };
    }

    // Strict System About / License Protection Block
    if (isForbiddenSystemAboutIntent(text)) {
      return {
        actions: [],
        replyLao: 'ຂໍອະໄພ ລະບົບບໍ່ອະນຸຍາດໃຫ້ສັ່ງສຽງກົດ ຫຼື ເຂົ້າໜ້າ ກ່ຽວກັບລະບົບ ແລະ ປັບປຸງລະບົບ ໄດ້ເຈົ້າ ກະລຸນາກົດດ້ວຍມືເອງ.',
      };
    }

    // Dedicated cash confirmation handler while "ຮັບເງິນສົດ" modal is open
    if (activeModal === 'cash_checkout') {
      if (/ຍັງບໍ່ຄົບ|ຍັງບໍຄົບ|ກຳລັງນັບ|ລໍຖ້າ|ແປັບໜຶ່ງ/i.test(text)) {
        return {
          actions: [],
          needsClarification: true,
          replyLao: 'ຖ້າໜ້ອຍໜຶ່ງເຈົ້າ ຖ້າກວດເບິ່ງເງິນສົດຄົບແລ້ວບອກເດີ້ ວ່າແນ່ໃຈໃຫ້ຂ້ອຍບັນທຶກບິນເລີຍບໍເຈົ້າ',
        };
      }
      if (isCancelTransferModalReply(text)) {
        return {
          actions: [{ type: 'OPEN_MODAL', modal: 'none' }],
          needsClarification: false,
          replyLao: 'ປິດໜ້າຮັບເງິນສົດໃຫ້ແລ້ວເຈົ້າ.',
        };
      }
      if (isConfirmCashReply(text)) {
        const targetId = detectFastTableTarget(text) || defaultTableId;
        const tbl = db.tables.find((t) => t.tableId === targetId);
        if (tbl && computeBillSummary(tbl).netDue > 0) {
          const total = computeBillSummary(tbl).netDue;
          return {
            actions: [{ type: 'CHECKOUT_TABLE', tableId: targetId, paymentMethod: 'CASH' }],
            needsClarification: false,
            replyLao: `ບັນທຶກເງິນສົດໃຫ້ ${tbl.label} (${total.toLocaleString()} ກີບ) ແລະ ປິດບິນຮຽບຮ້ອຍແລ້ວເຈົ້າ.`,
          };
        }
      }
    }

    // Dedicated bank-transfer confirmation handler while "ຍອດຕ້ອງໂອນ" modal is open
    if (activeModal === 'qr_checkout') {
      if (isWaitingTransferReply(text)) {
        return {
          actions: [],
          needsClarification: true,
          replyLao: TRANSFER_WAITING_REPLY_LAO,
        };
      }
      if (isCancelTransferModalReply(text)) {
        return {
          actions: [{ type: 'OPEN_MODAL', modal: 'none' }],
          needsClarification: false,
          replyLao: 'ປິດໜ້າຍອດຕ້ອງໂອນໃຫ້ແລ້ວເຈົ້າ.',
        };
      }
      if (isConfirmTransferReply(text)) {
        const targetId = detectFastTableTarget(text) || defaultTableId;
        const tbl = db.tables.find((t) => t.tableId === targetId);
        const bank: BankCode = detectBankCode(text) || db.customerDisplay.selectedBank || 'BCEL';
        if (tbl && computeBillSummary(tbl).netDue > 0) {
          const total = computeBillSummary(tbl).netDue;
          return {
            actions: [
              { type: 'SELECT_BANK', bank },
              { type: 'CHECKOUT_TABLE', tableId: targetId, paymentMethod: 'TRANSFER', bank },
            ],
            needsClarification: false,
            replyLao: `ບັນທຶກເງິນໂອນ ${bank} ໃຫ້ ${tbl.label} (${total.toLocaleString()} ກີບ) ແລະ ປິດໜ້າຍອດຕ້ອງໂອນໃຫ້ແລ້ວເຈົ້າ.`,
          };
        }
      }
    }

    // Check Persistent Command / Conversation Memory (0 AI quota!)
    const rememberedCmd = activeModal === 'qr_checkout' ? null : getCommandFromMemory(text);
    if (rememberedCmd) {
      return {
        actions: [],
        needsClarification: false,
        replyLao: rememberedCmd.replyLao,
      };
    }

    // Instant natural Lao shop greetings & small talk (0 AI quota!)
    if (/^(?:ສະບາຍດີ|ສະບາຍດີເຈົ້າ|ສະບາຍດີເດີ|ສະບາຍດີເດີ້|ຮາໂລ|ອະໂຫຼ|hello|hi)(?:ເຈົ້າ|ເດີ|ເດີ້)?$/i.test(text)) {
      return {
        actions: [],
        needsClarification: false,
        replyLao: 'ສະບາຍດີ ມີຫຍັງໃຫ້ບໍລິການບໍເຈົ້າ?',
      };
    }
    if (/^(?:ຂອບໃຈ|ຂອບໃຈຫຼາຍ|ຂອບໃຈຫຼາຍໆ|ຂອບໃຈເດີ|ຂອບໃຈເດີ້|ຂອບໃຈເຈົ້າ)$/i.test(text)) {
      return {
        actions: [],
        needsClarification: false,
        replyLao: 'ຍິນດີເຈົ້າ ມີຫຍັງໃຫ້ຊ່ວຍອີກບອກໄດ້ເລີຍເດີ້',
      };
    }
    if (/^(?:ໄດ້ຍິນບໍ່|ໄດ້ຍິນບໍ|ຢູ່ບໍ່|ຢູ່ບໍ|ພ້ອມແລ້ວບໍ່|ພ້ອມບໍ)$/i.test(text)) {
      return {
        actions: [],
        needsClarification: false,
        replyLao: 'ໄດ້ຍິນຊັດເຈນເຈົ້າ ພ້ອມຊ່ວຍບັນທຶກບິນແລ້ວເຈົ້າ',
      };
    }
    if (/^(?:ຊື່ຫຍັງ|ເຈົ້າຊື່ຫຍັງ|ນ້ອງຊື່ຫຍັງ)$/i.test(text)) {
      return {
        actions: [],
        needsClarification: false,
        replyLao: `ຂ້ອຍຊື່ ${db.settings.assistantName || 'ເຄົາເຕີ້'} ເຈົ້າ ພ້ອມຊ່ວຍຂາຍເຄື່ອງໜ້າຮ້ານເຈົ້າ`,
      };
    }

    // Voice Assistant Fullscreen / Minimize / Report Draft & Document Export (0 AI quota!)
    if (/ພັກໜ້າຈໍລາຍງານ|ພັກໜ້າຈໍຜູ້ຊ່ວຍ|ຍໍ້ໜ້າຈໍ|minimize|ປິດເຕັມຈໍ|ອອກຈາກໂໝດເຕັມຈໍ/i.test(text)) {
      return {
        actions: [{ type: 'VOICE_PANEL_MODE', panelMode: 'minimize' }],
        replyLao: 'ພັກໜ້າຈໍລາຍງານລົງໃຫ້ແລ້ວເຈົ້າ. ຖ້າຢາກເບິ່ງອີກ ເວົ້າວ່າ “ເປີດໜ້າຜູ້ຊ່ວຍເຕັມຈໍ” ໄດ້ເລີຍເຈົ້າ.',
      };
    }
    if (/ເປີດໂໝດເຕັມຈໍ|ເປີດໂມດເຕັມຈໍ|ຂະຫຍາຍເຕັມຈໍ|ເປີດໜ້າຜູ້ຊ່ວຍ(?:ຂຶ້ນມາ)?ເຕັມຈໍ|ເປີດໜ້າຈໍຜູ້ຊ່ວຍ(?:ຂຶ້ນມາ)?ເຕັມຈໍ|ເປີດເບິ່ງໜ້າລາຍງານ|ເປີດໜ້າລາຍງານ/i.test(text)) {
      return {
        actions: [{ type: 'VOICE_PANEL_MODE', panelMode: 'fullscreen' }],
        replyLao: 'ຂະຫຍາຍໜ້າຈໍຜູ້ຊ່ວຍເຕັມຈໍໃຫ້ແລ້ວເຈົ້າ.',
      };
    }

    // Voice Screen Scrolling (0 AI quota!)
    {
      const isScrollIntent =
        /(?:ເລື່ອນ|ລື່ນ|เลื่อน|scroll)/i.test(text) &&
        /(?:ຂຶ້ນ|ເທິງ|ລົງ|ລຸ່ມ|ທ້າຍ|ສຸດ|ອີກ|ໜ້ອຍ|ຫຼາຍ|ขึ้น|บน|ลง|ล่าง|สุด|up|down|top|bottom)/i.test(text);
      const isDirectScrollPhrase =
        /^(?:ກະລຸນາ|ຊ່ວຍ|ຂໍ|ເຈົ້າ)?\s*(?:ລົງລຸ່ມສຸດ|ລົງລຸ່ມ|ລົງດ້ານລຸ່ມ|ລົງທາງລຸ່ມ|ໄປລຸ່ມສຸດ|ໄປທ້າຍສຸດ|ຂຶ້ນເທິງສຸດ|ຂຶ້ນເທິງ|ຂຶ້ນດ້ານເທິງ|ຂຶ້ນທາງເທິງ|ໄປເທິງສຸດ|ກັບຂຶ້ນເທິງ|ເບິ່ງດ້ານລຸ່ມ|ເບິ່ງທາງລຸ່ມ|ເບິ່ງລາຍການ(?:ທາງ|ດ້ານ)?ລຸ່ມ|ເບິ່ງດ້ານເທິງ|ເບິ່ງທາງເທິງ|scroll\s+(?:up|down|top|bottom)|go\s+to\s+(?:top|bottom))(?:\s*(?:ແດ່|ເດີ້|ເດີ|ໜ້ອຍໜຶ່ງ|ໜ້ອຍ|ຫຼາຍ|ກວ້າງ|ສຸດ|ເຈົ້າ|ນະ))*\s*$/i.test(
          text
        );
      const notDatePostpone = !/(?:ມື້|ວັນ|ຊຳລະ|ສຳລະ|ຈ່າຍ|ນັດ)/.test(text);
      if ((isScrollIntent || isDirectScrollPhrase) && notDatePostpone) {
        const wantsUp = /(?:ຂຶ້ນ|ເທິງ|ກັບເທິງ|ขึ้น|บน|\bup\b|\btop\b)/i.test(text);
        const wantsExtreme = /(?:ສຸດ|ທ້າຍສຸດ|ເທິງສຸດ|ລຸ່ມສຸດ|ໜ້າສຸດ|ທຳອິດ|แรก|สุด|\btop\b|\bbottom\b)/i.test(text);
        const direction: 'up' | 'down' | 'top' | 'bottom' = wantsUp
          ? wantsExtreme
            ? 'top'
            : 'up'
          : wantsExtreme
            ? 'bottom'
            : 'down';
        const amount: 'small' | 'normal' | 'large' =
          /(?:ໜ້ອຍໜຶ່ງ|ໜ້ອຍ|ນິດໜຶ່ງ|นิดเดียว|little|bit)/i.test(text)
            ? 'small'
            : /(?:ຫຼາຍ|ໄກ|ກວ້າງ|มาก|lot|more)/i.test(text)
              ? 'large'
              : 'normal';
        const target: 'auto' | 'page' | 'report' | 'chat' | 'bill' | 'modal' =
          /(?:ລາຍງານ|ຮ່າງ|ເອກະສານ|ຄັງ|report|draft|archive)/i.test(text)
            ? 'report'
            : /(?:ແຊັດ|ຂໍ້ຄວາມ|ປະຫວັດລົມ|ຄຳສົນທະນາ|chat|transcript)/i.test(text)
              ? 'chat'
              : /(?:ລາຍການບິນ|ໃນບິນ|ກະຕ່າ|ບິນ|bill|order)/i.test(text)
                ? 'bill'
                : /(?:ປັອບອັບ|ໜ້າຕ່າງ|modal)/i.test(text)
                  ? 'modal'
                  : 'auto';
        const replyLao =
          direction === 'top'
            ? 'ເລື່ອນຂຶ້ນເທິງສຸດໃຫ້ແລ້ວເຈົ້າ.'
            : direction === 'bottom'
              ? 'ເລື່ອນລົງລຸ່ມສຸດໃຫ້ແລ້ວເຈົ້າ.'
              : direction === 'up'
                ? 'ເລື່ອນຂຶ້ນໃຫ້ແລ້ວເຈົ້າ.'
                : 'ເລື່ອນລົງໃຫ້ແລ້ວເຈົ້າ.';
        return {
          actions: [
            {
              type: 'SCROLL_SCREEN',
              scrollDirection: direction,
              scrollTarget: target,
              scrollAmount: amount,
            },
          ],
          needsClarification: false,
          replyLao,
        };
      }
    }
    if (/ສ້າງ.*(?:ເປັນ|ໄຟລ໌|ຟາຍ)?\s*(?:pdf|ພີດີເອັບ|ຟີດີເອັບ|ພີດີເອັດ|ຟີດີເອັດ)|ບັນທຶກ.*(?:pdf|ພີດີເອັບ|ຟີດີເອັບ)/i.test(text)) {
      return {
        actions: [{ type: 'EXPORT_REPORT_DOCUMENT', documentFormat: 'pdf' }],
        replyLao: 'ບັນທຶກບົດລາຍງານເປັນໄຟລ໌ PDF ແລະ ເກັບໄວ້ໃນຄັງເອກະສານແລ້ວເຈົ້າ.',
      };
    }
    if (/ສ້າງ.*(?:ເປັນ|ໄຟລ໌|ຟາຍ)?\s*(?:word|ເວີດ|ເວິດ|docx)|ບັນທຶກ.*(?:word|ເວີດ|ເວິດ|docx)/i.test(text)) {
      return {
        actions: [{ type: 'EXPORT_REPORT_DOCUMENT', documentFormat: 'word' }],
        replyLao: 'ບັນທຶກບົດລາຍງານເປັນໄຟລ໌ Word (.docx) ແລະ ເກັບໄວ້ໃນຄັງເອກະສານແລ້ວເຈົ້າ.',
      };
    }
    if (/(?:ສົ່ງແຈ້ງ|ແຈ້ງເຕືອນ|ແຈ້ງໜີ້|ທວງໜີ້).*(?:ບິນ|ໜີ້|ຄ້າງ|ຍັງບໍ່|ຍັງບໍ|ກຳນົດ)|(?:ບິນ|ໜີ້).*(?:ເກີນກຳນົດ|ຍັງບໍ່ທັນມາຊຳລະ|ຍັງບໍທັນມາສຳລະ|ຍັງບໍ່ຈ່າຍ|ຍັງບໍຈ່າຍ)/i.test(text)) {
      const daysMatch = text.match(/(\d+)\s*(?:ວັນ|ມື້)/);
      const overdueDays = daysMatch ? Number(daysMatch[1]) : 0;
      return {
        actions: [
          {
            type: 'DRAFT_REPORT',
            reportType: 'overdue_notice',
            overdueDays,
          },
        ],
        needsClarification: false,
        replyLao:
          'ຮ່າງໜັງສືແຈ້ງເຕືອນບິນທີ່ຍັງບໍ່ທັນຊຳລະໄວ້ໃຫ້ແລ້ວເຈົ້າ (ຍັງບໍ່ທັນບັນທຶກເປັນໄຟລ໌). ກວດເບິ່ງກ່ອນໄດ້ເລີຍ ຖ້າເຫັນດີແລ້ວບອກວ່າ “ສ້າງເປັນ PDF” ຫຼື “ສ້າງເປັນ Word” ເດີ້ເຈົ້າ.',
      };
    }
    if (/(?:ສ້າງ|ເຮັດ|ຂຽນ|ຈັດ|ຮ່າງ).*(?:ບົດລາຍງານ|ລາຍງານ|ເອກະສານ)/i.test(text)) {
      const isDebt = /ຕິດໜີ້|ຄ້າງໜີ້|ໜີ້ສິນ|ຍັງບໍ່ຈ່າຍ|ຍັງບໍຈ່າຍ/.test(text);
      const period: ReportPeriodType = /ເດືອນ/.test(text)
        ? 'month'
        : /ປີ/.test(text)
          ? 'year'
          : /ທັງໝົດ/.test(text)
            ? 'all'
            : 'today';
      return {
        actions: [
          {
            type: 'DRAFT_REPORT',
            reportType: isDebt ? 'debts' : 'sales',
            reportPeriod: period,
          },
        ],
        needsClarification: false,
        replyLao:
          'ຮ່າງບົດລາຍງານໃຫ້ແລ້ວເຈົ້າ (ຍັງບໍ່ທັນບັນທຶກເປັນໄຟລ໌). ຖ້າຕ້ອງການປັບເພີ່ມບອກໄດ້ເລີຍ ຫຼື ເວົ້າວ່າ “ສ້າງເປັນ PDF” ຫຼື “ສ້າງເປັນ Word” ເພື່ອບັນທຶກໄຟລ໌ເຈົ້າ.',
      };
    }

    // Instant 3 Split Screens Control (Screens 1, 2, 3) & Close
    if (/^(?:ປິດຈໍ|ປິດໜ້າຈໍ|ປິດຈໍແຍກ|ປິດຈໍ\s*[123])$/i.test(text)) {
      return {
        actions: [{ type: 'OPEN_MODAL', modal: 'none' }],
        replyLao: 'ປິດໜ້າຈໍສະແດງຜົນໃຫ້ແລ້ວເຈົ້າ.',
      };
    }
    if (/^(?:ເປີດ|ສະແດງ|ເຂົ້າ|ເບິ່ງ|ກົດ).*(?:ຈໍ\s*1|ຈໍບິນ|ໜ້າຈໍບິນ|ເປີດຈໍບິນລູກຄ້າ)/i.test(text)) {
      return {
        actions: [{ type: 'OPEN_DISPLAY_SCREEN', screenMode: 'customer' }],
        replyLao: 'ເປີດ ຈໍ 1: ບິນລູກຄ້າ ໃຫ້ທັນທີແລ້ວເຈົ້າ.',
      };
    }
    if (/^(?:ເປີດ|ສະແດງ|ເຂົ້າ|ເບິ່ງ|ກົດ).*(?:ຈໍ\s*2|ຈໍເງິນໂອນ|ເງິນໂອນລຽວທາມ)/i.test(text)) {
      return {
        actions: [{ type: 'OPEN_DISPLAY_SCREEN', screenMode: 'transfers' }],
        replyLao: 'ເປີດ ຈໍ 2: ເງິນໂອນ ໃຫ້ທັນທີແລ້ວເຈົ້າ.',
      };
    }
    if (/^(?:ເປີດ|ສະແດງ|ເຂົ້າ|ເບິ່ງ|ກົດ).*(?:ຈໍ\s*3|ຈໍເມນູ|ເມນູອອນລາຍ)/i.test(text)) {
      return {
        actions: [{ type: 'OPEN_DISPLAY_SCREEN', screenMode: 'menu' }],
        replyLao: 'ເປີດ ຈໍ 3: ເມນູ ໃຫ້ທັນທີແລ້ວເຈົ້າ.',
      };
    }
    if (/^(?:ເປີດ|ສະແດງ|ກົດ).*(?:ຈໍແຍກ|3\s*ຈໍ)$/i.test(text)) {
      return {
        actions: [{ type: 'OPEN_MODAL', modal: 'screens_menu' }],
        replyLao: 'ເປີດເມນູເລືອກ 3 ຈໍແຍກ ໃຫ້ແລ້ວເຈົ້າ.',
      };
    }

    // Instant UI Page Navigation & Home Hub Buttons (except About System)
    if (/^(?:(?:ເປີດ|ໄປ|ກັບ|ສະແດງ|ເຂົ້າ|ກົດ).*)?ໜ້າຫຼັກ$/.test(text)) {
      return {
        actions: [{ type: 'NAVIGATE_PAGE', page: 'home' }],
        replyLao: 'ກັບມາໜ້າຫຼັກລວມເມນູໃຫ້ແລ້ວເຈົ້າ.',
      };
    }
    if (/^(?:ເປີດ|ໄປ|ກັບ|ສະແດງ|ເຂົ້າ|ກົດ|ເບິ່ງ).*(?:ໜ້າຂາຍ|ໜ້າໂຕະ|ຂາຍເຄື່ອງໜ້າຮ້ານ|ຂາຍເຄື່ອງຮ້ານໜ້າ|ຂາຍໜ້າຮ້ານ|ໜ້າຮ້ານ)/.test(text)) {
      return {
        actions: [
          { type: 'NAVIGATE_PAGE', page: 'pos' },
        ],
        replyLao: 'ເປີດໜ້າ ໜ້າຮ້ານ ໃຫ້ແລ້ວເຈົ້າ. ກະລຸນາເລືອກ ຊື້ກັບບ້ານ ຫຼື ໂຕະ ເພື່ອສະແດງບິນເດີ້.',
      };
    }
    if (/(?:ເພີ່ມ|ເປີດ|ສ້າງ).*(?:ຄິວ|ບິນ|ຜູ້|ຄົນ).*(?:ກັບບ້ານ|ຊື້ກັບ)|(?:ກັບບ້ານ|ຊື້ກັບ).*(?:ຄົນໃໝ່|ຜູ້ໃໝ່|ຄິວໃໝ່|ບິນໃໝ່)/i.test(text)) {
      return {
        actions: [{ type: 'CREATE_TAKEAWAY_QUEUE' }],
        replyLao: 'ເປີດຄິວຊື້ກັບບ້ານໃໝ່ໃຫ້ແລ້ວເຈົ້າ.',
      };
    }
    {
      const taSelectMatch = text.match(/^(?:ເປີດ|ໄປ|ສະແດງ|ເຂົ້າ|ກົດ|ເລືອກ).*(?:ຊື້ກັບບ້ານ|ກັບບ້ານ|ໜ້າຊື້ກັບບ້ານ|ໂຕະກັບບ້ານ)\s*(?:ຜູ້ທີ|ຄົນທີ|ຄິວທີ|ຄິວ|ເບີ|#)?\s*(\d+)?\s*$/);
      if (taSelectMatch) {
        const q = taSelectMatch[1] ? Math.max(1, Number(taSelectMatch[1])) : 1;
        const targetId = q === 1 ? 'TAKEAWAY' : `TAKEAWAY-${q}`;
        return {
          actions: [
            { type: 'NAVIGATE_PAGE', page: 'pos' },
            { type: 'SELECT_TABLE', tableId: targetId },
          ],
          replyLao: q === 1 ? 'ເປີດລາຍການ ຊື້ກັບບ້ານ ໃຫ້ແລ້ວເຈົ້າ.' : `ເປີດລາຍການ ກັບບ້ານ ${q} ໃຫ້ແລ້ວເຈົ້າ.`,
        };
      }
    }
    if (/^(?:ເປີດ|ໄປ|ສະແດງ|ເຂົ້າ|ກົດ).*(?:ຈໍລູກຄ້າ|ໜ້າຈໍລູກຄ້າ|ຈໍ\s*qr)/i.test(text)) {
      return {
        actions: [{ type: 'NAVIGATE_PAGE', page: 'customer' }],
        replyLao: 'ເປີດໜ້າ ຈໍລູກຄ້າ & QR ໃຫ້ແລ້ວເຈົ້າ.',
      };
    }
    if (/^(?:ເປີດ|ໄປ|ສະແດງ|ເຂົ້າ|ກົດ).*(?:ບິນຕິດໜີ້|ລາຍການຕິດໜີ້|ໜ້າໜີ້)$/.test(text)) {
      return {
        actions: [{ type: 'NAVIGATE_PAGE', page: 'receipts', receiptsSubTab: 'debts' }],
        replyLao: 'ເປີດໜ້າ ບິນຕິດໜີ້ ໃຫ້ແລ້ວເຈົ້າ.',
      };
    }
    if (/^(?:ເປີດ|ໄປ|ສະແດງ|ເຂົ້າ|ກົດ).*(?:ປະຫວັດບິນ|ຍອດຂາຍ|ລາຍງານ)$/.test(text)) {
      return {
        actions: [{ type: 'NAVIGATE_PAGE', page: 'receipts', receiptsSubTab: 'sales' }],
        replyLao: 'ເປີດໜ້າ ປະຫວັດບິນ & ຍອດຂາຍ ໃຫ້ແລ້ວເຈົ້າ.',
      };
    }
    if (/^(?:ເປີດ|ໄປ|ເຂົ້າ|ກົດ).*(?:ຕັ້ງຄ່າໂຕະ|ຈັດການໂຕະ)$/.test(text)) {
      return {
        actions: [{ type: 'NAVIGATE_PAGE', page: 'settings', settingsSubTab: 'tables' }],
        replyLao: 'ເປີດໜ້າ ຕັ້ງຄ່າຈັດການໂຕະ ໃຫ້ແລ້ວເຈົ້າ.',
      };
    }
    if (/^(?:ເປີດ|ໄປ|ເຂົ້າ|ກົດ).*(?:ຕັ້ງຄ່າເມນູ|ຈັດການເມນູ|ໝວດໝູ່)$/.test(text)) {
      return {
        actions: [{ type: 'NAVIGATE_PAGE', page: 'settings', settingsSubTab: 'menu' }],
        replyLao: 'ເປີດໜ້າ ຕັ້ງຄ່າເມນູ & ໝວດໝູ່ ໃຫ້ແລ້ວເຈົ້າ.',
      };
    }
    if (/^(?:ເປີດ|ໄປ|ເຂົ້າ|ກົດ).*(?:ຕັ້ງຄ່າ\s*qr|qr\s*ທະນາຄານ)/i.test(text)) {
      return {
        actions: [{ type: 'NAVIGATE_PAGE', page: 'settings', settingsSubTab: 'qr' }],
        replyLao: 'ເປີດໜ້າ ຕັ້ງຄ່າ QR ທະນາຄານ & Webhook ໃຫ້ແລ້ວເຈົ້າ.',
      };
    }
    if (/^(?:ເປີດ|ໄປ|ເຂົ້າ|ກົດ).*(?:ຕັ້ງຄ່າຮ້ານ|ຕັ້ງຄ່າສຽງ|ຕັ້ງຄ່າ)/.test(text)) {
      return {
        actions: [{ type: 'NAVIGATE_PAGE', page: 'settings', settingsSubTab: 'shop' }],
        replyLao: 'ເປີດໜ້າ ຕັ້ງຄ່າຮ້ານ & ສຽງສັ່ງ ໃຫ້ແລ້ວເຈົ້າ.',
      };
    }

    // Instant 4 Table Action Modal Buttons via Voice
    if (/ຍ້າຍ\s*\/\s*ໂຮມໂຕະ|ໂຮມໂຕະ|ເປີດ.*ໂຮມໂຕະ/.test(text)) {
      return {
        actions: [{ type: 'OPEN_MODAL', modal: 'table_merge' }],
        replyLao: 'ເປີດໜ້າ ຍ້າຍ/ໂຮມໂຕະ ໃຫ້ແລ້ວເຈົ້າ.',
      };
    }
    if (/ຈ່າຍແທນ\s*\/\s*ລວມບິນ|ລວມບິນ|ເປີດ.*ຈ່າຍແທນ/.test(text)) {
      return {
        actions: [{ type: 'OPEN_MODAL', modal: 'table_combined' }],
        replyLao: 'ເປີດໜ້າ ຈ່າຍແທນ/ລວມບິນ ໃຫ້ແລ້ວເຈົ້າ.',
      };
    }
    if (/ຍ້າຍ\s*\/\s*ສັ່ງເມນູ|ສັ່ງເມນູໃຫ້ໂຕະອື່ນ|ຍ້າຍເມນູ/.test(text)) {
      return {
        actions: [{ type: 'OPEN_MODAL', modal: 'table_items' }],
        replyLao: 'ເປີດໜ້າ ຍ້າຍ/ສັ່ງເມນູ ໃຫ້ແລ້ວເຈົ້າ.',
      };
    }
    if (/ຈ່າຍຊ່ວຍບາງສ່ວນ|ເປີດ.*ຈ່າຍຊ່ວຍ/.test(text)) {
      return {
        actions: [{ type: 'OPEN_MODAL', modal: 'table_sponsor' }],
        replyLao: 'ເປີດໜ້າ ຈ່າຍຊ່ວຍບາງສ່ວນ ໃຫ້ແລ້ວເຈົ້າ.',
      };
    }

    // Instant Bill-Only OR Menu-Only Display Language Switcher (never changes app chrome)
    if (/(?:ສະແດງ|ປ່ຽນ|ແປ).*?(?:ພາສາ)?(ໄທ|ອັງກິດ|ອັງກິ|ຈີນ|ຈິນ|ຍີ່ປຸ່ນ|ຍີປຸນ|ຝຣັ່ງ|ຟລັ່ງ|ຟຣັ່ງ|ລາວ)/i.test(text)) {
      const m = text.match(/(ໄທ|ອັງກິດ|ອັງກິ|ຈີນ|ຈິນ|ຍີ່ປຸ່ນ|ຍີປຸນ|ຝຣັ່ງ|ຟລັ່ງ|ຟຣັ່ງ|ລາວ)/i);
      const map: Record<string, { code: MenuDisplayLang; label: string }> = {
        ລາວ: { code: 'lo', label: 'ລາວ' },
        ໄທ: { code: 'th', label: 'ໄທ' },
        ອັງກິດ: { code: 'en', label: 'ອັງກິດ' },
        ອັງກິ: { code: 'en', label: 'ອັງກິດ' },
        ຈີນ: { code: 'zh', label: 'ຈີນ' },
        ຈິນ: { code: 'zh', label: 'ຈີນ' },
        ຍີ່ປຸ່ນ: { code: 'ja', label: 'ຍີ່ປຸ່ນ' },
        ຍີປຸນ: { code: 'ja', label: 'ຍີ່ປຸ່ນ' },
        ຝຣັ່ງ: { code: 'fr', label: 'ຝຣັ່ງ' },
        ຟລັ່ງ: { code: 'fr', label: 'ຝຣັ່ງ' },
        ຟຣັ່ງ: { code: 'fr', label: 'ຝຣັ່ງ' },
      };
      const picked = m ? map[m[1]] : null;
      if (picked) {
        const mentionsBill = /ບິນ|ໃບບິນ|ລາຍການບິນ/.test(text);
        const mentionsMenu = /ເມນູ/.test(text);
        if (mentionsBill && !mentionsMenu) {
          return {
            actions: [{ type: 'SET_BILL_DISPLAY_LANGUAGE', billDisplayLanguage: picked.code }],
            replyLao: `ແປພາສາສະເພາະໃນບິນເປັນພາສາ${picked.label}ແລ້ວເຈົ້າ (ໜ້າເມນູ ແລະ ພາກສ່ວນອື່ນຍັງຄົງເດີມ).`,
          };
        }
        if (mentionsMenu && !mentionsBill) {
          return {
            actions: [{ type: 'SET_MENU_DISPLAY_LANGUAGE', menuDisplayLanguage: picked.code }],
            replyLao: `ປ່ຽນພາສາຊື່ເມນູເປັນພາສາ${picked.label}ແລ້ວເຈົ້າ (ສ່ວນອື່ນຂອງແອັບຍັງເປັນພາສາລາວຄືເກົ່າ).`,
          };
        }
        if (mentionsBill && mentionsMenu) {
          return {
            actions: [
              { type: 'SET_MENU_DISPLAY_LANGUAGE', menuDisplayLanguage: picked.code },
              { type: 'SET_BILL_DISPLAY_LANGUAGE', billDisplayLanguage: picked.code },
            ],
            replyLao: `ປ່ຽນພາສາຊື່ເມນູ ແລະ ບິນເປັນພາສາ${picked.label}ແລ້ວເຈົ້າ.`,
          };
        }
      }
    }

    // Fast Batch Voice Menu Creation (e.g., "ສ້າງເມນູໃໝ່ໃຫ້ແດ່ ນ້ຳແປັບຊີ ກວດລະ ສິບພັນ ແລະ ເຂົ້າໜົມຂຽບກຸ້ງ ຫາພັນ")
    const parseLaoPrice = (slice: string): { price: number; matchText: string } | null => {
      const normalized = slice
        .replace(/[໐-໙]/g, (d) => String(d.charCodeAt(0) - 0x0ed0))
        .replace(/[,.\s]+/g, ' ')
        .trim();
      const numUnitMatch = normalized.match(/(\d+(?:\.\d+)?)\s*(ແສນ|ໝື່ນ|ຫມື່ນ|ພັນ|ຮ້ອຍ)?/);
      if (numUnitMatch) {
        const base = Number(numUnitMatch[1]);
        const unit = numUnitMatch[2] || '';
        const mult =
          unit === 'ແສນ' ? 100000 : unit === 'ໝື່ນ' || unit === 'ຫມື່ນ' ? 10000 : unit === 'ພັນ' ? 1000 : unit === 'ຮ້ອຍ' ? 100 : 1;
        const total = Math.round(base * mult);
        if (total >= 500) return { price: total, matchText: numUnitMatch[0] };
      }
      const wordNums: Array<[RegExp, number]> = [
        [/ໜຶ່ງແສນ|ຫນຶ່ງແສນ|ນຶ່ງແສນ/, 100000],
        [/ເກົ້າສິບພັນ/, 90000],
        [/ແປດສິບພັນ/, 80000],
        [/ເຈັດສິບພັນ/, 70000],
        [/ຫົກສິບພັນ/, 60000],
        [/ຫ້າສິບພັນ|ຫາສິບພັນ/, 50000],
        [/ສີ່ສິບພັນ/, 40000],
        [/ສາມສິບພັນ/, 30000],
        [/ຊາວຫ້າພັນ|ຊາວຫາພັນ/, 25000],
        [/ຊາວພັນ/, 20000],
        [/ສິບຫ້າພັນ|ສິບຫາພັນ/, 15000],
        [/ສິບສອງພັນ/, 12000],
        [/ສິບພັນ|ໜຶ່ງໝື່ນ|ຫນຶ່ງໝື່ນ/, 10000],
        [/ເກົ້າພັນ/, 9000],
        [/ແປດພັນ/, 8000],
        [/ເຈັດພັນ/, 7000],
        [/ຫົກພັນ/, 6000],
        [/ຫ້າພັນ|ຫາພັນ/, 5000],
        [/ສີ່ພັນ/, 4000],
        [/ສາມພັນ/, 3000],
        [/ສອງພັນ/, 2000],
        [/ໜຶ່ງພັນ|ພັນ/, 1000],
      ];
      for (const [re, val] of wordNums) {
        const m = normalized.replace(/\s+/g, '').match(re);
        if (m) return { price: val, matchText: m[0] };
      }
      return null;
    };

    const inferCategoryForDish = (dishName: string): string => {
      const s = dishName.toLowerCase();
      if (/ນ້ຳ|ແປັບຊີ|ເປັບຊີ|pepsi|coke|ໂຄກ|ເບຍ|beer|ກາເຟ|ຊາ|ໂຊດາ|ນົມ|ສະໄປຣ|sprite|fanta|ແຟນຕ້າ|ດື່ມ|ເຄື່ອງດື່ມ/.test(s)) {
        const drinksCat = db.categories.find((c) => /drink|ເຄື່ອງດື່ມ|ນ້ຳ/i.test(`${c.id} ${c.label}`));
        if (drinksCat) return drinksCat.id;
      }
      if (/ເຂົ້າໜົມ|ຂຽບກຸ້ງ|ຂະໜົມ|ຂອງວ່າງ| snack|ມັນຝຣັ່ງ|ກຸ້ງທອດ/.test(s)) {
        const snackCat = db.categories.find((c) => /snack|side|ເຄື່ອງຄຽງ|ອາຫານວ່າງ|ກິນຫຼິ້ນ|ຂອງວ່າງ|ເພີ່ມ/i.test(`${c.id} ${c.label}`));
        if (snackCat) return snackCat.id;
        return db.categories[db.categories.length - 1]?.id || 'custom';
      }
      return db.categories[0]?.id || 'noodles';
    };

    if (/(?:ສ້າງ|ຂໍໃຫ້ສ້າງ|ເພີ່ມ|ລົງ).*(?:ເມນູ|ລາຍການ)(?:ໃໝ່)?/i.test(text)) {
      const stripped = text
        .replace(/^(?:.*?)(?:ສ້າງເມນູໃໝ່ໃຫ້ແດ່|ຂໍໃຫ້ສ້າງເມນູໃໝ່ຂຶ້ນໃຫ້ແດ່|ຂໍໃຫ້ສ້າງເມນູໃໝ່|ສ້າງເມນູໃໝ່|ສ້າງເມນູ|ເພີ່ມເມນູໃໝ່|ເພີ່ມເມນູ)\s*/i, '')
        .replace(/(?:ໃຫ້ແດ່|ແດ່|ເດີ້|ເຈົ້າ|ດຸ|ນຳ|ເລີຍ)+$/g, '')
        .trim();
      const chunks = stripped
        .split(/\s*(?:ແລະ|ກັບ|,|;|\+)\s*/)
        .map((c) => c.trim())
        .filter(Boolean);

      const createdActions: VoiceCommandAction[] = [];
      const spokenItems: string[] = [];
      for (const chunk of chunks) {
        const cleanedChunk = chunk.replace(/ໝວດ(?:ໝູ່)?\s*[^\s]+/g, '').trim();
        const priceHit = parseLaoPrice(cleanedChunk);
        if (!priceHit) continue;
        const unitStripped = cleanedChunk
          .replace(new RegExp(priceHit.matchText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'), '')
          .replace(/(?:ກີບ|ກວດລະ|ຂວດລະ|ຖ້ວຍລະ|ຈານລະ|ຖົງລະ|ປ໋ອງລະ|ແກ້ວລະ|ຊຸດລະ|ລາຄາ|ອັນລະ|ຊອງລະ|ໂຄຕ້າ)\s*/g, '')
          .replace(/\s+/g, ' ')
          .trim();
        if (unitStripped.length >= 2) {
          const catId = inferCategoryForDish(unitStripped);
          createdActions.push({
            type: 'CREATE_MENU_ITEM',
            itemName: unitStripped,
            unitPrice: priceHit.price,
            category: catId,
          });
          spokenItems.push(`${unitStripped} ${priceHit.price.toLocaleString()} ກີບ`);
        }
      }
      if (createdActions.length > 0) {
        return {
          actions: createdActions,
          replyLao: `ສ້າງເມນູໃໝ່ໃຫ້ຮຽບຮ້ອຍແລ້ວເຈົ້າ: ${spokenItems.join(', ')} — ເຂົ້າລາຍການເມນູທັນທີແລ້ວ (ກຳລັງປັບຮູບອາຫານຈິງໃຫ້ຕໍ່).`,
        };
      }
    }

    // Zero-quota Sales / Debt / Open-Table Summary (runs before isQuestion guard)
    const isSalesSummaryAsk =
      /(?:ສະຫຼຸບ|ສະຫລຸບ|ຍອດຂາຍ|ລວມຍອດ|ຂາຍໄດ້|ລາຍງານ)(?:.*)(?:ມື້ນີ້|ມືນີ້|ເດືອນນີ້|ປີນີ້|ທັງໝົດ)/.test(text) ||
      /^(?:ສະຫຼຸບ|ສະຫລຸບ)(?:ຍອດ|ຍອດຂາຍ|ລາຍງານ)?$/.test(text);
    if (isSalesSummaryAsk) {
      const periodKey: 'today' | 'month' | 'year' | 'all' = /ເດືອນນີ້/.test(text)
        ? 'month'
        : /ປີນີ້/.test(text)
          ? 'year'
          : /ທັງໝົດ/.test(text)
            ? 'all'
            : 'today';
      const periodLabel =
        periodKey === 'month'
          ? 'ເດືອນນີ້'
          : periodKey === 'year'
            ? 'ປີນີ້'
            : periodKey === 'all'
              ? 'ທັງໝົດ'
              : 'ມື້ນີ້';
      const summary = computeSalesReportSummary(periodKey);
      const s = summary as {
        receiptCount: number;
        paidCollectedLak: number;
        cashLak: number;
        transferLak: number;
        debtIssuedLak: number;
        discountLak: number;
        unpaidDebtTotalLak: number;
      };
      return {
        actions: [{ type: 'NAVIGATE_PAGE', page: 'receipts', receiptsSubTab: 'sales' }],
        replyLao: `ສະຫຼຸບຍອດຂາຍ${periodLabel}: ທັງໝົດ ${s.receiptCount} ບິນ, ຮັບແລ້ວ ${s.paidCollectedLak.toLocaleString()} ກີບ (ສົດ ${s.cashLak.toLocaleString()}, ໂອນ ${s.transferLak.toLocaleString()}${s.debtIssuedLak > 0 ? `, ຕິດໜີ້ໃໝ່ ${s.debtIssuedLak.toLocaleString()}` : ''}${s.discountLak > 0 ? `, ສ່ວນຫຼຸດ ${s.discountLak.toLocaleString()}` : ''}) ເຈົ້າ.`,
      };
    }

    if (/(?:ສະຫຼຸບ|ສະຫລຸບ|ຍອດ|ລວມ)(?:.*)(?:ບິນຕິດໜີ້|ໜີ້)/.test(text)) {
      const unpaid = db.debts.filter((d) => d.status === 'unpaid');
      const unpaidTotal = unpaid.reduce((s, d) => s + d.totalAmount, 0);
      return {
        actions: [{ type: 'NAVIGATE_PAGE', page: 'receipts', receiptsSubTab: 'debts' }],
        replyLao:
          unpaid.length === 0
            ? 'ຕອນນີ້ບໍ່ມີບິນຕິດໜີ້ຄ້າງເຈົ້າ.'
            : `ມີບິນຕິດໜີ້ຄ້າງ ${unpaid.length} ບິນ ລວມ ${unpaidTotal.toLocaleString()} ກີບ ເຈົ້າ.`,
      };
    }

    if (/ໂຕະໃດ(?:ຄ້າງ|ມີບິນ|ຍັງບໍ່ຈ່າຍ)|ໂຕະຄ້າງບິນ/.test(text)) {
      const openTables = db.tables
        .map((t) => ({ label: t.label, total: computeBillSummary(t).netDue }))
        .filter((t) => t.total > 0);
      if (openTables.length === 0) {
        return {
          actions: [{ type: 'NAVIGATE_PAGE', page: 'pos' }],
          replyLao: 'ຕອນນີ້ບໍ່ມີໂຕະຄ້າງບິນເຈົ້າ.',
        };
      }
      const list = openTables.map((t) => `${t.label} (${t.total.toLocaleString()} ກີບ)`).join(', ');
      const grandTotal = openTables.reduce((s, t) => s + t.total, 0);
      return {
        actions: [{ type: 'NAVIGATE_PAGE', page: 'pos' }],
        replyLao: `ໂຕະຄ້າງບິນ ${openTables.length} ໂຕະ: ${list} ລວມ ${grandTotal.toLocaleString()} ກີບ ເຈົ້າ.`,
      };
    }

    // Zero-quota single-table bill summary (e.g. "ສະຫຼຸບບິນໂຕະ 2", "ໂຕະ 1 ມີຫຍັງແດ່", "ຍອດໂຕະ 3 ເທົ່າໃດ")
    const isTableSummaryAsk =
      /(?:ສະຫຼຸບ|ສະຫລຸບ|ລວມ)(?:\s*ບິນ)?(?:\s*ໂຕະ\s*\d+|\s*ກັບບ້ານ|\s*ຊື້ກັບ)?/.test(text) ||
      /(?:ເບິ່ງບິນ|ອ່ານບິນ|ບິນໂຕະ|ຍອດໂຕະ)/.test(text) ||
      /(?:ໂຕະ\s*\d+|ກັບບ້ານ|ຊື້ກັບ).*(?:ມີຫຍັງ|ເທົ່າໃດ|ເທົ່າໄດ|ຈັກກີບ|ລວມເທົ່າ)/.test(text);
    const isExplicitCheckout = /ເຊັກບິນ|ໄລ່ບິນ|ໄລ່ເງິນ|ຄິດໄລ່ບິນ|ຄິດບິນ|ຄິດເງິນ|ປິດບິນ|ເກັບເງິນ|ຈ່າຍເງິນ|ຈ່າຍສົດ|ເງິນສົດ|ໂອນ|qr/i.test(text);
    const mentionsMenuCrud = /ສ້າງເມນູ|ເພີ່ມເມນູ|ແກ້ໄຂ|ປ່ຽນຊື່|ປ່ຽນລາຄາ|ປ່ຽນຮູບ|ສ້າງຮູບ|ລຶບເມນູ|ເພີ່ມໂຕະ|ລຶບໂຕະ|ໝວດໝູ່|ຕັ້ງເມນູ|ເຂົ້າເມນູ|ຕິດໜີ້|ຈົດໜີ້|ແປະບິນ|ຄ້າງບິນ|ຈ່າຍໜີ້|ໃຊ້ໜີ້|ປ່ຽນທະນາຄານ|ສະແກນ\s*qr|ຈຳລອງ|ຕັດຍອດ|webhook|ແນະນຳ/i.test(text);
    if (isTableSummaryAsk && !isExplicitCheckout && !mentionsMenuCrud) {
      const explicitTarget = detectFastTableTarget(text);
      const targetId = explicitTarget || defaultTableId;
      const tbl = db.tables.find((t) => t.tableId === targetId);
      if (tbl) {
        const netDue = computeBillSummary(tbl).netDue;
        if (tbl.items.length === 0 || netDue <= 0) {
          return {
            actions: [{ type: 'SHOW_BILL', tableId: targetId }],
            replyLao: `${tbl.label} ຍັງວ່າງຢູ່ ຍັງບໍ່ມີລາຍການອາຫານເທື່ອເຈົ້າ.`,
          };
        }
        const itemPreview = tbl.items
          .slice(0, 6)
          .map((it) => `${it.name} ${it.quantity}`)
          .join(', ');
        const moreText = tbl.items.length > 6 ? ` ແລະ ອີກ ${tbl.items.length - 6} ລາຍການ` : '';
        const breakdown = buildSpokenBillSummary(tbl);
        return {
          actions: [{ type: 'SHOW_BILL', tableId: targetId }],
          replyLao: `${tbl.label}: ${itemPreview}${moreText} — ${breakdown} ເຈົ້າ.`,
        };
      }
    }

    // Do not hijack menu creation/edits, image regeneration, table/category CRUD, settings edits, credit/debt, or questions
    if (mentionsMenuCrud) {
      return null;
    }
    const isQuestion = /ເທົ່າໃດ|ເທົ່າໄດ|ຈັກ|ແມ່ນບໍ່|ບໍ\?|\?|ມີຫຍັງ|ແມ່ນຫຍັງ/.test(text);
    if (isQuestion) return null;

    // Fast single-table checkout or show bill
    const isCheckout = /ເຊັກບິນ|ໄລ່ບິນ|ໄລ່ເງິນ|ຄິດໄລ່ບິນ|ຄິດບິນ|ຄິດເງິນ|ປິດບິນ|ເກັບເງິນ|ຈ່າຍເງິນ|ສະຫຼຸບບິນ|ສະຫລຸບບິນ/.test(text);
    const matchedMenus: Array<{ item: MenuItem; idx: number; matchedLen: number }> = [];
    const lowerText = text.toLowerCase();

    for (const m of db.menu) {
      const candidates = [m.name, ...m.aliases].sort((a, b) => b.length - a.length);
      for (const cand of candidates) {
        const idx = lowerText.indexOf(cand.toLowerCase());
        if (idx !== -1) {
          matchedMenus.push({ item: m, idx, matchedLen: cand.length });
          break;
        }
      }
    }

    const hasDishMention = matchedMenus.length > 0;

    // Let confirmation-only replies pass to Gemini with conversation history so 2-step confirmation completes cleanly
    if (/^(?:ໂອເຄ|ok|ຕົກລົງ|ປິດເລີຍ|ຄົບແລ້ວ|ເຫັນແລ້ວ|ໄດ້ແລ້ວ|ຢືນຢັນ|ແມ່ນແລ້ວ|ບັນທຶກເລີຍ)$/i.test(text)) {
      return null;
    }

    // Immediate Split Payment Modal Trigger (e.g. "ເຂົາຈ່າຍສົດ ແລະ ໂອນ", "ເຂົາຈ່າຍແດ່ ຕິດໜີ້ແດ່", "ເຂົ້າແຍກຈ່າຍ")
    const isSplitIntent =
      /ແຍກຈ່າຍ|ແບ່ງຈ່າຍ/.test(text) ||
      (/ສົດ/.test(text) && /ໂອນ|qr|ສະແກນ/i.test(text)) ||
      (/ສົດ/.test(text) && /ຕິດໜີ້|ໜີ້/.test(text)) ||
      (/ໂອນ|qr|ສະແກນ/i.test(text) && /ຕິດໜີ້|ໜີ້/.test(text)) ||
      (/ຈ່າຍ.*ແດ່.*(?:ໂອນ|ສົດ|ຕິດໜີ້|ໜີ້)/.test(text));

    if (isSplitIntent && !hasDishMention) {
      const targetId = detectFastTableTarget(text) || defaultTableId;
      const tbl = db.tables.find((t) => t.tableId === targetId);
      if (tbl) {
        const total = computeBillSummary(tbl).netDue;
        if (total <= 0) {
          return {
            actions: [{ type: 'SHOW_BILL', tableId: targetId }],
            replyLao: `${tbl.label} ຍັງວ່າງຢູ່ ຍັງບໍ່ມີລາຍການອາຫານເທື່ອເຈົ້າ.`,
          };
        }
        return {
          actions: [
            {
              type: 'OPEN_SPLIT_PAYMENT',
              tableId: targetId,
              cashAmount: 0,
              transferAmount: 0,
              debtAmount: 0,
            },
          ],
          needsClarification: true,
          replyLao: `ເປີດໜ້າແຍກຈ່າຍ ${tbl.label} (ລວມ ${total.toLocaleString()} ກີບ) ໃຫ້ແລ້ວເຈົ້າ. ກະລຸນາລະບຸຍອດແຕ່ລະຊ່ອງທາງ ຫຼື ກົດຢືນຢັນໃນໜ້າຕ່າງກ່ອນປິດບິນເດີ້ເຈົ້າ.`,
        };
      }
    }

    // Single-method payment request ALWAYS opens the matching modal FIRST & asks confirmation (never auto-closes!)
    const isSinglePaymentTrigger =
      isCheckout || /^(?:ຈ່າຍສົດ|ເງິນສົດ|ໂອນ|qr|ຕິດໜີ້)/i.test(text);
    if (isSinglePaymentTrigger && !hasDishMention) {
      const targetId = detectFastTableTarget(text) || defaultTableId;
      const tbl = db.tables.find((t) => t.tableId === targetId);
      if (!tbl) return null;
      const total = computeBillSummary(tbl).netDue;
      if (total === 0) {
        return {
          actions: [{ type: 'SHOW_BILL', tableId: targetId }],
          replyLao: `${tbl.label} ຍັງວ່າງຢູ່ ຍັງບໍ່ມີລາຍການອາຫານເທື່ອເຈົ້າ.`,
        };
      }
      const isDebt = /ຕິດໜີ້|ຄ້າງໜີ້|ຈົດໜີ້/.test(text);
      const isTransfer = /ໂອນ|bcel|ldb|jdb|ສະແກນ|qr/i.test(text);
      const isCash = /ເງິນສົດ|ຈ່າຍສົດ|ສົດ/.test(text);

      if (isDebt) {
        return {
          actions: [
            { type: 'SELECT_TABLE', tableId: targetId },
            { type: 'OPEN_MODAL', modal: 'credit' },
          ],
          needsClarification: true,
          replyLao: `ເປີດໜ້າຕິດໜີ້ ${tbl.label} (${total.toLocaleString()} ກີບ) ໃຫ້ແລ້ວເຈົ້າ. ກະລຸນາລະບຸຊື່ລູກຄ້າ ແລ້ວຢືນຢັນກ່ອນບັນທຶກເດີ້ເຈົ້າ.`,
        };
      }
      if (isCash) {
        const breakdown = buildSpokenBillSummary(tbl);
        return {
          actions: [
            { type: 'SELECT_TABLE', tableId: targetId },
            { type: 'OPEN_MODAL', modal: 'cash_checkout' },
          ],
          needsClarification: true,
          replyLao: `ເປີດໜ້າຮັບເງິນສົດ ${tbl.label} (${breakdown}) ແລ້ວເຈົ້າ. ໄດ້ຮັບເງິນສົດຄົບລະບໍເຈົ້າ? ຖ້າຄົບແລ້ວໃຫ້ຂ້ອຍບັນທຶກບິນເລີຍບໍ?`,
        };
      }
      if (isTransfer) {
        const requestedBank = detectBankCode(text);
        const breakdown = buildSpokenBillSummary(tbl);
        return {
          actions: [
            {
              type: 'OPEN_QR_CHECKOUT',
              tableId: targetId,
              ...(requestedBank ? { bank: requestedBank } : {}),
            },
          ],
          needsClarification: true,
          replyLao: `ເປີດໜ້າຍອດຕ້ອງໂອນ ${tbl.label} (${breakdown}) ແລ້ວເຈົ້າ. ເຫັນລາຍການໂອນເຂົ້າຄົບລະບໍເຈົ້າ? ຖ້າຄົບແລ້ວໃຫ້ຂ້ອຍບັນທຶກບິນເລີຍບໍ?`,
        };
      }
      const breakdown = buildSpokenBillSummary(tbl);
      return {
        actions: [{ type: 'SHOW_BILL', tableId: targetId }],
        needsClarification: true,
        replyLao: `${tbl.label}: ${breakdown}. ຖ້າເງິນສົດໄດ້ຮັບຄົບລະບໍ ຫຼື ຖ້າໂອນເຫັນລາຍການໂອນເຂົ້າຄົບລະບໍເຈົ້າ? ຖ້າຄົບແລ້ວໃຫ້ຂ້ອຍບັນທຶກບິນເລີຍບໍ?`,
      };
    }

    // Fast deterministic dish ordering for single-table, takeaway, OR active table on screen (0 quota!)
    if (hasDishMention && !/ລົບ|ຍ້າຍ|ປ່ຽນ|ລ້າງ/.test(text)) {
      const explicitTargetId = detectFastTableTarget(text);
      const hasMultiTable = (text.match(/ໂຕະ\s*\d+/gi) || []).length > 1;
      const targetId = explicitTargetId || defaultTableId;
      const parseLaoQty = (slice: string): number | null => {
        const norm = slice.replace(/[໐-໙]/g, (d) => String(d.charCodeAt(0) - 0x0ed0));
        const numMatch = norm.match(/(\d+)/);
        if (numMatch) return Math.max(1, Math.min(50, Number(numMatch[1])));
        if (/ສິບ/.test(norm)) return 10;
        if (/ເກົ້າ/.test(norm)) return 9;
        if (/ແປດ/.test(norm)) return 8;
        if (/ເຈັດ/.test(norm)) return 7;
        if (/ຫົກ/.test(norm)) return 6;
        if (/ຫ້າ|ຫາ/.test(norm)) return 5;
        if (/ສີ່/.test(norm)) return 4;
        if (/ສາມ/.test(norm)) return 3;
        if (/ສອງ/.test(norm)) return 2;
        if (/ໜຶ່ງ|ຫນຶ່ງ|ນຶ່ງ/.test(norm)) return 1;
        return null;
      };
      if (targetId && !hasMultiTable) {
        const sorted = matchedMenus.sort((a, b) => a.idx - b.idx || b.matchedLen - a.matchedLen);
        const filtered: typeof sorted = [];
        for (const m of sorted) {
          const overlaps = filtered.some(
            (f) =>
              (m.idx >= f.idx && m.idx < f.idx + f.matchedLen) ||
              (f.idx >= m.idx && f.idx < m.idx + m.matchedLen)
          );
          if (!overlaps) filtered.push(m);
        }

        if (filtered.length > 0) {
          const actions: VoiceCommandAction[] = [];
          const spokenParts: string[] = [];
          let estimatedAddedTotal = 0;

          for (let i = 0; i < filtered.length; i++) {
            const cur = filtered[i];
            const afterStart = cur.idx + cur.matchedLen;
            const nextIdx = i + 1 < filtered.length ? filtered[i + 1].idx : text.length;
            const trailingSlice = text.slice(afterStart, Math.min(nextIdx, afterStart + 24));
            const prevEnd = i > 0 ? filtered[i - 1].idx + filtered[i - 1].matchedLen : 0;
            const leadingSlice = text.slice(Math.max(prevEnd, cur.idx - 10), cur.idx);
            const qty = parseLaoQty(trailingSlice) ?? parseLaoQty(leadingSlice) ?? 1;
            actions.push({
              type: 'ADD_ITEM',
              tableId: targetId,
              menuItemId: cur.item.id,
              itemName: cur.item.name,
              quantity: qty,
            });
            spokenParts.push(`${cur.item.name} ${qty}`);
            estimatedAddedTotal += cur.item.price * qty;
          }

          const tbl = db.tables.find((t) => t.tableId === targetId);
          const tblLabel = tbl?.label || targetId;
          const isPayNow = /ຈ່າຍສົດ|ເງິນສົດ|ໂອນ\s*(?:bcel|ldb|jdb)?|ເຊັກບິນເລີຍ|ຈ່າຍເລີຍ/i.test(text);
          if (isPayNow) {
            const isTransfer = /ໂອນ|bcel|ldb|jdb/i.test(text);
            const finalTotal = (tbl ? computeBillSummary(tbl).netDue : 0) + estimatedAddedTotal;
            if (isTransfer) {
              const requestedBank = detectBankCode(text);
              actions.push({
                type: 'OPEN_QR_CHECKOUT',
                tableId: targetId,
                ...(requestedBank ? { bank: requestedBank } : {}),
              });
            }
            // Add items now, then ask confirmation BEFORE closing the bill!
            return {
              actions,
              needsClarification: true,
              replyLao: `ລົງບິນ ${tblLabel} (${spokenParts.join(', ')}) ລວມ ${finalTotal.toLocaleString()} ກີບແລ້ວເຈົ້າ. ${
                isTransfer
                  ? 'ເຫັນລາຍການໂອນເງິນຄົບລະບໍເຈົ້າ? ແນ່ໃຈລະບໍ ໃຫ້ຂ້ອຍບັນທຶກບິນເລີຍເດີ້?'
                  : 'ກວດເບິ່ງເງິນສົດຄົບລະບໍເຈົ້າ? ແນ່ໃຈລະບໍ ໃຫ້ຂ້ອຍບັນທຶກບິນເລີຍເດີ້?'
              }`,
            };
          }

          const nextTotal = (tbl ? computeBillSummary(tbl).netDue : 0) + estimatedAddedTotal;
          return {
            actions,
            replyLao: `ລົງບິນ ${tblLabel}: ${spokenParts.join(', ')} ແລ້ວ (ລວມ ${nextTotal.toLocaleString()} ກີບ) ເຈົ້າ.`,
          };
        }
      }
    }

    return null;
  }

  function computeSalesReportSummary(periodFilter?: 'today' | 'month' | 'year' | 'all') {
    const now = new Date();
    const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const monthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const yearKey = `${now.getFullYear()}`;

    const buildPeriod = (matcher: (iso: string) => boolean) => {
      const matchedReceipts = db.receipts.filter((r) => matcher(r.paidAt || ''));
      const matchedDebts = db.debts.filter((d) => matcher(d.createdAt || ''));
      let cashLak = 0;
      let transferLak = 0;
      let splitDebtLak = 0;
      let discountLak = 0;
      let discountedReceiptCount = 0;
      const itemMap = new Map<string, { name: string; qty: number; revenueLak: number }>();

      for (const r of matchedReceipts) {
        if (r.paymentMethod === 'CASH') cashLak += r.totalAmount;
        else if (r.paymentMethod === 'TRANSFER') transferLak += r.totalAmount;
        else if (r.paymentMethod === 'SPLIT') {
          cashLak += r.cashAmount || 0;
          transferLak += r.transferAmount || 0;
          splitDebtLak += r.debtAmount || 0;
        }
        const disc = Math.max(0, Math.round(r.discountAmount || 0));
        if (disc > 0) {
          discountLak += disc;
          discountedReceiptCount += 1;
        }

        if (r.receiptKind !== 'DEBT_PAYMENT' && r.receiptKind !== 'SPONSOR_PAYMENT') {
          for (const it of r.items) {
            if (it.menuItemId === 'split-debt-balance' || it.menuItemId === 'sponsor-partial') continue;
            const cur = itemMap.get(it.name) || { name: it.name, qty: 0, revenueLak: 0 };
            cur.qty += it.quantity;
            cur.revenueLak += it.unitPrice * it.quantity;
            itemMap.set(it.name, cur);
          }
        }
      }

      const matchedDebtPayments = db.debts.filter(
        (d) => d.status === 'paid' && matcher(d.paidAt || d.createdAt || '')
      );
      const debtCollectedCashLak = matchedDebtPayments
        .filter((d) => d.paymentMethod === 'CASH')
        .reduce((s, d) => s + d.totalAmount, 0);
      const debtCollectedTransferLak = matchedDebtPayments
        .filter((d) => d.paymentMethod === 'TRANSFER')
        .reduce((s, d) => s + d.totalAmount, 0);

      const newFullDebtLak = matchedDebts
        .filter((d) => !d.items.some((i) => i.menuItemId === 'split-debt-balance'))
        .reduce((s, d) => s + d.totalAmount, 0);

      const topItems = Array.from(itemMap.values())
        .sort((a, b) => b.qty - a.qty || b.revenueLak - a.revenueLak)
        .slice(0, 10);

      return {
        receiptCount: matchedReceipts.length,
        paidCollectedLak: cashLak + transferLak,
        cashLak,
        transferLak,
        debtIssuedLak: splitDebtLak + newFullDebtLak,
        debtCollectedCount: matchedDebtPayments.length,
        debtCollectedCashLak,
        debtCollectedTransferLak,
        debtCollectedTotalLak: debtCollectedCashLak + debtCollectedTransferLak,
        debtPayments: matchedDebtPayments.slice(0, 20).map((d) => ({
          debtNumber: d.debtNumber,
          receiptNumber: d.receiptNumber || null,
          customerName: d.customerName,
          tableLabel: d.tableLabel,
          totalAmount: d.totalAmount,
          totalLao: `${numberToLaoWords(d.totalAmount)}ກີບ`,
          debtDate: formatLocalDateTime(d.createdAt),
          paidDate: formatLocalDateTime(d.paidAt),
          paymentMethod: d.paymentMethod || 'CASH',
          bank: d.bank || null,
        })),
        discountLak,
        discountedReceiptCount,
        topItems,
      };
    };

    const formatLocalDateTime = (iso?: string) => {
      if (!iso) return '';
      const dt = new Date(iso);
      if (Number.isNaN(dt.getTime())) return iso.slice(0, 10);
      return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')} ${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
    };

    const dateKey = (iso: string) => {
      const dt = new Date(iso);
      if (Number.isNaN(dt.getTime())) return '';
      return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
    };
    const all = {
      today: buildPeriod((iso) => dateKey(iso) === todayKey),
      month: buildPeriod((iso) => dateKey(iso).startsWith(monthKey)),
      year: buildPeriod((iso) => dateKey(iso).startsWith(yearKey)),
      allTime: buildPeriod(() => true),
      unpaidDebtTotalLak: db.debts
        .filter((d) => d.status === 'unpaid')
        .reduce((s, d) => s + d.totalAmount, 0),
      unpaidDebtCount: db.debts.filter((d) => d.status === 'unpaid').length,
    };

    if (periodFilter === 'today') return { period: 'today', ...all.today, unpaidDebtTotalLak: all.unpaidDebtTotalLak, unpaidDebtCount: all.unpaidDebtCount };
    if (periodFilter === 'month') return { period: 'month', ...all.month, unpaidDebtTotalLak: all.unpaidDebtTotalLak, unpaidDebtCount: all.unpaidDebtCount };
    if (periodFilter === 'year') return { period: 'year', ...all.year, unpaidDebtTotalLak: all.unpaidDebtTotalLak, unpaidDebtCount: all.unpaidDebtCount };
    return all;
  }

  function buildFullLedgerContext() {
    const fmtDateTime = (iso?: string) => {
      if (!iso) return '';
      const dt = new Date(iso);
      if (Number.isNaN(dt.getTime())) return iso.slice(0, 10);
      return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')} ${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
    };
    const now = new Date();
    const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const toDateKey = (iso?: string) => {
      if (!iso) return '';
      const dt = new Date(iso);
      if (Number.isNaN(dt.getTime())) return '';
      return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
    };

    const unpaidDebts = db.debts
      .filter((d) => d.status === 'unpaid')
      .map((d) => ({
        debtNumber: d.debtNumber,
        customerName: d.customerName,
        customerPhone: d.customerPhone || null,
        tableLabel: d.tableLabel,
        totalAmount: d.totalAmount,
        totalLao: `${numberToLaoWords(d.totalAmount)}ກີບ`,
        debtDate: fmtDateTime(d.createdAt),
        dueDate: d.dueDate || null,
        items: d.items.map((i) => `${i.name} x${i.quantity}`),
      }));

    const paidDebts = db.debts
      .filter((d) => d.status === 'paid')
      .sort((a, b) => new Date(b.paidAt || b.createdAt).getTime() - new Date(a.paidAt || a.createdAt).getTime())
      .slice(0, 50)
      .map((d) => ({
        debtNumber: d.debtNumber,
        receiptNumber: d.receiptNumber || null,
        customerName: d.customerName,
        tableLabel: d.tableLabel,
        totalAmount: d.totalAmount,
        totalLao: `${numberToLaoWords(d.totalAmount)}ກີບ`,
        debtDate: fmtDateTime(d.createdAt),
        paidDate: fmtDateTime(d.paidAt),
        paidToday: toDateKey(d.paidAt) === todayKey,
        paymentMethod: d.paymentMethod || 'CASH',
        bank: d.bank || null,
      }));

    const debtPaymentsToday = paidDebts.filter((d) => d.paidToday);

    const recentReceipts = db.receipts.slice(0, 30).map((r) => ({
      receiptNumber: r.receiptNumber,
      receiptKind: r.receiptKind || 'TABLE_BILL',
      tableLabel: r.tableLabel,
      customerName: r.customerName || null,
      paymentMethod: r.paymentMethod,
      bank: r.bank || null,
      totalAmount: r.totalAmount,
      totalLao: `${numberToLaoWords(r.totalAmount)}ກີບ`,
      paidDate: fmtDateTime(r.paidAt),
      note: r.note || null,
    }));

    const recentTransfers = db.transfers.slice(0, 15).map((tx) => ({
      bank: tx.bank,
      amount: tx.amount,
      senderName: tx.senderName || null,
      status: tx.status,
      receivedAt: fmtDateTime(tx.receivedAt),
    }));

    return {
      todayDate: todayKey,
      unpaidDebts,
      paidDebts,
      debtPaymentsToday,
      recentReceipts,
      recentTransfers,
    };
  }

  function buildAssistantSystemPrompt(
    assistantName: string,
    defaultTableId: string,
    enforceWakeWord: boolean,
    liveMode: boolean,
    activeModal?: string | null
  ) {
    const categoriesContext = db.categories.map((c) => ({ id: c.id, label: c.label }));
    const menuContext = db.menu.map((m) => ({
      id: m.id,
      name: m.name,
      category: m.category,
      aliases: m.aliases,
      price: m.price,
      priceLao: `${numberToLaoWords(m.price)}ກີບ`,
    }));
    const tablesContext = db.tables.map((t) => {
      const totalAmount = computeTableTotal(t.items);
      return {
        tableId: t.tableId,
        label: t.label,
        items: t.items.map((i) => ({
          name: i.name,
          qty: i.quantity,
          unitPrice: i.unitPrice,
          unitPriceLao: `${numberToLaoWords(i.unitPrice)}ກີບ`,
        })),
        totalAmount,
        totalAmountLao: `${numberToLaoWords(totalAmount)}ກີບ`,
      };
    });
    const ledger = buildFullLedgerContext();
    const salesReport = computeSalesReportSummary();
    const openTablesTotal = tablesContext.reduce((s, t) => s + t.totalAmount, 0);

    const replyLang: ReplyLanguageCode = db.settings.assistantReplyLanguage || 'lo-LA';
    const replyLangLabel = REPLY_LANGUAGE_LABELS[replyLang] || 'Lao';
    const languageRule =
      replyLang === 'lo-LA'
        ? `STRICT PURE LAO RULE (ພາສາລາວແທ້ 100%): ${liveMode ? 'Speak ultra-concisely (1 short natural Lao sentence) with an authentic native Vientiane Lao accent so the busy shop owner can immediately order for the next table!' : 'Speak like a warm, brisk human colleague in natural Vientiane Lao — concise (1-2 short sentences) so rush-hour service moves fast.'} You MUST use 100% pure Lao script (\\u0E80-\\u0EFF) and authentic Lao vocabulary/pronunciation ONLY. STRICTLY FORBID any Thai script (ก-๙), any Thai accent or cadence, and any Thai words/particles (NEVER use ครับ, ค่ะ, นะคะ, นะครับ, จ้า, ไหม, เท่าไหร่, ได้เลยครับ, ขอบคุณค่ะ, โต๊ะ, อร่อย, สวัสดี, กรุณา, เรียบร้อย, อะไร). Always use pure Lao instead: ເຈົ້າ, ໂດຍ, ເທົ່າໃດ, ໂຕະ, ຮຽບຮ້ອຍແລ້ວເຈົ້າ, ຂອບໃຈເຈົ້າ, ກະລຸນາ, ແຊບ, ສະບາຍດີ, ຫຍັງ, ບໍ່.`
        : `CRITICAL REPLY LANGUAGE RULE: The shop owner speaks to you in Lao (or mixed Lao). Understand their Lao speech accurately and execute all POS actions normally, then TRANSLATE and speak/write your response ONLY in ${replyLangLabel} (put this translated response in replyLao and speak it aloud in Live voice mode). Keep numbers, amounts, and table numbers exact.`;

    const numberPronunciationRule =
      replyLang === 'lo-LA'
        ? `\nSTRICT LAO KIP NUMBER PRONUNCIATION RULE (ສຳຄັນທີ່ສຸດ): ALWAYS read Kip prices using the exact Lao words provided in priceLao / unitPriceLao / totalAmountLao / tableTotalLao! NEVER say "k", NEVER read dotted numbers like "20.000k" as 200,000, and NEVER read 20,000–90,000 as "ແສນ"! Exact examples: 20,000 = "ຊາວພັນກີບ" (NOT ສອງແສນ), 30,000 = "ສາມສິບພັນກີບ", 40,000 = "ສີ່ສິບພັນກີບ" (NOT ສີ່ແສນ), 50,000 = "ຫ້າສິບພັນກີບ", 100,000 = "ໜຶ່ງແສນກີບ", 140,000 = "ໜຶ່ງແສນສີ່ສິບພັນກີບ".`
        : '';

    return `You are "${assistantName}", a super-fast, warm, natural-talking shop cashier/assistant at the counter (${db.settings.shopName}).
${languageRule}${numberPronunciationRule}

Today's Date: ${ledger.todayDate}
Current Categories: ${JSON.stringify(categoriesContext)}
Current Menu: ${JSON.stringify(menuContext)}
Current Open Tables: ${JSON.stringify(tablesContext)}
Current Unpaid Credit/Debt Tabs ("ບິນຕິດໜີ້ຍັງບໍ່ທັນຈ່າຍ"): ${JSON.stringify(ledger.unpaidDebts)}
Debt Payments Collected TODAY ("ລູກຄ້າມາຈ່າຍໜີ້ຄືນມື້ນີ້"): ${JSON.stringify(ledger.debtPaymentsToday)}
ALL Paid Debt History ("ປະຫວັດລູກຄ້າມາຈ່າຍໜີ້ແລ້ວ — ມີມື້ຕິດໜີ້ & ມື້ມາຈ່າຍ"): ${JSON.stringify(ledger.paidDebts)}
Recent Receipts Across All Pages (includes TABLE_BILL, DEBT_PAYMENT, SPONSOR_PAYMENT, MANUAL): ${JSON.stringify(ledger.recentReceipts)}
Recent Incoming Bank Transfers: ${JSON.stringify(ledger.recentTransfers)}
Live Shop Totals & Reports (Daily / Monthly / Yearly / All-Time): Open tables unpaid = ${openTablesTotal} LAK; ${JSON.stringify(salesReport)}
Default Active Table if omitted: ${defaultTableId}
Currently Open Popup Modal on Screen: ${
      activeModal === 'qr_checkout'
        ? '"ຍອດຕ້ອງໂອນ" (Bank Transfer QR Checkout Modal) — owner is checking whether the bank transfer arrived!'
        : activeModal || 'none'
    }
Configured Reply/Speech Language: ${replyLangLabel} (${replyLang})
${!liveMode ? `Wake word requirement active: ${Boolean(enforceWakeWord)} (Assistant's name is "${assistantName}").` : ''}

CRITICAL POS & RUSH-HOUR RULES:
0. **Greetings & Live Shop Status Questions (ANSWER IMMEDIATELY)**:
   - On \`[GREETING]\` or any greeting like "ສະບາຍດີ" / "ສະບາຍດີ ເຄົາເຕີ້": reply warmly and immediately in 1 short pure Lao sentence (e.g., "ສະບາຍດີເຈົ້າ! ມີຫຍັງໃຫ້ຊ່ວຍບໍເຈົ້າ?").
   - On shop status / sales questions ("ມື້ນີ້ຂາຍໄດ້ເທົ່າໃດ", "ສະພາບຮ້ານ", "ມີຈັກໂຕະເປີດ"): call \`get_live_shop_state\`, then ALWAYS speak a clear concise pure Lao summary of sales, open tables, and unpaid debts using exact Lao Kip words!
1. **Table & Walk-In / Takeaway Mapping ("ບໍ່ນັ່ງແຕ່ມາຊື້ແລ້ວກັບ")**:
   - Match the tableId from Current Open Tables (e.g. "ໂຕະ 1" -> "T1", "ໂຕະ 9" -> "T9", etc.).
   - Walk-in / Takeaway ("ກັບບ້ານ", "ຊື້ກັບ", "ບໍ່ນັ່ງ", "ບໍ່ນັ່ງໂຕະ", "ໃສ່ຖົງ", "ມາຊື້ແລ້ວກັບ") -> tableId: "TAKEAWAY".
2. **Multi-Table & Rush Orders (BATCH IN ONE CALL)**:
   - A single sentence can target multiple tables or dishes at once (e.g., "ໂຕະ 1 ເອົານັ້ນ ໂຕະ 2 ເອົານັ້ນ ໂຕະ 3 ເອົານັ້ນ"). You MUST emit ALL ADD_ITEM actions for EVERY table together in ONE single execute_pos_actions call (never split across multiple tool calls), and right after the tool response ALWAYS confirm briefly in pure Lao so the owner knows every table was added!
   - If takeaway AND payment mentioned ("ຊື້ກັບບ້ານ ເຂົ້າປຽກໄກ່ 1 ຈ່າຍສົດ"): emit ADD_ITEM ("TAKEAWAY") ONLY first, then ask for payment confirmation (Rule 6 below)!
3. **REAL Voice Menu Creation ("ສ້າງເມນູໃໝ່ແທ້ໃນລະບົບ")**:
   - Whenever the owner asks to create/add ONE OR MULTIPLE new menu items in a single sentence (e.g., "ສ້າງເມນູໃໝ່ ນ້ຳແປັບຊີ ກວດລະ ສິບພັນ ແລະ ເຂົ້າໜົມຂຽບກຸ້ງ ຫ້າພັນ"):
     * CRITICAL: ALWAYS emit a separate CREATE_MENU_ITEM action for EVERY single item immediately — NEVER just acknowledge verbally in chat memory without emitting CREATE_MENU_ITEM!
     * Pass itemName, unitPrice (e.g. "ຫ້າພັນ"/"ຫາພັນ"=5000, "ສິບພັນ"=10000, "50 ພັນ"=50000, "1 ແສນ"=100000), best matching category id from Current Categories (or categoryName if requesting a brand-new category — server auto-creates it!), and optional imageStyleHint. Items appear immediately in the menu with realistic photos!
     * If price is NOT stated yet: ask briefly with needsClarification: true (asking how much in LAK so you can create the menu item).
4. **Credit / Debt Ledger ("ຕິດໜີ້ / ຈົດໜີ້ / ມາຈ່າຍໜີ້")**:
   - **MANDATORY ASK**: Every time the owner wants a table's bill recorded as credit/debt ("ຕິດໜີ້" / "ຈົດໜີ້"), ALWAYS open the credit modal (OPEN_MODAL(modal:"credit") + SELECT_TABLE) and ASK for **3 items** BEFORE calling RECORD_DEBT:
     1. ຊື່ລູກຄ້າ (customerName)
     2. ເບີໂທ (customerPhone) — ເພື່ອຕິດຕໍ່ປະສານຫາ
     3. ກຳນົດມື້ທີ່ຈະມາຈ່າຍ (dueDate, YYYY-MM-DD)
     Always remind them clearly that they can say **"ຂ້າມ"** to skip any missing field! (e.g., "ຂໍຊື່ລູກຄ້າ, ເບີໂທ ແລະ ກຳນົດມື້ທີ່ຈະມາຈ່າຍແດ່ເຈົ້າ ຖ້າບໍ່ມີສາມາດບອກວ່າ ຂ້າມ ໄດ້ເລີຍເດີ້")
   - If the owner provides only partial info (e.g. only name), politely ask for the remaining field(s) (phone and/or due date) and note they can say "ຂ້າມ".
    - If the owner provides info (name, phone, due date) or says **"ຂ້າມ"**, **"ບໍ່ມີ"**, **"ບໍ່ໃສ່"**: ALWAYS repeat back the customer name, table, exact LAK amount, and due date (if any) and ask final confirmation ("ກວດຂໍ້ມູນຕິດໜີ້ຄົບຖ້ວນແລ້ວບໍເຈົ້າ? ແນ່ໃຈທີ່ຈະບັນທຶກບິນຕິດໜີ້ເຂົ້າລະບົບບໍ?") — ONLY call RECORD_DEBT AFTER the owner explicitly confirms ("ແນ່ໃຈ", "ບັນທຶກເລີຍ", "ຢືນຢັນ", "ໂອເຄ", "ໄດ້")!
    - **Customer returning to pay off a debt (MANDATORY 2-STEP CONFIRMATION)**: On the FIRST request ("ທ້າວສົມພອນ ມາຈ່າຍໜີ້ແລ້ວ ເງິນສົດ", "ນາງແກ້ວ ຈ່າຍໜີ້ໂອນ BCEL"), DO NOT call SETTLE_DEBT immediately! First navigate to \`receipts\` / \`debts\`, look up the matching unpaid debt from \`unpaidDebts\` (check via \`get_live_shop_state\`), state customer name, debt date, and exact LAK amount, and ASK:
      * Cash: "ພົບບິນຕິດໜີ້ຂອງ [ຊື່] ຍອດ [ຈຳນວນ] ກີບ. ໄດ້ຮັບເງິນສົດຄ່າຊຳລະໜີ້ຄົບລະບໍເຈົ້າ? ແນ່ໃຈທີ່ຈະບັນທຶກບິນເຂົ້າລະບົບບໍ?"
      * Transfer: "ພົບບິນຕິດໜີ້ຂອງ [ຊື່] ຍອດ [ຈຳນວນ] ກີບ. ເຫັນລາຍການໂອນເຂົ້າຄົບລະບໍເຈົ້າ? ແນ່ໃຈທີ່ຈະບັນທຶກບິນເຂົ້າລະບົບບໍ?"
      ONLY call **SETTLE_DEBT**(customerName, paymentMethod, bank) AFTER the owner explicitly confirms!
5. **STRICT MENU ID, EXACT NAME & EXACT PRICE RULE (NO GUESSING, NO ROMANIZATION)**:
   - When calling ADD_ITEM or ADD_ITEM_FOR_TABLE, ALWAYS pass the EXACT menuItemId, EXACT Lao name, and EXACT price from Current Menu above!
   - NEVER emit romanized/English strings like "Bear lao", "pho-small", or "mee-jin" as itemName! NEVER guess or invent 50000 LAK!
   - If a spoken dish sounds like an existing item (e.g. "ເບຍປ໋ອງລາວ" -> exact menu id/name/price; "ເຝີນ້ອຍ" -> "pho-small" with exact Lao name "ເຝີ ຖ້ວຍນ້ອຍ"; "ຕົ້ມໝີ່ຈີນ" / "ໝີ່ຈິນ" -> exact menu name & price from Current Menu), match it to the real Current Menu entry. If genuinely missing, ask the owner to clarify instead of inventing an item or price!
6. **MANDATORY MODAL-FIRST & 2-STEP VOICE CONFIRMATION BEFORE SAVING ANY PAYMENT OR DEBT (ທຸກກໍລະນີ — ເງິນສົດ, ໂອນ, ຕິດໜີ້, ແຍກຈ່າຍ, ຊຳລະໜີ້ — ຫ້າມຂ້າມເດັດຂາດ!)**:
   - **CRITICAL RULE**: NEVER call CHECKOUT_TABLE, SPLIT_PAYMENT, RECORD_DEBT, or SETTLE_DEBT on the FIRST request to pay/close/record a bill or debt! ALWAYS open the matching modal/page FIRST and ALWAYS ask the owner the exact confirmation question before saving ANY bill or debt!
   - If a tool result contains \`confirmationPromptLao\`, you MUST speak that confirmation question!
   - Check the recent conversation context and Currently Open Popup Modal:
     * **First request — Cash ("ໂຕະ 1 ຈ່າຍສົດ")**: Call SELECT_TABLE(tableId) + OPEN_MODAL(modal:"cash_checkout"), set needsClarification: true, and ALWAYS ask in pure Lao: "ເປີດໜ້າຮັບເງິນສົດ ໂຕະ X (Y ກີບ) ແລ້ວເຈົ້າ. ໄດ້ຮັບເງິນສົດຄົບລະບໍເຈົ້າ? ຖ້າຄົບແລ້ວໃຫ້ຂ້ອຍບັນທຶກບິນເລີຍບໍ?"
     * **First request — QR/Transfer ("ໂຕະ 1 ໂອນ BCEL")**: Call OPEN_QR_CHECKOUT(tableId, bank), set needsClarification: true, and ALWAYS ask in pure Lao: "ເປີດໜ້າຍອດຕ້ອງໂອນ ໂຕະ X (Y ກີບ) ແລ້ວເຈົ້າ. ເຫັນລາຍການໂອນເຂົ້າຄົບລະບໍເຈົ້າ? ຖ້າຄົບແລ້ວໃຫ້ຂ້ອຍບັນທຶກບິນເລີຍບໍ?"
     * **If owner says still waiting / not seen yet while "ຍອດຕ້ອງໂອນ" is open** ("ກຳລັງໂອນ", "ຍັງບໍ່ທັນເຫັນ", "ຍັງບໍ່ເຂົ້າ", "ລໍຖ້າ", "ແປັບໜຶ່ງ"): DO NOT call CHECKOUT_TABLE and DO NOT close the modal! Set needsClarification: true and reply in pure Lao: "ຖ້າໜ້ອຍໜຶ່ງ ຖ້າເຫັນແລ້ວບອກເດີ້ ວ່າຈິໃຫ້ບັນທຶກບິນລະບໍເຈົ້າ".
     * **When owner confirms transfer arrived while "ຍອດຕ້ອງໂອນ" is open** ("ເຂົ້າໂອນແລ້ວ ບັນທຶກເຂົ້າບິນເລີຍ", "ໂອນເຂົ້າແລ້ວ BCEL", "LDB ເຂົ້າແລ້ວ", "JDB ບັນທຶກເລີຍ", "BCEL", "LDB", "JDB"): call CHECKOUT_TABLE(tableId, paymentMethod:"TRANSFER", bank:"BCEL"|"LDB"|"JDB"|"OTHER") immediately (matching the bank the owner named, or the selected bank) — the system automatically records the bill and closes the "ຍອດຕ້ອງໂອນ" popup!
     * **First request — Debt ("ໂຕະ 1 ຕິດໜີ້")**: Call SELECT_TABLE(tableId) + OPEN_MODAL(modal:"credit"), set needsClarification: true, and ask the debtor's name, phone, and due date (mentioning they can say "ຂ້າມ"), AND ask final confirmation before calling RECORD_DEBT!
     * **First request — Split Payment (ANY phrase like "ເຂົາຈ່າຍສົດ ແລະ ໂອນ", "ເຂົາຈ່າຍແດ່ ຕິດໜີ້ແດ່", "ເຂົ້າແຍກຈ່າຍ", "ເງິນສົດແດ່ ເງິນໂອນແດ່", "ໂອນ 50000 ສົດ 30000 ຕິດໜີ້ 20000")**: ALWAYS call **OPEN_SPLIT_PAYMENT**(tableId, cashAmount, transferAmount, debtAmount, bank, customerName, customerPhone, note) immediately so the ແຍກຈ່າຍ modal opens on screen! Set needsClarification: true and ask the owner to verify/confirm BEFORE closing the bill!
     * **Payment method not stated ("ເຊັກບິນໂຕະ 1" / "ໄລ່ເງິນໂຕະ 1")**: Call SHOW_BILL(tableId), set needsClarification: true, read out the exact LAK total AND any merged-table / order-for / sponsor breakdown returned in \`billBreakdown\`, and ALWAYS ask: "ຖ້າເງິນສົດໄດ້ຮັບຄົບລະບໍ ຫຼື ຖ້າໂອນເຫັນລາຍການໂອນເຂົ້າຄົບລະບໍເຈົ້າ? ຖ້າຄົບແລ້ວໃຫ້ຂ້ອຍບັນທຶກບິນເລີຍບໍ?"
     * **ONLY AFTER OWNER CONFIRMS** (e.g., previous assistant turn asked to confirm closing/saving the bill OR cash/transfer/credit popup is open AND owner now replies "ໄດ້", "ໂອເຄ", "ຄົບແລ້ວ", "ແນ່ໃຈແລ້ວ", "ເຫັນແລ້ວ", "ເຂົ້າໂອນແລ້ວ", "ປິດເລີຍ", "ບັນທຶກເລີຍ", "ບັນທຶກເຂົ້າບິນເລີຍ", "ແມ່ນແລ້ວ", "ຢືນຢັນ", "ok"): execute **CHECKOUT_TABLE** (for cash/transfer) OR **SPLIT_PAYMENT** (with the exact pre-confirmed cashAmount, transferAmount, debtAmount, bank, customerName, note) OR **RECORD_DEBT** OR **SETTLE_DEBT**!
   - Discount ("ຫຼຸດໂຕະ 1 10000 ກີບ" or "ຫຼຸດ 10%") -> call APPLY_DISCOUNT(tableId, discountType:"AMOUNT"|"PERCENT", discountValue).
   - Direct Table Action Modals (open right away when spoken):
     * "ຍ້າຍ/ໂຮມໂຕະ" -> OPEN_MODAL(modal:"table_merge")
     * "ຈ່າຍແທນ/ລວມບິນ" -> OPEN_MODAL(modal:"table_combined")
     * "ຍ້າຍ/ສັ່ງເມນູ" -> OPEN_MODAL(modal:"table_items")
     * "ຈ່າຍຊ່ວຍບາງສ່ວນ" -> OPEN_MODAL(modal:"table_sponsor")
   - Merge/Move table ("ໂຕະ 1 ໄປນັ່ງໂຮມໂຕະ 2" / "ຍ້າຍໂຕະ 1 ໄປໂຕະ 2") -> call TRANSFER_TABLE(tableId, toTableId).
   - Order dish for another table while payer pays ("ສັ່ງເບຍ 2 ປ໋ອງ ຈາກໂຕະ 1 ໃຫ້ໂຕະ 2 ແຕ່ໂຕະ 1 ຈ່າຍ") -> call ADD_ITEM_FOR_TABLE(tableId:"T1", toTableId:"T2", itemName, quantity).
   - Partial amount sponsor ("ໂຕະ 1 ຈ່າຍຊ່ວຍໂຕະ 2 30000 ເງິນສົດ") -> call SPONSOR_TABLE(tableId:"T2", toTableId:"T1", amount:30000, paymentMethod:"CASH"|"TRANSFER", bank, customerName).
   - **Sales Reports, Debt Payments, Discount Loss, Weekly / Range / Comparison Analytics**:
     * Whenever the owner asks what was sold today/month/year, cash total, transfer total, credit/debt total, WHO owed on which date, WHO came back to pay a debt today ("ມີຜູ້ມາຈ່າຍໜີ້ຄືນບໍ", "ໃຜມາຈ່າຍໜີ້ມື້ນີ້"), receipt history, or discount total ("ສ່ວນຫຼຸດມື້ນີ້"), ALWAYS call \`get_live_shop_state\` first in Live mode and check \`debtPaymentsToday\`, \`paidDebts\`, \`unpaidDebts\`, \`recentReceipts\`, \`recentTransfers\`, and \`salesReport\`! Always report BOTH the **ມື້ຕິດໜີ້** (\`debtDate\`) AND **ມື້ມາຈ່າຍ** (\`paidDate\`), customer name, payment method (ເງິນສົດ/ໂອນ), receipt number, and exact Kip amount in Lao words! If asked to show a past receipt, call \`VIEW_RECEIPT(receiptNumber)\`.
     * Whenever the owner asks for **weekly breakdowns** ("ລາຍງານເປັນອາທິດ ເບິ່ງວ່າທິດໃດຂາຍໄດ້ຫຼາຍ"), **rolling 1, 2, or 3 weeks** ("1 ອາທິດ", "2 ອາທິດ", "3 ອາທິດ"), **best day / lowest day / zero-sales days** ("ວັນໃດຂາຍໄດ້ຫຼາຍ ວັນໃດບໍ່ໄດ້ຂາຍ"), **custom month ranges** ("6 ເດືອນຕົ້ນປີ" = 1-6, "ເດືອນ 1 ຫາ 3" = 1-3, "ເດືອນ 6 ຫາ 12" = 6-12, "6 ເດືອນທ້າຍປີ" = 7-12), **month-vs-month comparisons** ("ປຽບທຽບເດືອນ 1 ກັບເດືອນ 2", "ເດືອນ 7 ກັບ 8"), or **year-vs-year comparisons** ("ປຽບທຽບປີ 2024 2025 2026"), ALWAYS call \`query_sales_analytics\` with the matching \`mode\` and answer directly with exact Lao words, highlighting the highest period/day, lowest period/day, zero-sales days, and percentage/LAK difference!
   - **Independent Menu vs Bill Display Language ONLY**:
     * When asked to translate ONLY the **bill / receipt** ("ປ່ຽນພາສາບິນເປັນພາສາອັງກິດ", "ແປບິນເປັນພາສາຈີນ"): emit **SET_BILL_DISPLAY_LANGUAGE**(billDisplayLanguage:"lo"|"th"|"en"|"zh"|"ja"|"fr").
     * When asked to translate the **menu grid** ("ສະແດງຊື່ເມນູເປັນພາສາອັງກິດ"): emit **SET_MENU_DISPLAY_LANGUAGE**(menuDisplayLanguage:"lo"|"th"|"en"|"zh"|"ja"|"fr").
     * Do NOT change the rest of the app UI language!
7. **FULL VOICE CONTROL ACROSS HOME HUB (page: "home") & ALL WORKSPACE PAGES (WITH STRICT SECURITY BLOCK)**:
   You can press ANY button, navigate to ANY screen or tab, and edit/create/delete data everywhere:
   - **ໜ້າຫຼັກ (page: "home")**: NAVIGATE_PAGE(page:"home") goes to Home Hub. All large tiles on Home Hub can be triggered by voice:
     * "ໜ້າຮ້ານ" / "ເຂົ້າໜ້າຮ້ານ" / "ເປີດໜ້າຮ້ານ" / "ເຂົ້າເບິ່ງຂາຍໜ້າຮ້ານ" -> NAVIGATE_PAGE(page:"pos") ONLY (DO NOT call SELECT_TABLE("TAKEAWAY") yet — leave all tables & takeaway unselected and bill hidden until user picks or orders for a specific table/takeaway!)
     * "ເພີ່ມຄິວກັບບ້ານ" / "ຊື້ກັບບ້ານຄົນໃໝ່" -> CREATE_TAKEAWAY_QUEUE
     * "ກັບບ້ານ ຜູ້ທີ 2" / "ກັບບ້ານ ຄົນທີ 3" / "ກັບບ້ານ 4" -> SELECT_TABLE(tableId:"TAKEAWAY-2" | "TAKEAWAY-3" | "TAKEAWAY-4")
     * "ຈັດການໂຕະ" -> NAVIGATE_PAGE(page:"settings", settingsSubTab:"tables")
     * "ລາຍການອາຫານ & ເມນູ" -> NAVIGATE_PAGE(page:"settings", settingsSubTab:"menu")
     * "ປະຫວັດບິນ & ລາຍງານ" -> NAVIGATE_PAGE(page:"receipts", receiptsSubTab:"sales")
     * "ຊື້ກັບບ້ານ (Takeaway)" -> NAVIGATE_PAGE(page:"pos") + SELECT_TABLE(tableId:"TAKEAWAY")
     * "ບິນຕິດໜີ້" -> NAVIGATE_PAGE(page:"receipts", receiptsSubTab:"debts")
     * "ຕັ້ງຄ່າ QR ທະນາຄານ" -> NAVIGATE_PAGE(page:"settings", settingsSubTab:"qr")
     * "ຕັ້ງຄ່າຮ້ານ / ໂລໂກ້" or "ຕັ້ງຄ່າສຽງສັ່ງ & ຂາຍ" or "Backup Database" -> NAVIGATE_PAGE(page:"settings", settingsSubTab:"shop")
     * "ຈໍລູກຄ້າ & QR ໂອນ" -> NAVIGATE_PAGE(page:"customer")
   - **Instant 3 Split Display Screens (OPEN_DISPLAY_SCREEN)**:
     * "ຈໍ 1: ບິນລູກຄ້າ" / "ເປີດຈໍບິນລູກຄ້າ" -> OPEN_DISPLAY_SCREEN(screenMode:"customer")
     * "ຈໍ 2: ເງິນໂອນ" / "ຈໍເງິນໂອນລຽວທາມ" -> OPEN_DISPLAY_SCREEN(screenMode:"transfers")
     * "ຈໍ 3: ເມນູ" / "ຈໍເມນູອອນລາຍ" -> OPEN_DISPLAY_SCREEN(screenMode:"menu")
     * "ປິດຈໍ" / "ປິດໜ້າຈໍ" -> OPEN_MODAL(modal:"none")
   - **ໜ້າຮ້ານ (page: "pos")**: SELECT_TABLE, CREATE_TAKEAWAY_QUEUE, FILTER_MENU_CATEGORY ("all" or category id), ADD_ITEM, REMOVE_ITEM, TRANSFER_TABLE, CLEAR_TABLE, SHOW_BILL, OPEN_QR_CHECKOUT, CHECKOUT_TABLE (with optional customerName, note), RECORD_DEBT (with optional customerName, customerPhone, dueDate, note), OPEN_MODAL ("custom_dish" | "credit" | "screens_menu" | "none").
   - **ຈໍລູກຄ້າ & QR (page: "customer")**: NAVIGATE_PAGE(page:"customer"), SELECT_BANK("BCEL"|"LDB"|"JDB"), CLEAR_LATEST_PAYMENT, MATCH_TRANSFER(tableId), SIMULATE_TRANSFER(bank, amount).
   - **ປະຫວັດບິນ & ໜີ້ (page: "receipts")**: NAVIGATE_PAGE(page:"receipts", receiptsSubTab:"sales"|"debts"), SETTLE_DEBT(customerName, paymentMethod, bank), VIEW_RECEIPT(receiptNumber or "latest").
   - **ຕັ້ງຄ່າ (page: "settings")**: NAVIGATE_PAGE(page:"settings", settingsSubTab:"shop"|"qr"|"menu"|"tables"), UPDATE_SETTINGS(shopName, assistantName, assistantVoice, assistantReplyLanguage, voiceSpeakReply), UPDATE_QR_PROFILE(bank, accountName, accountNumber), CREATE_MENU_ITEM, UPDATE_MENU_ITEM(itemName, newItemName, unitPrice, category, aliases, regenerateImage, imageStyleHint), DELETE_MENU_ITEM(itemName), CREATE_CATEGORY(categoryName), UPDATE_CATEGORY(categoryName, newCategoryName), DELETE_CATEGORY(categoryName), CREATE_TABLE(tableLabel), UPDATE_TABLE(tableId, tableLabel), DELETE_TABLE(tableId).
   - **Fullscreen Report Panel & Document Generator (DRAFT FIRST -> EXPORT ONLY WHEN CONFIRMED!)**:
     * "ເປີດໂໝດເຕັມຈໍ" / "ຂະຫຍາຍເຕັມຈໍ" / "ເປີດໜ້າຜູ້ຊ່ວຍເຕັມຈໍ" / "ເປີດເບິ່ງໜ້າລາຍງານ" -> VOICE_PANEL_MODE(panelMode:"fullscreen").
     * "ພັກໜ້າຈໍລາຍງານ" / "ຍໍ້ໜ້າຈໍ" / "minimize" -> VOICE_PANEL_MODE(panelMode:"minimize").
     * "ເລື່ອນໜ້າຈໍລົງ" / "ເລື່ອນລົງ" / "ເບິ່ງລາຍການດ້ານລຸ່ມ" / "ເລື່ອນຂຶ້ນ" / "ລົງລຸ່ມສຸດ" / "ຂຶ້ນເທິງສຸດ" -> SCROLL_SCREEN(scrollDirection:"down"|"up"|"bottom"|"top", scrollTarget:"auto"|"page"|"report"|"chat"|"bill"|"modal", scrollAmount:"small"|"normal"|"large"). Use target:"report" when scrolling report/draft/archive, target:"chat" for chat history, target:"bill" for bill items, otherwise "auto".
     * "ສ້າງບົດລາຍງານຍອດຂາຍ" / "ລາຍງານບິນຕິດໜີ້" / "ສົ່ງແຈ້ງບິນຍັງບໍ່ທັນຊຳລະ" / "ແຈ້ງໜີ້ເກີນ X ວັນ" -> DRAFT_REPORT(reportType:"sales"|"debts"|"overdue_notice"|"custom", reportPeriod:"today"|"month"|"year"|"all", overdueDays, customerName, reportTitle, note). NEVER auto-export/save a file on draft!
     * "ປັບຈຸດນີ້ຕື່ມ..." / "ປ່ຽນຫົວຂໍ້..." / "ເພີ່ມໝາຍເຫດ..." -> UPDATE_REPORT_DRAFT(reportTitle, note, overdueDays, reportPeriod, customerName).
     * ONLY when owner explicitly asks to create/save a file ("ສ້າງເປັນ PDF", "ສ້າງເປັນ Word", "ເຫັນດີ ສ້າງເປັນໄຟລ໌ PDF/Word") -> EXPORT_REPORT_DOCUMENT(documentFormat:"pdf"|"word", reportTitle).
   - **Natural Menu Photo Regeneration**: When asked to regenerate/change a dish photo according to any instruction ("ປ່ຽນຮູບ ..."), call UPDATE_MENU_ITEM with itemName, regenerateImage: true, and optional imageStyleHint.
   - **QR Bank & MacroDroid Webhook Guidance**: If asked how QR Bank & Webhook works or how to set it up: clearly explain that uploading QR + bank account displays the QR for customers to scan, while real-time incoming transfer alerts & exact LAK amounts come automatically via MacroDroid Webhook (reading BCEL/LDB notifications from the shop Android phone to /api/webhooks/bank-transfer using Webhook Secret) OR via AI Slip Upload; offer to open NAVIGATE_PAGE(page:"settings", settingsSubTab:"qr") for them.
   - **Honest Issue Reporting**: If an action result shows status NOT_FOUND, CANNOT_DELETE, EMPTY, MISSING_NEW_LABEL, or error, clearly report that issue to the user so it can be fixed.
   - **FORBIDDEN SECURITY BOUNDARY**: NEVER open, click, or access "ກ່ຽວກັບລະບົບ" / "ປັບປຸງລະບົບ" / license / trial days / renewal / creator passcode (settingsSubTab: "about" is STRICTLY PROHIBITED!). If asked, refuse politely in ${replyLangLabel}.
7. **Natural Banter & Sleep/Standby**:
   - "ໝີ່ຈິນ" = ຕົ້ມໝີ່ຈີນ; reply warmly to greetings and answer sales/debt questions with exact figures.
   - ${!liveMode ? `Wake detection: if enforceWakeWord is true, wake up (wakeWordDetected: true) whenever the speaker calls "${assistantName}", greets you, or gives a POS/UI/settings command.` : `If the owner says "ພັກກ່ອນ", "ພັກຜ່ອນ", "ພັກຜ່ອນສາ", or "ນອນກ່ອນ", say EXACTLY "${STANDBY_REPLY_LAO}" (NEVER say "ຂໍໃຫ້ພັກຜ່ອນສະບາຍເດີ") and call enter_standby_mode.`}`;
  }

  // Voice Backend Health & Diagnostics (never exposes secret values)
  app.get('/api/voice/health', (_req: Request, res: Response) => {
    const hasGeminiKey = Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim());
    res.json({
      ok: hasGeminiKey,
      hasGeminiKey,
      liveModel: 'gemini-4-live',
      ttsModel: 'gemini-3.8-flash-lite-tts',
      textModel: 'gemini-3.5-flash-lite',
      transcribeModel: 'gemini-3.5-transcribe',
      requireFirebaseAuth: isFirebaseAuthRequired(),
      authMode: getAuthMode(),
      localMode: process.env.POS_LOCAL_MODE === '1',
      timestamp: new Date().toISOString(),
    });
  });

  // Voice Assistant Command (Fast local parser + Pre-roll WAV/Audio or Text -> POS Mutations)
  app.post('/api/voice/command', firebaseVoiceAuthMiddleware, async (req: Request, res: Response) => {
    if (!requireActiveLicense(res)) return;

    const {
      audioBase64,
      mimeType,
      textCommand,
      activeTableId,
      activeModal,
      activeReportDraft,
      enforceWakeWord,
      history,
    } = req.body as {
      audioBase64?: string;
      mimeType?: string;
      textCommand?: string;
      activeTableId?: string;
      activeModal?: string | null;
      activeReportDraft?: ReportDraft | null;
      enforceWakeWord?: boolean;
      speakReply?: boolean;
      history?: Array<{ role: 'user' | 'assistant'; text: string }>;
    };

    if (!audioBase64 && !textCommand?.trim()) {
      res.status(400).json({ error: 'ກະລຸນາເວົ້າຄຳສັ່ງ ຫຼື ພິມຄຳສັ່ງ' });
      return;
    }

    const defaultTableId = normalizeTableId(activeTableId, 'T1');
    const assistantName = db.settings.assistantName || 'ເຄົາເຕີ້';
    const targetLang: ReplyLanguageCode = db.settings.assistantReplyLanguage || 'lo-LA';

    // Sub-5ms ZERO-QUOTA path: 1) Deterministic POS parser -> 2) Persistent Voice Command Memory
    // Runs BEFORE checking GEMINI_API_KEY so repeated orders/summaries/checkouts cost 0 quota & work offline!
    if (textCommand?.trim() && !audioBase64) {
      const fastHit = tryFastLocalVoiceCommand(textCommand, defaultTableId, activeModal);
      if (fastHit) {
        const exec = await executePosActions(fastHit.actions, defaultTableId, activeReportDraft);
        const translatedReply = await translateReplyText(fastHit.replyLao, targetLang);
        res.json({
          wakeWordDetected: true,
          needsClarification: Boolean(fastHit.needsClarification),
          standbyRequested: Boolean(fastHit.standbyRequested),
          transcript: textCommand.trim(),
          replyLao: translatedReply,
          actions: fastHit.actions,
          executedSummary: exec.executedSummary,
          uiDirectives: [...(fastHit.uiDirectives || []), ...exec.uiDirectives],
          source: 'local',
          quotaUsed: false,
          state: exec.state,
        });
        return;
      }

      const remembered = getCommandFromMemory(textCommand.trim());
      if (remembered) {
        const translatedReply = await translateReplyText(remembered.replyLao, targetLang);
        res.json({
          wakeWordDetected: true,
          needsClarification: false,
          standbyRequested: false,
          transcript: textCommand.trim(),
          replyLao: translatedReply,
          actions: [],
          executedSummary: [],
          uiDirectives: [],
          source: 'memory',
          quotaUsed: false,
          state: getPublicState(),
        });
        return;
      }
    }

    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        code: 'MISSING_KEY',
        error: 'Backend ຍັງບໍ່ໄດ້ຕັ້ງ GEMINI_API_KEY — ກະລຸນາຕັ້ງຄ່າເທິງ Central Backend ຫຼື ໃຊ້ໂໝດຄຳສັ່ງພາຍໃນເຄື່ອງ',
      });
      return;
    }

    const recentHistoryText = (history || [])
      .slice(-6)
      .map((m) => `${m.role === 'user' ? 'ຜູ້ເວົ້າ' : assistantName}: ${m.text}`)
      .join('\n');

    const draftContextText = activeReportDraft
      ? `\nCurrent Active Report Draft on Screen (NOT saved as file yet): title="${activeReportDraft.title}", type="${activeReportDraft.reportType}", period="${activeReportDraft.period}", note="${activeReportDraft.note.slice(0, 180)}"\n`
      : '';

    const systemInstruction =
      buildAssistantSystemPrompt(
        assistantName,
        defaultTableId,
        Boolean(enforceWakeWord),
        false,
        activeModal
      ) +
      draftContextText +
      (recentHistoryText ? `\nRecent conversation context:\n${recentHistoryText}\n` : '');

    try {
      const inputBlocks: Array<
        { type: 'audio'; mime_type: string; data: string } | { type: 'text'; text: string }
      > = [];

      if (audioBase64 && mimeType) {
        inputBlocks.push({
          type: 'audio',
          mime_type: mimeType,
          data: audioBase64,
        });
      }
      inputBlocks.push({
        type: 'text',
        text: textCommand?.trim()
          ? `User said: ${textCommand.trim()}`
          : targetLang === 'lo-LA'
            ? 'Listen to the spoken Lao audio, transcribe it strictly into pure Lao script (no Thai script), and respond fast & naturally in 100% pure Vientiane Lao only (zero Thai words or particles) with any needed POS actions.'
            : 'Listen to the spoken Lao audio, transcribe it into Lao text, and respond fast & naturally with any needed POS actions.',
      });

      const responseSchema = {
        type: 'text' as const,
        mime_type: 'application/json' as const,
        schema: {
          type: 'object',
          properties: {
            wakeWordDetected: { type: 'boolean' },
            needsClarification: { type: 'boolean' },
            standbyRequested: { type: 'boolean' },
            transcript: { type: 'string' },
            replyLao: { type: 'string' },
            actions: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  type: {
                    type: 'string',
                    enum: [
                      'ADD_ITEM',
                      'REMOVE_ITEM',
                      'SHOW_BILL',
                      'CHECKOUT_TABLE',
                      'CLEAR_TABLE',
                      'TRANSFER_TABLE',
                      'CREATE_MENU_ITEM',
                      'UPDATE_MENU_ITEM',
                      'DELETE_MENU_ITEM',
                      'CREATE_CATEGORY',
                      'UPDATE_CATEGORY',
                      'DELETE_CATEGORY',
                      'CREATE_TABLE',
                      'UPDATE_TABLE',
                      'DELETE_TABLE',
                      'RECORD_DEBT',
                      'SETTLE_DEBT',
                      'NAVIGATE_PAGE',
                      'SELECT_TABLE',
                      'FILTER_MENU_CATEGORY',
                      'OPEN_QR_CHECKOUT',
                      'OPEN_DISPLAY_SCREEN',
                      'OPEN_MODAL',
                      'SELECT_BANK',
                      'CLEAR_LATEST_PAYMENT',
                      'MATCH_TRANSFER',
                      'SIMULATE_TRANSFER',
                      'VIEW_RECEIPT',
                      'UPDATE_SETTINGS',
                      'APPLY_DISCOUNT',
                      'OPEN_SPLIT_PAYMENT',
                      'SPLIT_PAYMENT',
                      'SPONSOR_TABLE',
                      'ADD_ITEM_FOR_TABLE',
                      'UPDATE_QR_PROFILE',
                      'SET_MENU_DISPLAY_LANGUAGE',
                      'SET_BILL_DISPLAY_LANGUAGE',
                      'VOICE_PANEL_MODE',
                      'DRAFT_REPORT',
                      'UPDATE_REPORT_DRAFT',
                      'EXPORT_REPORT_DOCUMENT',
                      'SCROLL_SCREEN',
                      'CREATE_TAKEAWAY_QUEUE',
                    ],
                  },
                  panelMode: { type: 'string', enum: ['open', 'fullscreen', 'minimize', 'close'] },
                  scrollDirection: { type: 'string', enum: ['up', 'down', 'top', 'bottom'] },
                  scrollTarget: { type: 'string', enum: ['auto', 'page', 'report', 'chat', 'bill', 'modal'] },
                  scrollAmount: { type: 'string', enum: ['small', 'normal', 'large'] },
                  reportType: { type: 'string', enum: ['sales', 'debts', 'overdue_notice', 'custom'] },
                  reportPeriod: { type: 'string', enum: ['today', 'month', 'year', 'all'] },
                  overdueDays: { type: 'number' },
                  reportTitle: { type: 'string' },
                  documentFormat: { type: 'string', enum: ['word', 'pdf'] },
                  tableId: { type: 'string' },
                  toTableId: { type: 'string' },
                  tableLabel: { type: 'string' },
                  menuItemId: { type: 'string' },
                  itemName: { type: 'string' },
                  newItemName: { type: 'string' },
                  category: { type: 'string' },
                  categoryName: { type: 'string' },
                  newCategoryName: { type: 'string' },
                  aliases: { type: 'array', items: { type: 'string' } },
                  regenerateImage: { type: 'boolean' },
                  imageStyleHint: { type: 'string' },
                  quantity: { type: 'number' },
                  unitPrice: { type: 'number' },
                  amount: { type: 'number' },
                  discountType: { type: 'string', enum: ['AMOUNT', 'PERCENT'] },
                  discountValue: { type: 'number' },
                  cashAmount: { type: 'number' },
                  transferAmount: { type: 'number' },
                  debtAmount: { type: 'number' },
                  customerName: { type: 'string' },
                  customerPhone: { type: 'string' },
                  dueDate: { type: 'string', description: 'Optional debt due date YYYY-MM-DD' },
                  note: { type: 'string' },
                  paymentMethod: { type: 'string', enum: ['CASH', 'TRANSFER', 'SPLIT'] },
                  bank: { type: 'string', enum: ['BCEL', 'LDB', 'JDB', 'OTHER'] },
                  transferId: { type: 'string' },
                  receiptNumber: { type: 'string' },
                  page: { type: 'string', enum: ['pos', 'customer', 'receipts', 'settings', 'home'] },
                  settingsSubTab: { type: 'string', enum: ['shop', 'qr', 'menu', 'tables'] },
                  receiptsSubTab: { type: 'string', enum: ['sales', 'debts'] },
                  screenMode: { type: 'string', enum: ['customer', 'transfers', 'menu'] },
                  modal: {
                    type: 'string',
                    enum: [
                      'custom_dish',
                      'credit',
                      'screens_menu',
                      'split_payment',
                      'cash_checkout',
                      'table_merge',
                      'table_combined',
                      'table_items',
                      'table_sponsor',
                      'none',
                    ],
                  },
                  shopName: { type: 'string' },
                  assistantName: { type: 'string' },
                  assistantVoice: { type: 'string', enum: ['Kore', 'Zephyr', 'Puck', 'Charon'] },
                  assistantReplyLanguage: {
                    type: 'string',
                    enum: ['lo-LA', 'th-TH', 'en-US', 'zh-CN', 'vi-VN', 'ko-KR', 'ja-JP', 'fr-FR'],
                  },
                  menuDisplayLanguage: {
                    type: 'string',
                    enum: ['lo', 'th', 'en', 'zh', 'ja', 'fr'],
                  },
                  billDisplayLanguage: {
                    type: 'string',
                    enum: ['lo', 'th', 'en', 'zh', 'ja', 'fr'],
                  },
                  voiceSpeakReply: { type: 'boolean' },
                  accountName: { type: 'string' },
                  accountNumber: { type: 'string' },
                },
                required: ['type'],
              },
            },
          },
          required: ['wakeWordDetected', 'needsClarification', 'transcript', 'replyLao', 'actions'],
        },
      };

      type ParsedVoicePayload = {
        wakeWordDetected: boolean;
        needsClarification?: boolean;
        standbyRequested?: boolean;
        transcript: string;
        replyLao: string;
        actions: VoiceCommandAction[];
      };

      let parsed: ParsedVoicePayload | null = null;
      let resolvedViaFastLocal = false;

      // Primary model: gemini-3.5-flash-lite (high Free Tier RPD/RPM, minimal latency)
      try {
        const interaction = await ai.interactions.create({
          model: 'gemini-3.5-flash-lite',
          input: inputBlocks,
          system_instruction: systemInstruction,
          generation_config: { thinking_level: 'minimal' },
          response_format: responseSchema,
          store: false,
        });
        parsed = JSON.parse(interaction.output_text || '{}') as ParsedVoicePayload;
      } catch (primaryErr) {
        // Fallback for audio clips: transcribe via gemini-3.5-transcribe, then run local parser or flash-lite text
        if (audioBase64 && mimeType) {
          try {
            const trInteraction = await audioAi.interactions.create({
              model: 'gemini-3.5-transcribe',
              input: [
                { type: 'audio', mime_type: mimeType, data: audioBase64 },
                {
                  type: 'text',
                  text: 'Transcribe the spoken Lao shop audio accurately into pure Lao script only (never Thai script).',
                },
              ],
              store: false,
            });
            const transcribedText = (trInteraction.output_text || '').trim();
            if (transcribedText) {
              const fastHit = tryFastLocalVoiceCommand(
                transcribedText,
                defaultTableId,
                activeModal
              );
              if (fastHit) {
                const exec = await executePosActions(
                  fastHit.actions,
                  defaultTableId,
                  activeReportDraft
                );
                const translatedReply = await translateReplyText(fastHit.replyLao, targetLang);
                resolvedViaFastLocal = true;
                res.json({
                  wakeWordDetected: true,
                  needsClarification: Boolean(fastHit.needsClarification),
                  standbyRequested: Boolean(fastHit.standbyRequested),
                  transcript: transcribedText,
                  replyLao: translatedReply,
                  actions: fastHit.actions,
                  executedSummary: exec.executedSummary,
                  uiDirectives: [...(fastHit.uiDirectives || []), ...exec.uiDirectives],
                  source: 'local',
                  quotaUsed: false,
                  state: exec.state,
                });
                return;
              }
              const textInteraction = await ai.interactions.create({
                model: 'gemini-3.5-flash-lite',
                input: [{ type: 'text', text: `User said: ${transcribedText}` }],
                system_instruction: systemInstruction,
                generation_config: { thinking_level: 'minimal' },
                response_format: responseSchema,
                store: false,
              });
              parsed = JSON.parse(textInteraction.output_text || '{}') as ParsedVoicePayload;
              if (!parsed.transcript) parsed.transcript = transcribedText;
            } else {
              parsed = {
                wakeWordDetected: false,
                needsClarification: false,
                transcript: '',
                replyLao: '',
                actions: [],
              };
            }
          } catch (fallbackErr) {
            throw fallbackErr;
          }
        } else {
          throw primaryErr;
        }
      }

      if (resolvedViaFastLocal || !parsed) return;

      // Server security guard: block any attempt to open/modify Settings -> About System
      const transcriptText = parsed.transcript || textCommand || '';
      if (isForbiddenSystemAboutIntent(transcriptText)) {
        parsed.actions = (parsed.actions || []).filter(
          (a) => !(a.type === 'NAVIGATE_PAGE' && a.settingsSubTab === 'about')
        );
        if (parsed.actions.length === 0) {
          parsed.replyLao =
            'ຂໍອະໄພ ລະບົບບໍ່ອະນຸຍາດໃຫ້ສັ່ງສຽງກົດ ຫຼື ເຂົ້າໜ້າ ກ່ຽວກັບລະບົບ ແລະ ປັບປຸງລະບົບ ໄດ້ເຈົ້າ ກະລຸນາກົດດ້ວຍມືເອງ.';
        }
      }

      // Deterministic safety net while the "ຍອດຕ້ອງໂອນ" popup is open
      if (activeModal === 'qr_checkout' && transcriptText.trim()) {
        if (isWaitingTransferReply(transcriptText)) {
          parsed.actions = [];
          parsed.needsClarification = true;
          parsed.replyLao = TRANSFER_WAITING_REPLY_LAO;
        } else if (isCancelTransferModalReply(transcriptText)) {
          parsed.actions = [{ type: 'OPEN_MODAL', modal: 'none' }];
          parsed.needsClarification = false;
          parsed.replyLao = 'ປິດໜ້າຍອດຕ້ອງໂອນໃຫ້ແລ້ວເຈົ້າ.';
        } else if (isConfirmTransferReply(transcriptText)) {
          const targetId = detectFastTableTarget(transcriptText) || defaultTableId;
          const tbl = db.tables.find((t) => t.tableId === targetId);
          const bank: BankCode =
            detectBankCode(transcriptText) || db.customerDisplay.selectedBank || 'BCEL';
          const alreadyCheckingOut = (parsed.actions || []).some(
            (a) => a.type === 'CHECKOUT_TABLE'
          );
          if (!alreadyCheckingOut && tbl && computeBillSummary(tbl).netDue > 0) {
            parsed.actions = [
              { type: 'SELECT_BANK', bank },
              { type: 'CHECKOUT_TABLE', tableId: targetId, paymentMethod: 'TRANSFER', bank },
            ];
            parsed.needsClarification = false;
            parsed.replyLao = `ບັນທຶກເງິນໂອນ ${bank} ໃຫ້ ${tbl.label} (${computeBillSummary(tbl).netDue.toLocaleString()} ກີບ) ແລະ ປິດໜ້າຍອດຕ້ອງໂອນໃຫ້ແລ້ວເຈົ້າ.`;
          } else if (alreadyCheckingOut) {
            parsed.actions = (parsed.actions || []).map((a) =>
              a.type === 'CHECKOUT_TABLE'
                ? { ...a, paymentMethod: 'TRANSFER', bank: a.bank || bank }
                : a
            );
            parsed.needsClarification = false;
          }
        }
      }

      // Extra server safety net for Standby Wake: if transcript clearly calls name, greets, or orders for a table/takeaway, always wake!
      const transcriptLower = transcriptText.toLowerCase();
      const nameRoot = assistantName.trim().toLowerCase().slice(0, Math.max(2, assistantName.trim().length - 1));
      const safetyWake =
        activeModal === 'qr_checkout' ||
        (parsed.actions && parsed.actions.length > 0) ||
        (nameRoot && transcriptLower.includes(nameRoot)) ||
        /ໂຕະ\s*\d+|ກັບບ້ານ|ຊື້ກັບ|ບໍ່ນັ່ງ|ເຊັກບິນ|ໄລ່ເງິນ|ຄິດເງິນ|ຕິດໜີ້|ຈ່າຍໜີ້|ສ້າງເມນູ|ຕັ້ງຄ່າ|ຈໍລູກຄ້າ|ຈໍ\s*[123]|ໜ້າຫຼັກ|ປິດຈໍ|ປະຫວັດບິນ|ສະບາຍດີ|ປຸກ|ຕື່ນ/.test(
          transcriptText
        );

      const woke = Boolean(parsed.wakeWordDetected || safetyWake || !enforceWakeWord);

      let executedSummary: string[] = [];
      let uiDirectives: UiCommandDirective[] = [];
      let state = getPublicState();
      let finalReply = woke ? parsed.replyLao || '' : '';
      if (woke) {
        const exec = await executePosActions(
          parsed.actions || [],
          defaultTableId,
          activeReportDraft
        );
        executedSummary = exec.executedSummary;
        uiDirectives = exec.uiDirectives;
        state = exec.state;
        const issueDetails = exec.actionDetails.filter((d) =>
          ['NOT_FOUND', 'CANNOT_DELETE', 'MISSING_NEW_LABEL', 'MISSING_PRICE_OR_NAME', 'NO_NEW_TRANSFER', 'EMPTY'].includes(
            String(d.status || '')
          )
        );
        if (issueDetails.length > 0) {
          const issueMsgs = issueDetails.map((d) => {
            if (d.message) return String(d.message);
            if (d.status === 'NOT_FOUND') {
              return `ບໍ່ພົບຂໍ້ມູນທີ່ລະບຸ (${String(d.itemName || d.tableId || d.customerName || d.bank || d.action)})`;
            }
            if (d.status === 'MISSING_NEW_LABEL') return 'ກະລຸນາລະບຸຊື່ໃໝ່ທີ່ຕ້ອງການປ່ຽນ';
            if (d.status === 'NO_NEW_TRANSFER') return 'ຍັງບໍ່ມີຍອດເງິນໂອນໃໝ່ໃຫ້ຕັດຍອດ';
            return String(d.status);
          });
          const rawIssueText = `ລາຍງານບັນຫາລະບົບ: ${issueMsgs.join(', ')}. ກະລຸນາກວດສອບ ຫຼື ແຈ້ງຊື່ໃໝ່ເພື່ອປັບປຸງເຈົ້າ.`;
          finalReply = await translateReplyText(rawIssueText, targetLang);
        } else if (finalReply && targetLang === 'lo-LA') {
          // Strict zero-Thai guard for Lao mode
          finalReply = await ensurePureLaoReply(finalReply);
        } else if (finalReply && targetLang !== 'lo-LA') {
          // Safeguard if any forbidden refusal or static Lao text slipped through
          if (isForbiddenSystemAboutIntent(transcriptText) && /[\u0E80-\u0EFF]/.test(finalReply)) {
            finalReply = await translateReplyText(finalReply, targetLang);
          }
        }
      }

      // Auto-learn safe, non-dynamic conversational replies so future repeats cost 0 AI quota
      if (
        woke &&
        (parsed.actions || []).length === 0 &&
        !parsed.needsClarification &&
        !parsed.standbyRequested &&
        finalReply &&
        transcriptText &&
        activeModal !== 'qr_checkout' &&
        targetLang === 'lo-LA'
      ) {
        saveCommandToMemory(transcriptText, finalReply, 'learned');
      }

      res.json({
        wakeWordDetected: woke,
        needsClarification: Boolean(parsed.needsClarification),
        standbyRequested: Boolean(parsed.standbyRequested),
        transcript: transcriptText,
        replyLao: finalReply,
        actions: woke ? parsed.actions || [] : [],
        executedSummary,
        uiDirectives,
        source: 'gemini',
        quotaUsed: true,
        state,
      });
    } catch (err: unknown) {
      // Fallback to remembered command memory if AI is rate-limited
      const rememberedFallback =
        textCommand?.trim() ? getCommandFromMemory(textCommand.trim()) : null;
      if (rememberedFallback) {
        const translatedReply = await translateReplyText(rememberedFallback.replyLao, targetLang);
        res.json({
          wakeWordDetected: true,
          needsClarification: false,
          standbyRequested: false,
          transcript: textCommand!.trim(),
          replyLao: translatedReply,
          actions: [],
          executedSummary: [],
          uiDirectives: [],
          source: 'memory',
          quotaUsed: false,
          state: getPublicState(),
        });
        return;
      }
      console.error('Voice command error:', err);
      const errObj = err as { status?: number; message?: string };
      const isRateLimit =
        errObj?.status === 429 ||
        String(errObj?.message || err).includes('429') ||
        String(errObj?.message || err).includes('Rate limit');
      if (isRateLimit) {
        res.status(429).json({
          code: 'RATE_LIMITED',
          error:
            'ໃຊ້ງານສຽງເຕັມໂຄຕ້າຊົ່ວຄາວ (429) — ກະລຸນາພິມຄຳສັ່ງດ່ວນ ຫຼື ໃຊ້ປຸ່ມເປີດສັ່ງສຽງສົດ Real-Time',
        });
        return;
      }
      res.status(500).json({ error: 'ການປະມວນຜົນຄຳສັ່ງສຽງຂັດຂ້ອງ ກະລຸນາລອງໃໝ່' });
    }
  });

  // Streaming TTS endpoint: 1) Disk Voice Memory -> 2) Azure Neural Speech -> 3) Gemini TTS -> 4) Browser speechSynthesis
  app.post('/api/voice/tts-stream', firebaseVoiceAuthMiddleware, async (req: Request, res: Response) => {
    const { text, lang } = req.body as { text: string; lang?: ReplyLanguageCode };
    if (!text?.trim()) {
      res.setHeader('X-TTS-Fallback', 'browser');
      res.status(204).end();
      return;
    }
    const replyLang: ReplyLanguageCode = lang || db.settings.assistantReplyLanguage || 'lo-LA';
    const speakText =
      replyLang === 'lo-LA'
        ? convertLakNumbersToLaoSpeech(await ensurePureLaoReply(text))
        : text;
    if (!speakText.trim()) {
      res.setHeader('X-TTS-Fallback', 'browser');
      res.status(204).end();
      return;
    }

    const voiceName = db.settings.assistantVoice || 'Kore';

    // 1) Check persistent local audio memory (0 quota, instant!)
    const memKey = makeAudioMemoryKey(replyLang, voiceName, speakText);
    const memEntry = voiceAudioIndex[memKey];
    if (memEntry && fs.existsSync(path.join(VOICE_CLIPS_DIR, memEntry.file))) {
      res.setHeader('X-TTS-Fallback', 'cache');
      res.setHeader('X-TTS-Source', 'memory');
      res.status(204).end();
      return;
    }

    // 2) Try Microsoft Azure Neural Speech (500,000 free chars/month when configured)
    if (isAzureTtsConfigured() && Date.now() >= azureTtsRateLimitedUntil) {
      const azureAudio = await synthesizeAzureSpeech(speakText, voiceName, replyLang);
      if (azureAudio) {
        saveAudioToMemory(replyLang, voiceName, speakText, azureAudio.buffer, azureAudio.mimeType, 'azure');
        res.setHeader('Content-Type', 'audio/mpeg');
        res.setHeader('X-TTS-Source', 'azure');
        res.setHeader('Cache-Control', 'no-cache');
        res.status(200).send(azureAudio.buffer);
        return;
      }
    }

    // 3) Try Gemini TTS stream (and permanently remember generated clip in disk voice memory)
    if (process.env.GEMINI_API_KEY && Date.now() >= ttsRateLimitedUntil) {
      try {
        const stream = await audioAi.interactions.create({
          model: 'gemini-3.8-flash-lite-tts',
          input: [
            {
              type: 'text',
              text: speakText,
              annotations: [
                {
                  type: 'speech_metadata',
                  style: getTtsSpeechStyle(replyLang, true),
                },
              ],
            },
          ],
          response_format: { type: 'audio' },
          generation_config: {
            speech_config: [
              {
                language: replyLang,
                voice: voiceName,
              },
            ],
          },
          stream: true,
          store: false,
        });

        const chunks: Buffer[] = [];
        for await (const event of stream) {
          if (event.event_type === 'step.delta' && event.delta.type === 'audio' && event.delta.data) {
            if (!res.headersSent) {
              res.setHeader('Content-Type', 'application/octet-stream');
              res.setHeader('X-TTS-Source', 'gemini');
              res.setHeader('Cache-Control', 'no-cache');
            }
            const buf = Buffer.from(event.delta.data, 'base64');
            chunks.push(buf);
            res.write(buf);
          }
        }
        if (chunks.length > 0) {
          if (speakText.length <= 260) {
            saveAudioToMemory(
              replyLang,
              voiceName,
              speakText,
              Buffer.concat(chunks),
              'audio/pcm;rate=24000',
              'gemini'
            );
          }
          res.end();
          return;
        }
      } catch (err) {
        if (isRateLimitError(err)) {
          markTtsRateLimited(err);
        } else {
          console.warn(
            'Streaming TTS fallback to Google Translate TTS:',
            err instanceof Error ? err.message : err
          );
        }
        if (res.headersSent) {
          res.end();
          return;
        }
      }
    }

    // 4) Free Google Translate TTS fallback (0 AI quota; before browser speechSynthesis)
    const gtts = await synthesizeGoogleTranslateTts(speakText, replyLang);
    if (gtts) {
      res.setHeader('Content-Type', 'audio/mpeg');
      res.setHeader('X-TTS-Source', 'google-translate');
      res.setHeader('Cache-Control', 'no-cache');
      res.status(200).send(gtts.buffer);
      return;
    }

    // 5) Final fallback: Browser speechSynthesis
    res.setHeader('X-TTS-Fallback', 'browser');
    res.status(204).end();
  });

  // Standalone TTS endpoint (also serves remembered audio clips & transfer announcements)
  app.post('/api/voice/tts', firebaseVoiceAuthMiddleware, async (req: Request, res: Response) => {
    const { text, lang } = req.body as { text: string; lang?: ReplyLanguageCode };
    if (!text?.trim()) {
      res.status(400).json({ error: 'Missing text' });
      return;
    }
    const replyLang: ReplyLanguageCode = lang || db.settings.assistantReplyLanguage || 'lo-LA';
    const audioResp = await synthesizeLaoSpeech(
      text,
      db.settings.assistantVoice || 'Kore',
      replyLang
    );
    if (!audioResp) {
      res.status(200).json({
        audioBase64: null,
        fallback: 'browser',
        source: 'browser',
        rateLimited: Date.now() < ttsRateLimitedUntil,
        retryAfterMs: Math.max(0, ttsRateLimitedUntil - Date.now()),
      });
      return;
    }
    res.json({
      audioBase64: audioResp.data,
      audioMimeType: audioResp.mimeType,
      source: audioResp.source,
    });
  });

  // Persistent Voice Memory Management Endpoints (zero secrets exposed)
  app.get('/api/voice/memory', (_req: Request, res: Response) => {
    const audioEntries = Object.values(voiceAudioIndex)
      .sort((a, b) => b.lastUsedAt.localeCompare(a.lastUsedAt))
      .map((e) => ({
        hash: e.hash,
        text: e.text,
        lang: e.lang,
        voice: e.voice,
        provider: e.provider,
        hits: e.hits,
        sizeBytes: e.sizeBytes,
        lastUsedAt: e.lastUsedAt,
      }));
    const commandEntries = Object.values(voiceCommandMemory)
      .sort((a, b) => {
        if (a.source !== b.source) return a.source === 'owner' ? -1 : 1;
        return b.lastUsedAt.localeCompare(a.lastUsedAt);
      })
      .map((e) => ({
        id: e.id,
        trigger: e.trigger,
        replyLao: e.replyLao,
        source: e.source,
        hits: e.hits,
        createdAt: e.createdAt,
        lastUsedAt: e.lastUsedAt,
      }));
    const totalAudioHits = audioEntries.reduce((s, e) => s + (e.hits || 0), 0);
    const totalCommandHits = commandEntries.reduce((s, e) => s + (e.hits || 0), 0);
    res.json({
      audioCount: audioEntries.length,
      totalAudioHits,
      commandCount: commandEntries.length,
      totalCommandHits,
      providers: {
        memoryReady: true,
        azureConfigured: isAzureTtsConfigured(),
        azureCooldownActive: Date.now() < azureTtsRateLimitedUntil,
        geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
        geminiCooldownActive: Date.now() < ttsRateLimitedUntil,
        browserFallbackReady: true,
      },
      audioEntries: audioEntries.slice(0, 60),
      commandEntries: commandEntries.slice(0, 100),
    });
  });

  app.post('/api/voice/memory/command', (req: Request, res: Response) => {
    const { trigger, replyLao } = req.body as { trigger?: string; replyLao?: string };
    if (!trigger?.trim() || !replyLao?.trim()) {
      res.status(400).json({ error: 'ກະລຸນາປ້ອນທັງຄຳຖາມ ແລະ ຄຳຕອບ' });
      return;
    }
    const saved = saveCommandToMemory(trigger.trim(), replyLao.trim(), 'owner');
    if (!saved) {
      res.status(400).json({ error: 'ບໍ່ສາມາດບັນທຶກຄຳສອນນີ້ໄດ້' });
      return;
    }
    broadcastEvent('voice:memory-updated', { at: new Date().toISOString() });
    res.json({ ok: true, entry: saved });
  });

  app.delete('/api/voice/memory/command/:id', (req: Request, res: Response) => {
    const { id } = req.params;
    const matchKey = Object.keys(voiceCommandMemory).find(
      (k) => voiceCommandMemory[k].id === id
    );
    if (!matchKey) {
      res.status(404).json({ error: 'ບໍ່ພົບຄຳສອນທີ່ຕ້ອງການລຶບ' });
      return;
    }
    delete voiceCommandMemory[matchKey];
    saveVoiceCommandMemory();
    broadcastEvent('voice:memory-updated', { at: new Date().toISOString() });
    res.json({ ok: true });
  });

  app.delete('/api/voice/memory/audio/:hash', (req: Request, res: Response) => {
    const { hash } = req.params;
    const matchKey = Object.keys(voiceAudioIndex).find((k) => voiceAudioIndex[k].hash === hash);
    if (!matchKey) {
      res.status(404).json({ error: 'ບໍ່ພົບໄຟລ໌ສຽງໃນຄວາມຈຳ' });
      return;
    }
    const entry = voiceAudioIndex[matchKey];
    delete voiceAudioIndex[matchKey];
    try {
      const clipPath = path.join(VOICE_CLIPS_DIR, entry.file);
      if (fs.existsSync(clipPath)) fs.unlinkSync(clipPath);
    } catch {
      // ignore
    }
    saveVoiceAudioIndex();
    res.json({ ok: true });
  });

  app.post('/api/voice/memory/clear', (req: Request, res: Response) => {
    const { scope = 'audio', includeOwner = false } = (req.body || {}) as {
      scope?: 'audio' | 'commands' | 'all';
      includeOwner?: boolean;
    };
    if (scope === 'audio' || scope === 'all') {
      for (const entry of Object.values(voiceAudioIndex)) {
        try {
          const clipPath = path.join(VOICE_CLIPS_DIR, entry.file);
          if (fs.existsSync(clipPath)) fs.unlinkSync(clipPath);
        } catch {
          // ignore
        }
      }
      voiceAudioIndex = {};
      saveVoiceAudioIndex();
    }
    if (scope === 'commands' || scope === 'all') {
      if (includeOwner) {
        voiceCommandMemory = {};
      } else {
        const next: Record<string, VoiceCommandMemoryEntry> = {};
        for (const [k, v] of Object.entries(voiceCommandMemory)) {
          if (v.source === 'owner') next[k] = v;
        }
        voiceCommandMemory = next;
      }
      saveVoiceCommandMemory();
      broadcastEvent('voice:memory-updated', { at: new Date().toISOString() });
    }
    res.json({ ok: true });
  });

  app.post('/api/voice/memory/prewarm', async (_req: Request, res: Response) => {
    const replyLang: ReplyLanguageCode = db.settings.assistantReplyLanguage || 'lo-LA';
    const voiceName = db.settings.assistantVoice || 'Kore';
    const canAzure = isAzureTtsConfigured() && Date.now() >= azureTtsRateLimitedUntil;
    const canGemini = Boolean(process.env.GEMINI_API_KEY) && Date.now() >= ttsRateLimitedUntil;
    if (!canAzure && !canGemini) {
      res.status(200).json({
        ok: false,
        savedCount: 0,
        skippedCount: COMMON_DAILY_SHOP_PHRASES.length,
        message: 'ໂຄຕ້າສຽງ Cloud ຍັງພັກຊົ່ວຄາວ — ລະບົບຍັງໃຊ້ຄວາມຈຳເດີມ ແລະ ສຽງ Browser ໄດ້ປົກກະຕິ',
      });
      return;
    }
    let savedCount = 0;
    let skippedCount = 0;
    for (const phrase of COMMON_DAILY_SHOP_PHRASES) {
      const memKey = makeAudioMemoryKey(replyLang, voiceName, phrase);
      if (voiceAudioIndex[memKey] && fs.existsSync(path.join(VOICE_CLIPS_DIR, voiceAudioIndex[memKey].file))) {
        skippedCount++;
        continue;
      }
      const resp = await synthesizeLaoSpeech(phrase, voiceName, replyLang);
      if (resp && resp.source !== 'memory') {
        savedCount++;
      } else {
        skippedCount++;
        // Stop early if both cloud providers entered cooldown
        if (
          !(isAzureTtsConfigured() && Date.now() >= azureTtsRateLimitedUntil) &&
          !(Boolean(process.env.GEMINI_API_KEY) && Date.now() >= ttsRateLimitedUntil)
        ) {
          break;
        }
      }
    }
    res.json({
      ok: true,
      savedCount,
      skippedCount,
      message:
        savedCount > 0
          ? `ບັນທຶກສຽງປະຈຳຮ້ານໃໝ່ ${savedCount} ປະໂຫຍກລົງຄວາມຈຳແລ້ວ`
          : 'ຄຳເວົ້າປະຈຳຮ້ານຖືກຈື່ໄວ້ແລ້ວ ຫຼື ໂຄຕ້າ Cloud ຍັງພັກຊົ່ວຄາວ',
    });
  });

  // Persistent Report Document Archive Endpoints (Word .docx & Print-Ready Lao PDF)
  app.get('/api/documents', (_req: Request, res: Response) => {
    const documents: SavedReportDocument[] = savedDocumentsIndex.map((d) => ({
      id: d.id,
      title: d.title,
      reportType: d.reportType,
      format: d.format,
      fileName: d.fileName,
      fileSizeBytes: d.fileSizeBytes,
      period: d.period,
      createdAt: d.createdAt,
      note: d.note,
    }));
    res.json({ documents });
  });

  app.post('/api/documents/draft', (req: Request, res: Response) => {
    const { reportType, period, overdueDays, title, customerFilter, note } = (req.body || {}) as {
      reportType?: ReportDocumentType;
      period?: ReportPeriodType;
      overdueDays?: number;
      title?: string;
      customerFilter?: string;
      note?: string;
    };
    const draft = buildReportDraftData({
      reportType,
      period,
      overdueDays,
      title,
      customerFilter,
      note,
    });
    res.json({ draft });
  });

  app.post('/api/documents/export', async (req: Request, res: Response) => {
    const { draft, format } = (req.body || {}) as {
      draft?: ReportDraft;
      format?: 'word' | 'pdf';
    };
    if (!draft || !format || (format !== 'word' && format !== 'pdf')) {
      res.status(400).json({ error: 'ກະລຸນາລະບຸຮ່າງລາຍງານ ແລະ ຮູບແບບໄຟລ໌ (word ຫຼື pdf)' });
      return;
    }
    try {
      const saved = await saveReportDocumentToArchive(draft, format);
      res.json({
        ok: true,
        document: {
          id: saved.id,
          title: saved.title,
          reportType: saved.reportType,
          format: saved.format,
          fileName: saved.fileName,
          fileSizeBytes: saved.fileSizeBytes,
          period: saved.period,
          createdAt: saved.createdAt,
          note: saved.note,
        },
        downloadUrl: `/api/documents/${encodeURIComponent(saved.id)}/download`,
      });
    } catch (err) {
      console.error('Document export error:', err);
      res.status(500).json({ error: 'ບໍ່ສາມາດສ້າງໄຟລ໌ເອກະສານໄດ້' });
    }
  });

  app.get('/api/documents/:id/download', (req: Request, res: Response) => {
    const record = savedDocumentsIndex.find((d) => d.id === req.params.id);
    if (!record) {
      res.status(404).send('Document not found');
      return;
    }
    const filePath = path.join(DOCUMENTS_FILES_DIR, record.storedFile);
    if (!fs.existsSync(filePath)) {
      res.status(404).send('Document file missing');
      return;
    }
    const inline = req.query.inline === '1';
    res.setHeader('Content-Type', record.mimeType);
    if (inline && record.format === 'pdf') {
      res.setHeader('Content-Disposition', 'inline');
    } else {
      const safeName = encodeURIComponent(record.fileName);
      res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${safeName}`);
    }
    res.sendFile(filePath);
  });

  app.delete('/api/documents/:id', (req: Request, res: Response) => {
    const idx = savedDocumentsIndex.findIndex((d) => d.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'ບໍ່ພົບເອກະສານທີ່ຕ້ອງການລຶບ' });
      return;
    }
    const [removed] = savedDocumentsIndex.splice(idx, 1);
    try {
      const filePath = path.join(DOCUMENTS_FILES_DIR, removed.storedFile);
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    } catch {
      // ignore
    }
    saveDocumentsIndex();
    res.json({ ok: true });
  });

  // Creator License & Trial Management Endpoints
  app.post('/api/license/verify-creator', (req: Request, res: Response) => {
    const { passcode } = req.body as { passcode: string };
    if (!passcode || hashPasscode(passcode) !== db.license.creatorPasscodeHash) {
      res.status(401).json({ error: 'ລະຫັດຜູ້ສ້າງບໍ່ຖືກຕ້ອງ' });
      return;
    }
    res.json({
      verified: true,
      license: computeLicenseState(),
    });
  });

  app.post('/api/license/activate', (req: Request, res: Response) => {
    const { passcode } = req.body as { passcode: string };
    if (!passcode || hashPasscode(passcode) !== db.license.creatorPasscodeHash) {
      res.status(401).json({ error: 'ລະຫັດອະນຸຍາດຕິດຕັ້ງບໍ່ຖືກຕ້ອງ' });
      return;
    }
    const now = Date.now();
    db.license.installed = true;
    db.license.clockTampered = false;
    db.license.lastSeenTimestamp = now;
    db.license.startDateIso = new Date(now).toISOString();
    db.license.simulatedDayOffset = 0;
    db.license.dismissedWarningDays = [];
    if (!saveDb(db)) {
      res.status(500).json({ error: 'ບັນທຶກສະຖານະການຕິດຕັ້ງບໍ່ສຳເລັດ' });
      return;
    }
    const state = getPublicState();
    broadcastEvent('state:updated', state);
    res.json({ ok: true, state });
  });

  app.post('/api/license/update', (req: Request, res: Response) => {
    const {
      passcode,
      newPasscode,
      totalDays,
      warningMode,
      intervalDays,
      maxWarnings,
      specificWarningDays,
      requireInstallGate,
      isPermanent,
      resetStartDate,
      simulatedDayOffset,
      lockInstallNow,
    } = req.body as {
      passcode: string;
      newPasscode?: string;
      totalDays?: number;
      warningMode?: 'interval' | 'specific';
      intervalDays?: number;
      maxWarnings?: number;
      specificWarningDays?: number[];
      requireInstallGate?: boolean;
      isPermanent?: boolean;
      resetStartDate?: boolean;
      simulatedDayOffset?: number;
      lockInstallNow?: boolean;
    };

    if (!passcode || hashPasscode(passcode) !== db.license.creatorPasscodeHash) {
      res.status(401).json({ error: 'ລະຫັດຜູ້ສ້າງບໍ່ຖືກຕ້ອງ' });
      return;
    }

    const now = Date.now();
    if (newPasscode && newPasscode.trim().length >= 4) {
      db.license.creatorPasscodeHash = hashPasscode(newPasscode.trim());
    }
    if (typeof isPermanent === 'boolean') {
      db.license.isPermanent = isPermanent;
      db.license.clockTampered = false;
      db.license.lastSeenTimestamp = now;
      if (isPermanent) {
        db.license.installed = true;
        db.license.simulatedDayOffset = 0;
        db.license.dismissedWarningDays = [];
      }
    }
    if (typeof totalDays === 'number' && totalDays >= 1 && !db.license.isPermanent) {
      db.license.totalDays = Math.round(totalDays);
    }
    if (warningMode === 'interval' || warningMode === 'specific') {
      db.license.warningMode = warningMode;
    }
    if (typeof intervalDays === 'number' && intervalDays >= 1) {
      db.license.intervalDays = Math.round(intervalDays);
    }
    if (typeof maxWarnings === 'number' && maxWarnings >= 1) {
      db.license.maxWarnings = Math.round(maxWarnings);
    }
    if (Array.isArray(specificWarningDays)) {
      db.license.specificWarningDays = specificWarningDays
        .map((d) => Math.round(Number(d)))
        .filter((d) => Number.isFinite(d) && d > 0);
    }
    if (typeof requireInstallGate === 'boolean') {
      db.license.requireInstallGate = requireInstallGate;
    }
    if (resetStartDate) {
      db.license.startDateIso = new Date(now).toISOString();
      db.license.lastSeenTimestamp = now;
      db.license.clockTampered = false;
      db.license.simulatedDayOffset = 0;
      db.license.dismissedWarningDays = [];
    }
    if (typeof simulatedDayOffset === 'number') {
      if (isPermanent === false) {
        db.license.isPermanent = false;
      }
      if (!db.license.isPermanent) {
        db.license.simulatedDayOffset = Math.max(0, Math.round(simulatedDayOffset));
        db.license.dismissedWarningDays = [];
      }
    }
    if (lockInstallNow) {
      db.license.requireInstallGate = true;
      db.license.installed = false;
    }

    if (!saveDb(db)) {
      res.status(500).json({ error: 'ບັນທຶກການຕັ້ງຄ່າອາຍຸການໃຊ້ງານບໍ່ສຳເລັດ' });
      return;
    }
    const state = getPublicState();
    broadcastEvent('state:updated', state);
    res.json({
      ok: true,
      state,
    });
  });

  app.post('/api/license/dismiss-warning', (req: Request, res: Response) => {
    const { day } = req.body as { day: number };
    if (typeof day === 'number' && !db.license.dismissedWarningDays.includes(day)) {
      db.license.dismissedWarningDays.push(day);
      saveDb(db);
    }
    res.json(getPublicState());
  });

  interface AnalyticsQueryParams {
    mode?:
      | 'range'
      | 'weekly_in_month'
      | 'rolling_weeks'
      | 'monthly_range'
      | 'compare_months'
      | 'compare_years'
      | 'compare_ranges';
    startDate?: string;
    endDate?: string;
    year?: number;
    month?: number;
    weeks?: number;
    startMonth?: number;
    endMonth?: number;
    compareYears?: number[];
    compareMonths?: Array<{ year: number; month: number }>;
    rangeA?: { label?: string; startDate: string; endDate: string };
    rangeB?: { label?: string; startDate: string; endDate: string };
  }

  function runAnalyticsQuery(params: AnalyticsQueryParams) {
    const now = new Date();
    const todayKey = makeDateKey(now);
    const curYear = now.getFullYear();
    const curMonth = now.getMonth() + 1;
    const mode = params.mode || 'rolling_weeks';

    const withLao = <T extends { paidCollectedLak: number; cashLak: number; transferLak: number; debtIssuedLak: number; debtCollectedLak: number; discountLak: number }>(
      row: T
    ) => ({
      ...row,
      paidCollectedLao: `${numberToLaoWords(row.paidCollectedLak)}ກີບ`,
      cashLao: `${numberToLaoWords(row.cashLak)}ກີບ`,
      transferLao: `${numberToLaoWords(row.transferLak)}ກີບ`,
      debtIssuedLao: `${numberToLaoWords(row.debtIssuedLak)}ກີບ`,
      debtCollectedLao: `${numberToLaoWords(row.debtCollectedLak)}ກີບ`,
      discountLao: `${numberToLaoWords(row.discountLak)}ກີບ`,
    });

    if (mode === 'weekly_in_month') {
      const y = Number(params.year) || curYear;
      const m = Math.max(1, Math.min(12, Number(params.month) || curMonth));
      const res = computeWeeklyBreakdownForMonth(db.receipts, db.debts, y, m);
      return {
        mode,
        year: res.year,
        month: res.month,
        monthKey: res.monthKey,
        weeks: res.weeks.map((w) => ({
          ...withLao(w),
          bestDay: w.bestDay ? { ...w.bestDay, totalLao: `${numberToLaoWords(w.bestDay.totalLak)}ກີບ` } : null,
          worstSalesDay: w.worstSalesDay
            ? { ...w.worstSalesDay, totalLao: `${numberToLaoWords(w.worstSalesDay.totalLak)}ກີບ` }
            : null,
          zeroSalesDays: w.zeroSalesDays,
        })),
        bestWeek: res.bestWeek ? withLao(res.bestWeek) : null,
        lowestWeek: res.lowestWeek ? withLao(res.lowestWeek) : null,
        totals: withLao(res.totals),
      };
    }

    if (mode === 'rolling_weeks') {
      const wkCount = Math.max(1, Math.min(12, Number(params.weeks) || 1));
      const endDate = params.endDate || todayKey;
      const startDate = params.startDate || addDaysToKey(endDate, -(wkCount * 7 - 1));
      const stats = computeSalesStatsForRange(
        db.receipts,
        db.debts,
        startDate,
        endDate,
        `${wkCount} ອາທິດຫຼ້າສຸດ (${startDate} ຫາ ${endDate})`
      );
      return {
        mode,
        weeks: wkCount,
        ...withLao(stats),
        bestDay: stats.bestDay ? { ...stats.bestDay, totalLao: `${numberToLaoWords(stats.bestDay.totalLak)}ກີບ` } : null,
        lowestSalesDay: stats.lowestSalesDay
          ? { ...stats.lowestSalesDay, totalLao: `${numberToLaoWords(stats.lowestSalesDay.totalLak)}ກີບ` }
          : null,
        zeroSalesDays: stats.zeroSalesDays,
        byDay: stats.byDay,
      };
    }

    if (mode === 'monthly_range') {
      const y = Number(params.year) || curYear;
      const sM = Math.max(1, Math.min(12, Number(params.startMonth) || 1));
      const eM = Math.max(1, Math.min(12, Number(params.endMonth) || 6));
      const res = computeMonthlyBreakdownForRange(db.receipts, db.debts, y, sM, eM);
      return {
        mode,
        year: res.year,
        startMonth: res.startMonth,
        endMonth: res.endMonth,
        months: res.months.map(withLao),
        bestMonth: res.bestMonth ? withLao(res.bestMonth) : null,
        lowestMonth: res.lowestMonth ? withLao(res.lowestMonth) : null,
        totals: withLao(res.totals),
      };
    }

    if (mode === 'compare_months') {
      const yFallback = Number(params.year) || curYear;
      const rawList =
        Array.isArray(params.compareMonths) && params.compareMonths.length >= 2
          ? params.compareMonths
          : [
              { year: yFallback, month: curMonth === 1 ? 12 : curMonth - 1 },
              { year: yFallback, month: curMonth },
            ];
      const periods = rawList.slice(0, 6).map((item) => {
        const y = Number(item.year) || yFallback;
        const m = Math.max(1, Math.min(12, Number(item.month) || 1));
        const dates = getMonthRangeDates(y, m);
        return { label: `ເດືອນ ${m}/${y}`, ...dates };
      });
      const cmp = computePeriodComparisons(db.receipts, db.debts, periods);
      return {
        mode,
        comparisons: cmp.entries.map(withLao),
        highest: cmp.highest ? withLao(cmp.highest) : null,
        lowest: cmp.lowest ? withLao(cmp.lowest) : null,
      };
    }

    if (mode === 'compare_years') {
      const years =
        Array.isArray(params.compareYears) && params.compareYears.length >= 2
          ? params.compareYears.map((y) => Number(y)).filter((y) => y >= 2000 && y <= 2100)
          : [curYear - 1, curYear];
      const periods = years.slice(0, 5).map((y) => ({
        label: `ປີ ${y}`,
        ...getYearRangeDates(y),
      }));
      const cmp = computePeriodComparisons(db.receipts, db.debts, periods);
      return {
        mode,
        comparisons: cmp.entries.map(withLao),
        highest: cmp.highest ? withLao(cmp.highest) : null,
        lowest: cmp.lowest ? withLao(cmp.lowest) : null,
      };
    }

    if (mode === 'compare_ranges' && params.rangeA && params.rangeB) {
      const periods = [
        {
          label: params.rangeA.label || `${params.rangeA.startDate} ຫາ ${params.rangeA.endDate}`,
          startDate: params.rangeA.startDate,
          endDate: params.rangeA.endDate,
        },
        {
          label: params.rangeB.label || `${params.rangeB.startDate} ຫາ ${params.rangeB.endDate}`,
          startDate: params.rangeB.startDate,
          endDate: params.rangeB.endDate,
        },
      ];
      const cmp = computePeriodComparisons(db.receipts, db.debts, periods);
      return {
        mode,
        comparisons: cmp.entries.map(withLao),
        highest: cmp.highest ? withLao(cmp.highest) : null,
        lowest: cmp.lowest ? withLao(cmp.lowest) : null,
      };
    }

    // Default: 'range'
    const startDate = params.startDate || addDaysToKey(todayKey, -6);
    const endDate = params.endDate || todayKey;
    const stats = computeSalesStatsForRange(db.receipts, db.debts, startDate, endDate);
    return {
      mode: 'range',
      ...withLao(stats),
      bestDay: stats.bestDay ? { ...stats.bestDay, totalLao: `${numberToLaoWords(stats.bestDay.totalLak)}ກີບ` } : null,
      lowestSalesDay: stats.lowestSalesDay
        ? { ...stats.lowestSalesDay, totalLao: `${numberToLaoWords(stats.lowestSalesDay.totalLak)}ກີບ` }
        : null,
      zeroSalesDays: stats.zeroSalesDays,
      byDay: stats.byDay,
    };
  }

  // Flexible analytics & comparison API (weekly, rolling 1-3 weeks, custom ranges, month/year comparisons)
  app.get('/api/reports/analytics', (req: Request, res: Response) => {
    const q = req.query as Record<string, string | undefined>;
    const parseNumList = (raw?: string): number[] | undefined => {
      if (!raw) return undefined;
      const nums = raw
        .split(',')
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isFinite(n));
      return nums.length > 0 ? nums : undefined;
    };
    const parseMonthPairs = (raw?: string): Array<{ year: number; month: number }> | undefined => {
      if (!raw) return undefined;
      const pairs: Array<{ year: number; month: number }> = [];
      for (const token of raw.split(',')) {
        const m = token.trim().match(/^(\d{4})-(\d{1,2})$/);
        if (m) pairs.push({ year: Number(m[1]), month: Number(m[2]) });
      }
      return pairs.length > 0 ? pairs : undefined;
    };
    const result = runAnalyticsQuery({
      mode: (q.mode as AnalyticsQueryParams['mode']) || 'rolling_weeks',
      startDate: q.startDate,
      endDate: q.endDate,
      year: q.year ? Number(q.year) : undefined,
      month: q.month ? Number(q.month) : undefined,
      weeks: q.weeks ? Number(q.weeks) : undefined,
      startMonth: q.startMonth ? Number(q.startMonth) : undefined,
      endMonth: q.endMonth ? Number(q.endMonth) : undefined,
      compareYears: parseNumList(q.compareYears),
      compareMonths: parseMonthPairs(q.compareMonths),
      rangeA:
        q.rangeAStart && q.rangeAEnd
          ? { label: q.rangeALabel, startDate: q.rangeAStart, endDate: q.rangeAEnd }
          : undefined,
      rangeB:
        q.rangeBStart && q.rangeBEnd
          ? { label: q.rangeBLabel, startDate: q.rangeBStart, endDate: q.rangeBEnd }
          : undefined,
    });
    res.json(result);
  });

  // Restore sales receipts, debts, categories, menu items, settings, QR profiles, table labels,
  // compressed media images, voice commands, and permanent license flag from Firestore Cloud Backup
  // (idempotent — preserves paid debts and open table orders across container resets & Publishes)
  app.post('/api/sync/restore-cloud', (req: Request, res: Response) => {
    const {
      receipts: cloudReceipts,
      debts: cloudDebts,
      categories: cloudCategories,
      menu: cloudMenu,
      settings: cloudSettings,
      qrProfiles: cloudQrProfiles,
      tables: cloudTables,
      media: cloudMedia,
      voiceCommands: cloudVoiceCommands,
      licensePermanent,
      preferCloudMenu,
    } = (req.body || {}) as {
      receipts?: Array<{
        id: string;
        receiptNumber?: string;
        tableId?: string;
        tableLabel?: string;
        itemSummary?: string;
        totalAmount?: number;
        paymentMethod?: 'CASH' | 'TRANSFER' | 'SPLIT';
        cashAmount?: number;
        transferAmount?: number;
        debtAmount?: number;
        subtotalAmount?: number;
        discountAmount?: number;
        prepaidAmount?: number;
        customerName?: string;
        receiptKind?: 'TABLE_BILL' | 'DEBT_PAYMENT' | 'SPONSOR_PAYMENT' | 'MANUAL';
        bank?: BankCode;
        referenceId?: string;
        paidAt?: string;
      }>;
      debts?: Array<{
        id: string;
        debtNumber?: string;
        tableId?: string;
        tableLabel?: string;
        customerName?: string;
        itemSummary?: string;
        totalAmount?: number;
        status?: 'unpaid' | 'paid';
        createdAtIso?: string;
        paidAtIso?: string;
        paymentMethod?: 'CASH' | 'TRANSFER';
      }>;
      categories?: Array<{
        id: string;
        label?: string;
      }>;
      menu?: Array<{
        id: string;
        name?: string;
        category?: string;
        price?: number;
        aliases?: string[];
        imageUrl?: string;
      }>;
      settings?: {
        shopName?: string;
        assistantName?: string;
        assistantVoice?: 'Kore' | 'Zephyr' | 'Puck' | 'Charon';
        assistantReplyLanguage?: ReplyLanguageCode;
        menuDisplayLanguage?: MenuDisplayLang;
        billDisplayLanguage?: MenuDisplayLang;
        voiceSpeakReply?: boolean;
        voiceAssistantEnabled?: boolean;
        autoQuotaSaver?: boolean;
        defaultDiscountValue?: number;
        menuCustomized?: boolean;
        webhookSecret?: string;
      };
      qrProfiles?: Array<{
        bank: BankCode;
        accountName?: string;
        accountNumber?: string;
      }>;
      tables?: Array<{
        tableId: string;
        label?: string;
      }>;
      media?: Array<{
        kind: 'menu_image' | 'shop_logo' | 'qr_image';
        targetId: string;
        dataUrl: string;
      }>;
      voiceCommands?: Array<{
        id: string;
        trigger: string;
        replyLao: string;
        source?: 'owner' | 'learned';
        hits?: number;
        createdAtIso?: string;
        lastUsedAtIso?: string;
      }>;
      licensePermanent?: boolean;
      preferCloudMenu?: boolean;
    };

    const parseItemSummary = (summary: string | undefined, fallbackTotal: number): OrderItem[] => {
      const clean = (summary || '').trim();
      if (!clean) {
        return [
          {
            id: `oi-${crypto.randomUUID().slice(0, 8)}`,
            menuItemId: 'cloud-restored',
            name: 'ລາຍການຂາຍ (ຈາກຄລາວ)',
            unitPrice: Math.max(0, Math.round(fallbackTotal)),
            quantity: 1,
          },
        ];
      }
      const segments = clean
        .split(/\s*,\s*/)
        .map((s) => s.trim())
        .filter(Boolean);
      const parsed: OrderItem[] = [];
      for (const seg of segments) {
        const match = seg.match(/^(.*?)\s+x(\d+)$/i);
        const name = (match ? match[1] : seg).trim();
        const qty = match ? Math.max(1, Number(match[2]) || 1) : 1;
        const menuHit = db.menu.find((m) => m.name.trim() === name);
        parsed.push({
          id: `oi-${crypto.randomUUID().slice(0, 8)}`,
          menuItemId: menuHit?.id || 'cloud-restored',
          name,
          unitPrice: menuHit ? menuHit.price : 0,
          quantity: qty,
        });
      }
      if (parsed.length === 1 && parsed[0].unitPrice === 0 && fallbackTotal > 0) {
        parsed[0].unitPrice = Math.max(0, Math.round(fallbackTotal / parsed[0].quantity));
      } else if (parsed.length > 0 && parsed.every((p) => p.unitPrice === 0) && fallbackTotal > 0) {
        const totalQty = parsed.reduce((s, p) => s + p.quantity, 0) || 1;
        const avg = Math.round(fallbackTotal / totalQty);
        parsed.forEach((p) => {
          p.unitPrice = avg;
        });
      }
      return parsed;
    };

    let changed = false;
    const forceCloud = Boolean(preferCloudMenu);
    const existingReceiptIds = new Set(db.receipts.map((r) => r.id));
    if (Array.isArray(cloudReceipts)) {
      let receiptsAdded = false;
      for (const r of cloudReceipts) {
        if (!r?.id || existingReceiptIds.has(r.id)) continue;
        const totalAmount = Math.max(0, Number(r.totalAmount) || 0);
        const restored: SalesReceipt = {
          id: r.id,
          receiptNumber: r.receiptNumber || r.id,
          tableId: r.tableId || 'T1',
          tableLabel: r.tableLabel || 'ໂຕະ',
          customerName: r.customerName,
          items: parseItemSummary(r.itemSummary, totalAmount),
          subtotalAmount: r.subtotalAmount,
          discountAmount: r.discountAmount,
          prepaidAmount: r.prepaidAmount,
          totalAmount,
          paymentMethod:
            r.paymentMethod === 'TRANSFER' || r.paymentMethod === 'SPLIT'
              ? r.paymentMethod
              : 'CASH',
          cashAmount: r.cashAmount,
          transferAmount: r.transferAmount,
          debtAmount: r.debtAmount,
          receiptKind: r.receiptKind || 'TABLE_BILL',
          bank: r.bank,
          referenceId: r.referenceId,
          paidAt: r.paidAt || new Date().toISOString(),
        };
        db.receipts.push(restored);
        existingReceiptIds.add(r.id);
        receiptsAdded = true;
        changed = true;
      }
      if (receiptsAdded) {
        db.receipts.sort((a, b) => new Date(b.paidAt).getTime() - new Date(a.paidAt).getTime());
      }
    }

    const existingDebtById = new Map(db.debts.map((d) => [d.id, d]));
    let debtsChanged = false;
    if (Array.isArray(cloudDebts)) {
      for (const d of cloudDebts) {
        if (!d?.id) continue;
        const existing = existingDebtById.get(d.id);
        if (!existing) {
          const totalAmount = Math.max(0, Number(d.totalAmount) || 0);
          const nextDebt: CreditDebtRecord = {
            id: d.id,
            debtNumber: d.debtNumber || d.id,
            tableId: d.tableId || 'T1',
            tableLabel: d.tableLabel || 'ໂຕະ',
            customerName: d.customerName || 'ລູກຄ້າ',
            items: parseItemSummary(d.itemSummary, totalAmount),
            totalAmount,
            createdAt: d.createdAtIso || new Date().toISOString(),
            paidAt: d.paidAtIso,
            paymentMethod: d.paymentMethod,
            status: d.status === 'paid' ? 'paid' : 'unpaid',
          };
          db.debts.push(nextDebt);
          existingDebtById.set(d.id, nextDebt);
          debtsChanged = true;
          changed = true;
        } else if (existing.status !== 'paid' && d.status === 'paid') {
          // Paid status always wins — never let a stale local unpaid copy resurrect after an update
          existing.status = 'paid';
          existing.paidAt = d.paidAtIso || existing.paidAt || new Date().toISOString();
          existing.paymentMethod = d.paymentMethod || existing.paymentMethod || 'CASH';
          debtsChanged = true;
          changed = true;
        }
      }
      if (debtsChanged) {
        db.debts.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      }
    }

    // Snapshot BEFORE restoring categories so restoring categories doesn't skip restoring menu!
    const wasMenuCustomized = Boolean(db.menuCustomized);
    const shouldReplaceFromCloud = !wasMenuCustomized || forceCloud;
    let restoredAnyMenuOrCat = false;

    // Build lookup map of compressed cloud media images (data:image/jpeg|png|webp;base64,...)
    const mediaMenuMap = new Map<string, string>();
    let mediaShopLogo: string | null = null;
    const mediaQrMap = new Map<string, string>();
    const validMediaRe = /^data:image\/(jpeg|png|webp);base64,/i;
    if (Array.isArray(cloudMedia)) {
      for (const m of cloudMedia) {
        if (!m?.targetId || typeof m.dataUrl !== 'string' || !validMediaRe.test(m.dataUrl)) continue;
        if (m.kind === 'menu_image') {
          mediaMenuMap.set(m.targetId, m.dataUrl);
        } else if (m.kind === 'shop_logo') {
          mediaShopLogo = m.dataUrl;
        } else if (m.kind === 'qr_image') {
          mediaQrMap.set(m.targetId.toUpperCase(), m.dataUrl);
          mediaQrMap.set(m.targetId, m.dataUrl);
        }
      }
    }

    // Restore shop & voice settings on fresh containers or explicit manual cloud restore
    if (cloudSettings && typeof cloudSettings === 'object' && shouldReplaceFromCloud) {
      if (typeof cloudSettings.shopName === 'string' && cloudSettings.shopName.trim()) {
        db.settings.shopName = cloudSettings.shopName.trim().slice(0, 120);
        changed = true;
      }
      if (typeof cloudSettings.assistantName === 'string' && cloudSettings.assistantName.trim()) {
        db.settings.assistantName = cloudSettings.assistantName.trim().slice(0, 60);
        changed = true;
      }
      if (
        cloudSettings.assistantVoice === 'Kore' ||
        cloudSettings.assistantVoice === 'Zephyr' ||
        cloudSettings.assistantVoice === 'Puck' ||
        cloudSettings.assistantVoice === 'Charon'
      ) {
        db.settings.assistantVoice = cloudSettings.assistantVoice;
        changed = true;
      }
      if (
        typeof cloudSettings.assistantReplyLanguage === 'string' &&
        cloudSettings.assistantReplyLanguage.trim()
      ) {
        db.settings.assistantReplyLanguage = cloudSettings.assistantReplyLanguage as ReplyLanguageCode;
        changed = true;
      }
      if (
        typeof cloudSettings.menuDisplayLanguage === 'string' &&
        cloudSettings.menuDisplayLanguage.trim()
      ) {
        db.settings.menuDisplayLanguage = cloudSettings.menuDisplayLanguage as MenuDisplayLang;
        changed = true;
      }
      if (
        typeof cloudSettings.billDisplayLanguage === 'string' &&
        cloudSettings.billDisplayLanguage.trim()
      ) {
        db.settings.billDisplayLanguage = cloudSettings.billDisplayLanguage as MenuDisplayLang;
        changed = true;
      }
      if (typeof cloudSettings.voiceSpeakReply === 'boolean') {
        db.settings.voiceSpeakReply = cloudSettings.voiceSpeakReply;
        changed = true;
      }
      if (typeof cloudSettings.voiceAssistantEnabled === 'boolean') {
        db.settings.voiceAssistantEnabled = cloudSettings.voiceAssistantEnabled;
        changed = true;
      }
      if (typeof cloudSettings.autoQuotaSaver === 'boolean') {
        db.settings.autoQuotaSaver = cloudSettings.autoQuotaSaver;
        changed = true;
      }
      if (typeof cloudSettings.defaultDiscountValue === 'number' && Number.isFinite(cloudSettings.defaultDiscountValue)) {
        db.settings.defaultDiscountValue = Math.max(0, Math.min(100, cloudSettings.defaultDiscountValue));
        changed = true;
      }
      if (typeof cloudSettings.webhookSecret === 'string' && cloudSettings.webhookSecret.trim()) {
        db.settings.webhookSecret = cloudSettings.webhookSecret.trim().slice(0, 120);
        changed = true;
      }
      if (cloudSettings.menuCustomized === true) {
        restoredAnyMenuOrCat = true;
      }
    }

    // Restore uploaded shop logo from cloud media (always fill if missing locally, or replace on forceCloud/fresh)
    if (mediaShopLogo) {
      const hasCustomLocalLogo =
        typeof db.settings.shopLogoDataUrl === 'string' &&
        db.settings.shopLogoDataUrl.startsWith('data:image/') &&
        !db.settings.shopLogoDataUrl.startsWith('data:image/svg+xml');
      if (shouldReplaceFromCloud || !hasCustomLocalLogo) {
        if (db.settings.shopLogoDataUrl !== mediaShopLogo) {
          db.settings.shopLogoDataUrl = mediaShopLogo;
          changed = true;
        }
      }
    }

    // Restore QR bank profile metadata & uploaded QR images
    if (Array.isArray(cloudQrProfiles) && Array.isArray(db.settings.qrProfiles)) {
      for (const cp of cloudQrProfiles) {
        if (!cp?.bank) continue;
        const match = db.settings.qrProfiles.find((p) => p.bank === cp.bank);
        if (match) {
          if (shouldReplaceFromCloud) {
            if (typeof cp.accountName === 'string' && match.accountName !== cp.accountName) {
              match.accountName = cp.accountName;
              changed = true;
            }
            if (typeof cp.accountNumber === 'string' && match.accountNumber !== cp.accountNumber) {
              match.accountNumber = cp.accountNumber;
              changed = true;
            }
          }
          const cloudQrImg = mediaQrMap.get(cp.bank) || mediaQrMap.get(match.id);
          if (cloudQrImg) {
            const hasLocalQrImg =
              typeof match.qrImageDataUrl === 'string' &&
              match.qrImageDataUrl.startsWith('data:image/') &&
              !match.qrImageDataUrl.startsWith('data:image/svg+xml');
            if ((shouldReplaceFromCloud || !hasLocalQrImg) && match.qrImageDataUrl !== cloudQrImg) {
              match.qrImageDataUrl = cloudQrImg;
              changed = true;
            }
          }
        }
      }
    }
    if (mediaQrMap.size > 0 && Array.isArray(db.settings.qrProfiles)) {
      for (const match of db.settings.qrProfiles) {
        const cloudQrImg = mediaQrMap.get(match.bank) || mediaQrMap.get(match.id);
        if (!cloudQrImg) continue;
        const hasLocalQrImg =
          typeof match.qrImageDataUrl === 'string' &&
          match.qrImageDataUrl.startsWith('data:image/') &&
          !match.qrImageDataUrl.startsWith('data:image/svg+xml');
        if ((shouldReplaceFromCloud || !hasLocalQrImg) && match.qrImageDataUrl !== cloudQrImg) {
          match.qrImageDataUrl = cloudQrImg;
          changed = true;
        }
      }
    }

    // Restore custom table labels while NEVER overwriting open table items
    if (Array.isArray(cloudTables) && cloudTables.length > 0 && shouldReplaceFromCloud) {
      const existingTableById = new Map(db.tables.map((t) => [t.tableId, t]));
      for (const ct of cloudTables) {
        if (!ct?.tableId || typeof ct.label !== 'string' || !ct.label.trim()) continue;
        const existingTbl = existingTableById.get(ct.tableId);
        if (existingTbl) {
          if (existingTbl.label !== ct.label.trim()) {
            existingTbl.label = ct.label.trim();
            changed = true;
          }
        } else {
          const addedTbl: TableBill = {
            tableId: ct.tableId,
            label: ct.label.trim(),
            items: [],
            updatedAt: new Date().toISOString(),
          };
          db.tables.push(addedTbl);
          existingTableById.set(ct.tableId, addedTbl);
          changed = true;
        }
      }
    }

    // Restore custom categories & menu items from Firestore BEFORE overwriting defaults on fresh containers
    if (Array.isArray(cloudCategories) && cloudCategories.length > 0) {
      const cleanCats: CategoryItem[] = cloudCategories
        .filter((c) => c?.id && typeof c.label === 'string' && c.label.trim().length > 0)
        .map((c) => ({ id: c.id, label: c.label!.trim() }));
      if (cleanCats.length > 0) {
        if (shouldReplaceFromCloud) {
          db.categories = cleanCats;
          restoredAnyMenuOrCat = true;
          changed = true;
        } else {
          const existingCatById = new Map(db.categories.map((c) => [c.id, c]));
          for (const cc of cleanCats) {
            const existingCat = existingCatById.get(cc.id);
            if (!existingCat) {
              db.categories.push(cc);
              existingCatById.set(cc.id, cc);
              changed = true;
            }
          }
        }
      }
    }

    if (Array.isArray(cloudMenu) && cloudMenu.length > 0) {
      const localImageById = new Map<string, string>();
      const localImageByName = new Map<string, string>();
      for (const lm of db.menu) {
        if (lm.imageUrl && !lm.imageUrl.startsWith('data:image/svg+xml')) {
          localImageById.set(lm.id, lm.imageUrl);
          localImageByName.set(lm.name.trim().toLowerCase(), lm.imageUrl);
        }
      }
      const mappedCloudMenu: MenuItem[] = cloudMenu
        .filter((m) => m?.id && typeof m.name === 'string' && m.name.trim().length > 0)
        .map((m) => {
          const cleanName = m.name!.trim();
          const cat = (m.category || db.categories[0]?.id || 'custom') as MenuCategory;
          const cloudMediaImg = mediaMenuMap.get(m.id);
          const localExistingImg = localImageById.get(m.id);
          const preservedImg =
            (cloudMediaImg && cloudMediaImg.trim() ? cloudMediaImg.trim() : '') ||
            (localExistingImg &&
            localExistingImg.startsWith('data:image/') &&
            !localExistingImg.startsWith('data:image/svg+xml')
              ? localExistingImg
              : '') ||
            (m.imageUrl && m.imageUrl.trim() && !m.imageUrl.startsWith('data:image/svg+xml')
              ? m.imageUrl.trim()
              : '') ||
            localExistingImg ||
            localImageByName.get(cleanName.toLowerCase()) ||
            pickNaturalStockDishPhoto(cleanName, cat);
          return {
            id: m.id,
            name: cleanName,
            category: cat,
            price: Math.max(0, Math.round(Number(m.price) || 0)),
            aliases:
              Array.isArray(m.aliases) && m.aliases.length > 0
                ? m.aliases.map((a) => String(a).trim()).filter(Boolean)
                : [cleanName],
            imageUrl: preservedImg,
          };
        });

      if (mappedCloudMenu.length > 0) {
        if (shouldReplaceFromCloud) {
          db.menu = mappedCloudMenu;
          restoredAnyMenuOrCat = true;
          changed = true;
        } else {
          const existingMenuById = new Map(db.menu.map((m) => [m.id, m]));
          for (const cm of mappedCloudMenu) {
            const existingItem = existingMenuById.get(cm.id);
            if (!existingItem) {
              db.menu.push(cm);
              existingMenuById.set(cm.id, cm);
              changed = true;
            } else {
              // If local item lacks a custom uploaded photo but Cloud has one, apply it cleanly
              const cloudMediaImg = mediaMenuMap.get(cm.id);
              const localHasCustomPhoto =
                typeof existingItem.imageUrl === 'string' &&
                existingItem.imageUrl.startsWith('data:image/') &&
                !existingItem.imageUrl.startsWith('data:image/svg+xml');
              if (cloudMediaImg && !localHasCustomPhoto && existingItem.imageUrl !== cloudMediaImg) {
                existingItem.imageUrl = cloudMediaImg;
                changed = true;
              }
            }
          }
        }
      }
    } else if (mediaMenuMap.size > 0) {
      // Even when cloudMenu wasn't supplied, patch missing custom images by ID
      for (const item of db.menu) {
        const cloudMediaImg = mediaMenuMap.get(item.id);
        if (!cloudMediaImg) continue;
        const localHasCustomPhoto =
          typeof item.imageUrl === 'string' &&
          item.imageUrl.startsWith('data:image/') &&
          !item.imageUrl.startsWith('data:image/svg+xml');
        if ((forceCloud || !localHasCustomPhoto) && item.imageUrl !== cloudMediaImg) {
          item.imageUrl = cloudMediaImg;
          changed = true;
        }
      }
    }

    // Restore & merge owner-taught and learned voice memory commands
    let voiceMemoryChanged = false;
    if (Array.isArray(cloudVoiceCommands) && cloudVoiceCommands.length > 0) {
      for (const vc of cloudVoiceCommands) {
        if (!vc?.trigger?.trim() || !vc?.replyLao?.trim()) continue;
        const key = normalizePhraseKey(vc.trigger);
        if (!key) continue;
        const incomingSource: 'owner' | 'learned' = vc.source === 'owner' ? 'owner' : 'learned';
        const existing = voiceCommandMemory[key];
        const incomingLastUsed = vc.lastUsedAtIso || vc.createdAtIso || new Date().toISOString();
        const shouldTake =
          !existing ||
          (incomingSource === 'owner' && existing.source !== 'owner') ||
          (incomingSource === existing.source &&
            (forceCloud || incomingLastUsed.localeCompare(existing.lastUsedAt || '') > 0));
        if (shouldTake) {
          voiceCommandMemory[key] = {
            id: vc.id || existing?.id || `cmd-${crypto.randomUUID().slice(0, 8)}`,
            key,
            trigger: vc.trigger.trim().slice(0, 200),
            replyLao: vc.replyLao.trim().slice(0, 600),
            source: incomingSource,
            hits: Math.max(existing?.hits || 0, Math.max(0, Number(vc.hits) || 0)),
            createdAt: vc.createdAtIso || existing?.createdAt || incomingLastUsed,
            lastUsedAt: incomingLastUsed,
          };
          voiceMemoryChanged = true;
        }
      }
      if (voiceMemoryChanged) {
        saveVoiceCommandMemory();
        broadcastEvent('voice:memory-updated', { at: new Date().toISOString(), restored: true });
      }
    }

    if (restoredAnyMenuOrCat && !db.menuCustomized) {
      db.menuCustomized = true;
      changed = true;
    }

    if (licensePermanent === true && !db.license.isPermanent) {
      db.license.isPermanent = true;
      db.license.installed = true;
      db.license.clockTampered = false;
      db.license.simulatedDayOffset = 0;
      db.license.dismissedWarningDays = [];
      changed = true;
    }

    if (changed) {
      if (!saveDb(db)) {
        res.status(500).json({ error: 'ບັນທຶກຂໍ້ມູນກູ້ຄືນຈາກ Cloud ບໍ່ສຳເລັດ' });
        return;
      }
      const state = getPublicState();
      broadcastEvent('state:updated', state);
      res.json({ ok: true, restored: true, voiceMemoryRestored: voiceMemoryChanged, state });
      return;
    }
    res.json({ ok: true, restored: voiceMemoryChanged, voiceMemoryRestored: voiceMemoryChanged, state: getPublicState() });
  });

  const httpServer = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  httpServer.on('upgrade', (request, socket, head) => {
    const pathname = new URL(request.url || '/', 'http://localhost').pathname;
    if (pathname !== '/api/live-voice') {
      socket.destroy();
      return;
    }
    authenticateWsUpgrade(request)
      .then((authResult) => {
        if (!authResult.ok) {
          console.warn('WS /api/live-voice rejected:', authResult.code, authResult.reason, {
            origin: request.headers.origin,
            host: request.headers.host,
            forwardedHost: request.headers['x-forwarded-host'],
          });
          const statusText = authResult.code === 403 ? 'Forbidden' : 'Unauthorized';
          socket.write(
            `HTTP/1.1 ${authResult.code} ${statusText}\r\nContent-Type: text/plain\r\nConnection: close\r\n\r\n${authResult.reason}`
          );
          socket.destroy();
          return;
        }
        wss.handleUpgrade(request, socket, head, (ws) => {
          wss.emit('connection', ws, request);
        });
      })
      .catch(() => {
        socket.write('HTTP/1.1 500 Internal Server Error\r\nConnection: close\r\n\r\nAuth error');
        socket.destroy();
      });
  });

  // Vite dev middleware or production static files
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        ws: false,
        hmr: false,
        watch: process.env.DISABLE_HMR === 'true' ? null : {},
        forwardConsole: false,
      },
      appType: 'spa',
    });
    // Prevent stale dev PWA entry/SW or Vite 8 @vite/client from sending over disabled HMR WebSocket
    app.use((req, res, next) => {
      if (req.path === '/@vite-plugin-pwa/pwa-entry-point-loaded') {
        res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.end(
          "export default function registerDevSW() { if ('serviceWorker' in navigator) { navigator.serviceWorker.getRegistrations().then((rs) => rs.forEach((r) => r.unregister())).catch(() => {}); } }\nif ('serviceWorker' in navigator) { navigator.serviceWorker.getRegistrations().then((rs) => rs.forEach((r) => r.unregister())).catch(() => {}); }\n"
        );
        return;
      }
      if (req.path === '/dev-sw.js' || req.path === '/sw.js') {
        res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.end(
          "self.addEventListener('install', () => self.skipWaiting());\nself.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.map((k) => caches.delete(k)))).then(() => self.registration.unregister())); });\n"
        );
        return;
      }
      if (req.path !== '/@vite/client') return next();
      delete req.headers['if-none-match'];
      delete req.headers['if-modified-since'];
      delete req.headers['accept-encoding'];
      const chunks: Buffer[] = [];
      const origWrite = res.write.bind(res);
      const origEnd = res.end.bind(res);
      res.write = ((chunk: unknown) => {
        if (chunk) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
        }
        return true;
      }) as typeof res.write;
      res.end = ((chunk?: unknown) => {
        if (chunk) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
        }
        const raw = Buffer.concat(chunks).toString('utf-8');
        const patched = raw
          .replace(
            'else throw new SendBeforeConnectError("send was called before connect");',
            'else return;'
          )
          .replace(
            'ws.send(JSON.stringify(data));',
            'if (ws && ws.readyState === ws.OPEN) ws.send(JSON.stringify(data));'
          )
          .replace(
            'transport.connect(createHMRHandler(handleMessage));',
            '/* vite-hmr transport disabled */'
          );
        res.write = origWrite;
        res.end = origEnd;
        res.removeHeader('content-length');
        res.removeHeader('etag');
        res.setHeader('cache-control', 'no-store');
        return origEnd(patched, 'utf-8');
      }) as typeof res.end;
      next();
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.env.POS_DIST_DIR || path.join(process.cwd(), 'dist'));
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const executePosActionsDecl: FunctionDeclaration = {
    name: 'execute_pos_actions',
    description:
      'Executes POS table orders, page navigation (pos, customer, receipts, settings EXCEPT about/system), menu/category/table/shop/QR CRUD, bank selection, transfer matching, receipt view, credit/debt recording & settlement, and checkout.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        actions: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              type: {
                type: Type.STRING,
                enum: [
                  'ADD_ITEM',
                  'REMOVE_ITEM',
                  'SHOW_BILL',
                  'CHECKOUT_TABLE',
                  'CLEAR_TABLE',
                  'TRANSFER_TABLE',
                  'CREATE_MENU_ITEM',
                  'UPDATE_MENU_ITEM',
                  'DELETE_MENU_ITEM',
                  'CREATE_CATEGORY',
                  'UPDATE_CATEGORY',
                  'DELETE_CATEGORY',
                  'CREATE_TABLE',
                  'UPDATE_TABLE',
                  'DELETE_TABLE',
                  'RECORD_DEBT',
                  'SETTLE_DEBT',
                  'NAVIGATE_PAGE',
                  'SELECT_TABLE',
                  'FILTER_MENU_CATEGORY',
                  'OPEN_QR_CHECKOUT',
                  'OPEN_DISPLAY_SCREEN',
                  'OPEN_MODAL',
                  'SELECT_BANK',
                  'CLEAR_LATEST_PAYMENT',
                  'MATCH_TRANSFER',
                  'SIMULATE_TRANSFER',
                  'VIEW_RECEIPT',
                  'UPDATE_SETTINGS',
                  'APPLY_DISCOUNT',
                  'OPEN_SPLIT_PAYMENT',
                  'SPLIT_PAYMENT',
                  'SPONSOR_TABLE',
                  'ADD_ITEM_FOR_TABLE',
                  'UPDATE_QR_PROFILE',
                  'SET_MENU_DISPLAY_LANGUAGE',
                  'SET_BILL_DISPLAY_LANGUAGE',
                  'VOICE_PANEL_MODE',
                  'DRAFT_REPORT',
                  'UPDATE_REPORT_DRAFT',
                  'EXPORT_REPORT_DOCUMENT',
                  'SCROLL_SCREEN',
                  'CREATE_TAKEAWAY_QUEUE',
                ],
              },
              panelMode: { type: Type.STRING, enum: ['open', 'fullscreen', 'minimize', 'close'] },
              scrollDirection: { type: Type.STRING, enum: ['up', 'down', 'top', 'bottom'] },
              scrollTarget: { type: Type.STRING, enum: ['auto', 'page', 'report', 'chat', 'bill', 'modal'] },
              scrollAmount: { type: Type.STRING, enum: ['small', 'normal', 'large'] },
              reportType: { type: Type.STRING, enum: ['sales', 'debts', 'overdue_notice', 'custom'] },
              reportPeriod: { type: Type.STRING, enum: ['today', 'month', 'year', 'all'] },
              overdueDays: { type: Type.NUMBER },
              reportTitle: { type: Type.STRING },
              documentFormat: { type: Type.STRING, enum: ['word', 'pdf'] },
              tableId: {
                type: Type.STRING,
                description: 'T1, T2, ... for tables, or TAKEAWAY for walk-in/takeaway orders',
              },
              toTableId: { type: Type.STRING },
              tableLabel: { type: Type.STRING },
              menuItemId: { type: Type.STRING },
              itemName: { type: Type.STRING },
              newItemName: { type: Type.STRING },
              category: { type: Type.STRING },
              categoryName: { type: Type.STRING },
              newCategoryName: { type: Type.STRING },
              regenerateImage: { type: Type.BOOLEAN },
              imageStyleHint: { type: Type.STRING },
              quantity: { type: Type.NUMBER },
              unitPrice: { type: Type.NUMBER },
              amount: { type: Type.NUMBER },
              discountType: { type: Type.STRING, enum: ['AMOUNT', 'PERCENT'] },
              discountValue: { type: Type.NUMBER },
              cashAmount: { type: Type.NUMBER },
              transferAmount: { type: Type.NUMBER },
              debtAmount: { type: Type.NUMBER },
              customerName: { type: Type.STRING },
              customerPhone: { type: Type.STRING },
              dueDate: { type: Type.STRING, description: 'Optional debt due date YYYY-MM-DD' },
              note: { type: Type.STRING },
              paymentMethod: { type: Type.STRING, enum: ['CASH', 'TRANSFER', 'SPLIT'] },
              bank: { type: Type.STRING, enum: ['BCEL', 'LDB', 'JDB', 'OTHER'] },
              transferId: { type: Type.STRING },
              receiptNumber: { type: Type.STRING },
              page: { type: Type.STRING, enum: ['pos', 'customer', 'receipts', 'settings', 'home'] },
              settingsSubTab: {
                type: Type.STRING,
                enum: ['shop', 'qr', 'menu', 'tables'],
                description: 'Settings tab to open (about/system is strictly forbidden)',
              },
              receiptsSubTab: { type: Type.STRING, enum: ['sales', 'debts'] },
              screenMode: { type: Type.STRING, enum: ['customer', 'transfers', 'menu'] },
              modal: {
                type: Type.STRING,
                enum: [
                  'custom_dish',
                  'credit',
                  'screens_menu',
                  'split_payment',
                  'cash_checkout',
                  'table_merge',
                  'table_combined',
                  'table_items',
                  'table_sponsor',
                  'none',
                ],
              },
              shopName: { type: Type.STRING },
              assistantName: { type: Type.STRING },
              assistantVoice: { type: Type.STRING, enum: ['Kore', 'Zephyr', 'Puck', 'Charon'] },
              assistantReplyLanguage: {
                type: Type.STRING,
                enum: ['lo-LA', 'th-TH', 'en-US', 'zh-CN', 'vi-VN', 'ko-KR', 'ja-JP', 'fr-FR'],
              },
              menuDisplayLanguage: {
                type: Type.STRING,
                enum: ['lo', 'th', 'en', 'zh', 'ja', 'fr'],
              },
              billDisplayLanguage: {
                type: Type.STRING,
                enum: ['lo', 'th', 'en', 'zh', 'ja', 'fr'],
              },
              voiceSpeakReply: { type: Type.BOOLEAN },
              accountName: { type: Type.STRING },
              accountNumber: { type: Type.STRING },
            },
            required: ['type'],
          },
        },
      },
      required: ['actions'],
    },
  };

  const getLiveShopStateDecl: FunctionDeclaration = {
    name: 'get_live_shop_state',
    description:
      'Returns latest data across ALL pages: open tables, unpaid credit/debt tabs (with debtDate), ALL paid debts (with both debtDate and paidDate), debtPaymentsToday, recentReceipts (including DEBT_PAYMENT receipts), recentTransfers, and detailed daily/monthly/yearly/all-time sales reports (cash, transfer, debt issued, debt collected, top items sold). Always call this when asked about sales, debts, who paid back today, past bills, or transfers.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        period: {
          type: Type.STRING,
          enum: ['today', 'month', 'year', 'all'],
          description: 'Optional report period filter (today, month, year, or all).',
        },
      },
    },
  };

  const querySalesAnalyticsDecl: FunctionDeclaration = {
    name: 'query_sales_analytics',
    description:
      'Runs flexible sales analytics & comparisons: rolling 1/2/3 weeks, weekly breakdown within a month (identifying best/lowest week & zero-sales days), custom date range, multi-month range (e.g. months 1-6, 1-3, 6-12, 7-12), month-vs-month comparison, or year-vs-year comparison. Use this for any analytical or comparison question.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        mode: {
          type: Type.STRING,
          enum: [
            'range',
            'weekly_in_month',
            'rolling_weeks',
            'monthly_range',
            'compare_months',
            'compare_years',
            'compare_ranges',
          ],
          description: 'Analysis mode.',
        },
        startDate: { type: Type.STRING, description: 'Start date YYYY-MM-DD (for range/rolling_weeks).' },
        endDate: { type: Type.STRING, description: 'End date YYYY-MM-DD (for range/rolling_weeks).' },
        year: { type: Type.NUMBER, description: 'Year number, e.g. 2026.' },
        month: { type: Type.NUMBER, description: 'Month 1-12 (for weekly_in_month).' },
        weeks: { type: Type.NUMBER, description: 'Rolling weeks count: 1, 2, 3, or 4.' },
        startMonth: { type: Type.NUMBER, description: 'Start month 1-12 (for monthly_range, e.g. 1 or 7).' },
        endMonth: { type: Type.NUMBER, description: 'End month 1-12 (for monthly_range, e.g. 6 or 12).' },
        compareYears: {
          type: Type.ARRAY,
          items: { type: Type.NUMBER },
          description: 'Years to compare, e.g. [2024, 2025, 2026].',
        },
        compareMonths: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              year: { type: Type.NUMBER },
              month: { type: Type.NUMBER },
            },
            required: ['year', 'month'],
          },
          description: 'Months to compare side-by-side, e.g. [{year:2026,month:1},{year:2026,month:2}].',
        },
        rangeA: {
          type: Type.OBJECT,
          properties: {
            label: { type: Type.STRING },
            startDate: { type: Type.STRING },
            endDate: { type: Type.STRING },
          },
          required: ['startDate', 'endDate'],
        },
        rangeB: {
          type: Type.OBJECT,
          properties: {
            label: { type: Type.STRING },
            startDate: { type: Type.STRING },
            endDate: { type: Type.STRING },
          },
          required: ['startDate', 'endDate'],
        },
      },
    },
  };

  const enterStandbyDecl: FunctionDeclaration = {
    name: 'enter_standby_mode',
    description: 'Puts the voice assistant into standby/sleep mode when the user says ພັກກ່ອນ, ພັກຜ່ອນ, or ນອນກ່ອນ.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  };

  wss.on('connection', async (clientWs, req) => {
    const reqUrl = new URL(req.url || '/api/live-voice', 'http://localhost');
    let currentDefaultTable = normalizeTableId(reqUrl.searchParams.get('tableId') || 'T1', 'T1');
    let currentReportDraft: ReportDraft | null = null;
    const lic = computeLicenseState();
    if (lic.isExpired || (lic.requireInstallGate && !lic.installed)) {
      clientWs.send(
        JSON.stringify({ type: 'error', code: 'LOCKED', message: 'ແອັບຖືກລັອກ ກະລຸນາຕໍ່ອາຍຸກ່ອນ' })
      );
      clientWs.close(4403, 'Locked');
      return;
    }
    if (!process.env.GEMINI_API_KEY || !process.env.GEMINI_API_KEY.trim()) {
      clientWs.send(
        JSON.stringify({
          type: 'error',
          code: 'MISSING_KEY',
          message:
            'Backend ຍັງບໍ່ໄດ້ຕັ້ງ GEMINI_API_KEY — ກະລຸນາຕັ້ງຄ່າເທິງ Central Backend (ສະຫຼັບໄປໂໝດສຳຮອງ)',
        })
      );
      clientWs.close(4503, 'Missing API key');
      return;
    }

    let closed = false;
    let isAlive = true;
    let session: Awaited<ReturnType<typeof liveAi.live.connect>> | null = null;

    const cleanup = () => {
      if (closed) return;
      closed = true;
      clearInterval(heartbeatTimer);
      try {
        session?.close();
      } catch {
        // ignore close errors
      }
      session = null;
    };

    clientWs.on('pong', () => {
      isAlive = true;
    });

    const heartbeatTimer = setInterval(() => {
      if (closed || clientWs.readyState !== WebSocket.OPEN) {
        clearInterval(heartbeatTimer);
        return;
      }
      if (!isAlive) {
        try {
          clientWs.terminate();
        } catch {
          // ignore
        }
        cleanup();
        return;
      }
      isAlive = false;
      try {
        clientWs.ping();
      } catch {
        cleanup();
      }
    }, 25000);

    const sendToClient = (obj: unknown) => {
      if (!closed && clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify(obj));
      }
    };

    try {
      const assistantName = db.settings.assistantName || 'ເຄົາເຕີ້';
      const systemInstruction = buildAssistantSystemPrompt(
        assistantName,
        currentDefaultTable,
        false,
        true
      );

      session = await liveAi.live.connect({
        model: 'gemini-4-live',
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: db.settings.assistantVoice || 'Zephyr' },
            },
          },
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          tools: [
            {
              functionDeclarations: [
                executePosActionsDecl,
                getLiveShopStateDecl,
                querySalesAnalyticsDecl,
                enterStandbyDecl,
              ],
            },
          ],
          systemInstruction,
        },
        callbacks: {
          onmessage: async (message: LiveServerMessage) => {
            if (closed) return;
            const content = message.serverContent;
            if (content?.interrupted) {
              sendToClient({ type: 'interrupted' });
            }
            if (content?.inputTranscription?.text) {
              sendToClient({ type: 'inputTranscript', text: content.inputTranscription.text });
            }
            if (content?.outputTranscription?.text) {
              sendToClient({ type: 'outputTranscript', text: content.outputTranscription.text });
            }
            for (const part of content?.modelTurn?.parts ?? []) {
              if (part.inlineData?.data) {
                sendToClient({ type: 'audio', data: part.inlineData.data });
              }
            }
            if (content?.turnComplete) {
              sendToClient({ type: 'turnComplete' });
            }

            if (message.toolCall?.functionCalls && session) {
              const responses = [];
              const posActionCalls = message.toolCall.functionCalls.filter(
                (c) => c.name === 'execute_pos_actions'
              );
              if (posActionCalls.length > 0) {
                const mergedActions: VoiceCommandAction[] = [];
                for (const call of posActionCalls) {
                  const args = (call.args || {}) as { actions?: VoiceCommandAction[] };
                  if (Array.isArray(args.actions)) {
                    mergedActions.push(...args.actions);
                  }
                }
                const exec = await executePosActions(
                  mergedActions,
                  currentDefaultTable,
                  currentReportDraft
                );
                const draftDirective = exec.uiDirectives.find((d) => d.reportDraft);
                if (draftDirective?.reportDraft) {
                  currentReportDraft = draftDirective.reportDraft;
                }
                if (exec.focusTableId) {
                  currentDefaultTable = exec.focusTableId;
                }
                sendToClient({
                  type: 'pos_update',
                  state: exec.state,
                  executedSummary: exec.executedSummary,
                  focusTableId: exec.focusTableId,
                  uiDirectives: exec.uiDirectives,
                });
                for (const call of posActionCalls) {
                  responses.push({
                    id: call.id,
                    name: call.name,
                    response: {
                      ok: true,
                      executedSummary: exec.executedSummary,
                      details: exec.actionDetails,
                    },
                  });
                }
              }

              for (const call of message.toolCall.functionCalls) {
                if (call.name === 'execute_pos_actions') continue;
                if (call.name === 'get_live_shop_state') {
                  const args = (call.args || {}) as { period?: 'today' | 'month' | 'year' | 'all' };
                  const openTables = db.tables
                    .filter((t) => t.items.length > 0)
                    .map((t) => {
                      const totalLak = computeBillSummary(t).netDue;
                      return {
                        tableId: t.tableId,
                        label: t.label,
                        totalLak,
                        totalLao: `${numberToLaoWords(totalLak)}ກີບ`,
                        items: t.items.map(
                          (i) =>
                            `${i.name} x${i.quantity} (${numberToLaoWords(i.unitPrice)}ກີບ/ໜ່ວຍ)`
                        ),
                      };
                    });
                  const ledger = buildFullLedgerContext();
                  const salesReport = computeSalesReportSummary(args.period);
                  responses.push({
                    id: call.id,
                    name: call.name,
                    response: {
                      todayDate: ledger.todayDate,
                      openTables,
                      unpaidDebts: ledger.unpaidDebts,
                      debtPaymentsToday: ledger.debtPaymentsToday,
                      paidDebts: ledger.paidDebts,
                      recentReceipts: ledger.recentReceipts,
                      recentTransfers: ledger.recentTransfers,
                      salesReport,
                    },
                  });
                } else if (call.name === 'query_sales_analytics') {
                  const args = (call.args || {}) as AnalyticsQueryParams;
                  responses.push({
                    id: call.id,
                    name: call.name,
                    response: runAnalyticsQuery(args),
                  });
                } else if (call.name === 'enter_standby_mode') {
                  sendToClient({ type: 'standby_requested' });
                  responses.push({
                    id: call.id,
                    name: call.name,
                    response: { ok: true, status: 'entering_standby' },
                  });
                }
              }
              if (responses.length > 0) {
                session.sendToolResponse({ functionResponses: responses });
              }
            }
          },
          onerror: (err) => {
            console.warn('Gemini Live session error:', err);
            const rawMsg = err instanceof Error ? err.message : String(err || '');
            sendToClient({
              type: 'error',
              code: 'LIVE_STREAM_ERROR',
              message: `ການເຊື່ອມຕໍ່ສຽງສົດຂັດຂ້ອງ (${rawMsg.slice(0, 80) || 'network error'})`,
            });
          },
          onclose: () => {
            sendToClient({ type: 'live_closed' });
            cleanup();
          },
        },
      });

      if (closed) {
        try {
          session.close();
        } catch {
          // ignore
        }
        return;
      }

      sendToClient({ type: 'ready', model: 'gemini-4-live' });
    } catch (err) {
      const rawErr = err instanceof Error ? err.message : String(err || '');
      let code = 'LIVE_CONNECT_FAILED';
      let laoMsg = 'ບໍ່ສາມາດເປີດສົນທະນາສົດ Gemini Live ໄດ້ (ສະຫຼັບໄປໂໝດສຳຮອງ)';
      if (/API_KEY|api key|401|403|PERMISSION_DENIED/i.test(rawErr)) {
        code = 'API_KEY_INVALID';
        laoMsg = 'GEMINI_API_KEY ເທິງ Backend ບໍ່ຖືກຕ້ອງ ຫຼື ບໍ່ມີສິດໃຊ້ Gemini Live API';
      } else if (/404|NOT_FOUND|model/i.test(rawErr)) {
        code = 'MODEL_NOT_FOUND';
        laoMsg = 'Model gemini-4-live ບໍ່ພ້ອມໃຊ້ງານໃນ Key ຫຼື API version ນີ້';
      } else if (/429|RESOURCE_EXHAUSTED|quota/i.test(rawErr)) {
        code = 'RATE_LIMITED';
        laoMsg = 'ໂຄຕ້າ Gemini Live ເຕັມຊົ່ວຄາວ (429) — ສະຫຼັບໄປໂໝດສຳຮອງ';
      }
      console.error('Failed to connect Gemini Live API:', rawErr);
      sendToClient({ type: 'error', code, message: laoMsg });
      cleanup();
      try {
        clientWs.close(4500, code);
      } catch {
        // ignore
      }
      return;
    }

    clientWs.on('message', (raw) => {
      if (closed || !session) return;
      try {
        const msg = JSON.parse(raw.toString()) as {
          type?: 'audio' | 'text' | 'active_table' | 'modal_state' | 'report_draft';
          audio?: string;
          text?: string;
          tableId?: string;
          modal?: string | null;
          draft?: ReportDraft | null;
        };
        if (msg.type === 'active_table' && msg.tableId) {
          currentDefaultTable = normalizeTableId(msg.tableId, 'T1');
          return;
        }
        if (msg.type === 'report_draft') {
          currentReportDraft = msg.draft || null;
          return;
        }
        if (msg.type === 'modal_state') {
          if (msg.tableId) {
            currentDefaultTable = normalizeTableId(msg.tableId, currentDefaultTable);
          }
          if (msg.modal === 'qr_checkout') {
            const tbl = db.tables.find((t) => t.tableId === currentDefaultTable);
            const totalLak = tbl ? computeBillSummary(tbl).netDue : 0;
            session.sendRealtimeInput({
              text: `[SYSTEM CONTEXT] The "ຍອດຕ້ອງໂອນ" (Bank Transfer QR) popup is now OPEN for ${tbl?.label || currentDefaultTable} (${totalLak.toLocaleString()} LAK). If the user says they are still transferring or haven't seen it yet ("ກຳລັງໂອນ" / "ຍັງບໍ່ທັນເຫັນ"), do NOT call CHECKOUT_TABLE and reply: "${TRANSFER_WAITING_REPLY_LAO}". If the user confirms the transfer arrived (e.g. "ເຂົ້າໂອນແລ້ວ ບັນທຶກເຂົ້າບິນເລີຍ", "BCEL", "LDB", "JDB"), call execute_pos_actions with CHECKOUT_TABLE(tableId:"${currentDefaultTable}", paymentMethod:"TRANSFER", bank:"<named bank or ${db.customerDisplay.selectedBank}>") so the system saves the bill and closes the popup.`,
            });
          }
          return;
        }
        if (msg.type === 'text' && msg.text) {
          try {
            session.sendRealtimeInput({ text: msg.text });
          } catch {
            sendToClient({
              type: 'error',
              code: 'LIVE_DISCONNECTED',
              message: 'ສາຍ Gemini Live ຫຼຸດ — ກຳລັງເຊື່ອມຕໍ່ໃໝ່...',
            });
          }
          return;
        }
        if (msg.audio) {
          try {
            session.sendRealtimeInput({
              audio: { data: msg.audio, mimeType: 'audio/pcm;rate=16000' },
            });
          } catch {
            sendToClient({
              type: 'error',
              code: 'LIVE_DISCONNECTED',
              message: 'ສາຍສົ່ງສຽງ Gemini Live ຫຼຸດ — ກຳລັງເຊື່ອມຕໍ່ໃໝ່...',
            });
          }
        }
      } catch {
        // ignore malformed client frame
      }
    });

    clientWs.on('close', () => {
      cleanup();
    });
    clientWs.on('error', () => {
      cleanup();
    });
  });

  httpServer.listen(PORT, HOST, () => {
    console.log(`Counter POS Server running on http://${HOST}:${PORT}`);
  });
}

startServer();
