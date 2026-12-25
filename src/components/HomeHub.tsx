import React from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Banknote,
  BookOpen,
  ClipboardList,
  Copy,
  DatabaseBackup,
  ExternalLink,
  Home,
  LayoutGrid,
  Lock,
  LogIn,
  LogOut,
  Monitor,
  QrCode,
  Receipt,
  Settings,
  ShieldCheck,
  ShoppingBag,
  Smartphone,
  Table2,
  UserCheck,
  UtensilsCrossed,
  WifiOff,
} from 'lucide-react';
import type { PosStatePayload } from '../types/pos';
import { formatLak } from '../utils/audio';
import { summarizeReceipts } from '../utils/billing';

export type HomeHubTarget =
  | {
      type: 'workspace';
      tab: 'pos' | 'customer' | 'receipts' | 'settings';
      settingsSubTab?: 'shop' | 'qr' | 'menu' | 'tables' | 'about';
      receiptsSubTab?: 'sales' | 'debts';
      tableId?: string;
    };

export interface HomeHubHeaderProps {
  state: PosStatePayload;
  isLocked: boolean;
  voiceSlotRef?: React.RefCallback<HTMLDivElement>;
  userEmail?: string | null;
  userPhotoUrl?: string | null;
  cloudSyncing?: boolean;
  offlineMode?: boolean;
  onSignOut?: () => void;
  onRequestSignIn?: () => void;
  onOpenOwnerShare?: () => void;
}

const GmailMark: React.FC = () => (
  <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" aria-hidden="true">
    <path
      fill="#4285F4"
      d="M2.5 6.8v10.7c0 .8.7 1.5 1.5 1.5h2V10.5L12 15l6-4.5V19h2c.8 0 1.5-.7 1.5-1.5V6.8c0-1.5-1.7-2.4-2.9-1.5L12 10.2 5.4 5.3C4.2 4.4 2.5 5.3 2.5 6.8z"
    />
    <path fill="#34A853" d="M18 10.5V19h2c.8 0 1.5-.7 1.5-1.5V6.8L18 9.4v1.1z" />
    <path fill="#FBBC05" d="M18 10.5l3.5-2.6V6.8c0-1.5-1.7-2.4-2.9-1.5L18 5.7v4.8z" />
    <path fill="#EA4335" d="M6 10.5V5.7l6 4.5 6-4.5v4.8L12 15l-6-4.5z" />
    <path fill="#C5221F" d="M2.5 6.8v1.1L6 10.5V5.7l-.6-.4C4.2 4.4 2.5 5.3 2.5 6.8z" />
  </svg>
);

export const HomeHubHeader: React.FC<HomeHubHeaderProps> = ({
  state,
  isLocked,
  voiceSlotRef,
  userEmail,
  userPhotoUrl,
  cloudSyncing,
  offlineMode,
  onSignOut,
  onRequestSignIn,
  onOpenOwnerShare,
}) => {
  const [avatarFailed, setAvatarFailed] = React.useState(false);

  React.useEffect(() => {
    setAvatarFailed(false);
  }, [userPhotoUrl]);

  const logoSrc =
    state.settings.shopLogoDataUrl || '/src/assets/images/shop_logo_emblem_1797500080699.jpg';

  return (
    <header className="border-b border-white/15 bg-[#9b442b] text-white backdrop-blur">
      <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-4 bg-[#9b442b] px-4 py-3 sm:px-8">
        <div className="flex items-center gap-3 min-w-0">
          <img
            src={logoSrc}
            alt={state.settings.shopName}
            referrerPolicy="no-referrer"
            className="h-10 w-10 shrink-0 rounded-lg border border-white/25 bg-white object-cover"
          />
          <div className="min-w-0">
            <h1 className="truncate text-base font-bold tracking-tight text-white sm:text-lg">
              {state.settings.shopName}
            </h1>
            <p className="text-[11px] text-amber-100/90">
              ລະບົບ POS ໜ້າຫຼັກ · ສຽງສັ່ງອັດສະລິຍະ &amp; ກວດເງິນໂອນ QR ລຽວທາມ
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {voiceSlotRef && <div ref={voiceSlotRef} className="inline-flex items-center" />}
          {onOpenOwnerShare && (
            <button
              type="button"
              onClick={onOpenOwnerShare}
              title="ແຊລິ້ງ / QR ສຳລັບເຈົ້າຂອງຮ້ານເປີດໃນມືຖື ຫຼື ແທັບເລັດ"
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/25 bg-white/15 px-2.5 py-1.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-white/25 whitespace-nowrap"
            >
              <Smartphone className="h-3.5 w-3.5" />
              <span>QR ມືຖືເຈົ້າຂອງ</span>
            </button>
          )}
          <div className="flex items-center gap-2.5 text-xs text-amber-50/90 font-mono-nums">
            <span>{state.menu.length} ເມນູ</span>
            <span className="text-white/35">·</span>
            <span className={state.license.isPermanent ? 'font-semibold text-amber-200' : 'text-amber-100'}>
              {state.license.isPermanent
                ? 'ອະນຸມັດຖາວອນ'
                : isLocked
                  ? 'ໝົດອາຍຸ'
                  : `ເຫຼືອ ${state.license.remainingDays} ວັນ`}
            </span>
          </div>

          {userEmail ? (
            <div className="flex flex-wrap items-center gap-2">
              {onSignOut && (
                <button
                  type="button"
                  onClick={onSignOut}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/25 bg-white/10 px-2.5 py-1.5 text-xs font-semibold text-white shadow-xs transition-colors hover:border-white/40 hover:bg-white/20 whitespace-nowrap"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span>ອອກຈາກລະບົບ</span>
                </button>
              )}

              <button
                type="button"
                title={
                  cloudSyncing
                    ? `ກຳລັງຊິ້ງຂໍ້ມູນ: ${userEmail}`
                    : `ບັນຊີທີ່ເຊື່ອມຕໍ່: ${userEmail}`
                }
                className="inline-flex items-center gap-2 rounded-lg border border-white/25 bg-white/15 py-1 pl-2.5 pr-1.5 text-xs font-medium text-white shadow-xs transition-colors hover:border-white/40 hover:bg-white/25"
              >
                <span
                  className={`h-2 w-2 shrink-0 rounded-full ${
                    cloudSyncing ? 'animate-pulse bg-amber-300' : 'bg-emerald-300'
                  }`}
                />
                <span className="max-w-[160px] truncate sm:max-w-[220px]">{userEmail}</span>
                {userPhotoUrl && !avatarFailed ? (
                  <img
                    src={userPhotoUrl}
                    alt={userEmail}
                    referrerPolicy="no-referrer"
                    onError={() => setAvatarFailed(true)}
                    className="h-6 w-6 shrink-0 rounded-full border border-white/30 bg-white object-cover"
                  />
                ) : (
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-white/30 bg-white">
                    <GmailMark />
                  </span>
                )}
              </button>
            </div>
          ) : offlineMode ? (
            <div className="flex items-center gap-2">
              {onRequestSignIn && (
                <button
                  type="button"
                  onClick={onRequestSignIn}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-amber-400 px-2.5 py-1.5 text-xs font-semibold text-slate-950 transition-colors hover:bg-amber-300 whitespace-nowrap"
                >
                  <LogIn className="h-3.5 w-3.5" />
                  <span>ລັອກອິນ</span>
                </button>
              )}
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200/40 bg-amber-500/25 px-2.5 py-1.5 text-xs font-semibold text-amber-100">
                <WifiOff className="h-3.5 w-3.5 shrink-0 text-amber-200" />
                <span>Offline</span>
              </span>
            </div>
          ) : null}
        </div>
      </div>
    </header>
  );
};

interface HomeHubProps {
  state: PosStatePayload;
  isLocked: boolean;
  hasUnsavedDraft: boolean;
  unsavedDraftLabel: string;
  cloudSyncing?: boolean;
  onBackupDatabase?: () => void;
  onResumeDraft: () => void;
  onNavigate: (target: HomeHubTarget) => void;
  onExternalScreenClick?: (mode: 'customer' | 'transfers' | 'menu') => void;
  onCopyDisplayUrl: (mode: 'customer' | 'transfers' | 'menu') => void;
  onDismissWarning: (day: number) => void;
}

export const HomeHub: React.FC<HomeHubProps> = ({
  state,
  isLocked,
  hasUnsavedDraft,
  unsavedDraftLabel,
  cloudSyncing,
  onBackupDatabase,
  onResumeDraft,
  onNavigate,
  onExternalScreenClick,
  onCopyDisplayUrl,
  onDismissWarning,
}) => {
  const todayPrefix = new Date().toISOString().slice(0, 10);
  const todayReceipts = state.receipts.filter((r) => r.paidAt.startsWith(todayPrefix));
  const todaySummary = summarizeReceipts(todayReceipts);
  const todayRevenue = todaySummary.paidRevenue;
  const todayCash = todaySummary.cash;
  const todayTransfer = todaySummary.transfer;

  const occupiedTables = state.tables.filter((t) => t.items.length > 0);
  const unpaidDebts = (state.debts || []).filter((d) => d.status === 'unpaid');
  const unpaidDebtsTotal = unpaidDebts.reduce((s, d) => s + d.totalAmount, 0);
  const unmatchedTransfers = state.transfers.filter((t) => t.status === 'new');

  type TileItem = {
    id: string;
    title: string;
    colorClass: string;
    icon: React.ReactNode;
    allowWhenLocked?: boolean;
    target?: HomeHubTarget;
    externalHref?: string;
    externalMode?: 'customer' | 'transfers' | 'menu';
    onCustomClick?: () => void;
  };

  const tiles: TileItem[] = [
    // Row 1: Core Selling & Billing
    {
      id: 'pos',
      title: 'ໜ້າຮ້ານ',
      colorClass: 'bg-[#047857] text-white hover:bg-[#065F46] ring-1 ring-white/25',
      icon: <UtensilsCrossed className="h-8 w-8 text-white" />,
      target: { type: 'workspace', tab: 'pos' },
    },
    {
      id: 'takeaway',
      title: 'ສັ່ງຊື້ກັບບ້ານ',
      colorClass: 'bg-[#1D4ED8] text-white hover:bg-[#1E40AF] ring-1 ring-white/25',
      icon: <UserCheck className="h-8 w-8 text-white" />,
      target: { type: 'workspace', tab: 'pos', tableId: 'TAKEAWAY' },
    },
    {
      id: 'debts',
      title: unpaidDebts.length > 0 ? `ບິນຕິດໜີ້ (${unpaidDebts.length})` : 'ບິນຕິດໜີ້ & ຊຳລະ',
      colorClass: 'bg-[#9333EA] text-white hover:bg-[#7E22CE] ring-1 ring-white/25',
      icon: <ClipboardList className="h-8 w-8 text-white" />,
      target: { type: 'workspace', tab: 'receipts', receiptsSubTab: 'debts' },
    },
    {
      id: 'menu',
      title: 'ເມນູ & ໝວດໝູ່',
      colorClass: 'bg-[#0F766E] text-white hover:bg-[#115E59] ring-1 ring-white/25',
      icon: <Home className="h-8 w-8 text-white" />,
      target: { type: 'workspace', tab: 'settings', settingsSubTab: 'menu' },
    },

    // Row 2: Operations & Reports
    {
      id: 'tables',
      title: 'ຈັດການໂຕະນັ່ງ',
      colorClass: 'bg-[#3730A3] text-white hover:bg-[#312E81] ring-1 ring-white/25',
      icon: <Table2 className="h-8 w-8 text-white" />,
      target: { type: 'workspace', tab: 'settings', settingsSubTab: 'tables' },
    },
    {
      id: 'qr',
      title: 'QR ທະນາຄານ',
      colorClass: 'bg-[#0E7490] text-white hover:bg-[#155E75] ring-1 ring-white/25',
      icon: <QrCode className="h-8 w-8 text-white" />,
      target: { type: 'workspace', tab: 'settings', settingsSubTab: 'qr' },
    },
    {
      id: 'receipts',
      title: 'ປະຫວັດບິນຂາຍ',
      colorClass: 'bg-[#334155] text-white hover:bg-[#1E293B] ring-1 ring-white/25',
      icon: <Receipt className="h-8 w-8 text-white" />,
      target: { type: 'workspace', tab: 'receipts', receiptsSubTab: 'sales' },
    },
    {
      id: 'reports',
      title: 'ລາຍງານ & ຍອດຂາຍ',
      colorClass: 'bg-[#0284C7] text-white hover:bg-[#0369A1] ring-1 ring-white/25',
      icon: <Banknote className="h-8 w-8 text-white" />,
      target: { type: 'workspace', tab: 'receipts', receiptsSubTab: 'sales' },
    },

    // Row 3: Customer Screens lined up together
    {
      id: 'menu-screen',
      title: 'ຈໍເມນູອອນລາຍ',
      colorClass: 'bg-[#FACC15] text-slate-950 hover:bg-[#EAB308] ring-1 ring-black/10',
      icon: <BookOpen className="h-8 w-8 text-slate-950" />,
      allowWhenLocked: true,
      externalHref: '/?mode=menu',
      externalMode: 'menu',
    },
    {
      id: 'transfers-screen',
      title: 'ຈໍເງິນໂອນລຽວທາມ',
      colorClass: 'bg-[#4F46E5] text-white hover:bg-[#4338CA] ring-1 ring-white/25',
      icon: <Monitor className="h-8 w-8 text-white" />,
      allowWhenLocked: true,
      externalHref: '/?mode=transfers',
      externalMode: 'transfers',
    },
    {
      id: 'customer-screen',
      title: 'ເປີດຈໍບິນລູກຄ້າ (ຈໍ 1)',
      colorClass: 'bg-[#16A34A] text-white hover:bg-[#15803D] ring-1 ring-white/25',
      icon: <ExternalLink className="h-8 w-8 text-white" />,
      allowWhenLocked: true,
      externalHref: '/?mode=customer',
      externalMode: 'customer',
    },
    {
      id: 'customer',
      title: 'ຈໍລູກຄ້າ & QR ໂອນ',
      colorClass: 'bg-[#DB2777] text-white hover:bg-[#BE185D] ring-1 ring-white/25',
      icon: <LayoutGrid className="h-8 w-8 text-white" />,
      target: { type: 'workspace', tab: 'customer' },
    },

    // Row 4: Shop, Voice Settings, System About, Backup
    {
      id: 'shop',
      title: 'ຕັ້ງຄ່າຮ້ານ / ໂລໂກ້',
      colorClass: 'bg-[#6D28D9] text-white hover:bg-[#5B21B6] ring-1 ring-white/25',
      icon: <ShoppingBag className="h-8 w-8 text-white" />,
      target: { type: 'workspace', tab: 'settings', settingsSubTab: 'shop' },
    },
    {
      id: 'voice-settings',
      title: 'ຕັ້ງຄ່າສຽງສັ່ງ & ຂາຍ',
      colorClass: 'bg-[#DC2626] text-white hover:bg-[#B91C1C] ring-1 ring-white/25',
      icon: <Settings className="h-8 w-8 text-white" />,
      target: { type: 'workspace', tab: 'settings', settingsSubTab: 'shop' },
    },
    {
      id: 'about',
      title: 'ກ່ຽວກັບລະບົບ & ຕໍ່ອາຍຸ',
      colorClass: 'bg-[#0F172A] text-white hover:bg-[#1E293B] ring-1 ring-white/25',
      icon: <ShieldCheck className="h-8 w-8 text-emerald-400" />,
      allowWhenLocked: true,
      target: { type: 'workspace', tab: 'settings', settingsSubTab: 'about' },
    },
    {
      id: 'backup-db',
      title: cloudSyncing ? 'ກຳລັງ Backup...' : 'Backup Database',
      colorClass: 'bg-[#0D9488] text-white hover:bg-[#0F766E] ring-1 ring-white/25',
      icon: <DatabaseBackup className="h-8 w-8 text-white" />,
      allowWhenLocked: true,
      onCustomClick: onBackupDatabase,
    },
  ];

  return (
    <>
      {/* Main Split Body Matching Reference Photo */}
      <main className="mx-auto w-full max-w-[1440px] flex-1 space-y-4 px-4 py-5 sm:px-8 sm:py-6">
        {/* Expired Lock Alert */}
        {isLocked && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-white px-4 py-3 text-sm text-red-900 shadow-md">
            <div className="flex items-center gap-2.5">
              <Lock className="h-5 w-5 shrink-0 text-red-600" />
              <span>
                <strong>
                  {state.license.clockTampered
                    ? 'ກວດພົບການປ່ຽນແປງເວລາເຄື່ອງ!'
                    : 'ໝົດອາຍຸການໃຊ້ງານແລ້ວ!'}
                </strong>{' '}
                ກະລຸນາເຂົ້າ ກ່ຽວກັບລະບົບ &amp; ຕໍ່ອາຍຸ ເພື່ອປັບປຸງລະບົບ.
              </span>
            </div>
            <button
              type="button"
              onClick={() =>
                onNavigate({ type: 'workspace', tab: 'settings', settingsSubTab: 'about' })
              }
              className="rounded-lg bg-red-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-red-700 whitespace-nowrap"
            >
              ໄປທີ່ ປັບປຸງລະບົບ
            </button>
          </div>
        )}

        {/* Trial Warning Alert */}
        {!isLocked && state.license.activeWarningMessage && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 shadow-md">
            <div className="flex items-center gap-2.5">
              <AlertTriangle className="h-5 w-5 shrink-0 text-amber-600" />
              <span>{state.license.activeWarningMessage}</span>
            </div>
            <button
              type="button"
              onClick={() => onDismissWarning(state.license.activeWarningDay || 0)}
              className="rounded-lg border border-amber-300 bg-white px-3 py-1 text-xs font-medium text-amber-900 hover:bg-amber-100 whitespace-nowrap"
            >
              ຮັບຊາບ · ໃຊ້ງານຕໍ່
            </button>
          </div>
        )}

        {/* Unsaved Draft Resume Banner */}
        {hasUnsavedDraft && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-white px-5 py-3 text-sm text-slate-900 shadow-lg">
            <div>
              <div className="font-bold text-emerald-800">ກັບໄປໜ້າຖັດມາ · ຍັງບັນທຶກບໍ່ແລ້ວ</div>
              <div className="text-xs text-slate-600">{unsavedDraftLabel}</div>
            </div>
            <button
              type="button"
              onClick={onResumeDraft}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap"
            >
              <span>ກັບໄປໜ້າຖັດມາ (ເຮັດຕໍ່)</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        )}

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
          {/* LEFT COLUMN: Dark Translucent KPI Dashboard Panels */}
          <aside className="space-y-3.5 lg:col-span-4">
            {/* Dark Box 1: Today Sales Summary */}
            <div className="rounded-xl border border-white/10 bg-[#2A0E06]/88 p-5 text-center shadow-lg">
              <div className="text-xs font-medium text-orange-200/80">ຍອດຂາຍມື້ນີ້</div>
              <div className="mt-1.5 font-mono-nums text-2xl font-bold text-white">
                {todayReceipts.length} ບິນ
              </div>
              <div className="mt-1 font-mono-nums text-lg font-bold text-emerald-400">
                ລາຍໄດ້ {formatLak(todayRevenue)}
              </div>
              <div className="mt-2 border-t border-white/10 pt-2 font-mono-nums text-[11px] text-orange-100/75">
                ເງິນສົດ {formatLak(todayCash)} · ໂອນ {formatLak(todayTransfer)}
              </div>
              {todaySummary.totalDiscount > 0 && (
                <div className="mt-1 font-mono-nums text-[11px] text-rose-300">
                  ສ່ວນຫຼຸດ (ເສຍໃຫ້ລູກຄ້າ): -{formatLak(todaySummary.totalDiscount)}
                </div>
              )}
            </div>

            {/* Dark Box 2: Unpaid Debts & New Transfers */}
            <div className="rounded-xl border border-white/10 bg-[#2A0E06]/88 p-5 text-center shadow-lg">
              <div className="text-xs font-medium text-orange-200/80">
                ບິນຄ້າງຊຳລະ &amp; ເງິນໂອນເຂົ້າໃໝ່
              </div>
              <div className="mt-2 font-mono-nums text-lg font-bold text-amber-300">
                ຕິດໜີ້ {unpaidDebts.length} ບິນ ({formatLak(unpaidDebtsTotal)})
              </div>
              <div className="mt-1 font-mono-nums text-xs text-orange-100/80">
                ເງິນໂອນລໍຖ້າຕັດຍອດ: {unmatchedTransfers.length} ລາຍການ
              </div>
            </div>

            {/* Dark Boxes 3 & 4: Side-by-side Bottom Cards */}
            <div className="grid grid-cols-2 gap-3.5">
              <div className="min-h-[165px] rounded-xl border border-white/10 bg-[#2A0E06]/88 p-4 shadow-lg">
                <div className="border-b border-white/10 pb-2 text-center text-xs font-semibold text-orange-100">
                  ໂຕະກຳລັງເປີດ ({occupiedTables.length})
                </div>
                <div className="mt-2.5 space-y-1.5 text-xs">
                  {occupiedTables.length === 0 ? (
                    <div className="py-6 text-center text-[11px] text-orange-200/60">
                      ທຸກໂຕະວ່າງ
                    </div>
                  ) : (
                    occupiedTables.slice(0, 4).map((t) => {
                      const sum = t.items.reduce((s, it) => s + it.unitPrice * it.quantity, 0);
                      return (
                        <button
                          key={t.tableId}
                          type="button"
                          onClick={() =>
                            onNavigate({
                              type: 'workspace',
                              tab: 'pos',
                              tableId: t.tableId,
                            })
                          }
                          className="flex w-full items-center justify-between rounded-md bg-white/5 px-2 py-1 text-left hover:bg-white/15"
                        >
                          <span className="truncate font-medium text-white">{t.label}</span>
                          <span className="font-mono-nums text-[11px] font-bold text-amber-300">
                            {formatLak(sum)}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>

              <div className="min-h-[165px] rounded-xl border border-white/10 bg-[#2A0E06]/88 p-4 shadow-lg">
                <div className="border-b border-white/10 pb-2 text-center text-xs font-semibold text-orange-100">
                  ສິນຄ້າ &amp; ປະຫວັດບິນ
                </div>
                <div className="mt-3 space-y-2 text-center text-xs text-orange-100/85">
                  <div className="font-mono-nums font-bold text-white">
                    {state.menu.length} ເມນູ · {state.categories.length} ໝວດ
                  </div>
                  <div className="font-mono-nums text-[11px] text-orange-200/75">
                    ບິນສະສົມ: {state.receipts.length} ບິນ
                  </div>
                  <div className="border-t border-white/10 pt-2 text-[11px] text-orange-200/75">
                    ໂຕະທັງໝົດ: {state.tables.length}
                  </div>
                </div>
              </div>
            </div>
          </aside>

          {/* RIGHT COLUMN: 4x4 Color-Coded Tactile Launcher Grid + Red Bottom Actions */}
          <section className="space-y-4 lg:col-span-8">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {tiles.map((tile) => {
                const disabledByLock =
                  isLocked &&
                  !tile.allowWhenLocked &&
                  !tile.externalHref;

                const tileBody = (
                  <>
                    <div className="mb-2.5 flex items-center justify-center">{tile.icon}</div>
                    <div className="text-xs font-bold leading-snug sm:text-sm">
                      {tile.title}
                    </div>
                  </>
                );

                const baseCls = `flex min-h-[104px] sm:min-h-[112px] flex-col items-center justify-center rounded-xl p-3.5 text-center shadow-md transition-all hover:-translate-y-0.5 hover:shadow-lg ${tile.colorClass} ${
                  disabledByLock ? 'opacity-65' : ''
                }`;

                if (tile.externalHref) {
                  const targetName = tile.externalMode
                    ? `mhp_screen_${tile.externalMode}`
                    : '_blank';
                  return (
                    <a
                      key={tile.id}
                      href={tile.externalHref}
                      target={targetName}
                      rel="noopener noreferrer"
                      onClick={() => {
                        if (tile.externalMode) onExternalScreenClick?.(tile.externalMode);
                      }}
                      className={baseCls}
                    >
                      {tileBody}
                    </a>
                  );
                }

                return (
                  <button
                    key={tile.id}
                    type="button"
                    onClick={() => {
                      if (tile.onCustomClick) {
                        tile.onCustomClick();
                      } else if (tile.target) {
                        onNavigate(tile.target);
                      }
                    }}
                    className={baseCls}
                  >
                    {tileBody}
                  </button>
                );
              })}
            </div>

            {/* Bottom Action Buttons Row */}
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                onClick={() => onNavigate({ type: 'workspace', tab: 'pos' })}
                className="inline-flex items-center gap-2 rounded-xl bg-[#B91C1C] px-4 py-2.5 text-xs font-semibold text-white shadow-md hover:bg-[#991B1B]"
              >
                <UtensilsCrossed className="h-4 w-4" />
                <span>ເປີດໜ້າຮ້ານ</span>
              </button>

              {hasUnsavedDraft && (
                <button
                  type="button"
                  onClick={onResumeDraft}
                  className="inline-flex items-center gap-2 rounded-xl bg-emerald-700 px-4 py-2.5 text-xs font-semibold text-white shadow-md hover:bg-emerald-800"
                >
                  <ArrowRight className="h-4 w-4" />
                  <span>ກັບໄປໜ້າຖັດມາ (ເຮັດຕໍ່)</span>
                </button>
              )}
            </div>
          </section>
        </div>
      </main>

      {/* Black Bottom Footer Bar */}
      <footer className="mt-auto border-t border-slate-900 bg-slate-950 text-white">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-4 px-4 py-4 sm:px-8">
          <div className="flex flex-wrap items-center gap-3 text-xs text-slate-300">
            <span className="font-semibold text-white">{state.settings.shopName}</span>
            <span className="text-slate-600">·</span>
            <span className="font-mono-nums">
              {state.license.isPermanent
                ? 'ອະນຸມັດຖາວອນ'
                : `ທົດລອງ/ໃຊ້ງານ ${state.license.totalDays} ວັນ`}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {(
              [
                ['customer', 'ຈໍບິນລູກຄ້າ'],
                ['menu', 'ໜ້າເວັບອອນລາຍ (ເມນູ)'],
                ['transfers', 'ຈໍເງິນໂອນ'],
              ] as const
            ).map(([mode, label]) => (
              <div
                key={mode}
                className="flex items-center overflow-hidden rounded-lg border border-slate-800 bg-slate-900"
              >
                <a
                  href={`/?mode=${mode}`}
                  target={`mhp_screen_${mode}`}
                  rel="noopener noreferrer"
                  onClick={() => onExternalScreenClick?.(mode)}
                  title={`ເປີດໜ້າຕ່າງແຍກ ${label} ສຳລັບລາກໄປຈໍທີ 2/3 (Win+P Extend)`}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap"
                >
                  <ExternalLink className="h-3.5 w-3.5 text-emerald-400" />
                  <span>{label}</span>
                </a>
                <button
                  type="button"
                  onClick={() => onCopyDisplayUrl(mode)}
                  title={`ກັອບປີ້ລິ້ງ ${label} ໄປເປີດຈໍທີ 2/3`}
                  className="border-l border-slate-800 px-2.5 py-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
                >
                  <Copy className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      </footer>
    </>
  );
};
