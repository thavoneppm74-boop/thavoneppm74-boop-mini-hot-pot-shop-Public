export type MenuCategory = string;

export interface CategoryItem {
  id: string;
  label: string;
}

export type BankCode = 'BCEL' | 'LDB' | 'JDB' | 'OTHER';

export type MenuDisplayLang = 'lo' | 'th' | 'en' | 'zh' | 'ja' | 'fr';

export interface MenuItem {
  id: string;
  name: string;
  aliases: string[];
  category: MenuCategory;
  price: number;
  imageUrl?: string;
  translations?: Partial<Record<MenuDisplayLang, string>>;
}

export interface OrderItem {
  id: string;
  menuItemId: string;
  name: string;
  unitPrice: number;
  quantity: number;
  note?: string;
  translations?: Partial<Record<MenuDisplayLang, string>>;
}

export interface TableBill {
  tableId: string;
  label: string;
  items: OrderItem[];
  discountType?: 'AMOUNT' | 'PERCENT';
  discountValue?: number;
  discountAmount?: number;
  extraDiscountAmount?: number;
  prepaidAmount?: number;
  prepaidNotes?: string[];
  updatedAt: string;
}

export interface CreditDebtRecord {
  id: string;
  debtNumber: string;
  tableId: string;
  tableLabel: string;
  customerName: string;
  customerPhone?: string;
  dueDate?: string;
  note?: string;
  items: OrderItem[];
  totalAmount: number;
  createdAt: string;
  status: 'unpaid' | 'paid';
  paidAt?: string;
  paymentMethod?: 'CASH' | 'TRANSFER';
  bank?: BankCode;
  referenceId?: string;
  receiptNumber?: string;
}

export interface QrProfile {
  id: string;
  bank: BankCode;
  accountName: string;
  accountNumber: string;
  qrImageDataUrl: string;
  enabled: boolean;
}

export interface IncomingTransfer {
  id: string;
  bank: BankCode;
  amount: number;
  senderName?: string;
  referenceId: string;
  rawMessage?: string;
  slipImageDataUrl?: string;
  receivedAt: string;
  matchedTableId?: string;
  status: 'new' | 'matched';
  source: 'webhook' | 'slip_ai' | 'manual' | 'simulator';
}

export type ReplyLanguageCode =
  | 'lo-LA'
  | 'th-TH'
  | 'en-US'
  | 'zh-CN'
  | 'vi-VN'
  | 'ko-KR'
  | 'ja-JP'
  | 'fr-FR';

export interface SalesReceipt {
  id: string;
  receiptNumber: string;
  tableId: string;
  tableLabel: string;
  customerName?: string;
  note?: string;
  items: OrderItem[];
  subtotalAmount?: number;
  discountAmount?: number;
  prepaidAmount?: number;
  prepaidNotes?: string[];
  totalAmount: number;
  paymentMethod: 'CASH' | 'TRANSFER' | 'SPLIT';
  cashAmount?: number;
  transferAmount?: number;
  debtAmount?: number;
  linkedDebtId?: string;
  receiptKind?: 'TABLE_BILL' | 'DEBT_PAYMENT' | 'SPONSOR_PAYMENT' | 'MANUAL';
  bank?: BankCode;
  referenceId?: string;
  slipImageDataUrl?: string;
  paidAt: string;
}

export interface CustomerDisplayState {
  activeTableId: string | null;
  activeTableLabel: string;
  items: OrderItem[];
  subtotalAmount?: number;
  discountAmount?: number;
  prepaidAmount?: number;
  prepaidNotes?: string[];
  totalAmount: number;
  selectedBank: BankCode;
  latestPayment: IncomingTransfer | null;
  updatedAt: string;
}

export interface ShopSettings {
  shopName: string;
  shopLogoDataUrl?: string;
  assistantName: string;
  assistantVoice: 'Kore' | 'Zephyr' | 'Puck' | 'Charon';
  assistantReplyLanguage?: ReplyLanguageCode;
  menuDisplayLanguage?: MenuDisplayLang;
  billDisplayLanguage?: MenuDisplayLang;
  defaultDiscountType?: 'AMOUNT' | 'PERCENT';
  defaultDiscountValue?: number;
  requireWakeWord: boolean;
  voiceSpeakReply: boolean;
  voiceAssistantEnabled?: boolean;
  autoQuotaSaver?: boolean;
  webhookSecret: string;
  qrProfiles: QrProfile[];
}

export interface TrialLicensePublicState {
  installed: boolean;
  requireInstallGate: boolean;
  isPermanent: boolean;
  deviceId: string;
  totalDays: number;
  startDateIso: string;
  elapsedDays: number;
  remainingDays: number;
  isExpired: boolean;
  clockTampered: boolean;
  simulatedDayOffset: number;
  warningMode: 'interval' | 'specific';
  intervalDays: number;
  maxWarnings: number;
  specificWarningDays: number[];
  activeWarningDay: number | null;
  activeWarningMessage: string | null;
}

export interface PosStatePayload {
  categories: CategoryItem[];
  menu: MenuItem[];
  tables: TableBill[];
  debts: CreditDebtRecord[];
  transfers: IncomingTransfer[];
  receipts: SalesReceipt[];
  settings: ShopSettings;
  customerDisplay: CustomerDisplayState;
  license: TrialLicensePublicState;
}

export interface UiCommandDirective {
  page?: 'pos' | 'customer' | 'receipts' | 'settings' | 'home';
  settingsSubTab?: 'shop' | 'qr' | 'menu' | 'tables';
  receiptsSubTab?: 'sales' | 'debts';
  selectedTableId?: string;
  menuCategory?: string;
  openQrCheckout?: boolean;
  openDisplayScreen?: 'customer' | 'transfers' | 'menu';
  openModal?:
    | 'custom_dish'
    | 'credit'
    | 'screens_menu'
    | 'split_payment'
    | 'cash_checkout'
    | 'table_merge'
    | 'table_combined'
    | 'table_items'
    | 'table_sponsor'
    | 'none';
  splitPaymentPrefill?: {
    tableId?: string;
    cashAmount?: number;
    transferAmount?: number;
    debtAmount?: number;
    bank?: BankCode;
    customerName?: string;
    customerPhone?: string;
    note?: string;
  };
  viewReceiptId?: string;
  blockedSystemAccess?: boolean;
  voicePanelMode?: 'open' | 'fullscreen' | 'minimize' | 'close';
  voiceLiveMode?: 'live' | 'saver';
  reportDraft?: ReportDraft | null;
  savedDocument?: SavedReportDocument | null;
  openArchiveTab?: boolean;
  scrollAction?: VoiceScrollAction;
}

export type VoiceScrollDirection = 'up' | 'down' | 'top' | 'bottom';
export type VoiceScrollTarget = 'auto' | 'page' | 'report' | 'chat' | 'bill' | 'modal';
export type VoiceScrollAmount = 'small' | 'normal' | 'large';

export interface VoiceScrollAction {
  direction: VoiceScrollDirection;
  target?: VoiceScrollTarget;
  amount?: VoiceScrollAmount;
}

export type ReportDocumentType = 'sales' | 'debts' | 'overdue_notice' | 'custom';
export type ReportPeriodType = 'today' | 'month' | 'year' | 'all';

export interface ReportTableRow {
  col1: string;
  col2: string;
  col3: string;
  col4: string;
}

export interface ReportSummaryMetric {
  label: string;
  value: string;
}

export interface ReportDraft {
  id: string;
  reportType: ReportDocumentType;
  period: ReportPeriodType;
  title: string;
  subtitle: string;
  overdueDays?: number;
  customerFilter?: string;
  note: string;
  summaryMetrics: ReportSummaryMetric[];
  headers: [string, string, string, string];
  rows: ReportTableRow[];
  generatedAt: string;
  sourceText?: string;
}

export interface SavedReportDocument {
  id: string;
  title: string;
  reportType: ReportDocumentType;
  format: 'word' | 'pdf';
  fileName: string;
  fileSizeBytes: number;
  period: ReportPeriodType;
  createdAt: string;
  note?: string;
}

export interface VoiceCommandAction {
  type:
    | 'ADD_ITEM'
    | 'REMOVE_ITEM'
    | 'SHOW_BILL'
    | 'CHECKOUT_TABLE'
    | 'CLEAR_TABLE'
    | 'TRANSFER_TABLE'
    | 'CREATE_MENU_ITEM'
    | 'UPDATE_MENU_ITEM'
    | 'DELETE_MENU_ITEM'
    | 'CREATE_CATEGORY'
    | 'UPDATE_CATEGORY'
    | 'DELETE_CATEGORY'
    | 'CREATE_TABLE'
    | 'UPDATE_TABLE'
    | 'DELETE_TABLE'
    | 'RECORD_DEBT'
    | 'SETTLE_DEBT'
    | 'NAVIGATE_PAGE'
    | 'SELECT_TABLE'
    | 'FILTER_MENU_CATEGORY'
    | 'OPEN_QR_CHECKOUT'
    | 'OPEN_DISPLAY_SCREEN'
    | 'OPEN_MODAL'
    | 'SELECT_BANK'
    | 'CLEAR_LATEST_PAYMENT'
    | 'MATCH_TRANSFER'
    | 'SIMULATE_TRANSFER'
    | 'VIEW_RECEIPT'
    | 'UPDATE_SETTINGS'
    | 'APPLY_DISCOUNT'
    | 'OPEN_SPLIT_PAYMENT'
    | 'SPLIT_PAYMENT'
    | 'SPONSOR_TABLE'
    | 'MOVE_ITEM_TO_TABLE'
    | 'ADD_ITEM_FOR_TABLE'
    | 'UPDATE_QR_PROFILE'
    | 'SET_MENU_DISPLAY_LANGUAGE'
    | 'SET_BILL_DISPLAY_LANGUAGE'
    | 'VOICE_PANEL_MODE'
    | 'DRAFT_REPORT'
    | 'UPDATE_REPORT_DRAFT'
    | 'EXPORT_REPORT_DOCUMENT'
    | 'SCROLL_SCREEN'
    | 'CREATE_TAKEAWAY_QUEUE';
  panelMode?: 'open' | 'fullscreen' | 'minimize' | 'close';
  scrollDirection?: VoiceScrollDirection;
  scrollTarget?: VoiceScrollTarget;
  scrollAmount?: VoiceScrollAmount;
  reportType?: ReportDocumentType;
  reportPeriod?: ReportPeriodType;
  overdueDays?: number;
  reportTitle?: string;
  documentFormat?: 'word' | 'pdf';
  tableId?: string;
  toTableId?: string;
  tableLabel?: string;
  menuItemId?: string;
  itemName?: string;
  newItemName?: string;
  category?: string;
  categoryName?: string;
  newCategoryName?: string;
  aliases?: string[];
  regenerateImage?: boolean;
  imageStyleHint?: string;
  quantity?: number;
  unitPrice?: number;
  amount?: number;
  discountType?: 'AMOUNT' | 'PERCENT';
  discountValue?: number;
  cashAmount?: number;
  transferAmount?: number;
  debtAmount?: number;
  customerName?: string;
  customerPhone?: string;
  dueDate?: string;
  note?: string;
  paymentMethod?: 'CASH' | 'TRANSFER' | 'SPLIT';
  bank?: BankCode;
  transferId?: string;
  receiptNumber?: string;
  page?: 'pos' | 'customer' | 'receipts' | 'settings' | 'home';
  settingsSubTab?: 'shop' | 'qr' | 'menu' | 'tables' | 'about';
  receiptsSubTab?: 'sales' | 'debts';
  screenMode?: 'customer' | 'transfers' | 'menu';
  modal?:
    | 'custom_dish'
    | 'credit'
    | 'screens_menu'
    | 'split_payment'
    | 'cash_checkout'
    | 'table_merge'
    | 'table_combined'
    | 'table_items'
    | 'table_sponsor'
    | 'none';
  shopName?: string;
  assistantName?: string;
  assistantVoice?: 'Kore' | 'Zephyr' | 'Puck' | 'Charon';
  assistantReplyLanguage?: ReplyLanguageCode;
  menuDisplayLanguage?: MenuDisplayLang;
  billDisplayLanguage?: MenuDisplayLang;
  voiceSpeakReply?: boolean;
  accountName?: string;
  accountNumber?: string;
}

export interface VoiceChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  summary?: string[];
  needsClarification?: boolean;
  source?: 'local' | 'memory' | 'gemini' | 'fallback';
  timestamp: string;
}

export interface VoiceCommandResponse {
  wakeWordDetected: boolean;
  needsClarification?: boolean;
  standbyRequested?: boolean;
  transcript: string;
  replyLao: string;
  actions: VoiceCommandAction[];
  executedSummary: string[];
  uiDirectives?: UiCommandDirective[];
  audioBase64?: string;
  audioMimeType?: string;
  source?: 'local' | 'memory' | 'gemini';
  quotaUsed?: boolean;
  state: PosStatePayload;
}
