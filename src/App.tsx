import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  Banknote,
  CheckCircle2,
  ChevronDown,
  ClipboardList,
  Copy,
  CreditCard,
  ExternalLink,
  Eye,
  EyeOff,
  HandCoins,
  Home,
  Image as ImageIcon,
  Languages,
  Lock,
  Minus,
  Monitor,
  Plus,
  QrCode,
  Split,
  Trash2,
  Upload,
  Users,
  UtensilsCrossed,
  X,
  XCircle,
} from 'lucide-react';
import { CloudLoginGate } from './components/CloudLoginGate';
import { ConfirmPaymentModal, type ConfirmDetailRow } from './components/ConfirmPaymentModal';
import { CustomerDisplay } from './components/CustomerDisplay';
import { DraggableModal } from './components/DraggableModal';
import { LocalQrCode } from './components/LocalQrCode';
import { HomeHub, HomeHubHeader, type HomeHubTarget } from './components/HomeHub';
import { MenuBoardDisplay } from './components/MenuBoardDisplay';
import { OwnerMobileShareModal } from './components/OwnerMobileShareCard';
import { ReceiptsView } from './components/ReceiptsView';
import { SettingsView } from './components/SettingsView';
import { SplitPaymentModal, type SplitPaymentPrefill } from './components/SplitPaymentModal';
import { TableActionsModal, type TableActionTab } from './components/TableActionsModal';
import { TransferMonitorDisplay } from './components/TransferMonitorDisplay';
import { VoiceBar } from './components/VoiceBar';
import { firebaseProjectMeta } from './firebase';
import { useFirebaseSync } from './hooks/useFirebaseSync';
import type {
  BankCode,
  MenuCategory,
  MenuDisplayLang,
  MenuItem,
  PosStatePayload,
  ReplyLanguageCode,
  UiCommandDirective,
} from './types/pos';
import {
  fileToDataUrl,
  formatLak,
  formatNumberWithCommas,
  parseNumberInput,
  playPaymentChime,
  playStreamingTts,
} from './utils/audio';
import {
  formatTransferAnnouncementLao,
  loadAudioRoutingSettings,
  saveAudioRoutingSettings,
  subscribeAudioRoutingSettings,
} from './utils/audioSettings';
import {
  computeBillSummary,
  getItemNoteBadgeClass,
  groupBillItemsByOrigin,
} from './utils/billing';
import {
  getLocalizedMenuName,
  getLocalizedOrderItemName,
  MENU_DISPLAY_LANG_OPTIONS,
} from './utils/menuLang';
import {
  formatTakeawayDisplayLabel,
  isTakeawayTableId,
  sortTablesTakeawayFirst,
} from './utils/takeaway';

type ActiveTab = 'pos' | 'customer' | 'receipts' | 'settings';

export default function App() {
  const displayMode =
    typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search).get('mode')
      : null;
  const isStandaloneCustomer = displayMode === 'customer';
  const isStandaloneTransfers = displayMode === 'transfers';
  const isStandaloneMenu = displayMode === 'menu';
  const isAnyStandalone =
    isStandaloneCustomer || isStandaloneTransfers || isStandaloneMenu;

  const [state, setState] = useState<PosStatePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [showHomeHub, setShowHomeHub] = useState(true);
  const [activeTab, setActiveTab] = useState<ActiveTab>('pos');
  const [settingsSubTab, setSettingsSubTab] = useState<
    'shop' | 'qr' | 'menu' | 'tables' | 'about'
  >('shop');
  const [selectedTableId, setSelectedTableId] = useState('');
  const [tableStripEl, setTableStripEl] = useState<HTMLDivElement | null>(null);
  const [menuCategory, setMenuCategory] = useState<'all' | MenuCategory>('all');
  const [receiptsLedgerTab, setReceiptsLedgerTab] = useState<'sales' | 'debts'>('sales');
  const [voiceReceiptId, setVoiceReceiptId] = useState<string | null>(null);
  const [screensMenuOpen, setScreensMenuOpen] = useState(false);

  useEffect(() => {
    if (!tableStripEl) return;
    const handleWheel = (e: WheelEvent) => {
      if (tableStripEl.scrollWidth <= tableStripEl.clientWidth) return;
      if (e.deltaY === 0 || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      const delta =
        e.deltaMode === 1
          ? e.deltaY * 32
          : e.deltaMode === 2
            ? e.deltaY * tableStripEl.clientWidth
            : e.deltaY;
      tableStripEl.scrollLeft += delta;
      e.preventDefault();
    };
    tableStripEl.addEventListener('wheel', handleWheel, { passive: false });
    return () => {
      tableStripEl.removeEventListener('wheel', handleWheel);
    };
  }, [tableStripEl]);
  const [activeScreenOverlay, setActiveScreenOverlay] = useState<
    'customer' | 'transfers' | 'menu' | null
  >(null);
  const [transferSoundEnabled, setTransferSoundEnabled] = useState(
    () => loadAudioRoutingSettings().transferScreenAudioEnabled
  );
  const [settingsDirty, setSettingsDirty] = useState<{ dirty: boolean; label?: string }>({
    dirty: false,
  });
  const [offlineBypass, setOfflineBypass] = useState<boolean>(() => {
    try {
      return (
        typeof window !== 'undefined' &&
        window.sessionStorage.getItem('mini_hot_pot_offline_bypass') === '1'
      );
    } catch {
      return false;
    }
  });
  const [signingIn, setSigningIn] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  // Modals & Alerts
  const [toast, setToast] = useState<{ msg: string; tone: 'success' | 'error' | 'info' } | null>(
    null
  );
  const [lockedModalOpen, setLockedModalOpen] = useState(false);
  const [ownerShareOpen, setOwnerShareOpen] = useState(false);
  const [installCodeInput, setInstallCodeInput] = useState('');
  const [showInstallCode, setShowInstallCode] = useState(false);
  const [switchingMenuLang, setSwitchingMenuLang] = useState(false);
  const [switchingBillLang, setSwitchingBillLang] = useState(false);
  const [customDishModal, setCustomDishModal] = useState(false);
  const [customDishName, setCustomDishName] = useState('');
  const [customDishPrice, setCustomDishPrice] = useState('50,000');
  const [customDishSaveToMenu, setCustomDishSaveToMenu] = useState(false);
  const [customDishImageHint, setCustomDishImageHint] = useState('');
  const [savingCustomDish, setSavingCustomDish] = useState(false);

  // Credit / Debt recording modal
  const [creditModalOpen, setCreditModalOpen] = useState(false);
  const [creditCustomerName, setCreditCustomerName] = useState('');
  const [creditCustomerPhone, setCreditCustomerPhone] = useState('');
  const [creditDueDate, setCreditDueDate] = useState('');
  const [creditNote, setCreditNote] = useState('');
  const [savingCredit, setSavingCredit] = useState(false);

  // Cash, QR, Split Payment, Discount & Table Actions Modals
  const [cashCheckoutOpen, setCashCheckoutOpen] = useState(false);
  const [qrCheckoutOpen, setQrCheckoutOpen] = useState(false);
  const [splitPaymentOpen, setSplitPaymentOpen] = useState(false);
  const [cancelBillConfirmOpen, setCancelBillConfirmOpen] = useState(false);
  const [splitPaymentPrefill, setSplitPaymentPrefill] = useState<SplitPaymentPrefill | null>(null);
  const [tableActionsOpen, setTableActionsOpen] = useState(false);
  const [tableActionsTab, setTableActionsTab] = useState<TableActionTab>('merge');
  const [kipDiscountInput, setKipDiscountInput] = useState('');
  const kipDiscountTimerRef = useRef<number | null>(null);
  const kipDiscountDirtyRef = useRef(false);
  const [checkoutCustomerName, setCheckoutCustomerName] = useState('');
  const [checkoutNote, setCheckoutNote] = useState('');
  const [checkingOut, setCheckingOut] = useState(false);
  const [slipUploading, setSlipUploading] = useState(false);
  const [confirmPayment, setConfirmPayment] = useState<{
    title: string;
    subtitle?: string;
    amount: number;
    amountLabel?: string;
    details: ConfirmDetailRow[];
    question: string;
    confirmLabel: string;
    tone: 'emerald' | 'amber' | 'indigo' | 'slate';
    onConfirm: () => Promise<void>;
  } | null>(null);
  const [confirmingPayment, setConfirmingPayment] = useState(false);

  // Portal slot element in active header (HomeHubHeader or Workspace header)
  const [headerVoiceSlotEl, setHeaderVoiceSlotEl] = useState<HTMLDivElement | null>(null);
  const handleHeaderVoiceSlotRef = useCallback((el: HTMLDivElement | null) => {
    setHeaderVoiceSlotEl(el);
  }, []);

  const speakReplyRef = useRef(true);
  const transferSoundRef = useRef(true);
  const lastInteractionRef = useRef<number>(Date.now());
  const restoringLicenseRef = useRef(false);
  useEffect(() => {
    if (state) {
      speakReplyRef.current = state.settings.voiceSpeakReply;
      document.title = state.settings.shopName || 'Mini Hot Pot Shop';
    }
  }, [state]);
  useEffect(() => {
    transferSoundRef.current = transferSoundEnabled;
  }, [transferSoundEnabled]);
  useEffect(() => {
    return subscribeAudioRoutingSettings((next) => {
      setTransferSoundEnabled(next.transferScreenAudioEnabled);
    });
  }, []);

  const notify = useCallback((msg: string, tone: 'success' | 'error' | 'info' = 'info') => {
    setToast({ msg, tone });
  }, []);

  const handleSettingsDirtyChange = useCallback((dirty: boolean, label?: string) => {
    setSettingsDirty({ dirty, label });
  }, []);

  const markWorkspaceActive = useCallback(() => {
    lastInteractionRef.current = Date.now();
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 4200);
    return () => clearTimeout(timer);
  }, [toast]);

  // Initial fetch + SSE real-time stream
  useEffect(() => {
    let mounted = true;

    fetch('/api/state')
      .then((r) => r.json())
      .then(async (data: PosStatePayload) => {
        if (!mounted) return;
        let nextState = data;
        try {
          if (
            !data.license.isPermanent &&
            window.localStorage.getItem('mhp_license_permanent') === '1'
          ) {
            restoringLicenseRef.current = true;
            const restoreRes = await fetch('/api/sync/restore-cloud', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ licensePermanent: true }),
            });
            if (restoreRes.ok) {
              const restored = (await restoreRes.json()) as { state?: PosStatePayload };
              if (restored.state) nextState = restored.state;
            }
          }
        } catch {
          // ignore storage/network errors
        } finally {
          restoringLicenseRef.current = false;
        }
        if (mounted) {
          setState(nextState);
          setLoading(false);
        }
      })
      .catch(() => {
        restoringLicenseRef.current = false;
        if (mounted) setLoading(false);
      });

    const es = new EventSource('/api/events');

    es.addEventListener('state:sync', (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data) as PosStatePayload;
        if (mounted) {
          if (restoringLicenseRef.current && !data.license.isPermanent) {
            return;
          }
          setState(data);
          setLoading(false);
        }
      } catch {
        // ignore malformed chunk
      }
    });

    es.addEventListener('state:updated', (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data) as PosStatePayload;
        if (mounted) setState(data);
      } catch {
        // ignore
      }
    });

    es.addEventListener('voice:memory-updated', () => {
      window.dispatchEvent(new Event('mhp:voice-memory-restored'));
    });

    es.addEventListener('payment:received', async (ev) => {
      try {
        const payload = JSON.parse((ev as MessageEvent).data) as {
          transfer: {
            bank: string;
            amount: number;
            referenceId: string;
            senderName?: string;
          };
          state: PosStatePayload;
        };
        if (!mounted) return;
        setState(payload.state);
        const audioCfg = loadAudioRoutingSettings();
        const lang = payload.state.settings.assistantReplyLanguage || 'lo-LA';
        const announcement = formatTransferAnnouncementLao(
          payload.transfer.senderName,
          payload.transfer.bank,
          payload.transfer.amount
        );
        notify(
          `ເງິນເຂົ້າ ${payload.transfer.bank}: +${formatLak(payload.transfer.amount)}`,
          'success'
        );

        if (isStandaloneTransfers) {
          if (audioCfg.transferScreenAudioEnabled && transferSoundRef.current) {
            void playPaymentChime(
              audioCfg.transferScreenOutputDeviceId || '',
              audioCfg.transferScreenOutputDeviceLabel || ''
            );
            await playStreamingTts(
              announcement,
              lang,
              audioCfg.transferScreenOutputDeviceId || '',
              audioCfg.transferScreenOutputDeviceLabel || ''
            );
          }
          return;
        }

        if (!isAnyStandalone) {
          if (audioCfg.laptopTransferVoiceEnabled) {
            void playPaymentChime(
              audioCfg.assistantOutputDeviceId || '',
              audioCfg.assistantOutputDeviceLabel || ''
            );
            if (speakReplyRef.current) {
              await playStreamingTts(
                announcement,
                lang,
                audioCfg.assistantOutputDeviceId || '',
                audioCfg.assistantOutputDeviceLabel || ''
              );
            }
          }
        }
      } catch {
        // ignore
      }
    });

    return () => {
      mounted = false;
      es.close();
    };
  }, [isAnyStandalone, isStandaloneMenu, isStandaloneTransfers, notify]);

  const isLocked = Boolean(state?.license.isExpired);

  const firebaseSync = useFirebaseSync(isAnyStandalone ? null : state, setState);

  useEffect(() => {
    if (firebaseSync.user) {
      setOfflineBypass(false);
      setLoginError(null);
      try {
        window.sessionStorage.removeItem('mini_hot_pot_offline_bypass');
      } catch {
        // ignore storage errors
      }
    }
  }, [firebaseSync.user]);

  const handleGateSignIn = useCallback(async () => {
    setSigningIn(true);
    setLoginError(null);
    const res = await firebaseSync.signInGoogle();
    setSigningIn(false);
    if (res.ok) {
      setOfflineBypass(false);
      try {
        window.sessionStorage.removeItem('mini_hot_pot_offline_bypass');
      } catch {
        // ignore
      }
      setShowHomeHub(true);
      notify('ເຂົ້າສູ່ລະບົບ ແລະ ເຊື່ອມຕໍ່ຖານຂໍ້ມູນສຳເລັດ', 'success');
    } else if (res.error) {
      setLoginError(res.error);
    }
  }, [firebaseSync, notify]);

  const handleContinueOffline = useCallback(() => {
    setOfflineBypass(true);
    setLoginError(null);
    try {
      window.sessionStorage.setItem('mini_hot_pot_offline_bypass', '1');
    } catch {
      // ignore
    }
    setShowHomeHub(true);
  }, []);

  const handleRequestSignIn = useCallback(() => {
    setOfflineBypass(false);
    setLoginError(null);
    try {
      window.sessionStorage.removeItem('mini_hot_pot_offline_bypass');
    } catch {
      // ignore
    }
    setShowHomeHub(true);
  }, []);

  const handleCloudSignOut = useCallback(async () => {
    await firebaseSync.signOutGoogle();
    setOfflineBypass(false);
    setLoginError(null);
    try {
      window.sessionStorage.removeItem('mini_hot_pot_offline_bypass');
    } catch {
      // ignore
    }
    setShowHomeHub(true);
    notify('ອອກຈາກລະບົບແລ້ວ', 'info');
  }, [firebaseSync, notify]);

  // Note: Automatic idle return to Home Hub has been disabled so cashiers stay on their active POS screen until they manually return.

  const guardLocked = useCallback((): boolean => {
    if (state?.license.isExpired) {
      setLockedModalOpen(true);
      return true;
    }
    return false;
  }, [state?.license.isExpired]);

  const handleHomeHubNavigate = useCallback(
    (target: HomeHubTarget) => {
      const allowWhenLocked =
        target.tab === 'settings' && target.settingsSubTab === 'about';
      if (!allowWhenLocked && guardLocked()) return;

      lastInteractionRef.current = Date.now();
      if (target.settingsSubTab) setSettingsSubTab(target.settingsSubTab);
      if (target.receiptsSubTab) setReceiptsLedgerTab(target.receiptsSubTab);
      if (target.tableId) {
        setSelectedTableId(target.tableId);
      } else if (target.tab === 'pos') {
        setSelectedTableId('');
      }
      setActiveTab(target.tab);
      setShowHomeHub(false);
    },
    [guardLocked]
  );

  const handleUiDirectives = useCallback(
    (directives: UiCommandDirective[]) => {
      if (!directives || directives.length === 0) return;
      lastInteractionRef.current = Date.now();
      const hasExplicitTable = directives.some((dir) => Boolean(dir.selectedTableId));
      for (const d of directives) {
        if (d.blockedSystemAccess) {
          notify('ບໍ່ອະນຸຍາດໃຫ້ສັ່ງສຽງເຂົ້າໜ້າ ກ່ຽວກັບລະບົບ ໄດ້', 'error');
          continue;
        }
        if (d.page) {
          setActiveScreenOverlay(null);
          if (d.page === 'home') {
            setShowHomeHub(true);
            continue;
          }
          if (guardLocked()) return;
          setShowHomeHub(false);
          setActiveTab(d.page);
          if (
            d.page === 'pos' &&
            !hasExplicitTable &&
            !d.menuCategory &&
            !d.openQrCheckout &&
            !d.openModal
          ) {
            setSelectedTableId('');
          }
        }
        if (d.openDisplayScreen) {
          setActiveScreenOverlay(d.openDisplayScreen);
          setScreensMenuOpen(false);
          try {
            const link = document.createElement('a');
            link.href = `/?mode=${d.openDisplayScreen}`;
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
          } catch {
            // Popup blocked inside iframe preview; instant overlay still opens cleanly
          }
        }
        if (d.settingsSubTab) {
          const allowedSubTabs = ['shop', 'qr', 'menu', 'tables'] as const;
          if ((allowedSubTabs as readonly string[]).includes(d.settingsSubTab)) {
            setActiveScreenOverlay(null);
            setShowHomeHub(false);
            setSettingsSubTab(d.settingsSubTab);
          } else {
            notify('ບໍ່ອະນຸຍາດໃຫ້ສັ່ງສຽງເຂົ້າໜ້າ ກ່ຽວກັບລະບົບ ໄດ້', 'error');
            continue;
          }
        }
        if (d.receiptsSubTab) {
          setReceiptsLedgerTab(d.receiptsSubTab);
        }
        if (d.selectedTableId) {
          setActiveScreenOverlay(null);
          setShowHomeHub(false);
          setSelectedTableId(d.selectedTableId);
        }
        if (d.menuCategory) {
          setMenuCategory(d.menuCategory);
        }
        if (d.openQrCheckout) {
          if (!guardLocked()) {
            setActiveScreenOverlay(null);
            setShowHomeHub(false);
            setQrCheckoutOpen(true);
          }
        }
        if (d.openModal) {
          if (d.openModal === 'custom_dish') {
            if (!guardLocked()) {
              setActiveScreenOverlay(null);
              setShowHomeHub(false);
              setCustomDishModal(true);
            }
          } else if (d.openModal === 'credit') {
            if (!guardLocked()) {
              setActiveScreenOverlay(null);
              setShowHomeHub(false);
              setCreditModalOpen(true);
            }
          } else if (d.openModal === 'screens_menu') {
            setShowHomeHub(false);
            setScreensMenuOpen(true);
          } else if (d.openModal === 'split_payment') {
            if (!guardLocked()) {
              setActiveScreenOverlay(null);
              setShowHomeHub(false);
              setActiveTab('pos');
              if (d.splitPaymentPrefill?.tableId) {
                setSelectedTableId(d.splitPaymentPrefill.tableId);
              }
              setSplitPaymentPrefill(d.splitPaymentPrefill || null);
              setSplitPaymentOpen(true);
            }
          } else if (d.openModal === 'cash_checkout') {
            if (!guardLocked()) {
              setActiveScreenOverlay(null);
              setShowHomeHub(false);
              setActiveTab('pos');
              setCheckoutCustomerName('');
              setCheckoutNote('');
              setCashCheckoutOpen(true);
            }
          } else if (
            d.openModal === 'table_merge' ||
            d.openModal === 'table_combined' ||
            d.openModal === 'table_items' ||
            d.openModal === 'table_sponsor'
          ) {
            if (!guardLocked()) {
              setActiveScreenOverlay(null);
              setShowHomeHub(false);
              setActiveTab('pos');
              const tabMap: Record<string, TableActionTab> = {
                table_merge: 'merge',
                table_combined: 'combined',
                table_items: 'items',
                table_sponsor: 'sponsor',
              };
              setTableActionsTab(tabMap[d.openModal] || 'merge');
              setTableActionsOpen(true);
            }
          } else if (d.openModal === 'none') {
            setCustomDishModal(false);
            setCreditModalOpen(false);
            setScreensMenuOpen(false);
            setCashCheckoutOpen(false);
            setQrCheckoutOpen(false);
            setSplitPaymentOpen(false);
            setSplitPaymentPrefill(null);
            setCheckoutCustomerName('');
            setCheckoutNote('');
            setTableActionsOpen(false);
            setActiveScreenOverlay(null);
          }
        }
        if (d.viewReceiptId) {
          setVoiceReceiptId(d.viewReceiptId);
        }
      }
    },
    [guardLocked, notify]
  );

  const activeTable = useMemo(() => {
    if (!state || !selectedTableId) return null;
    return state.tables.find((t) => t.tableId === selectedTableId) || null;
  }, [state, selectedTableId]);

  const activeBillSummary = useMemo(() => {
    if (!activeTable) {
      return {
        subtotal: 0,
        percentDiscountValue: 0,
        percentDiscountAmount: 0,
        kipDiscountAmount: 0,
        discountAmount: 0,
        afterDiscount: 0,
        prepaidAmount: 0,
        netDue: 0,
      };
    }
    const base = computeBillSummary(activeTable);
    if (kipDiscountDirtyRef.current) {
      const liveKip = parseNumberInput(kipDiscountInput);
      const totalDisc = Math.min(base.subtotal, base.percentDiscountAmount + liveKip);
      const afterDiscount = Math.max(0, base.subtotal - totalDisc);
      const netDue = Math.max(0, afterDiscount - base.prepaidAmount);
      return {
        ...base,
        kipDiscountAmount: liveKip,
        discountAmount: totalDisc,
        afterDiscount,
        netDue,
      };
    }
    return base;
  }, [activeTable, kipDiscountInput]);

  useEffect(() => {
    if (kipDiscountTimerRef.current !== null) {
      window.clearTimeout(kipDiscountTimerRef.current);
      kipDiscountTimerRef.current = null;
    }
    kipDiscountDirtyRef.current = false;
    if (!activeTable) {
      setKipDiscountInput('');
      return;
    }
    const serverKip =
      activeTable.discountType === 'AMOUNT' && (activeTable.discountValue || 0) > 0
        ? Math.round(activeTable.discountValue || 0)
        : Math.max(0, Math.round(activeTable.extraDiscountAmount || 0));
    setKipDiscountInput(serverKip > 0 ? formatNumberWithCommas(serverKip) : '');
  }, [activeTable?.tableId]);

  useEffect(() => {
    if (!activeTable || kipDiscountDirtyRef.current) return;
    const serverKip =
      activeTable.discountType === 'AMOUNT' && (activeTable.discountValue || 0) > 0
        ? Math.round(activeTable.discountValue || 0)
        : Math.max(0, Math.round(activeTable.extraDiscountAmount || 0));
    setKipDiscountInput(serverKip > 0 ? formatNumberWithCommas(serverKip) : '');
  }, [activeTable?.discountType, activeTable?.discountValue, activeTable?.extraDiscountAmount]);

  useEffect(() => {
    return () => {
      if (kipDiscountTimerRef.current !== null) {
        window.clearTimeout(kipDiscountTimerRef.current);
      }
    };
  }, []);

  const activeTableTotal = activeBillSummary.netDue;

  const filteredMenu = useMemo(() => {
    if (!state) return [];
    if (menuCategory === 'all') return state.menu;
    const catExists = state.categories.some((c) => c.id === menuCategory);
    if (!catExists) return state.menu;
    return state.menu.filter((m) => m.category === menuCategory);
  }, [state, menuCategory]);

  const handleAddMenuItem = async (item: MenuItem) => {
    if (guardLocked()) return;
    if (!activeTable) {
      notify('ກະລຸນາເລືອກ ຊື້ກັບບ້ານ ຫຼື ໂຕະ ກ່ອນເລືອກເມນູ', 'info');
      return;
    }
    const res = await fetch(`/api/tables/${activeTable.tableId}/items`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ menuItemId: item.id, quantity: 1 }),
    });
    const data = await res.json();
    if (!res.ok) {
      if (data.code === 'LICENSE_LOCKED') setLockedModalOpen(true);
      else notify(data.error || 'ເພີ່ມລາຍການບໍ່ສຳເລັດ', 'error');
      return;
    }
    setState(data);
  };

  const handleAdjustItemQty = async (orderItemId: string, delta: number) => {
    if (guardLocked() || !activeTable) return;
    const res = await fetch(`/api/tables/${activeTable.tableId}/items`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ menuItemId: orderItemId, delta }),
    });
    if (res.ok) setState(await res.json());
  };

  const handleClearTable = async () => {
    if (guardLocked() || !activeTable) return;
    const res = await fetch(`/api/tables/${activeTable.tableId}/clear`, { method: 'POST' });
    if (res.ok) {
      setState(await res.json());
      notify(`ລ້າງລາຍການ ${activeTable.label} ແລ້ວ`, 'info');
    }
  };

  const handleSyncCustomerScreen = async (tableId: string, openQrModal = false) => {
    if (guardLocked()) return;
    const res = await fetch('/api/customer-display', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tableId, clearLatestPayment: openQrModal }),
    });
    if (res.ok) {
      setState(await res.json());
      if (openQrModal) {
        setQrCheckoutOpen(true);
      } else {
        notify('ສົ່ງຍອດບິນໄປໜ້າຈໍລູກຄ້າແລ້ວ', 'success');
      }
    }
  };

  const handleSaveVoiceConfig = useCallback(
    async (patch: {
      assistantVoice?: 'Kore' | 'Zephyr' | 'Puck' | 'Charon';
      assistantReplyLanguage?: ReplyLanguageCode;
      voiceSpeakReply?: boolean;
      autoQuotaSaver?: boolean;
    }) => {
      if (guardLocked()) return;
      try {
        const res = await fetch('/api/settings', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        });
        const data = await res.json();
        if (!res.ok) {
          notify(data.error || 'ບັນທຶກການຕັ້ງຄ່າສຽງບໍ່ສຳເລັດ', 'error');
          return;
        }
        setState(data);
        notify('ອັບເດດສຽງ & ພາສາຕອບກັບແລ້ວ', 'success');
      } catch {
        notify('ເຊື່ອມຕໍ່ການບັນທຶກຂັດຂ້ອງ', 'error');
      }
    },
    [guardLocked, notify]
  );

  const handleChangeMenuDisplayLanguage = useCallback(
    async (lang: MenuDisplayLang) => {
      if (guardLocked() || switchingMenuLang) return;
      setSwitchingMenuLang(true);
      try {
        const res = await fetch('/api/menu/translate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ lang, scope: 'menu' }),
        });
        const data = await res.json();
        if (!res.ok) {
          notify(data.error || 'ປ່ຽນພາສາຊື່ເມນູບໍ່ສຳເລັດ', 'error');
          return;
        }
        setState(data.state || data);
        const label = MENU_DISPLAY_LANG_OPTIONS.find((o) => o.code === lang)?.label || lang;
        notify(`ປ່ຽນຊື່ເມນູເປັນພາສາ${label}ແລ້ວ`, 'success');
      } catch {
        notify('ເຊື່ອມຕໍ່ແປພາສາເມນູຂັດຂ້ອງ', 'error');
      } finally {
        setSwitchingMenuLang(false);
      }
    },
    [guardLocked, notify, switchingMenuLang]
  );

  const handleChangeBillDisplayLanguage = useCallback(
    async (lang: MenuDisplayLang) => {
      if (guardLocked() || switchingBillLang) return;
      setSwitchingBillLang(true);
      try {
        const res = await fetch('/api/menu/translate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ lang, scope: 'bill' }),
        });
        const data = await res.json();
        if (!res.ok) {
          notify(data.error || 'ແປພາສາໃນບິນບໍ່ສຳເລັດ', 'error');
          return;
        }
        setState(data.state || data);
        const label = MENU_DISPLAY_LANG_OPTIONS.find((o) => o.code === lang)?.label || lang;
        notify(`ແປພາສາສະເພາະໃນບິນເປັນພາສາ${label}ແລ້ວ`, 'success');
      } catch {
        notify('ເຊື່ອມຕໍ່ແປພາສາບິນຂັດຂ້ອງ', 'error');
      } finally {
        setSwitchingBillLang(false);
      }
    },
    [guardLocked, notify, switchingBillLang]
  );

  const handleOpenCashCheckout = () => {
    if (guardLocked() || !activeTable || activeTable.items.length === 0) return;
    setCheckoutCustomerName('');
    setCheckoutNote('');
    setCashCheckoutOpen(true);
  };

  const executeCashCheckout = async () => {
    if (guardLocked() || !activeTable || activeTable.items.length === 0 || checkingOut) return;
    setCheckingOut(true);
    try {
      const res = await fetch(`/api/tables/${activeTable.tableId}/checkout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          paymentMethod: 'CASH',
          customerName: checkoutCustomerName.trim() || undefined,
          note: checkoutNote.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify(data.error || 'ຊຳລະເງິນບໍ່ສຳເລັດ', 'error');
        return;
      }
      setState(data.state);
      setCashCheckoutOpen(false);
      setCheckoutCustomerName('');
      setCheckoutNote('');
      playPaymentChime();
      notify(`ຮັບເງິນສົດ ${activeTable.label}: ${formatLak(data.receipt.totalAmount)}`, 'success');
    } finally {
      setCheckingOut(false);
    }
  };

  const handleConfirmCashCheckout = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (guardLocked() || !activeTable || activeTable.items.length === 0 || checkingOut) return;
    setConfirmPayment({
      title: 'ຢືນຢັນຮັບເງິນສົດ',
      subtitle: activeTable.label,
      amount: activeTableTotal,
      tone: 'emerald',
      details: [
        { label: 'ໂຕະ / ຄິວ', value: activeTable.label },
        { label: 'ຊ່ອງທາງ', value: 'ເງິນສົດ' },
        ...(checkoutCustomerName.trim()
          ? [{ label: 'ຊື່ລູກຄ້າ', value: checkoutCustomerName.trim() }]
          : []),
        ...(checkoutNote.trim() ? [{ label: 'ໝາຍເຫດ', value: checkoutNote.trim() }] : []),
      ],
      question: 'ໄດ້ຮັບເງິນສົດຄົບລະບໍເຈົ້າ? ແນ່ໃຈທີ່ຈະບັນທຶກບິນເງິນສົດເຂົ້າລະບົບບໍ?',
      confirmLabel: 'ຢືນຢັນບັນທຶກບິນ',
      onConfirm: executeCashCheckout,
    });
  };

  const executeCheckoutTransferManual = async (bank: BankCode) => {
    if (guardLocked() || !activeTable || activeTable.items.length === 0 || checkingOut) return;
    setCheckingOut(true);
    try {
      const res = await fetch(`/api/tables/${activeTable.tableId}/checkout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          paymentMethod: 'TRANSFER',
          bank,
          customerName: checkoutCustomerName.trim() || undefined,
          note: checkoutNote.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify(data.error || 'ບັນທຶກການໂອນບໍ່ສຳເລັດ', 'error');
        return;
      }
      setState(data.state);
      setQrCheckoutOpen(false);
      setCheckoutCustomerName('');
      setCheckoutNote('');
      playPaymentChime();
      notify(`ບັນທຶກຮັບໂອນ ${bank} ${activeTable.label} ສຳເລັດ`, 'success');
    } finally {
      setCheckingOut(false);
    }
  };

  const handleCheckoutTransferManual = (bank: BankCode) => {
    if (guardLocked() || !activeTable || activeTable.items.length === 0 || checkingOut) return;
    setConfirmPayment({
      title: `ຢືນຢັນຮັບເງິນໂອນ (${bank})`,
      subtitle: activeTable.label,
      amount: activeTableTotal,
      tone: 'slate',
      details: [
        { label: 'ໂຕະ / ຄິວ', value: activeTable.label },
        { label: 'ຊ່ອງທາງ', value: `ໂອນ ${bank}` },
        ...(checkoutCustomerName.trim()
          ? [{ label: 'ຊື່ລູກຄ້າ / ຜູ້ໂອນ', value: checkoutCustomerName.trim() }]
          : []),
        ...(checkoutNote.trim() ? [{ label: 'ໝາຍເຫດ', value: checkoutNote.trim() }] : []),
      ],
      question: `ເຫັນລາຍການໂອນເຂົ້າ ${bank} ຄົບລະບໍເຈົ້າ? ແນ່ໃຈທີ່ຈະບັນທຶກບິນໂອນເຂົ້າລະບົບບໍ?`,
      confirmLabel: 'ຢືນຢັນບັນທຶກບິນ',
      onConfirm: () => executeCheckoutTransferManual(bank),
    });
  };

  const persistKipDiscount = useCallback(
    async (tableId: string, rawAmount: number) => {
      if (guardLocked()) return;
      const val = Math.max(0, Math.round(Number(rawAmount) || 0));
      try {
        const res = await fetch(`/api/tables/${tableId}/discount`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ extraDiscountAmount: val }),
        });
        if (res.ok) {
          const nextState = await res.json();
          kipDiscountDirtyRef.current = false;
          setState(nextState);
        }
      } catch {
        kipDiscountDirtyRef.current = false;
      }
    },
    [guardLocked]
  );

  const handleKipDiscountChange = (raw: string) => {
    if (guardLocked() || !activeTable) return;
    const formatted = formatNumberWithCommas(raw);
    kipDiscountDirtyRef.current = true;
    setKipDiscountInput(formatted);
    if (kipDiscountTimerRef.current !== null) {
      window.clearTimeout(kipDiscountTimerRef.current);
    }
    const tableId = activeTable.tableId;
    const amount = parseNumberInput(formatted);
    kipDiscountTimerRef.current = window.setTimeout(() => {
      kipDiscountTimerRef.current = null;
      void persistKipDiscount(tableId, amount);
    }, 220);
  };

  const handleClearKipDiscount = async () => {
    if (guardLocked() || !activeTable) return;
    if (kipDiscountTimerRef.current !== null) {
      window.clearTimeout(kipDiscountTimerRef.current);
      kipDiscountTimerRef.current = null;
    }
    kipDiscountDirtyRef.current = false;
    setKipDiscountInput('');
    await persistKipDiscount(activeTable.tableId, 0);
  };

  const handleSplitCheckout = async (payload: {
    cashAmount: number;
    transferAmount: number;
    debtAmount: number;
    bank: BankCode;
    customerName?: string;
    customerPhone?: string;
    note?: string;
  }): Promise<boolean> => {
    if (guardLocked() || !activeTable) return false;
    try {
      const res = await fetch(`/api/tables/${activeTable.tableId}/checkout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          paymentMethod: 'SPLIT',
          ...payload,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify(data.error || 'ແຍກຈ່າຍບໍ່ສຳເລັດ', 'error');
        return false;
      }
      setState(data.state);
      playPaymentChime();
      notify(
        `ແຍກຈ່າຍ ${activeTable.label}: ສົດ ${formatLak(payload.cashAmount)} · ໂອນ ${formatLak(payload.transferAmount)} · ຕິດໜີ້ ${formatLak(payload.debtAmount)}`,
        'success'
      );
      return true;
    } catch {
      notify('ການບັນທຶກແຍກຈ່າຍຂັດຂ້ອງ', 'error');
      return false;
    }
  };

  const handleMergeTables = async (fromTableId: string, toTableId: string): Promise<boolean> => {
    if (guardLocked()) return false;
    const res = await fetch(`/api/tables/${fromTableId}/merge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ toTableId }),
    });
    const data = await res.json();
    if (!res.ok) {
      notify(data.error || 'ຍ້າຍ/ໂຮມໂຕະບໍ່ສຳເລັດ', 'error');
      return false;
    }
    setState(data.state);
    setSelectedTableId(toTableId);
    notify(`ຍ້າຍ/ໂຮມ ${data.fromLabel} → ${data.toLabel} ແລ້ວ`, 'success');
    return true;
  };

  const handleMoveItems = async (
    fromTableId: string,
    toTableId: string,
    items: Array<{ orderItemId: string; quantity: number }>
  ): Promise<boolean> => {
    if (guardLocked()) return false;
    const res = await fetch(`/api/tables/${fromTableId}/move-items`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ toTableId, items }),
    });
    const data = await res.json();
    if (!res.ok) {
      notify(data.error || 'ຍ້າຍລາຍການບໍ່ສຳເລັດ', 'error');
      return false;
    }
    setState(data.state);
    notify(`ຍ້າຍ ${data.movedCount} ລາຍການໄປໃຫ້ໂຕະປາຍທາງຈ່າຍແລ້ວ`, 'success');
    return true;
  };

  const handleAssignItemFor = async (payload: {
    payerTableId: string;
    targetTableId: string;
    menuItemId?: string;
    customName?: string;
    unitPrice?: number;
    quantity: number;
  }): Promise<boolean> => {
    if (guardLocked()) return false;
    const res = await fetch(`/api/tables/${payload.payerTableId}/assign-item-for`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) {
      notify(data.error || 'ສັ່ງລາຍການໃຫ້ໂຕະອື່ນບໍ່ສຳເລັດ', 'error');
      return false;
    }
    setState(data.state);
    notify(`ເພີ່ມລາຍການແລ້ວ: ${data.noteTag}`, 'success');
    return true;
  };

  const handlePayCombined = async (payload: {
    tableIds: string[];
    payerLabel?: string;
    paymentMethod: 'CASH' | 'TRANSFER' | 'SPLIT' | 'DEBT';
    bank?: BankCode;
    cashAmount?: number;
    transferAmount?: number;
    debtAmount?: number;
    customerName?: string;
    customerPhone?: string;
    note?: string;
  }): Promise<boolean> => {
    if (guardLocked()) return false;
    const res = await fetch('/api/tables/pay-combined', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) {
      notify(data.error || 'ປິດບິນລວມບໍ່ສຳເລັດ', 'error');
      return false;
    }
    setState(data.state);
    playPaymentChime();
    notify('ບັນທຶກການຈ່າຍແທນ/ລວມບິນສຳເລັດແລ້ວ', 'success');
    return true;
  };

  const handleSponsorPartial = async (payload: {
    tableIds: string[];
    amount: number;
    paymentMethod: 'CASH' | 'TRANSFER';
    bank?: BankCode;
    payerTableId?: string;
    customerName?: string;
    note?: string;
    putOnPayerBill?: boolean;
  }): Promise<boolean> => {
    if (guardLocked()) return false;
    const res = await fetch('/api/tables/sponsor-partial', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) {
      notify(data.error || 'ບັນທຶກຈ່າຍຊ່ວຍບາງສ່ວນບໍ່ສຳເລັດ', 'error');
      return false;
    }
    setState(data.state);
    playPaymentChime();
    notify(
      `ບັນທຶກຈ່າຍຊ່ວຍບາງສ່ວນ ${formatLak(data.receipt.totalAmount)} ແລ້ວ`,
      'success'
    );
    return true;
  };

  const handleRecordManualReceipt = async (payload: {
    customerName?: string;
    description?: string;
    amount: number;
    paymentMethod: 'CASH' | 'TRANSFER';
    bank?: BankCode;
    note?: string;
  }): Promise<boolean> => {
    if (guardLocked()) return false;
    try {
      const res = await fetch('/api/receipts/manual', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        notify(data.error || 'ລົງບັນຊີຮັບເງິນບໍ່ສຳເລັດ', 'error');
        return false;
      }
      setState(data.state);
      playPaymentChime();
      notify(
        `ບັນທຶກຮັບ${payload.paymentMethod === 'CASH' ? 'ເງິນສົດ' : `ໂອນ ${payload.bank || ''}`} ${formatLak(
          data.receipt.totalAmount
        )} ແລ້ວ`,
        'success'
      );
      return true;
    } catch {
      notify('ເກີດຂໍ້ຜິດພາດໃນການບັນທຶກ', 'error');
      return false;
    }
  };

  const handlePosSlipUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !activeTable || guardLocked()) return;
    setSlipUploading(true);
    try {
      const { base64, mimeType } = await fileToDataUrl(file);
      const res = await fetch('/api/payments/verify-slip', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: base64,
          mimeType,
          tableId: activeTable.tableId,
          autoCheckout: false,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify(data.error || 'ກວດສະລິບບໍ່ສຳເລັດ', 'error');
        return;
      }
      if (data.state) setState(data.state);
      notify(
        `AI ອ່ານສະລິບ ${data.transfer.bank} (${formatLak(data.transfer.amount)}) ແລ້ວ — ກະລຸນາກົດຢືນຢັນປິດບິນ`,
        'info'
      );
    } catch {
      notify('ອ່ານສະລິບຂັດຂ້ອງ', 'error');
    } finally {
      setSlipUploading(false);
    }
  };

  const handleAddCustomDish = async (e: React.FormEvent) => {
    e.preventDefault();
    if (guardLocked() || !activeTable || savingCustomDish) return;
    const price = parseNumberInput(customDishPrice);
    if (!customDishName.trim() || !Number.isFinite(price) || price < 0) {
      notify('ກະລຸນາໃສ່ຊື່ອາຫານ ແລະ ລາຄາ', 'error');
      return;
    }

    setSavingCustomDish(true);
    try {
      if (customDishSaveToMenu) {
        await fetch('/api/menu', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: customDishName.trim(),
            category: 'custom',
            price,
            styleHint: customDishImageHint.trim() || undefined,
          }),
        });
      }

      const res = await fetch(`/api/tables/${activeTable.tableId}/items`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customName: customDishName.trim(),
          unitPrice: price,
          quantity: 1,
        }),
      });
      if (res.ok) {
        setState(await res.json());
        setCustomDishName('');
        setCustomDishImageHint('');
        setCustomDishModal(false);
        notify('ເພີ່ມເມນູຕາມສັ່ງໃສ່ບິນແລ້ວ', 'success');
      }
    } finally {
      setSavingCustomDish(false);
    }
  };

  const handleSelectBank = async (bank: BankCode) => {
    if (guardLocked()) return;
    const res = await fetch('/api/customer-display', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ selectedBank: bank }),
    });
    if (res.ok) setState(await res.json());
  };

  const handleClearLatestPayment = async () => {
    const res = await fetch('/api/customer-display', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clearLatestPayment: true }),
    });
    if (res.ok) setState(await res.json());
  };

  const executeMatchTransfer = async (transferId: string, tableId: string) => {
    if (guardLocked()) return;
    const res = await fetch(`/api/payments/${transferId}/match`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tableId,
        customerName: checkoutCustomerName.trim() || undefined,
        note: checkoutNote.trim() || undefined,
      }),
    });
    const data = await res.json();
    if (res.ok) {
      setState(data.state);
      setQrCheckoutOpen(false);
      setCheckoutCustomerName('');
      setCheckoutNote('');
      playPaymentChime();
      notify('ຕັດຍອດເຂົ້າບິນສຳເລັດແລ້ວ', 'success');
    }
  };

  const handleMatchTransfer = async (transferId: string, tableId: string) => {
    if (guardLocked()) return;
    const tx = state?.transfers.find((t) => t.id === transferId);
    const tbl = state?.tables.find((t) => t.tableId === tableId);
    setConfirmPayment({
      title: `ຢືນຢັນຕັດຍອດເງິນໂອນ${tx?.bank ? ` (${tx.bank})` : ''}`,
      subtitle: tbl?.label || tableId,
      amount: tx?.amount || (tbl ? computeBillSummary(tbl).netDue : 0),
      tone: 'emerald',
      details: [
        { label: 'ໂຕະ / ຄິວ', value: tbl?.label || tableId },
        ...(tx?.bank ? [{ label: 'ທະນາຄານ', value: tx.bank }] : []),
        ...(tx?.referenceId ? [{ label: 'ເລກອ້າງອີງ', value: tx.referenceId }] : []),
        ...(tx?.senderName ? [{ label: 'ຜູ້ໂອນ', value: tx.senderName }] : []),
      ],
      question: 'ເຫັນລາຍການໂອນເຂົ້າຄົບ ແລະ ກົງກັບຍອດບິນແລ້ວບໍເຈົ້າ? ແນ່ໃຈທີ່ຈະບັນທຶກບິນເຂົ້າລະບົບບໍ?',
      confirmLabel: 'ຢືນຢັນປິດບິນ',
      onConfirm: () => executeMatchTransfer(transferId, tableId),
    });
  };

  const executeRecordTableDebt = async () => {
    if (guardLocked() || !activeTable || activeTable.items.length === 0 || savingCredit) return;
    if (!creditCustomerName.trim()) {
      notify('ກະລຸນາໃສ່ຊື່ລູກຄ້າທີ່ຕິດໜີ້', 'error');
      return;
    }
    setSavingCredit(true);
    try {
      const res = await fetch(`/api/tables/${activeTable.tableId}/credit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerName: creditCustomerName.trim(),
          customerPhone: creditCustomerPhone.trim() || undefined,
          dueDate: creditDueDate.trim() || undefined,
          note: creditNote.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify(data.error || 'ບັນທຶກຕິດໜີ້ບໍ່ສຳເລັດ', 'error');
        return;
      }
      setState(data.state);
      setCreditModalOpen(false);
      setCreditCustomerName('');
      setCreditCustomerPhone('');
      setCreditDueDate('');
      setCreditNote('');
      if (isTakeawayTableId(activeTable.tableId) && activeTable.tableId !== 'TAKEAWAY') {
        setSelectedTableId('TAKEAWAY');
      }
      notify(
        `ບັນທຶກບິນຕິດໜີ້ (${data.debt.customerName}: ${formatLak(data.debt.totalAmount)}) ແລ້ວ`,
        'success'
      );
    } finally {
      setSavingCredit(false);
    }
  };

  const handleRecordTableDebt = (e: React.FormEvent) => {
    e.preventDefault();
    if (guardLocked() || !activeTable || activeTable.items.length === 0 || savingCredit) return;
    if (!creditCustomerName.trim()) {
      notify('ກະລຸນາໃສ່ຊື່ລູກຄ້າທີ່ຕິດໜີ້', 'error');
      return;
    }
    setConfirmPayment({
      title: 'ຢືນຢັນບັນທຶກບິນຕິດໜີ້',
      subtitle: activeTable.label,
      amount: activeTableTotal,
      amountLabel: 'ຍອດຕິດໜີ້',
      tone: 'amber',
      details: [
        { label: 'ໂຕະ / ຄິວ', value: activeTable.label },
        { label: 'ຊື່ລູກຄ້າ', value: creditCustomerName.trim() },
        ...(creditCustomerPhone.trim()
          ? [{ label: 'ເບີໂທ', value: creditCustomerPhone.trim() }]
          : []),
        ...(creditDueDate.trim()
          ? [{ label: 'ກຳນົດມື້ຈ່າຍ', value: creditDueDate.trim() }]
          : []),
        ...(creditNote.trim() ? [{ label: 'ໝາຍເຫດ', value: creditNote.trim() }] : []),
      ],
      question: 'ກວດຂໍ້ມູນລູກຄ້າຕິດໜີ້ຄົບຖ້ວນແລ້ວບໍເຈົ້າ? ແນ່ໃຈທີ່ຈະບັນທຶກບິນຕິດໜີ້ເຂົ້າລະບົບບໍ?',
      confirmLabel: 'ຢືນຢັນບັນທຶກຕິດໜີ້',
      onConfirm: executeRecordTableDebt,
    });
  };

  const handleAddTakeawayQueue = async () => {
    if (guardLocked()) return;
    try {
      const res = await fetch('/api/tables/takeaway/new', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        notify(data.error || 'ເພີ່ມຄິວກັບບ້ານບໍ່ສຳເລັດ', 'error');
        return;
      }
      setState(data.state);
      if (data.table?.tableId) {
        setSelectedTableId(data.table.tableId);
        notify(`ເປີດຄິວ ${data.table.label} ແລ້ວ`, 'success');
      }
    } catch {
      notify('ເພີ່ມຄິວກັບບ້ານບໍ່ສຳເລັດ', 'error');
    }
  };

  const handlePayDebt = async (
    debtId: string,
    paymentMethod: 'CASH' | 'TRANSFER',
    bank?: BankCode
  ) => {
    if (guardLocked()) return;
    const res = await fetch(`/api/debts/${debtId}/pay`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paymentMethod, bank }),
    });
    const data = await res.json();
    if (!res.ok) {
      notify(data.error || 'ຮັບຊຳລະໜີ້ບໍ່ສຳເລັດ', 'error');
      return;
    }
    setState(data.state);
    playPaymentChime();
    notify(
      `ຮັບຊຳລະໜີ້ (${data.debt.customerName}) ${formatLak(data.receipt.totalAmount)} ສຳເລັດ!`,
      'success'
    );
  };

  const handleCopyDisplayUrl = async (mode: 'customer' | 'transfers' | 'menu') => {
    const url = `${window.location.origin}/?mode=${mode}`;
    const label = mode === 'customer' ? '1 (ບິນ)' : mode === 'transfers' ? '2 (ເງິນໂອນ)' : '3 (ເມນູ)';
    try {
      await navigator.clipboard.writeText(url);
      notify(
        `ກັອບປີ້ລິ້ງຈໍ ${label} ແລ້ວ — ວາງໃນໜ້າຕ່າງ Browser ໃໝ່ເພື່ອລາກໄປຈໍທີ 2/3`,
        'success'
      );
    } catch {
      const ta = document.createElement('textarea');
      ta.value = url;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
        notify(
          `ກັອບປີ້ລິ້ງຈໍ ${label} ແລ້ວ — ວາງໃນໜ້າຕ່າງ Browser ໃໝ່ເພື່ອລາກໄປຈໍທີ 2/3`,
          'success'
        );
      } catch {
        notify(`ລິ້ງຈໍ ${label}: ${url}`, 'info');
      } finally {
        document.body.removeChild(ta);
      }
    }
  };

  const handleExternalScreenClick = (mode: 'customer' | 'transfers' | 'menu') => {
    const url = `${window.location.origin}/?mode=${mode}`;
    const label = mode === 'customer' ? '1 (ບິນ)' : mode === 'transfers' ? '2 (ເງິນໂອນ)' : '3 (ເມນູ)';
    let inIframe = false;
    try {
      inIframe = window.self !== window.top;
    } catch {
      inIframe = true;
    }
    if (!inIframe) return;

    const copySilently = async () => {
      try {
        await navigator.clipboard.writeText(url);
      } catch {
        const ta = document.createElement('textarea');
        ta.value = url;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        try {
          document.execCommand('copy');
        } catch {
          // ignore
        } finally {
          document.body.removeChild(ta);
        }
      }
    };
    void copySilently();
    notify(
      `ກັອບປີ້ລິ້ງຈໍ ${label} ແລ້ວ — ຖ້າ AI Studio ບລັອກບໍ່ໃຫ້ເດັ້ງໜ້າຕ່າງແຍກ ໃຫ້ເປີດໃນ Chrome/Edge (Win+P Extend) ແລ້ວລາກໄປຈໍ 2/3 ແລະ ກົດ F11 ເຕັມຈໍ`,
      'info'
    );
  };

  const handleActivateInstall = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch('/api/license/activate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passcode: installCodeInput }),
    });
    const data = await res.json();
    if (!res.ok) {
      notify(data.error || 'ລະຫັດອະນຸຍາດຕິດຕັ້ງບໍ່ຖືກຕ້ອງ', 'error');
      return;
    }
    setInstallCodeInput('');
    setState(data.state);
    notify('ເປີດໃຊ້ງານແອັບສຳເລັດແລ້ວ', 'success');
  };

  const handleDismissWarning = async (day: number) => {
    const res = await fetch('/api/license/dismiss-warning', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ day }),
    });
    if (res.ok) setState(await res.json());
  };

  if (loading || !state) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F8F9FA] text-sm text-slate-500">
        ກຳລັງໂຫຼດລະບົບ POS...
      </div>
    );
  }

  // First-time Install Lock Gate
  if (state.license.requireInstallGate && !state.license.installed) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F8F9FA] p-6">
        {toast && (
          <div
            className={`fixed bottom-5 right-5 z-50 flex items-center gap-2.5 rounded-xl border px-4 py-3 text-sm font-medium shadow-lg ${
              toast.tone === 'success'
                ? 'border-emerald-200 bg-emerald-600 text-white'
                : toast.tone === 'error'
                  ? 'border-red-200 bg-red-600 text-white'
                  : 'border-slate-200 bg-slate-900 text-white'
            }`}
          >
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{toast.msg}</span>
          </div>
        )}
        <form
          onSubmit={handleActivateInstall}
          className="w-full max-w-md space-y-5 rounded-xl border border-slate-200 bg-white p-7"
        >
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-slate-900 text-white">
              <Lock className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-bold text-slate-900">
                ລະຫັດອະນຸຍາດຕິດຕັ້ງແອັບ
              </h1>
              <p className="text-xs text-slate-500">
                ລະຫັດເຄື່ອງ: <span className="font-mono font-semibold">{state.license.deviceId}</span>
              </p>
            </div>
          </div>
          <p className="text-sm text-slate-600">
            ແອັບນີ້ຕ້ອງໃຊ້ລະຫັດອະນຸຍາດຈາກຜູ້ສ້າງກ່ອນເລີ່ມຕົ້ນນຳໃຊ້ (ຜູ້ສ້າງສາມາດກວດເບິ່ງ ຫຼື ຕັ້ງລະຫັດໃໝ່ໄດ້ໃນໜ້າ ຕັ້ງຄ່າ &gt; ກ່ຽວກັບລະບົບ &gt; ປັບປຸງລະບົບ).
          </p>
          <div className="relative">
            <input
              type={showInstallCode ? 'text' : 'password'}
              autoFocus
              value={installCodeInput}
              onChange={(e) => setInstallCodeInput(e.target.value)}
              placeholder="ປ້ອນລະຫັດຜູ້ສ້າງ..."
              className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 pr-10 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
            />
            <button
              type="button"
              onClick={() => setShowInstallCode((v) => !v)}
              aria-label={showInstallCode ? 'ເຊື່ອງລະຫັດ' : 'ສະແດງລະຫັດ'}
              className="absolute inset-y-0 right-0 flex items-center px-3 text-slate-400 hover:text-slate-700"
            >
              {showInstallCode ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
          <button
            type="submit"
            className="w-full rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700"
          >
            ຢືນຢັນການຕິດຕັ້ງ
          </button>
        </form>
      </div>
    );
  }

  // Dedicated Full-Screen Display Windows (3 Real-Time Synchronized Screens)
  if (isStandaloneCustomer) {
    return (
      <CustomerDisplay
        state={state}
        standalone={true}
        isLocked={isLocked}
        onGuardLocked={guardLocked}
        onSelectBank={handleSelectBank}
        onClearLatestPayment={handleClearLatestPayment}
        onMatchTransfer={handleMatchTransfer}
        onStateUpdate={setState}
        onNotify={notify}
      />
    );
  }

  if (isStandaloneTransfers) {
    return (
      <TransferMonitorDisplay
        state={state}
        soundEnabled={transferSoundEnabled}
        onToggleSound={() =>
          saveAudioRoutingSettings({ transferScreenAudioEnabled: !transferSoundEnabled })
        }
      />
    );
  }

  if (isStandaloneMenu) {
    return <MenuBoardDisplay state={state} />;
  }

  const activeQrProfile =
    state.settings.qrProfiles.find((q) => q.bank === state.customerDisplay.selectedBank) ||
    state.settings.qrProfiles[0];
  const unMatchedTransfers = state.transfers.filter((t) => t.status === 'new');
  const menuDisplayLang: MenuDisplayLang = state.settings.menuDisplayLanguage || 'lo';
  const billDisplayLang: MenuDisplayLang =
    state.settings.billDisplayLanguage || state.settings.menuDisplayLanguage || 'lo';
  const unpaidDebtsCount = (state.debts || []).filter((d) => d.status === 'unpaid').length;

  const unsavedDraft = customDishModal || customDishName.trim() !== ''
    ? { has: true, label: 'ຟອມເພີ່ມເມນູຕາມສັ່ງ' }
    : creditModalOpen || creditCustomerName.trim() !== ''
      ? { has: true, label: 'ຟອມບັນທຶກຕິດໜີ້' }
      : qrCheckoutOpen
        ? { has: true, label: 'ໜ້າຈໍຊຳລະເງິນຜ່ານ QR' }
        : settingsDirty.dirty
          ? { has: true, label: settingsDirty.label || 'ຟອມຕັ້ງຄ່າທີ່ກຳລັງແກ້ໄຂ' }
          : { has: false, label: '' };

  const logoSrc =
    state.settings.shopLogoDataUrl || '/src/assets/images/shop_logo_emblem_1797500080699.jpg';

  if (!firebaseSync.user && !offlineBypass) {
    return (
      <CloudLoginGate
        shopName={state.settings.shopName}
        logoSrc={logoSrc}
        projectId={firebaseProjectMeta.projectId}
        databaseId={firebaseProjectMeta.firestoreDatabaseId}
        authReady={firebaseSync.authReady}
        signingIn={signingIn}
        error={loginError}
        onSignInGoogle={handleGateSignIn}
        onContinueOffline={handleContinueOffline}
      />
    );
  }

  return (
    <>
      {/* Toast Notification (always visible across HomeHub, Workspace, and Overlays) */}
      {toast && (
        <div
          className={`fixed bottom-5 right-5 z-50 flex items-center gap-2.5 rounded-xl border px-4 py-3 text-sm font-medium shadow-lg ${
            toast.tone === 'success'
              ? 'border-emerald-200 bg-emerald-600 text-white'
              : toast.tone === 'error'
                ? 'border-red-200 bg-red-600 text-white'
                : 'border-slate-200 bg-slate-900 text-white'
          }`}
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{toast.msg}</span>
        </div>
      )}

      {/* Voice/Direct Full-Screen Display Overlay (Screen 1 / 2 / 3) */}
      {activeScreenOverlay && (
        <div className="fixed inset-0 z-40 overflow-y-auto bg-[#F8F9FA]">
          <div className="sticky top-0 z-50 flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3 shadow-sm sm:px-8">
            <div className="flex flex-wrap items-center gap-1.5 rounded-lg bg-slate-100 p-1">
              {(
                [
                  ['customer', 'ຈໍ 1: ບິນລູກຄ້າ & QR'],
                  ['transfers', 'ຈໍ 2: ເງິນໂອນ'],
                  ['menu', 'ຈໍ 3: ເມນູອອນລາຍ'],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setActiveScreenOverlay(mode)}
                  className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                    activeScreenOverlay === mode
                      ? 'bg-emerald-600 text-white shadow-sm'
                      : 'text-slate-700 hover:bg-white hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleCopyDisplayUrl(activeScreenOverlay)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
              >
                <Copy className="h-3.5 w-3.5" />
                ກັອບປີ້ລິ້ງຈໍແຍກ (2/3)
              </button>
              <a
                href={`/?mode=${activeScreenOverlay}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50"
              >
                <ExternalLink className="h-3.5 w-3.5 text-emerald-600" />
                ເປີດແຍກໜ້າຕ່າງໃໝ່
              </a>
              <button
                type="button"
                onClick={() => setActiveScreenOverlay(null)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
              >
                <X className="h-3.5 w-3.5" />
                ປິດຈໍນີ້
              </button>
            </div>
          </div>
          {activeScreenOverlay === 'customer' && (
            <CustomerDisplay
              state={state}
              standalone={true}
              isLocked={isLocked}
              onGuardLocked={guardLocked}
              onSelectBank={handleSelectBank}
              onClearLatestPayment={handleClearLatestPayment}
              onMatchTransfer={handleMatchTransfer}
              onStateUpdate={setState}
              onNotify={notify}
              onOpenDisplayScreen={(mode) => setActiveScreenOverlay(mode)}
              onCloseStandalone={() => setActiveScreenOverlay(null)}
            />
          )}
          {activeScreenOverlay === 'transfers' && (
            <TransferMonitorDisplay
              state={state}
              soundEnabled={transferSoundEnabled}
              onToggleSound={() =>
                saveAudioRoutingSettings({ transferScreenAudioEnabled: !transferSoundEnabled })
              }
              onCloseStandalone={() => setActiveScreenOverlay(null)}
            />
          )}
          {activeScreenOverlay === 'menu' && (
            <MenuBoardDisplay
              state={state}
              onSwitchScreen={(mode) => setActiveScreenOverlay(mode)}
              onCloseStandalone={() => setActiveScreenOverlay(null)}
            />
          )}
        </div>
      )}

      <div
        className={
          showHomeHub
            ? 'flex min-h-screen flex-col bg-[linear-gradient(180deg,#FFAD5A_0%,#F26A1E_52%,#8E1D0A_100%)] text-white'
            : 'min-h-screen bg-[#F8F9FA] text-slate-900'
        }
      >
        {showHomeHub ? (
          <HomeHubHeader
            state={state}
            isLocked={isLocked}
            voiceSlotRef={state.settings.voiceAssistantEnabled ? handleHeaderVoiceSlotRef : undefined}
            userEmail={firebaseSync.user?.email ?? null}
            userPhotoUrl={firebaseSync.user?.photoURL ?? null}
            cloudSyncing={firebaseSync.syncing}
            offlineMode={!firebaseSync.user && offlineBypass}
            onSignOut={handleCloudSignOut}
            onRequestSignIn={handleRequestSignIn}
            onOpenOwnerShare={() => setOwnerShareOpen(true)}
          />
        ) : (
          /* Strict 3-Zone Workspace Top Bar */
          <header className="sticky top-0 z-30 border-b border-slate-200 bg-white">
            <div
              className={`mx-auto flex items-center justify-between gap-8 px-4 py-3 ${
                activeTab === 'settings' ? 'max-w-none sm:px-8' : 'max-w-[1440px] sm:px-6'
              }`}
            >
              {/* Zone 1: Logo + Single-line Wordmark */}
              <div className="flex items-center gap-3 shrink-0">
                <button
                  type="button"
                  onClick={() => setActiveTab('pos')}
                  className="flex items-center gap-2 text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
                >
                  <img
                    src={logoSrc}
                    alt={state.settings.shopName}
                    referrerPolicy="no-referrer"
                    className="h-7 w-7 rounded-md border border-slate-200 object-cover"
                  />
                  <span>{state.settings.shopName}</span>
                </button>
              </div>

              {/* Zone 2: Home Hub Button directly before POS Nav Link */}
              <nav className="flex items-center gap-5 overflow-x-auto text-sm font-medium text-slate-600">
                <button
                  type="button"
                  onClick={() => setShowHomeHub(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-800 transition-colors hover:border-slate-300 hover:bg-slate-100 whitespace-nowrap shrink-0"
                >
                  <Home className="h-3.5 w-3.5 text-emerald-600" />
                  <span>ໜ້າຫຼັກ</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!guardLocked()) {
                      setSelectedTableId('');
                      setActiveTab('pos');
                    }
                  }}
                  className={`border-b-2 py-1 transition-colors whitespace-nowrap shrink-0 ${
                    activeTab === 'pos'
                      ? 'border-emerald-600 text-slate-900'
                      : 'border-transparent hover:text-slate-900'
                  }`}
                >
                  ໜ້າຮ້ານ
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!guardLocked()) setActiveTab('customer');
                  }}
                  className={`border-b-2 py-1 transition-colors whitespace-nowrap shrink-0 ${
                    activeTab === 'customer'
                      ? 'border-emerald-600 text-slate-900'
                      : 'border-transparent hover:text-slate-900'
                  }`}
                >
                  ຈໍລູກຄ້າ &amp; QR
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!guardLocked()) setActiveTab('receipts');
                  }}
                  className={`border-b-2 py-1 transition-colors whitespace-nowrap shrink-0 ${
                    activeTab === 'receipts'
                      ? 'border-emerald-600 text-slate-900'
                      : 'border-transparent hover:text-slate-900'
                  }`}
                >
                  {unpaidDebtsCount > 0 ? `ປະຫວັດບິນ & ໜີ້ (${unpaidDebtsCount})` : 'ປະຫວັດບິນ & ໜີ້'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (isLocked) setSettingsSubTab('about');
                    setActiveTab('settings');
                  }}
                  className={`border-b-2 py-1 transition-colors whitespace-nowrap shrink-0 ${
                    activeTab === 'settings'
                      ? 'border-emerald-600 text-slate-900'
                      : 'border-transparent hover:text-slate-900'
                  }`}
                >
                  ຕັ້ງຄ່າ
                </button>
              </nav>

              {/* Zone 3: Voice Header Slot + Multi-Screen Launcher */}
              <div className="relative flex items-center gap-2 shrink-0">
                {state.settings.voiceAssistantEnabled && (
                  <div ref={handleHeaderVoiceSlotRef} className="inline-flex items-center" />
                )}
                <button
                  type="button"
                  onClick={() => setScreensMenuOpen((v) => !v)}
                  className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  <Monitor className="h-3.5 w-3.5" />
                  ເປີດຈໍແຍກ (3 ຈໍ)
                  <ChevronDown className="h-3.5 w-3.5" />
                </button>

                {screensMenuOpen && (
                  <>
                    <div
                      className="fixed inset-0 z-40"
                      onClick={() => setScreensMenuOpen(false)}
                    />
                    <div className="fixed right-3 top-16 z-50 w-80 max-w-[calc(100vw-1.5rem)] max-h-[calc(100vh-5rem)] overflow-y-auto rounded-xl border border-slate-200 bg-white p-3 shadow-xl space-y-2 sm:absolute sm:right-0 sm:top-full sm:mt-2">
                      <button
                        type="button"
                        onClick={() => {
                          setScreensMenuOpen(false);
                          setShowHomeHub(true);
                        }}
                        className="flex w-full items-center justify-between rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-900 hover:bg-emerald-100"
                      >
                        <span className="inline-flex items-center gap-2">
                          <Home className="h-4 w-4 text-emerald-700" />
                          ກັບຄືນໜ້າຫຼັກ (Home Hub)
                        </span>
                        <span className="text-[11px] font-medium text-emerald-700">ໜ້າລວມເມນູ</span>
                      </button>

                      <div className="px-1 pt-1 text-xs font-semibold text-slate-500">
                        ເປີດແຍກໜ້າຕ່າງລຽວທາມ (ລາກໄປຈໍທີ 2/3 ໄດ້):
                      </div>
                      {(
                        [
                          ['customer', 'ຈໍທີ 1: ຈໍບິນລູກຄ້າ & QR ໂອນ', 'ສະແດງລາຍການບິນ ແລະ QR ທະນາຄານ'],
                          ['transfers', 'ຈໍທີ 2: ຈໍເງິນໂອນເຂົ້າລຽວທາມ', 'ແຈ້ງເຕືອນຍອດເງິນໂອນເຂົ້າທັນທີ'],
                          ['menu', 'ຈໍທີ 3: ຈໍສະແດງລາຍການເມນູ', 'ໂຊເມນູ & ລາຄາອັບເດດອັດຕະໂນມັດ'],
                        ] as const
                      ).map(([mode, title, desc]) => (
                        <div
                          key={mode}
                          className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 p-2 hover:bg-slate-50"
                        >
                          <a
                            href={`/?mode=${mode}`}
                            target={`mhp_screen_${mode}`}
                            rel="noopener noreferrer"
                            onClick={() => {
                              setScreensMenuOpen(false);
                              handleExternalScreenClick(mode);
                            }}
                            className="min-w-0 flex-1"
                          >
                            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                              <ExternalLink className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                              <span className="truncate">{title}</span>
                            </div>
                            <div className="mt-0.5 truncate text-[11px] text-slate-500">{desc}</div>
                          </a>
                          <button
                            type="button"
                            onClick={() => void handleCopyDisplayUrl(mode)}
                            title="ກັອບປີ້ລິ້ງໄປວາງໃນຈໍທີ 2/3"
                            className="rounded-md border border-slate-200 bg-white p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 shrink-0"
                          >
                            <Copy className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))}
                      <p className="px-1 pt-1 text-[11px] text-slate-400">
                        ກົດຊື່ຈໍເພື່ອເປີດໜ້າຕ່າງແຍກສຳລັບ Win+P (Extend) ແລ້ວລາກໄປຈໍ 2/3 — ໃນ AI Studio ໃຫ້ໃຊ້ Copy ລິ້ງເປີດໃນ Chrome/Edge.
                      </p>
                    </div>
                  </>
                )}
              </div>
            </div>
          </header>
        )}

        {/* Single Persistent Voice Assistant (only mounted when enabled in Settings) */}
        {state.settings.voiceAssistantEnabled && (
          <VoiceBar
            assistantName={state.settings.assistantName}
            assistantVoice={state.settings.assistantVoice || 'Kore'}
            assistantReplyLanguage={state.settings.assistantReplyLanguage || 'lo-LA'}
            activeTableId={selectedTableId}
            activeCheckoutModal={
              qrCheckoutOpen
                ? 'qr_checkout'
                : cashCheckoutOpen
                  ? 'cash_checkout'
                  : splitPaymentOpen
                    ? 'split_payment'
                    : creditModalOpen
                      ? 'credit'
                      : null
            }
            speakReply={state.settings.voiceSpeakReply}
            autoQuotaSaver={state.settings.autoQuotaSaver ?? false}
            isLocked={isLocked}
            compact={showHomeHub || activeTab !== 'pos'}
            headerSlotEl={headerVoiceSlotEl}
            onGuardLocked={guardLocked}
            onStateUpdate={setState}
            onSelectTableFromVoice={(tbl) => setSelectedTableId(tbl)}
            onUiDirectives={handleUiDirectives}
            onVoiceActivity={markWorkspaceActive}
            onSaveVoiceConfig={handleSaveVoiceConfig}
            onOpenVoiceSettings={() => {
              if (!guardLocked()) {
                setShowHomeHub(false);
                setSettingsSubTab('shop');
                setActiveTab('settings');
              }
            }}
            onNotify={notify}
          />
        )}

        {ownerShareOpen && (
          <OwnerMobileShareModal
            onClose={() => setOwnerShareOpen(false)}
            onNotify={notify}
            userEmail={firebaseSync.user?.email ?? null}
          />
        )}

        {showHomeHub ? (
          <HomeHub
            state={state}
            isLocked={isLocked}
            hasUnsavedDraft={unsavedDraft.has}
            unsavedDraftLabel={unsavedDraft.label}
            cloudSyncing={firebaseSync.syncing}
            onBackupDatabase={async () => {
              if (!firebaseSync.user) {
                const res = await firebaseSync.signInGoogle();
                if (res.ok) notify('Backup Cloud ສຳເລັດແລ້ວ', 'success');
                else if (res.error) notify(res.error, 'error');
                return;
              }
              const res = await firebaseSync.syncNow(state);
              if (res.ok) notify('Backup ຂໍ້ມູນສຳເລັດ!', 'success');
              else if (res.error) notify(res.error, 'error');
            }}
            onResumeDraft={() => {
              lastInteractionRef.current = Date.now();
              setShowHomeHub(false);
            }}
            onNavigate={handleHomeHubNavigate}
            onExternalScreenClick={handleExternalScreenClick}
            onCopyDisplayUrl={handleCopyDisplayUrl}
            onDismissWarning={handleDismissWarning}
          />
        ) : (
          /* Main Workspace Content Container */
          <main
            className={
              activeTab === 'settings'
                ? 'w-full max-w-none space-y-5 px-4 py-4 sm:px-8'
                : 'mx-auto max-w-[1440px] space-y-5 px-4 py-4 sm:px-6'
            }
          >
            {/* Expired Lock Banner (still lets user inspect & click Settings -> About -> ປັບປຸງລະບົບ) */}
            {isLocked && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
                <div className="flex items-center gap-2.5">
                  <Lock className="h-5 w-5 shrink-0 text-red-600" />
                  <span>
                    <strong>
                      {state.license.clockTampered
                        ? 'ກວດພົບການປ່ຽນແປງເວລາເຄື່ອງ!'
                        : 'ໝົດອາຍຸການໃຊ້ງານແລ້ວ!'}
                    </strong>{' '}
                    ປຸ່ມທັງໝົດຖືກລັອກ ຍົກເວັ້ນ ຕັ້ງຄ່າ &gt; ກ່ຽວກັບລະບົບ &gt; ປັບປຸງລະບົບ.
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSettingsSubTab('about');
                    setActiveTab('settings');
                  }}
                  className="rounded-lg bg-red-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-red-700 whitespace-nowrap"
                >
                  ໄປທີ່ ປັບປຸງລະບົບ
                </button>
              </div>
            )}

            {/* Trial Warning Banner (still allows normal play/operation) */}
            {!isLocked && state.license.activeWarningMessage && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">
                <div className="flex items-center gap-2.5">
                  <AlertTriangle className="h-5 w-5 shrink-0 text-amber-600" />
                  <span>{state.license.activeWarningMessage}</span>
                </div>
                <button
                  type="button"
                  onClick={() => handleDismissWarning(state.license.activeWarningDay || 0)}
                  className="rounded-lg border border-amber-300 bg-white px-3 py-1 text-xs font-medium text-amber-900 hover:bg-amber-100 whitespace-nowrap"
                >
                  ຮັບຊາບ · ໃຊ້ງານຕໍ່
                </button>
              </div>
            )}

        {/* TAB 1: POS & TABLES */}
        {activeTab === 'pos' && (
          <div className={`space-y-5 ${isLocked ? 'opacity-75' : ''}`}>

            {/* Table Selector Strip (Takeaway queues pinned first + quick +ຄິວ button for multiple takeaway buyers) */}
            <div
              ref={setTableStripEl}
              className="scrollbar-hide flex items-center gap-2 overflow-x-auto pb-1"
            >
              {(() => {
                const sortedTables = sortTablesTakeawayFirst(state.tables);
                const takeawayTables = sortedTables.filter((tbl) => isTakeawayTableId(tbl.tableId));
                const totalTa = takeawayTables.length;
                const lastTaId = takeawayTables[takeawayTables.length - 1]?.tableId;
                return sortedTables.map((t) => {
                  const tSummary = computeBillSummary(t);
                  const total = tSummary.netDue;
                  const count = t.items.reduce((s, it) => s + it.quantity, 0);
                  const isOccupied = t.items.length > 0;
                  const isSelected = t.tableId === selectedTableId;
                  const isTakeaway = isTakeawayTableId(t.tableId);
                  const displayLabel = formatTakeawayDisplayLabel(t.tableId, t.label, totalTa);
                  return (
                    <React.Fragment key={t.tableId}>
                      <button
                        type="button"
                        onClick={() => {
                          if (!guardLocked()) setSelectedTableId(t.tableId);
                        }}
                        className={`flex min-w-[116px] flex-col items-start rounded-xl border px-3 py-2 text-left transition-colors shrink-0 ${
                          isSelected && isOccupied
                            ? 'border-emerald-700 bg-emerald-600 text-white shadow-sm'
                            : isSelected
                              ? 'border-emerald-600 bg-emerald-50/80 text-emerald-950'
                              : isOccupied
                                ? 'border-amber-400 bg-amber-100/75 text-amber-950 hover:border-amber-500'
                                : isTakeaway
                                  ? 'border-sky-300 bg-sky-50/70 text-sky-950 hover:border-sky-400'
                                  : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                        }`}
                      >
                        <div className="flex w-full items-center justify-between gap-2 text-xs font-semibold">
                          <span className="whitespace-nowrap">{displayLabel}</span>
                          <span
                            className={`text-[11px] font-semibold ${
                              isSelected && isOccupied
                                ? 'text-emerald-100'
                                : isOccupied
                                  ? 'text-amber-800'
                                  : isTakeaway
                                    ? 'text-sky-600'
                                    : 'text-slate-400'
                            }`}
                          >
                            {isOccupied ? `ບໍ່ວ່າງ (${count})` : isTakeaway ? 'ກັບບ້ານ' : 'ວ່າງ'}
                          </span>
                        </div>
                        <div
                          className={`mt-1 font-mono-nums text-xs font-bold ${
                            isSelected && isOccupied
                              ? 'text-white'
                              : isOccupied
                                ? 'text-amber-950'
                                : 'text-slate-400'
                          }`}
                        >
                          {isOccupied ? formatLak(total) : '0 ₭'}
                        </div>
                      </button>
                      {t.tableId === lastTaId && (
                        <button
                          type="button"
                          onClick={handleAddTakeawayQueue}
                          title="ເພີ່ມຄິວລູກຄ້າຊື້ກັບບ້ານຄົນຕໍ່ໄປ (ຜູ້ທີ 2, 3, 4...)"
                          className="flex min-w-[92px] flex-col items-center justify-center rounded-xl border border-dashed border-sky-400 bg-sky-50/50 px-2.5 py-2 text-sky-800 transition-colors hover:bg-sky-100/80 shrink-0"
                        >
                          <Plus className="h-4 w-4 text-sky-700" />
                          <span className="mt-0.5 text-[10px] font-bold whitespace-nowrap">
                            + ຄິວກັບບ້ານ
                          </span>
                        </button>
                      )}
                    </React.Fragment>
                  );
                });
              })()}
            </div>

            {/* 2-Column POS Split (expands full width when no table/bill is selected) */}
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 items-start">
              {/* Left: Menu Categories & Compact Grid */}
              <div
                className={`space-y-3 ${
                  activeTable || unMatchedTransfers.length > 0
                    ? 'lg:col-span-8 xl:col-span-9'
                    : 'lg:col-span-12'
                }`}
              >
                {!activeTable && (
                  <div className="flex items-center justify-between gap-3 rounded-xl border border-sky-200 bg-sky-50/70 px-4 py-2.5 text-xs font-medium text-sky-900">
                    <span>
                      ຍັງບໍ່ໄດ້ເລືອກ ຊື້ກັບບ້ານ ຫຼື ໂຕະ — ກົດເລືອກດ້ານເທິງ (ຫຼື ສັ່ງດ້ວຍສຽງ) ເພື່ອສະແດງບິນ
                    </span>
                  </div>
                )}
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-200/70 p-1">
                    {(
                      [
                        ['all', 'ທັງໝົດ'],
                        ...state.categories.map((c) => [c.id, c.label] as const),
                      ] as const
                    ).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => {
                          if (!guardLocked()) setMenuCategory(key);
                        }}
                        className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                          menuCategory === key
                            ? 'bg-white text-slate-900 shadow-sm'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <label
                      title="ພາສາຊື່ເມນູ &amp; ບິນເທົ່ານັ້ນ"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700"
                    >
                      <Languages className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                      <select
                        value={menuDisplayLang}
                        disabled={switchingMenuLang}
                        onChange={(e) =>
                          handleChangeMenuDisplayLanguage(e.target.value as MenuDisplayLang)
                        }
                        className="bg-transparent text-xs font-semibold text-slate-800 focus:outline-none disabled:opacity-50"
                      >
                        {MENU_DISPLAY_LANG_OPTIONS.map((opt) => (
                          <option key={opt.code} value={opt.code}>
                            ເມນູ: {opt.label}
                          </option>
                        ))}
                      </select>
                    </label>

                    <button
                      type="button"
                      onClick={() => {
                        if (guardLocked()) return;
                        if (!activeTable) {
                          notify('ກະລຸນາເລືອກ ຊື້ກັບບ້ານ ຫຼື ໂຕະ ກ່ອນສັ່ງເມນູ', 'info');
                          return;
                        }
                        setCustomDishModal(true);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
                    >
                      <Plus className="h-3.5 w-3.5 text-emerald-600" />
                      ສັ່ງເມນູຕາມສັ່ງ (ພິເສດ)
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
                  {filteredMenu.map((item) => {
                    const displayName = getLocalizedMenuName(item, menuDisplayLang);
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => handleAddMenuItem(item)}
                        className="group flex flex-col overflow-hidden rounded-lg border border-slate-200 bg-white text-left transition-colors hover:border-emerald-600"
                      >
                        <div className="relative aspect-[16/10] w-full overflow-hidden bg-slate-100">
                          {item.imageUrl ? (
                            <img
                              src={item.imageUrl}
                              alt={displayName}
                              referrerPolicy="no-referrer"
                              className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
                            />
                          ) : (
                            <div className="flex h-full w-full items-center justify-center bg-slate-100 text-slate-400">
                              <UtensilsCrossed className="h-5 w-5" />
                            </div>
                          )}
                        </div>
                        <div className="flex flex-1 flex-col justify-between p-2">
                          <div className="text-xs font-semibold leading-snug text-slate-900 line-clamp-2">
                            {displayName}
                          </div>
                          <div className="mt-1.5 font-mono-nums text-xs font-bold text-emerald-700">
                            {formatLak(item.price)}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Right: Active Table Bill & Real-Time Transfers */}
              {(activeTable || unMatchedTransfers.length > 0) && (
              <div className="space-y-4 lg:col-span-4 xl:col-span-3 lg:sticky lg:top-20">
                {/* Live Unmatched Transfer Alert */}
                {unMatchedTransfers.length > 0 && (
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-emerald-900">
                        ມີເງິນໂອນເຂົ້າໃໝ່ {unMatchedTransfers[0].bank}
                      </span>
                      <span className="font-mono-nums text-sm font-bold text-emerald-700">
                        +{formatLak(unMatchedTransfers[0].amount)}
                      </span>
                    </div>
                    <div className="mt-1 text-xs text-emerald-800">
                      ເລກອ້າງອີງ: {unMatchedTransfers[0].referenceId}
                    </div>
                    <div className="mt-2.5 flex flex-wrap gap-2">
                      {activeTable && activeTable.items.length > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            handleMatchTransfer(unMatchedTransfers[0].id, activeTable.tableId)
                          }
                          className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                        >
                          ຕັດຍອດໃສ່ {activeTable.label}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          if (!guardLocked()) setActiveTab('customer');
                        }}
                        className="rounded-lg border border-emerald-300 bg-white px-3 py-1.5 text-xs font-medium text-emerald-900 hover:bg-emerald-100"
                      >
                        ເບິ່ງທັງໝົດ
                      </button>
                    </div>
                  </div>
                )}

                {/* Active Table Bill Panel */}
                {activeTable && (
                  <div className="rounded-xl border border-slate-200 bg-white p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                      <div>
                        <div className="text-xs text-slate-500">ບິນປັດຈຸບັນ</div>
                        <h2 className="text-lg font-bold text-slate-900">{activeTable.label}</h2>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {/* Independent Bill-Only Translate Button */}
                        <label
                          title="ແປພາສາສະເພາະໃນບິນ (ບໍ່ປ່ຽນພາສາເມນູ/ແອັບ)"
                          className="inline-flex items-center gap-1 rounded-lg border border-sky-200 bg-sky-50 px-2 py-1 text-[11px] font-semibold text-sky-900"
                        >
                          <Languages className="h-3.5 w-3.5 text-sky-700 shrink-0" />
                          <select
                            value={billDisplayLang}
                            disabled={switchingBillLang}
                            onChange={(e) =>
                              handleChangeBillDisplayLanguage(e.target.value as MenuDisplayLang)
                            }
                            className="bg-transparent text-[11px] font-semibold text-sky-950 focus:outline-none disabled:opacity-50"
                          >
                            {MENU_DISPLAY_LANG_OPTIONS.map((opt) => (
                              <option key={opt.code} value={opt.code}>
                                ບິນ: {opt.label}
                              </option>
                            ))}
                          </select>
                        </label>
                        <button
                          type="button"
                          onClick={() => handleSyncCustomerScreen(activeTable.tableId, false)}
                          className="rounded-lg border border-slate-200 px-2 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                        >
                          ສົ່ງຂຶ້ນຈໍ
                        </button>
                        <button
                          type="button"
                          onClick={() => setSelectedTableId('')}
                          title="ຊ້ອນບິນ (ກັບໄປໜ້າຍັງບໍ່ທັນເລືອກໂຕະ)"
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
                        >
                          <EyeOff className="h-3.5 w-3.5 text-slate-500 shrink-0" />
                          <span>ຊ້ອນບິນ</span>
                        </button>
                        {activeTable.items.length > 0 && (
                          <button
                            type="button"
                            onClick={handleClearTable}
                            className="rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                            title="ລ້າງໂຕະ"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    </div>

                    {/* 4 Direct Table Action Buttons on one single compact row */}
                    <div className="mt-2.5 grid grid-cols-4 gap-1 border-b border-slate-100 pb-2.5">
                      {(
                        [
                          [
                            'merge',
                            'ໂຮມໂຕະ',
                            'ຍ້າຍ/ໂຮມໂຕະ',
                            ArrowRightLeft,
                            'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100',
                            'text-emerald-600',
                          ],
                          [
                            'combined',
                            'ລວມບິນ',
                            'ຈ່າຍແທນ/ລວມບິນ',
                            Users,
                            'border-blue-200 bg-blue-50 text-blue-800 hover:bg-blue-100',
                            'text-blue-600',
                          ],
                          [
                            'items',
                            'ຍ້າຍເມນູ',
                            'ຍ້າຍ/ສັ່ງເມນູ',
                            UtensilsCrossed,
                            'border-violet-200 bg-violet-50 text-violet-800 hover:bg-violet-100',
                            'text-violet-600',
                          ],
                          [
                            'sponsor',
                            'ຈ່າຍຊ່ວຍ',
                            'ຈ່າຍຊ່ວຍບາງສ່ວນ',
                            HandCoins,
                            'border-sky-200 bg-sky-50 text-sky-800 hover:bg-sky-100',
                            'text-sky-600',
                          ],
                        ] as const
                      ).map(([tabId, shortLabel, fullTitle, Icon, btnCls, iconCls]) => (
                        <button
                          key={tabId}
                          type="button"
                          title={fullTitle}
                          onClick={() => {
                            if (guardLocked()) return;
                            setTableActionsTab(tabId);
                            setTableActionsOpen(true);
                          }}
                          className={`inline-flex items-center justify-center gap-1 rounded-lg border px-1 py-1.5 text-[10px] font-bold leading-tight transition-colors whitespace-nowrap ${btnCls}`}
                        >
                          <Icon className={`h-3 w-3 shrink-0 ${iconCls}`} />
                          <span>{shortLabel}</span>
                        </button>
                      ))}
                    </div>

                    {activeTable.items.length === 0 ? (
                      <div className="py-12 text-center text-sm text-slate-400">
                        ກົດເລືອກເມນູດ້ານຊ້າຍ ຫຼື ໃຊ້ສຽງສັ່ງ “{state.settings.assistantName}...”
                      </div>
                    ) : (
                      <div
                        data-voice-scroll="bill"
                        className="mt-3 max-h-[300px] overflow-y-auto pr-1 space-y-2"
                      >
                        {(() => {
                          const grouped = groupBillItemsByOrigin(activeTable.items);
                          return grouped.groups.map((grp) => (
                            <div
                              key={grp.key}
                              className={
                                grouped.hasGrouping
                                  ? 'rounded-lg border border-slate-200/80 bg-slate-50/40 px-2 py-1'
                                  : ''
                              }
                            >
                              {grouped.hasGrouping && (
                                <div className="flex items-center justify-between border-b border-slate-200/70 pb-1 mb-0.5 text-[10px] font-bold">
                                  <span className="text-slate-700">{grp.label}</span>
                                  <span className="font-mono-nums text-slate-600">
                                    {formatLak(grp.subtotal)}
                                  </span>
                                </div>
                              )}
                              <div className="divide-y divide-slate-100">
                                {grp.items.map((item) => (
                                  <div
                                    key={item.id}
                                    className="flex items-center justify-between gap-2 py-2 text-sm"
                                  >
                                    <div className="min-w-0 flex-1">
                                      <div className="truncate font-medium text-slate-900">
                                        {getLocalizedOrderItemName(item, state.menu, billDisplayLang)}
                                      </div>
                                      <div className="font-mono-nums text-xs text-slate-500">
                                        {formatLak(item.unitPrice)}
                                      </div>
                                      {item.note && (
                                        <div
                                          className={`mt-0.5 inline-block rounded px-1.5 py-0.5 text-[10px] font-semibold ${getItemNoteBadgeClass(
                                            item.note
                                          )}`}
                                        >
                                          {item.note}
                                        </div>
                                      )}
                                    </div>

                                    <div className="flex items-center gap-1 shrink-0">
                                      <button
                                        type="button"
                                        onClick={() => handleAdjustItemQty(item.id, -1)}
                                        className="flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
                                      >
                                        <Minus className="h-3.5 w-3.5" />
                                      </button>
                                      <span className="w-5 text-center font-mono-nums text-sm font-semibold">
                                        {item.quantity}
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() => handleAdjustItemQty(item.id, 1)}
                                        className="flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
                                      >
                                        <Plus className="h-3.5 w-3.5" />
                                      </button>
                                    </div>

                                    <div className="w-20 text-right font-mono-nums text-xs font-bold text-slate-900 shrink-0">
                                      {formatLak(item.unitPrice * item.quantity)}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>
                          ));
                        })()}
                      </div>
                    )}

                    {/* Bill Summary + Always-Visible Direct Discount Control + Prepaid Notes */}
                    <div className="mt-4 border-t border-slate-200 pt-3 space-y-2">
                      {activeTable.items.length > 0 && (
                        <>
                          <div className="flex items-center justify-between text-xs text-slate-500">
                            <span>ລວມລາຍການ</span>
                            <span className="font-mono-nums">{formatLak(activeBillSummary.subtotal)}</span>
                          </div>

                          {/* Plain Summary Rows for Discount: read-only % default + instant auto-deducting ₭ input */}
                          <form onSubmit={(e) => e.preventDefault()} className="space-y-1.5">
                            <div className="flex items-center justify-between text-xs text-slate-500">
                              <span>
                                ສ່ວນຫຼຸດ % ({activeBillSummary.percentDiscountValue}%)
                              </span>
                              <span
                                className={`font-mono-nums ${
                                  activeBillSummary.percentDiscountAmount > 0
                                    ? 'text-amber-700'
                                    : 'text-slate-500'
                                }`}
                              >
                                {activeBillSummary.percentDiscountAmount > 0
                                  ? `-${formatLak(activeBillSummary.percentDiscountAmount)}`
                                  : '0 ₭'}
                              </span>
                            </div>
                            <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                              <label htmlFor="bill-kip-discount-input" className="whitespace-nowrap">
                                ສ່ວນຫຼຸດ ₭
                              </label>
                              <div className="flex items-center justify-end gap-1">
                                <input
                                  id="bill-kip-discount-input"
                                  type="text"
                                  inputMode="numeric"
                                  value={kipDiscountInput}
                                  onChange={(e) => handleKipDiscountChange(e.target.value)}
                                  placeholder="0"
                                  className="w-32 sm:w-36 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-right font-mono-nums text-base font-bold text-slate-900 focus:border-emerald-500 focus:outline-none"
                                />
                                {parseNumberInput(kipDiscountInput) > 0 && (
                                  <button
                                    type="button"
                                    onClick={handleClearKipDiscount}
                                    title="ລ້າງສ່ວນຫຼຸດ ₭"
                                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded border border-slate-200 bg-white text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                                  >
                                    <X className="h-3.5 w-3.5" />
                                  </button>
                                )}
                              </div>
                            </div>
                          </form>

                          {/* Prepaid / Sponsor Partial Payments */}
                          {activeBillSummary.prepaidAmount > 0 && (
                            <div className="space-y-0.5 rounded-lg bg-sky-50/80 px-2.5 py-1.5 text-[11px] text-sky-900">
                              <div className="flex justify-between font-semibold">
                                <span>ຈ່າຍຊ່ວຍແລ້ວ</span>
                                <span className="font-mono-nums">
                                  -{formatLak(activeBillSummary.prepaidAmount)}
                                </span>
                              </div>
                              {(activeTable.prepaidNotes || []).map((n, idx) => (
                                <div key={idx} className="text-[10px] text-sky-800">
                                  • {n}
                                </div>
                              ))}
                            </div>
                          )}
                        </>
                      )}

                      <div className="flex items-center justify-between pt-1">
                        <span className="text-sm font-medium text-slate-600">ຍອດຕ້ອງຊຳລະ</span>
                        <span className="font-mono-nums text-2xl font-bold text-slate-900">
                          {formatLak(activeTableTotal)}
                        </span>
                      </div>

                      {/* Row 1: 3 Primary Payment Buttons on One Single Row */}
                      <div className="mt-3 grid grid-cols-3 gap-1.5">
                        <button
                          type="button"
                          disabled={activeTable.items.length === 0}
                          onClick={handleOpenCashCheckout}
                          className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2 py-2.5 text-xs font-semibold text-slate-900 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap"
                        >
                          <Banknote className="h-4 w-4 shrink-0 text-emerald-600" />
                          <span>ເງິນສົດ</span>
                        </button>
                        <button
                          type="button"
                          disabled={activeTable.items.length === 0}
                          onClick={() => handleSyncCustomerScreen(activeTable.tableId, true)}
                          className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-2 py-2.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-40 whitespace-nowrap"
                        >
                          <QrCode className="h-4 w-4 shrink-0" />
                          <span>QR/ໂອນ</span>
                        </button>
                        <button
                          type="button"
                          disabled={activeTable.items.length === 0}
                          onClick={() => {
                            if (!guardLocked()) setCreditModalOpen(true);
                          }}
                          className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50/80 px-2 py-2.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-40 whitespace-nowrap"
                        >
                          <ClipboardList className="h-4 w-4 shrink-0 text-amber-700" />
                          <span>ຕິດໜີ້</span>
                        </button>
                      </div>

                      {/* Row 2: Split Payment + Cancel Bill Buttons */}
                      <div className="mt-1.5 grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          disabled={activeTable.items.length === 0}
                          title="ແຍກຈ່າຍ (ສົດ / ໂອນ / ຕິດໜີ້)"
                          onClick={() => {
                            if (!guardLocked()) {
                              setSplitPaymentPrefill(null);
                              setSplitPaymentOpen(true);
                            }
                          }}
                          className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-indigo-300 bg-indigo-50/80 px-2.5 py-2 text-xs font-semibold text-indigo-900 hover:bg-indigo-100 disabled:opacity-40 whitespace-nowrap"
                        >
                          <Split className="h-3.5 w-3.5 shrink-0 text-indigo-700" />
                          <span>ແຍກຈ່າຍ</span>
                        </button>
                        <button
                          type="button"
                          disabled={activeTable.items.length === 0}
                          title="ຍົກເລີກບິນ (ລ້າງລາຍການທັງໝົດຂອງໂຕະນີ້)"
                          onClick={() => {
                            if (!guardLocked()) {
                              setCancelBillConfirmOpen(true);
                            }
                          }}
                          className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-rose-300 bg-rose-50/80 px-2.5 py-2 text-xs font-semibold text-rose-800 hover:bg-rose-100 disabled:opacity-40 whitespace-nowrap"
                        >
                          <XCircle className="h-3.5 w-3.5 shrink-0 text-rose-600" />
                          <span>ຍົກເລີກບິນ</span>
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 2: CUSTOMER DISPLAY & QR */}
        {activeTab === 'customer' && (
          <CustomerDisplay
            state={state}
            standalone={false}
            isLocked={isLocked}
            onGuardLocked={guardLocked}
            onSelectBank={handleSelectBank}
            onClearLatestPayment={handleClearLatestPayment}
            onMatchTransfer={handleMatchTransfer}
            onStateUpdate={setState}
            onNotify={notify}
            onExternalScreenClick={handleExternalScreenClick}
          />
        )}

        {/* TAB 3: RECEIPTS & CREDIT LEDGER */}
        {activeTab === 'receipts' && (
          <ReceiptsView
            receipts={state.receipts}
            debts={state.debts || []}
            menu={state.menu}
            menuDisplayLanguage={billDisplayLang}
            ledgerTab={receiptsLedgerTab}
            onChangeLedgerTab={setReceiptsLedgerTab}
            viewReceiptId={voiceReceiptId}
            onClearViewReceiptId={() => setVoiceReceiptId(null)}
            onGuardLocked={guardLocked}
            onPayDebt={handlePayDebt}
            onRecordManualReceipt={handleRecordManualReceipt}
          />
        )}

        {/* TAB 4: SETTINGS (kept mounted to preserve unsaved inputs when switching tabs or idle-returning to HomeHub) */}
        <div className={activeTab === 'settings' ? 'block' : 'hidden'}>
          <SettingsView
            state={state}
            subTab={settingsSubTab}
            onChangeSubTab={setSettingsSubTab}
            onGuardLocked={guardLocked}
            onStateUpdate={setState}
            onDirtyChange={handleSettingsDirtyChange}
            onNotify={notify}
            cloudSync={{
              userEmail: firebaseSync.user?.email || null,
              syncing: firebaseSync.syncing,
              restoring: firebaseSync.restoring,
              lastSyncedAt: firebaseSync.lastSyncedAt,
              projectId: firebaseProjectMeta.projectId,
              summary: firebaseSync.cloudSummary,
              error: firebaseSync.syncError,
              rulesWarning: firebaseSync.rulesWarning,
              onSignIn: async () => {
                const res = await firebaseSync.signInGoogle();
                if (res.ok) notify('ເຊື່ອມຕໍ່ Firebase Cloud ສຳເລັດແລ້ວ', 'success');
                else if (res.error) notify(res.error, 'error');
              },
              onSignOut: async () => {
                await firebaseSync.signOutGoogle();
                notify('ອອກຈາກບັນຊີ Google ແລ້ວ', 'info');
              },
              onSyncNow: async (overrideState?: PosStatePayload) => {
                const res = await firebaseSync.syncNow(overrideState || state);
                if (!overrideState) {
                  if (res.ok) notify('ຊິ້ງຂໍ້ມູນຂຶ້ນ Firebase Firestore ສຳເລັດ!', 'success');
                  else if (res.error) notify(res.error, 'error');
                }
              },
              onRestoreNow: async () => {
                const res = await firebaseSync.restoreNow();
                if (res.ok) {
                  notify(
                    res.restored
                      ? 'ກູ້ຄືນຂໍ້ມູນຈາກ Firebase Cloud ສຳເລັດແລ້ວ!'
                      : 'ຂໍ້ມູນໃນເຄື່ອງເປັນອັນລ່າສຸດຕົງກັບ Cloud ແລ້ວ',
                    'success'
                  );
                } else if (res.error) {
                  notify(res.error, 'error');
                }
              },
            }}
          />
            </div>
          </main>
        )}

      {/* Credit / Debt Recording Modal */}
      {creditModalOpen && activeTable && (
        <DraggableModal
          title={`ບັນທຶກບິນຕິດໜີ້ (${activeTable.label})`}
          subtitle={
            <span className="font-mono-nums font-bold text-amber-800">
              ຍອດຕິດໜີ້: {formatLak(activeTableTotal)}
            </span>
          }
          maxWidthClass="max-w-md"
          onClose={() => setCreditModalOpen(false)}
          bodyClassName="p-5"
        >
          <form onSubmit={handleRecordTableDebt} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-700">
                ຊື່ລູກຄ້າທີ່ຕິດໜີ້ *
              </label>
              <input
                type="text"
                autoFocus
                required
                value={creditCustomerName}
                onChange={(e) => setCreditCustomerName(e.target.value)}
                placeholder="ເຊັ່ນ: ທ້າວສົມພອນ, ເອື້ອຍແກ້ວ..."
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700">
                ເບີໂທ (ຖ້າມີ / ຂ້າມໄດ້)
              </label>
              <input
                type="text"
                value={creditCustomerPhone}
                onChange={(e) => setCreditCustomerPhone(e.target.value)}
                placeholder="020 xxxx xxxx"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono-nums text-sm text-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700">
                ກຳນົດມື້ທີ່ຈະມາຈ່າຍ (ຖ້າມີ / ຂ້າມໄດ້)
              </label>
              <input
                type="date"
                value={creditDueDate}
                onChange={(e) => setCreditDueDate(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono-nums text-sm text-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700">
                ໝາຍເຫດ (ຖ້າມີ)
              </label>
              <input
                type="text"
                value={creditNote}
                onChange={(e) => setCreditNote(e.target.value)}
                placeholder="ເຊັ່ນ: ນັດມາຈ່າຍມື້ອື່ນ"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCreditModalOpen(false)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
              >
                ຍົກເລີກ
              </button>
              <button
                type="submit"
                disabled={savingCredit}
                className="rounded-lg bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
              >
                {savingCredit ? 'ກຳລັງບັນທຶກ...' : 'ຢືນຢັນຕິດໜີ້'}
              </button>
            </div>
          </form>
        </DraggableModal>
      )}

      {/* Custom Dish Modal */}
      {customDishModal && (
        <DraggableModal
          title={`ເພີ່ມເມນູຕາມສັ່ງ (${activeTable?.label || ''})`}
          maxWidthClass="max-w-md"
          onClose={() => setCustomDishModal(false)}
          bodyClassName="p-5"
        >
          <form onSubmit={handleAddCustomDish} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-700">ຊື່ອາຫານ / ເຄື່ອງດື່ມ</label>
              <input
                type="text"
                autoFocus
                value={customDishName}
                onChange={(e) => setCustomDishName(e.target.value)}
                placeholder="ເຊັ່ນ: ເຂົ້າປຽກພິເສດໃສ່ໄຂ່ 2 ໜ່ວຍ"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700">ລາຄາ (ກີບ)</label>
              <input
                type="text"
                inputMode="numeric"
                value={customDishPrice}
                onChange={(e) => setCustomDishPrice(formatNumberWithCommas(e.target.value))}
                placeholder="0"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono-nums text-sm text-slate-900"
              />
            </div>
            <label className="flex items-center gap-2 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={customDishSaveToMenu}
                onChange={(e) => setCustomDishSaveToMenu(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-emerald-600"
              />
              <span>ບັນທຶກໄວ້ໃນເມນູຫຼັກນຳ</span>
            </label>
            {customDishSaveToMenu && (
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  ຄຳສັ່ງລັກສະນະຮູບເມນູໃໝ່ (ຖ້າມີ)
                </label>
                <input
                  type="text"
                  value={customDishImageHint}
                  onChange={(e) => setCustomDishImageHint(e.target.value)}
                  placeholder="ເຊັ່ນ: ໃສ່ຖ້ວຍເຊລາມິກ, ມີໄຂ່ 2 ໜ່ວຍ..."
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-900"
                />
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCustomDishModal(false)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
              >
                ຍົກເລີກ
              </button>
              <button
                type="submit"
                disabled={savingCustomDish}
                className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {savingCustomDish ? 'ກຳລັງບັນທຶກ & ສ້າງຮູບ...' : 'ເພີ່ມໃສ່ບິນ'}
              </button>
            </div>
          </form>
        </DraggableModal>
      )}

      {/* Cash Payment Confirmation Modal (with Customer Name & Note) */}
      {cashCheckoutOpen && activeTable && (
        <DraggableModal
          title={
            <span className="font-mono-nums">ຍອດຮັບ: {formatLak(activeTableTotal)}</span>
          }
          subtitle={`ຮັບເງິນສົດ · ${activeTable.label}`}
          maxWidthClass="max-w-md"
          onClose={() => setCashCheckoutOpen(false)}
          bodyClassName="p-5"
        >
          <form onSubmit={handleConfirmCashCheckout} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-700">
                ຊື່ລູກຄ້າ / ຜູ້ຈ່າຍເງິນ (ລົງບັນຊີໄວ້ໃນປະຫວັດ — ປະວ່າງໄດ້)
              </label>
              <input
                type="text"
                autoFocus
                value={checkoutCustomerName}
                onChange={(e) => setCheckoutCustomerName(e.target.value)}
                placeholder="ເຊັ່ນ: ທ້າວສົມພອນ, ລູກຄ້າປະຈຳ..."
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">ໝາຍເຫດ (ຖ້າມີ)</label>
              <input
                type="text"
                value={checkoutNote}
                onChange={(e) => setCheckoutNote(e.target.value)}
                placeholder="ໝາຍເຫດເພີ່ມເຕີມ..."
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCashCheckoutOpen(false)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
              >
                ຍົກເລີກ
              </button>
              <button
                type="submit"
                disabled={checkingOut}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                <Banknote className="h-4 w-4" />
                {checkingOut ? 'ກຳລັງບັນທຶກ...' : 'ຢືນຢັນຮັບເງິນສົດ'}
              </button>
            </div>
          </form>
        </DraggableModal>
      )}

      {/* Quick QR Payment + Slip Verification Modal inside POS */}
      {qrCheckoutOpen && activeTable && (
        <DraggableModal
          title={
            <span className="font-mono-nums">ຍອດຕ້ອງໂອນ: {formatLak(activeTableTotal)}</span>
          }
          subtitle={activeTable.label}
          maxWidthClass="max-w-lg"
          onClose={() => setQrCheckoutOpen(false)}
          bodyClassName="space-y-5 p-5"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-600">ເລືອກທະນາຄານ QR:</span>
            <div className="flex gap-1 rounded-lg bg-slate-100 p-1">
              {state.settings.qrProfiles.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => handleSelectBank(p.bank)}
                  className={`rounded-md px-3 py-1 text-xs font-semibold ${
                    activeQrProfile?.bank === p.bank
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600'
                  }`}
                >
                  {p.bank}
                </button>
              ))}
            </div>
          </div>

          {activeQrProfile?.qrImageDataUrl ? (
            <div className="flex flex-col items-center rounded-xl border border-slate-200 bg-slate-50 p-4">
              <img
                src={activeQrProfile.qrImageDataUrl}
                alt={`QR ${activeQrProfile.bank}`}
                referrerPolicy="no-referrer"
                className="max-h-60 rounded-lg bg-white p-2 object-contain"
              />
              <div className="mt-2 font-mono-nums text-xs text-slate-600">
                {activeQrProfile.bank} · {activeQrProfile.accountNumber}
              </div>
            </div>
          ) : (
            <LocalQrCode
              value={`${activeQrProfile?.bank || 'BCEL'} | ${activeQrProfile?.accountName || state.settings.shopName} | ${activeQrProfile?.accountNumber || ''}${activeTableTotal > 0 ? ` | ${activeTableTotal} LAK` : ''}`}
              size={200}
              title={`QR ຂໍ້ມູນບັນຊີ · ${activeQrProfile?.bank || 'BCEL'}`}
              subtitle={activeQrProfile?.accountNumber || ''}
              note="ສ້າງ QR ໃນເຄື່ອງຟຣີ (Offline) — ອັບໂຫຼດຮູບ QR ແອັບທະນາຄານແທ້ໄດ້ໃນ ຕັ້ງຄ່າ > QR ທະນາຄານ"
            />
          )}

          {/* Optional Payer Name + Note for Bank Transfer Receipt */}
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-slate-700">
                ຊື່ລູກຄ້າ / ຜູ້ໂອນ (ຖ້າມີ)
              </label>
              <input
                type="text"
                value={checkoutCustomerName}
                onChange={(e) => setCheckoutCustomerName(e.target.value)}
                placeholder="ເຊັ່ນ: ນາງແກ້ວ..."
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700">ໝາຍເຫດ (ຖ້າມີ)</label>
              <input
                type="text"
                value={checkoutNote}
                onChange={(e) => setCheckoutNote(e.target.value)}
                placeholder="ໝາຍເຫດ..."
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-900"
              />
            </div>
          </div>

          {/* Real-time transfer arrived notification inside checkout modal */}
          {state.customerDisplay.latestPayment && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-sm">
              <div className="flex items-center justify-between font-bold text-emerald-900">
                <span>ໄດ້ຮັບເງິນໂອນ {state.customerDisplay.latestPayment.bank} ແລ້ວ!</span>
                <span className="font-mono-nums">
                  +{formatLak(state.customerDisplay.latestPayment.amount)}
                </span>
              </div>
              <div className="mt-2 flex items-center justify-between">
                <span className="text-xs text-emerald-800">
                  {state.customerDisplay.latestPayment.referenceId}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    handleMatchTransfer(
                      state.customerDisplay.latestPayment!.id,
                      activeTable.tableId
                    )
                  }
                  className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                >
                  ຢືນຢັນປິດບິນໂຕະນີ້
                </button>
              </div>
            </div>
          )}

          <div className="space-y-2.5 border-t border-slate-100 pt-3">
            <label className="flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-800 hover:bg-slate-50">
              <Upload className="h-4 w-4 text-emerald-600" />
              <span>
                {slipUploading
                  ? 'AI ກຳລັງກວດສະລິບ...'
                  : 'ແນບສະລິບ BCEL / LDB / JDB (AI ອ່ານ & ບັນທຶກບິນ)'}
              </span>
              <input
                type="file"
                accept="image/*"
                disabled={slipUploading}
                onChange={handlePosSlipUpload}
                className="hidden"
              />
            </label>

            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                disabled={checkingOut}
                onClick={() => handleCheckoutTransferManual('BCEL')}
                className="inline-flex items-center justify-center gap-1 rounded-lg bg-slate-900 px-2.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                <CreditCard className="h-3.5 w-3.5 shrink-0" />
                <span>ໂອນ BCEL</span>
              </button>
              <button
                type="button"
                disabled={checkingOut}
                onClick={() => handleCheckoutTransferManual('LDB')}
                className="inline-flex items-center justify-center gap-1 rounded-lg bg-slate-900 px-2.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                <ImageIcon className="h-3.5 w-3.5 shrink-0" />
                <span>ໂອນ LDB</span>
              </button>
              <button
                type="button"
                disabled={checkingOut}
                onClick={() => handleCheckoutTransferManual('JDB')}
                className="inline-flex items-center justify-center gap-1 rounded-lg bg-slate-900 px-2.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                <CreditCard className="h-3.5 w-3.5 shrink-0" />
                <span>ໂອນ JDB</span>
              </button>
            </div>
          </div>
        </DraggableModal>
      )}

      {/* Expired Lock Modal Alert (when clicking any button while expired) */}
      {lockedModalOpen && (
        <DraggableModal
          title="ບໍ່ສາມາດໃຊ້ການໄດ້ ຈົ່ງຕໍ່ອາຍຸແອັບ"
          maxWidthClass="max-w-sm"
          onClose={() => setLockedModalOpen(false)}
          bodyClassName="space-y-4 p-6 text-center"
        >
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-red-50 text-red-600">
            <Lock className="h-6 w-6" />
          </div>
          <p className="text-sm text-slate-600">
            {state.license.clockTampered
              ? 'ກວດພົບການປ່ຽນແປງເວລາຂອງເຄື່ອງ. ກະລຸນາໃຫ້ຜູ້ສ້າງເຂົ້າໄປປັບປຸງລະບົບ.'
              : `ຄົບກຳນົດການໃຊ້ງານ ${state.license.totalDays} ວັນແລ້ວ. ກະລຸນາເຂົ້າ ຕັ້ງຄ່າ > ກ່ຽວກັບລະບົບ > ປັບປຸງລະບົບ ເພື່ອຕໍ່ອາຍຸ.`}
          </p>
          <div className="flex gap-2 pt-2">
            <button
              type="button"
              onClick={() => setLockedModalOpen(false)}
              className="flex-1 rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
            >
              ປິດ
            </button>
            <button
              type="button"
              onClick={() => {
                setLockedModalOpen(false);
                setSettingsSubTab('about');
                setActiveTab('settings');
              }}
              className="flex-1 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800"
            >
              ໄປປັບປຸງລະບົບ
            </button>
          </div>
        </DraggableModal>
      )}
      {/* Split Payment Modal (Cash + Transfer + Debt simultaneously) */}
      <SplitPaymentModal
        open={splitPaymentOpen}
        table={activeTable}
        prefill={splitPaymentPrefill}
        onClose={() => {
          setSplitPaymentOpen(false);
          setSplitPaymentPrefill(null);
        }}
        onConfirm={handleSplitCheckout}
      />

      {/* Multi-Table Operations & Sponsor Payment Modal */}
      <TableActionsModal
        open={tableActionsOpen}
        initialTab={tableActionsTab}
        activeTable={activeTable}
        tables={state.tables}
        menu={state.menu}
        menuDisplayLanguage={billDisplayLang}
        onClose={() => setTableActionsOpen(false)}
        onMergeTables={handleMergeTables}
        onMoveItems={handleMoveItems}
        onAssignItemFor={handleAssignItemFor}
        onPayCombined={handlePayCombined}
        onSponsorPartial={handleSponsorPartial}
      />

      {/* Global Mandatory Confirmation Modal for ALL Payments & Debts */}
      {confirmPayment && (
        <ConfirmPaymentModal
          open={Boolean(confirmPayment)}
          title={confirmPayment.title}
          subtitle={confirmPayment.subtitle}
          amount={confirmPayment.amount}
          amountLabel={confirmPayment.amountLabel}
          details={confirmPayment.details}
          question={confirmPayment.question}
          confirmLabel={confirmPayment.confirmLabel}
          tone={confirmPayment.tone}
          busy={confirmingPayment}
          onCancel={() => {
            if (!confirmingPayment) setConfirmPayment(null);
          }}
          onConfirm={() => {
            if (confirmingPayment) return;
            setConfirmingPayment(true);
            void confirmPayment
              .onConfirm()
              .finally(() => {
                setConfirmingPayment(false);
                setConfirmPayment(null);
              });
          }}
        />
      )}

      {/* Confirm Cancel Bill Modal */}
      {cancelBillConfirmOpen && activeTable && (
        <ConfirmPaymentModal
          open={cancelBillConfirmOpen}
          title={`ຍົກເລີກບິນ ${activeTable.label}`}
          subtitle="ລາຍການອາຫານ ແລະ ສ່ວນຫຼຸດທັງໝົດໃນບິນນີ້ຈະຖືກລ້າງອອກ"
          amount={activeTableTotal}
          amountLabel="ຍອດບິນທີ່ຈະຍົກເລີກ"
          details={[
            { label: 'ໂຕະ', value: activeTable.label },
            {
              label: 'ຈຳນວນລາຍການ',
              value: `${activeTable.items.reduce((s, it) => s + it.quantity, 0)} ລາຍການ`,
            },
          ]}
          question={`ຢືນຢັນການຍົກເລີກບິນ ${activeTable.label} ບໍ?`}
          confirmLabel="ຢືນຢັນຍົກເລີກບິນ"
          tone="amber"
          onCancel={() => setCancelBillConfirmOpen(false)}
          onConfirm={() => {
            setCancelBillConfirmOpen(false);
            void handleClearTable();
          }}
        />
      )}

      </div>
    </>
  );
}
