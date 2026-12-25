import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Pencil,
  Plus,
  QrCode,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import type {
  BankCode,
  MenuCategory,
  MenuDisplayLang,
  MenuItem,
  PosStatePayload,
  QrProfile,
  ReplyLanguageCode,
} from '../types/pos';
import { REPLY_LANGUAGE_OPTIONS } from './VoiceBar';
import type { CloudSnapshotSummary } from '../hooks/useFirebaseSync';
import {
  fileToDataUrl,
  formatLak,
  formatNumberWithCommas,
  parseNumberInput,
} from '../utils/audio';
import { getLocalizedMenuName, MENU_DISPLAY_LANG_OPTIONS } from '../utils/menuLang';
import { AudioRoutingPanel } from './AudioRoutingPanel';
import { DraggableModal } from './DraggableModal';
import { LocalQrCode } from './LocalQrCode';
import { OwnerMobileShareCard } from './OwnerMobileShareCard';
import { PWAInstallButton } from './PWAInstallButton';
import { VoiceMemoryPanel } from './VoiceMemoryPanel';

interface SettingsViewProps {
  state: PosStatePayload;
  subTab: 'shop' | 'qr' | 'menu' | 'tables' | 'about';
  onChangeSubTab: (tab: 'shop' | 'qr' | 'menu' | 'tables' | 'about') => void;
  onGuardLocked: () => boolean;
  onStateUpdate: (nextState: PosStatePayload) => void;
  onDirtyChange?: (dirty: boolean, label?: string) => void;
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
  cloudSync?: {
    userEmail: string | null;
    syncing: boolean;
    restoring?: boolean;
    lastSyncedAt: string | null;
    projectId: string;
    summary: CloudSnapshotSummary | null;
    error: string | null;
    rulesWarning?: string | null;
    onSignIn: () => Promise<void>;
    onSignOut: () => Promise<void>;
    onSyncNow: (overrideState?: PosStatePayload) => Promise<void>;
    onRestoreNow?: () => Promise<void>;
  };
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  state,
  subTab,
  onChangeSubTab,
  onGuardLocked,
  onStateUpdate,
  onDirtyChange,
  onNotify,
  cloudSync,
}) => {
  const dishNameInputRef = useRef<HTMLInputElement | null>(null);

  // Shop & Voice settings
  const [shopName, setShopName] = useState(state.settings.shopName);
  const [shopLogoDataUrl, setShopLogoDataUrl] = useState(
    state.settings.shopLogoDataUrl || '/src/assets/images/shop_logo_emblem_1797500080699.jpg'
  );
  const [assistantName, setAssistantName] = useState(state.settings.assistantName);
  const [assistantVoice, setAssistantVoice] = useState<'Kore' | 'Zephyr' | 'Puck' | 'Charon'>(
    state.settings.assistantVoice || 'Kore'
  );
  const [assistantReplyLanguage, setAssistantReplyLanguage] = useState<ReplyLanguageCode>(
    state.settings.assistantReplyLanguage || 'lo-LA'
  );
  const [voiceSpeakReply, setVoiceSpeakReply] = useState(state.settings.voiceSpeakReply);
  const [voiceAssistantEnabled, setVoiceAssistantEnabled] = useState(
    Boolean(state.settings.voiceAssistantEnabled)
  );
  const [savingVoiceToggle, setSavingVoiceToggle] = useState(false);
  const [autoQuotaSaver, setAutoQuotaSaver] = useState(state.settings.autoQuotaSaver ?? false);
  const [webhookSecret, setWebhookSecret] = useState(state.settings.webhookSecret);
  const [defaultDiscountValue, setDefaultDiscountValue] = useState<string>(
    state.settings.defaultDiscountValue ? String(state.settings.defaultDiscountValue) : ''
  );
  const [savingDefaultDiscount, setSavingDefaultDiscount] = useState(false);

  useEffect(() => {
    setShopName(state.settings.shopName);
    setShopLogoDataUrl(
      state.settings.shopLogoDataUrl || '/src/assets/images/shop_logo_emblem_1797500080699.jpg'
    );
    setAssistantName(state.settings.assistantName);
    setAssistantVoice(state.settings.assistantVoice || 'Kore');
    setAssistantReplyLanguage(state.settings.assistantReplyLanguage || 'lo-LA');
    setVoiceSpeakReply(state.settings.voiceSpeakReply);
    setVoiceAssistantEnabled(Boolean(state.settings.voiceAssistantEnabled));
    setAutoQuotaSaver(state.settings.autoQuotaSaver ?? false);
    setWebhookSecret(state.settings.webhookSecret);
    setDefaultDiscountValue(
      state.settings.defaultDiscountValue ? String(state.settings.defaultDiscountValue) : ''
    );
  }, [
    state.settings.shopName,
    state.settings.shopLogoDataUrl,
    state.settings.assistantName,
    state.settings.assistantVoice,
    state.settings.assistantReplyLanguage,
    state.settings.voiceSpeakReply,
    state.settings.voiceAssistantEnabled,
    state.settings.autoQuotaSaver,
    state.settings.webhookSecret,
    state.settings.defaultDiscountValue,
  ]);

  // Offline local QR Code generator state (zero external API cost)
  const [localQrValue, setLocalQrValue] = useState<string>(() =>
    typeof window !== 'undefined' ? window.location.origin : 'https://mini-hot-pot-shop'
  );
  const [localQrTitle, setLocalQrTitle] = useState<string>('QR ເມນູ / ໜ້າຮ້ານ');

  // Menu creation & inline editing
  const [editingMenuId, setEditingMenuId] = useState<string | null>(null);
  const [newDishName, setNewDishName] = useState('');
  const [newDishPrice, setNewDishPrice] = useState('50,000');
  const [newDishCategory, setNewDishCategory] = useState<MenuCategory>(
    state.categories[0]?.id || 'noodles'
  );
  const [newDishAliases, setNewDishAliases] = useState('');
  const [newDishImageHint, setNewDishImageHint] = useState('');
  const [previewDishImage, setPreviewDishImage] = useState<string | null>(null);
  const [generatingImg, setGeneratingImg] = useState(false);
  const [regeneratingMenuId, setRegeneratingMenuId] = useState<string | null>(null);
  const [addingMenu, setAddingMenu] = useState(false);
  const [imagePromptItem, setImagePromptItem] = useState<MenuItem | null>(null);
  const [imagePromptText, setImagePromptText] = useState('');

  // Category manager state
  const [selectedMenuCatFilter, setSelectedMenuCatFilter] = useState<string>('all');
  const [categoryModalOpen, setCategoryModalOpen] = useState(false);
  const [menuModalOpen, setMenuModalOpen] = useState(false);
  const [newCatLabel, setNewCatLabel] = useState('');
  const [editingCatId, setEditingCatId] = useState<string | null>(null);
  const [editingCatLabel, setEditingCatLabel] = useState('');
  const [translatingMenuLang, setTranslatingMenuLang] = useState(false);

  // Table manager state
  const [newTableLabel, setNewTableLabel] = useState('');
  const [editingTableId, setEditingTableId] = useState<string | null>(null);
  const [editingTableLabel, setEditingTableLabel] = useState('');

  // Creator "ປັບປຸງລະບົບ" Gate
  const [creatorModalOpen, setCreatorModalOpen] = useState(false);
  const [creatorUnlocked, setCreatorUnlocked] = useState(false);
  const [passcodeInput, setPasscodeInput] = useState('');
  const [showPasscodeInput, setShowPasscodeInput] = useState(false);
  const [verifiedPasscode, setVerifiedPasscode] = useState('');

  // Editable creator license controls
  const [expiryMode, setExpiryMode] = useState<'unlimited' | 'limited'>(
    state.license.isPermanent ? 'unlimited' : 'limited'
  );
  const [totalDays, setTotalDays] = useState(state.license.totalDays);
  const [warningMode, setWarningMode] = useState<'interval' | 'specific'>(
    state.license.warningMode
  );
  const [intervalDays, setIntervalDays] = useState(state.license.intervalDays);
  const [maxWarnings, setMaxWarnings] = useState(state.license.maxWarnings);
  const [specificDaysText, setSpecificDaysText] = useState(
    state.license.specificWarningDays.join(', ')
  );
  const [requireInstallGate, setRequireInstallGate] = useState(
    state.license.requireInstallGate
  );
  const [newPasscode, setNewPasscode] = useState('');
  const [showNewPasscode, setShowNewPasscode] = useState(false);
  const [savingLicense, setSavingLicense] = useState(false);

  // Optional Desktop Voice Backend URL (only relevant inside Windows Electron app)
  const [desktopBackendUrl, setDesktopBackendUrl] = useState('');
  const [savingDesktopBackend, setSavingDesktopBackend] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.desktopAPI?.getBackendConfig) return;
    let active = true;
    void window.desktopAPI
      .getBackendConfig()
      .then((cfg) => {
        if (active) setDesktopBackendUrl(cfg.voiceBackendUrl || cfg.backendUrl || '');
      })
      .catch(() => {
        // ignore
      });
    return () => {
      active = false;
    };
  }, [subTab]);

  // Keep editable creator license fields synced with latest server state whenever modal is closed
  useEffect(() => {
    if (creatorUnlocked) return;
    setExpiryMode(state.license.isPermanent ? 'unlimited' : 'limited');
    setTotalDays(state.license.totalDays);
    setWarningMode(state.license.warningMode);
    setIntervalDays(state.license.intervalDays);
    setMaxWarnings(state.license.maxWarnings);
    setSpecificDaysText(state.license.specificWarningDays.join(', '));
    setRequireInstallGate(state.license.requireInstallGate);
  }, [
    creatorUnlocked,
    state.license.isPermanent,
    state.license.totalDays,
    state.license.warningMode,
    state.license.intervalDays,
    state.license.maxWarnings,
    state.license.specificWarningDays,
    state.license.requireInstallGate,
  ]);

  // Report unsaved drafts up to App.tsx for idle screen-saver recovery banner
  useEffect(() => {
    if (!onDirtyChange) return;
    if (editingMenuId) {
      onDirtyChange(true, `ແກ້ໄຂເມນູ "${newDishName || '...'}" (ຕັ້ງຄ່າເມນູ)`);
      return;
    }
    if (newDishName.trim()) {
      onDirtyChange(true, `ປ້ອນເມນູໃໝ່ "${newDishName.trim()}" ຄ້າງໄວ້`);
      return;
    }
    if (newCatLabel.trim()) {
      onDirtyChange(true, `ປ້ອນໝວດໝູ່ "${newCatLabel.trim()}" ຄ້າງໄວ້`);
      return;
    }
    if (newTableLabel.trim()) {
      onDirtyChange(true, `ປ້ອນໂຕະໃໝ່ "${newTableLabel.trim()}" ຄ້າງໄວ້`);
      return;
    }
    const shopModified =
      shopName !== state.settings.shopName ||
      assistantName !== state.settings.assistantName ||
      shopLogoDataUrl !==
        (state.settings.shopLogoDataUrl || '/src/assets/images/shop_logo_emblem_1797500080699.jpg');
    if (shopModified) {
      onDirtyChange(true, 'ຕັ້ງຄ່າຂໍ້ມູນຮ້ານ / ໂລໂກ້ ຍັງບໍ່ໄດ້ບັນທຶກ');
      return;
    }
    onDirtyChange(false);
  }, [
    onDirtyChange,
    editingMenuId,
    newDishName,
    newCatLabel,
    newTableLabel,
    shopName,
    assistantName,
    shopLogoDataUrl,
    state.settings.shopName,
    state.settings.assistantName,
    state.settings.shopLogoDataUrl,
  ]);

  const webhookUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/api/payments/webhook`
      : '/api/payments/webhook';

  const getCategoryLabel = (catId: string) =>
    state.categories.find((c) => c.id === catId)?.label || catId;

  const resetMenuForm = () => {
    setEditingMenuId(null);
    setNewDishName('');
    setNewDishPrice('50,000');
    setNewDishCategory(
      selectedMenuCatFilter !== 'all'
        ? selectedMenuCatFilter
        : state.categories[0]?.id || 'noodles'
    );
    setNewDishAliases('');
    setNewDishImageHint('');
    setPreviewDishImage(null);
    setMenuModalOpen(false);
  };

  const handleStartEditMenu = (item: MenuItem) => {
    setEditingMenuId(item.id);
    setNewDishName(item.name);
    setNewDishPrice(formatNumberWithCommas(item.price));
    setNewDishCategory(item.category);
    setNewDishAliases(item.aliases.join(', '));
    setNewDishImageHint('');
    setPreviewDishImage(item.imageUrl || null);
    setMenuModalOpen(true);
  };

  const handleSaveDefaultDiscount = async () => {
    if (onGuardLocked() || savingDefaultDiscount) return;
    setSavingDefaultDiscount(true);
    try {
      const val = Math.min(100, Math.max(0, Number(defaultDiscountValue) || 0));
      const res = await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          defaultDiscountType: 'PERCENT',
          defaultDiscountValue: val,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        onNotify(data.error || 'ບັນທຶກສ່ວນຫຼຸດເລີ່ມຕົ້ນບໍ່ສຳເລັດ', 'error');
        return;
      }
      onStateUpdate(data);
      onNotify(
        val > 0 ? `ຕັ້ງສ່ວນຫຼຸດອັດຕະໂນມັດ ${val}% ແລ້ວ` : 'ປິດສ່ວນຫຼຸດອັດຕະໂນມັດແລ້ວ',
        'success'
      );
    } catch {
      onNotify('ເຊື່ອມຕໍ່ການບັນທຶກຂັດຂ້ອງ', 'error');
    } finally {
      setSavingDefaultDiscount(false);
    }
  };

  const handleChangeMenuDisplayLanguage = async (lang: MenuDisplayLang) => {
    if (onGuardLocked() || translatingMenuLang) return;
    setTranslatingMenuLang(true);
    try {
      const res = await fetch('/api/menu/translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lang, scope: 'menu' }),
      });
      const data = await res.json();
      if (!res.ok) {
        onNotify(data.error || 'ປ່ຽນພາສາຊື່ເມນູບໍ່ສຳເລັດ', 'error');
        return;
      }
      if (data.state) onStateUpdate(data.state);
      const label = MENU_DISPLAY_LANG_OPTIONS.find((o) => o.code === lang)?.label || lang;
      onNotify(`ປ່ຽນພາສາຊື່ເມນູເປັນພາສາ${label}ແລ້ວ`, 'success');
    } catch {
      onNotify('ເຊື່ອມຕໍ່ແປພາສາເມນູບໍ່ສຳເລັດ', 'error');
    } finally {
      setTranslatingMenuLang(false);
    }
  };

  const handleSaveShopSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (onGuardLocked()) return;
    try {
      const res = await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          shopName,
          shopLogoDataUrl,
          assistantName: assistantName.trim() || 'ເຄົາເຕີ້',
          assistantVoice,
          assistantReplyLanguage,
          voiceSpeakReply,
          voiceAssistantEnabled,
          autoQuotaSaver,
          webhookSecret,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        onNotify(data.error || 'ບັນທຶກບໍ່ສຳເລັດ', 'error');
        return;
      }
      onStateUpdate(data);
      onNotify('ບັນທຶກຂໍ້ມູນຮ້ານ, ໂລໂກ້ ແລະ ຜູ້ຊ່ວຍສຽງແລ້ວ', 'success');
    } catch {
      onNotify('ເກີດຂໍ້ຜິດພາດໃນການບັນທຶກ', 'error');
    }
  };

  const handleShopLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || onGuardLocked()) return;
    try {
      const { dataUrl } = await fileToDataUrl(file);
      setShopLogoDataUrl(dataUrl);
      onNotify('ເລືອກຮູບໂລໂກ້ຮ້ານແລ້ວ — ກົດບັນທຶກການຕັ້ງຄ່າເພື່ອໃຊ້ງານ', 'info');
    } catch {
      onNotify('ອ່ານຮູບໂລໂກ້ບໍ່ສຳເລັດ', 'error');
    }
  };

  const handleQrImageUpload = async (bank: BankCode, file: File) => {
    if (onGuardLocked()) return;
    try {
      const { dataUrl } = await fileToDataUrl(file);
      const updatedProfiles: QrProfile[] = state.settings.qrProfiles.map((p) =>
        p.bank === bank ? { ...p, qrImageDataUrl: dataUrl, enabled: true } : p
      );
      const res = await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ qrProfiles: updatedProfiles }),
      });
      const data = await res.json();
      if (!res.ok) {
        onNotify(data.error || 'ອັບໂຫຼດ QR ບໍ່ສຳເລັດ', 'error');
        return;
      }
      onStateUpdate(data);
      if (cloudSync?.onSyncNow) {
        void cloudSync.onSyncNow(data);
      }
      onNotify(`ອັບໂຫຼດຮູບ QR ${bank} ແລ້ວ`, 'success');
    } catch {
      onNotify('ອ່ານຮູບ QR ບໍ່ສຳເລັດ', 'error');
    }
  };

  const handleUpdateQrAccount = async (
    bank: BankCode,
    field: 'accountName' | 'accountNumber',
    value: string
  ) => {
    if (onGuardLocked()) return;
    const updatedProfiles = state.settings.qrProfiles.map((p) =>
      p.bank === bank ? { ...p, [field]: value } : p
    );
    const res = await fetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ qrProfiles: updatedProfiles }),
    });
    if (res.ok) {
      const data = await res.json();
      onStateUpdate(data);
      if (cloudSync?.onSyncNow) {
        void cloudSync.onSyncNow(data);
      }
    }
  };

  const handlePreviewDishImage = async () => {
    if (onGuardLocked()) return;
    const trimmed = newDishName.trim();
    if (!trimmed) {
      dishNameInputRef.current?.focus();
    }
    setGeneratingImg(true);
    try {
      const res = await fetch('/api/menu/generate-image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: trimmed || getCategoryLabel(newDishCategory),
          category: newDishCategory,
          styleHint: newDishImageHint.trim() || undefined,
        }),
      });
      const data = (await res.json()) as {
        imageUrl?: string;
        isStockFallback?: boolean;
        error?: string;
      };
      if (!res.ok || !data.imageUrl) {
        onNotify(data.error || 'ບໍ່ສາມາດສ້າງຮູບໃນຕອນນີ້ໄດ້', 'info');
        return;
      }
      setPreviewDishImage(data.imageUrl);
      onNotify(
        data.isStockFallback
          ? 'ເລືອກຮູບອາຫານຈິງແບບທຳມະຊາດໃຫ້ແລ້ວ (ສາມາດອັບໂຫຼດຮູບເອງໄດ້)'
          : trimmed
            ? 'ສ້າງຮູບຖ່າຍອາຫານສຳເລັດແລ້ວ'
            : 'ສ້າງຮູບອາຫານຕາມໝວດໝູ່ແລ້ວ',
        data.isStockFallback ? 'info' : 'success'
      );
    } catch {
      onNotify('ການເຊື່ອມຕໍ່ສ້າງຮູບຂັດຂ້ອງ ກະລຸນາລອງໃໝ່', 'info');
    } finally {
      setGeneratingImg(false);
    }
  };

  const handleRegenerateExistingDishImage = async (
    item: MenuItem,
    styleHint?: string,
    customImageUrl?: string
  ) => {
    if (onGuardLocked() || regeneratingMenuId) return;
    setRegeneratingMenuId(item.id);
    try {
      const res = await fetch('/api/menu', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: item.id,
          name: item.name,
          category: item.category,
          price: item.price,
          aliases: item.aliases,
          imageUrl: customImageUrl || undefined,
          regenerateImage: !customImageUrl,
          styleHint: styleHint?.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        onStateUpdate(data);
        if (cloudSync?.onSyncNow) {
          void cloudSync.onSyncNow(data);
        }
        if (editingMenuId === item.id) {
          const updated = (data as PosStatePayload).menu.find((m) => m.id === item.id);
          if (updated?.imageUrl) setPreviewDishImage(updated.imageUrl);
        }
        setImagePromptItem(null);
        setImagePromptText('');
        onNotify(`ປ່ຽນຮູບໃໝ່ໃຫ້ "${item.name}" ສຳເລັດ`, 'success');
      }
    } finally {
      setRegeneratingMenuId(null);
    }
  };

  const handleDishFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || onGuardLocked()) return;
    try {
      const { dataUrl } = await fileToDataUrl(file);
      setPreviewDishImage(dataUrl);
      onNotify('ອັບໂຫຼດຮູບອາຫານແລ້ວ', 'success');
    } catch {
      onNotify('ອ່ານຮູບພາບບໍ່ສຳເລັດ', 'error');
    }
  };

  const handleSaveMenuItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (onGuardLocked() || addingMenu) return;
    const price = parseNumberInput(newDishPrice);
    if (!newDishName.trim() || !Number.isFinite(price) || price < 0) {
      onNotify('ກະລຸນາໃສ່ຊື່ເມນູ ແລະ ລາຄາ', 'error');
      return;
    }
    const parsedAliases = newDishAliases
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    setAddingMenu(true);
    try {
      const res = await fetch('/api/menu', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: editingMenuId || undefined,
          name: newDishName.trim(),
          category: newDishCategory,
          price,
          aliases: parsedAliases.length > 0 ? parsedAliases : undefined,
          imageUrl: previewDishImage || undefined,
          styleHint: newDishImageHint.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        onNotify(data.error || 'ບັນທຶກເມນູບໍ່ສຳເລັດ', 'error');
        return;
      }
      const wasEdit = Boolean(editingMenuId);
      resetMenuForm();
      onStateUpdate(data);
      if (cloudSync?.onSyncNow) {
        void cloudSync.onSyncNow(data);
      }
      onNotify(
        wasEdit ? 'ແກ້ໄຂລາຍການເມນູສຳເລັດແລ້ວ' : 'ເພີ່ມເມນູ ແລະ ສ້າງຮູບໂອໂຕແລ້ວ',
        'success'
      );
    } catch {
      onNotify('ເກີດຂໍ້ຜິດພາດໃນການບັນທຶກເມນູ', 'error');
    } finally {
      setAddingMenu(false);
    }
  };

  const handleDeleteMenuItem = async (id: string) => {
    if (onGuardLocked()) return;
    const res = await fetch(`/api/menu/${id}`, { method: 'DELETE' });
    if (res.ok) {
      const data = await res.json();
      if (editingMenuId === id) resetMenuForm();
      onStateUpdate(data);
      if (cloudSync?.onSyncNow) {
        void cloudSync.onSyncNow(data);
      }
      onNotify('ລຶບເມນູແລ້ວ', 'info');
    }
  };

  // Category CRUD
  const handleAddCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (onGuardLocked() || !newCatLabel.trim()) return;
    const res = await fetch('/api/categories', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ label: newCatLabel.trim() }),
    });
    const data = await res.json();
    if (!res.ok) {
      onNotify(data.error || 'ເພີ່ມໝວດໝູ່ບໍ່ສຳເລັດ', 'error');
      return;
    }
    setNewCatLabel('');
    setCategoryModalOpen(false);
    onStateUpdate(data);
    if (cloudSync?.onSyncNow) {
      void cloudSync.onSyncNow(data);
    }
    onNotify('ເພີ່ມໝວດໝູ່ອາຫານແລ້ວ', 'success');
  };

  const handleSaveRenameCategory = async (id: string) => {
    if (onGuardLocked() || !editingCatLabel.trim()) return;
    const res = await fetch('/api/categories', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, label: editingCatLabel.trim() }),
    });
    const data = await res.json();
    if (!res.ok) {
      onNotify(data.error || 'ແກ້ໄຂໝວດໝູ່ບໍ່ສຳເລັດ', 'error');
      return;
    }
    setEditingCatId(null);
    onStateUpdate(data);
    if (cloudSync?.onSyncNow) {
      void cloudSync.onSyncNow(data);
    }
    onNotify('ປ່ຽນຊື່ໝວດໝູ່ແລ້ວ', 'success');
  };

  const handleDeleteCategory = async (id: string) => {
    if (onGuardLocked()) return;
    const res = await fetch(`/api/categories/${id}`, { method: 'DELETE' });
    const data = await res.json();
    if (!res.ok) {
      onNotify(data.error || 'ລຶບໝວດໝູ່ບໍ່ສຳເລັດ', 'error');
      return;
    }
    onStateUpdate(data);
    if (cloudSync?.onSyncNow) {
      void cloudSync.onSyncNow(data);
    }
    onNotify('ລຶບໝວດໝູ່ແລ້ວ', 'info');
  };

  // Table CRUD
  const handleAddTable = async (e: React.FormEvent) => {
    e.preventDefault();
    if (onGuardLocked()) return;
    const res = await fetch('/api/tables', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ label: newTableLabel.trim() || undefined }),
    });
    const data = await res.json();
    if (!res.ok) {
      onNotify(data.error || 'ເພີ່ມໂຕະບໍ່ສຳເລັດ', 'error');
      return;
    }
    setNewTableLabel('');
    onStateUpdate(data);
    onNotify('ເພີ່ມໂຕະໃໝ່ແລ້ວ', 'success');
  };

  const handleSaveRenameTable = async (tableId: string) => {
    if (onGuardLocked() || !editingTableLabel.trim()) return;
    const res = await fetch('/api/tables', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tableId, label: editingTableLabel.trim() }),
    });
    const data = await res.json();
    if (!res.ok) {
      onNotify(data.error || 'ແກ້ໄຂຊື່ໂຕະບໍ່ສຳເລັດ', 'error');
      return;
    }
    setEditingTableId(null);
    onStateUpdate(data);
    onNotify('ປ່ຽນຊື່ໂຕະແລ້ວ', 'success');
  };

  const handleDeleteTable = async (tableId: string) => {
    if (onGuardLocked()) return;
    const res = await fetch(`/api/tables/${tableId}`, { method: 'DELETE' });
    const data = await res.json();
    if (!res.ok) {
      onNotify(data.error || 'ບໍ່ສາມາດລຶບໂຕະໄດ້', 'error');
      return;
    }
    onStateUpdate(data);
    onNotify('ລຶບໂຕະແລ້ວ', 'info');
  };

  const handleVerifyCreatorPasscode = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch('/api/license/verify-creator', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passcode: passcodeInput }),
    });
    const data = await res.json();
    if (!res.ok) {
      onNotify('ລະຫັດຜູ້ສ້າງບໍ່ຖືກຕ້ອງ', 'error');
      return;
    }
    const confirmedCode = passcodeInput.trim();
    setVerifiedPasscode(confirmedCode);
    setCreatorUnlocked(true);
    setPasscodeInput('');
    setShowPasscodeInput(false);
    setNewPasscode('');
    setShowNewPasscode(false);
    setExpiryMode(state.license.isPermanent ? 'unlimited' : 'limited');
    setTotalDays(state.license.totalDays);
    setWarningMode(state.license.warningMode);
    setIntervalDays(state.license.intervalDays);
    setMaxWarnings(state.license.maxWarnings);
    setSpecificDaysText(state.license.specificWarningDays.join(', '));
    setRequireInstallGate(state.license.requireInstallGate);
  };

  const handleUpdateLicense = async (extra?: {
    isPermanent?: boolean;
    resetStartDate?: boolean;
    simulatedDayOffset?: number;
    lockInstallNow?: boolean;
  }) => {
    if (savingLicense) return;
    const parsedSpecific = specificDaysText
      .split(',')
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isFinite(n) && n > 0);

    const effectivePermanent =
      extra?.isPermanent !== undefined ? extra.isPermanent : expiryMode === 'unlimited';

    const payload: Record<string, unknown> = {
      passcode: verifiedPasscode,
      newPasscode: newPasscode.trim() || undefined,
      isPermanent: effectivePermanent,
      warningMode,
      intervalDays: Number(intervalDays),
      maxWarnings: Number(maxWarnings),
      specificWarningDays: parsedSpecific,
      requireInstallGate,
      ...extra,
    };
    if (!effectivePermanent) {
      payload.totalDays = Math.max(1, Number(totalDays) || 30);
    }

    setSavingLicense(true);
    try {
      const res = await fetch('/api/license/update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        onNotify(data.error || 'ປັບປຸງລະບົບບໍ່ສຳເລັດ', 'error');
        return;
      }
      const savedState = data.state as PosStatePayload | undefined;
      if (!savedState?.license || Boolean(savedState.license.isPermanent) !== Boolean(effectivePermanent)) {
        onNotify('ບັນທຶກສະຖານະບໍ່ສຳເລັດ ກະລຸນາລອງໃໝ່ອີກຄັ້ງ', 'error');
        return;
      }
      if (newPasscode.trim().length >= 4) {
        setVerifiedPasscode(newPasscode.trim());
      }
      try {
        window.localStorage.setItem(
          'mhp_license_permanent',
          savedState.license.isPermanent ? '1' : '0'
        );
      } catch {
        // ignore storage errors
      }
      setExpiryMode(savedState.license.isPermanent ? 'unlimited' : 'limited');
      setTotalDays(savedState.license.totalDays);
      setNewPasscode('');
      setShowNewPasscode(false);
      setCreatorUnlocked(false);
      setCreatorModalOpen(false);
      onStateUpdate(savedState);
      if (cloudSync?.onSyncNow) {
        void cloudSync.onSyncNow(savedState);
      }
      onNotify(
        savedState.license.isPermanent
          ? 'ບັນທຶກແລ້ວ: ໃຊ້ງານໄດ້ແບບບໍ່ມີກຳນົດ (ຖາວອນ)'
          : `ບັນທຶກແລ້ວ: ມີກຳນົດ ${savedState.license.totalDays} ວັນ`,
        'success'
      );
    } catch {
      onNotify('ເຊື່ອມຕໍ່ເຊີບເວີບໍ່ສຳເລັດ ກະລຸນາລອງໃໝ່ອີກຄັ້ງ', 'error');
    } finally {
      setSavingLicense(false);
    }
  };

  return (
    <div className="min-h-[calc(100vh-140px)] w-full space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">ຕັ້ງຄ່າລະບົບ</h1>
          <p className="mt-1 text-sm text-slate-500">
            ຈັດການຊື່ຜູ້ຊ່ວຍສຽງ, QR ທະນາຄານ, ເມນູ-ໝວດໝູ່, ໂຕະນັ່ງ ແລະ ກ່ຽວກັບລະບົບ
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1">
          {(
            [
              ['shop', 'ຮ້ານ & ສຽງສັ່ງ'],
              ['qr', 'QR ທະນາຄານ & Webhook'],
              ['menu', 'ເມນູ & ໝວດໝູ່'],
              ['tables', 'ຈັດການໂຕະ'],
              ['about', 'ກ່ຽວກັບລະບົບ'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => {
                if (key !== 'about' && onGuardLocked()) return;
                onChangeSubTab(key);
              }}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                subTab === key
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Tab 1: Shop & Voice Assistant (Full-Width 2-Column Layout) */}
      {subTab === 'shop' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
          <form
            onSubmit={handleSaveShopSettings}
            className="space-y-4 rounded-xl border border-slate-200 bg-white p-6 lg:col-span-7"
          >
            <div className="flex flex-wrap items-center gap-4 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
              <img
                src={shopLogoDataUrl}
                alt={shopName}
                referrerPolicy="no-referrer"
                className="h-14 w-14 rounded-xl border border-slate-200 bg-white object-cover"
              />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold text-slate-900">ໂລໂກ້ຮ້ານ (ສະແດງຢູ່ໜ້າຫຼັກ)</div>
                <div className="text-xs text-slate-500">ອັບໂຫຼດຮູບໂລໂກ້ຂອງຮ້ານທ່ານໄດ້ເອງ</div>
              </div>
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50">
                <Upload className="h-3.5 w-3.5 text-emerald-600" />
                ປ່ຽນໂລໂກ້
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleShopLogoUpload}
                  className="hidden"
                />
              </label>
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-800">ຊື່ຮ້ານຄ້າ</label>
              <input
                type="text"
                value={shopName}
                onChange={(e) => setShopName(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-4 flex cursor-pointer items-start gap-2.5 rounded-xl border border-emerald-300 bg-emerald-50/70 p-3.5 text-sm text-slate-900">
                <input
                  type="checkbox"
                  checked={voiceAssistantEnabled}
                  disabled={savingVoiceToggle}
                  onChange={async (e) => {
                    const checked = e.target.checked;
                    setVoiceAssistantEnabled(checked);
                    if (onGuardLocked()) return;
                    setSavingVoiceToggle(true);
                    try {
                      const res = await fetch('/api/settings', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ voiceAssistantEnabled: checked }),
                      });
                      const data = await res.json();
                      if (!res.ok) {
                        setVoiceAssistantEnabled(!checked);
                        onNotify(data.error || 'ບັນທຶກການຕັ້ງຄ່າບໍ່ສຳເລັດ', 'error');
                        return;
                      }
                      onStateUpdate(data);
                      onNotify(
                        checked
                          ? 'ເປີດໃຊ້ງານປຸ່ມລົມສັ່ງດ້ວຍສຽງແລ້ວ (ສະແດງໃນໜ້າຫຼັກ & ທຸກໜ້າ)'
                          : 'ເຊື່ອງປຸ່ມລົມສັ່ງດ້ວຍສຽງແລ້ວ',
                        'success'
                      );
                    } catch {
                      setVoiceAssistantEnabled(!checked);
                      onNotify('ເກີດຂໍ້ຜິດພາດໃນການບັນທຶກ', 'error');
                    } finally {
                      setSavingVoiceToggle(false);
                    }
                  }}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-emerald-600"
                />
                <span className="leading-snug">
                  <span className="block font-bold text-emerald-950">
                    ນຳໃຊ້ລະບົບລົມສັ່ງດ້ວຍສຽງ
                  </span>
                  <span className="block text-xs text-emerald-800">
                    ເມື່ອຕິກຖືກ: ຈະສະແດງປຸ່ມຜູ້ຊ່ວຍສຽງສົດ “{assistantName || 'ເຄົາເຕີ້'}” ຢູ່ໜ້າຫຼັກ ແລະ ທຸກໜ້າ. ຫາກເອົາຕິກອອກ: ປຸ່ມຈະຖືກເຊື່ອງໄວ້ ແລະ ປິດໄມອັດຕະໂນມັດ.
                  </span>
                </span>
              </label>

              <label className="block text-sm font-medium text-slate-800">
                ຊື່ເອີ້ນພະນັກງານຜູ້ຊ່ວຍ (ປ່ຽນຊື່ໄດ້ຕາມໃຈ)
              </label>
              <input
                type="text"
                value={assistantName}
                onChange={(e) => setAssistantName(e.target.value)}
                placeholder="ເຄົາເຕີ້, ຄົນຫຼໍ່, ຄົນງາມ..."
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
              />
              <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
                <span className="text-slate-500">ຊື່ຍອດນິຍົມ:</span>
                {(['ເຄົາເຕີ້', 'ຄົນຫຼໍ່', 'ຄົນງາມ', 'ນ້ອງບິນ'] as const).map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => {
                      setAssistantName(preset);
                      if (preset === 'ຄົນຫຼໍ່') setAssistantVoice('Puck');
                      if (preset === 'ຄົນງາມ') setAssistantVoice('Kore');
                    }}
                    className={`rounded-md border px-2.5 py-1 transition-colors ${
                      assistantName === preset
                        ? 'border-emerald-600 bg-emerald-50 font-semibold text-emerald-800'
                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {preset}
                  </button>
                ))}
              </div>
              <p className="mt-1.5 text-xs text-slate-500">
                ຕົວຢ່າງ: ຮ້ອງວ່າ “ສະບາຍດີ {assistantName || 'ເຄົາເຕີ້'}” ຫຼື “{assistantName || 'ເຄົາເຕີ້'} ໂຕະ 1 ເຝີ 1” ມັນຈະລົມຕອບຄືຄົນແທ້ໆ.
              </p>
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-800">
                ສຽງເວົ້າຂອງ {assistantName || 'ຜູ້ຊ່ວຍ'}
              </label>
              <div className="mt-1.5 grid grid-cols-2 gap-2 sm:grid-cols-4">
                {(
                  [
                    ['Kore', 'ສຽງຍິງ (ອ່ອນໂຍນ)'],
                    ['Zephyr', 'ສຽງຍິງ (ສົດໃສ)'],
                    ['Puck', 'ສຽງຊາຍ (ກັນເອງ)'],
                    ['Charon', 'ສຽງຊາຍ (ທຸ້ມ)'],
                  ] as const
                ).map(([voiceKey, voiceLabel]) => (
                  <button
                    key={voiceKey}
                    type="button"
                    onClick={() => setAssistantVoice(voiceKey)}
                    className={`rounded-lg border px-2.5 py-2 text-xs font-medium transition-colors ${
                      assistantVoice === voiceKey
                        ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {voiceLabel}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-800">
                ພາສາຕອບກັບ &amp; ອອກສຽງ (ເມື່ອເວົ້າພາສາລາວເຂົ້າໄປ)
              </label>
              <div className="mt-1.5 grid grid-cols-2 gap-2 sm:grid-cols-4">
                {REPLY_LANGUAGE_OPTIONS.map((opt) => (
                  <button
                    key={opt.code}
                    type="button"
                    onClick={() => setAssistantReplyLanguage(opt.code)}
                    className={`rounded-lg border px-2.5 py-2 text-xs font-medium transition-colors ${
                      assistantReplyLanguage === opt.code
                        ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {opt.label.split(' ')[0]}
                  </button>
                ))}
              </div>
            </div>

            <label className="flex items-center gap-2.5 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={voiceSpeakReply}
                onChange={(e) => setVoiceSpeakReply(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-emerald-600"
              />
              <span>ໃຫ້ລະບົບອ່ານສຽງຕອບກັບ (ເວົ້າຍອດບິນ ແລະ ແຈ້ງເຕືອນເງິນໂອນເຂົ້າ)</span>
            </label>

            <label className="flex items-start gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50/50 p-3 text-sm text-slate-800">
              <input
                type="checkbox"
                checked={autoQuotaSaver}
                onChange={(e) => setAutoQuotaSaver(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-emerald-600"
              />
              <span className="leading-snug">
                <span className="block font-semibold text-emerald-950">
                  ໂໝດປະຢັດໂຄຕ້າອັດຕະໂນມັດ (ທາງເລືອກ — ບໍ່ເຕັກ = Live ສົດ Real-Time)
                </span>
                <span className="block text-xs text-emerald-800">
                  ເປີດເພື່ອໃຊ້ລະບົບຟຣີກ່ອນ (0 ໂຄຕ້າ) ແລ້ວຈຶ່ງເອີ້ນ AI ຄຳໃໝ່. ຖ້າຕ້ອງການສົນທະນາສຽງສົດລື່ນໄຫຼເປັນທຳມະຊາດ ແນະນຳໃຫ້ປິດ (ບໍ່ເຕັກ) ໄວ້.
                </span>
              </span>
            </label>

            <button
              type="submit"
              className="rounded-lg bg-emerald-600 px-5 py-2 text-sm font-medium text-white hover:bg-emerald-700"
            >
              ບັນທຶກການຕັ້ງຄ່າ
            </button>
          </form>

          <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-6 lg:col-span-5">
            <h3 className="text-base font-semibold text-slate-900">
              ຄວາມສາມາດສັ່ງສຽງ “{assistantName || 'ເຄົາເຕີ້'}” ທົ່ວທຸກໜ້າ
            </h3>
            <p className="text-xs text-slate-600">
              ທ່ານສາມາດສັ່ງໃຫ້ຜູ້ຊ່ວຍສຽງກົດປຸ່ມ, ສະຫຼັບໜ້າ, ແກ້ໄຂເມນູ, ໂຕະ, ໝວດໝູ່, ຕັດຍອດໂອນ ຫຼື ຈັດການໜີ້ສິນໄດ້ທັນທີ (ຍົກເວັ້ນໜ້າ ກ່ຽວກັບລະບົບ ເພື່ອຄວາມປອດໄພ).
            </p>
            <div className="space-y-2 text-xs text-slate-700">
              <div className="rounded-lg bg-slate-50 p-3">
                <div className="font-semibold text-slate-900">ໜ້າຮ້ານ</div>
                <div className="mt-0.5 text-slate-600">“ໂຕະ 1 ເຝີ 2”, “ເປີດ QR ໂຕະ 2”, “ຕັດຍອດເງິນໂອນ”, “ໂຕະ 3 ຕິດໜີ້ ຊື່...”</div>
              </div>
              <div className="rounded-lg bg-slate-50 p-3">
                <div className="font-semibold text-slate-900">ຈໍລູກຄ້າ &amp; ປະຫວັດບິນ</div>
                <div className="mt-0.5 text-slate-600">“ເປີດຈໍລູກຄ້າ”, “ປ່ຽນ QR ເປັນ LDB”, “ເປີດບິນຕິດໜີ້”, “ທ້າວ... ມາຈ່າຍໜີ້ເງິນສົດ”</div>
              </div>
              <div className="rounded-lg bg-slate-50 p-3">
                <div className="font-semibold text-slate-900">ຕັ້ງຄ່າເມນູ, ໂຕະ &amp; ໝວດໝູ່</div>
                <div className="mt-0.5 text-slate-600">“ສ້າງເມນູ ຕຳໝາກຫຸ່ງ 40000”, “ປ່ຽນລາຄາເຝີນ້ອຍເປັນ 55000”, “ເພີ່ມໂຕະ 9”, “ເພີ່ມໝວດໝູ່ ຂອງຫວານ”</div>
              </div>
            </div>
          </div>
          <AudioRoutingPanel onNotify={onNotify} />
          <div className="lg:col-span-12">
            <VoiceMemoryPanel
              assistantName={assistantName || 'ເຄົາເຕີ້'}
              replyLang={assistantReplyLanguage}
              onNotify={onNotify}
            />
          </div>
        </div>
      )}

      {/* Tab 2: QR Bank Profiles & MacroDroid Webhook */}
      {subTab === 'qr' && (
        <div className="space-y-6">
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 text-sm text-emerald-950">
            <div className="font-semibold text-emerald-900">
              ວິທີການເຮັດວຽກຂອງ QR ທະນາຄານ &amp; ການສະແດງຍອດເງິນໂອນເຂົ້າ:
            </div>
            <ul className="mt-1.5 list-disc space-y-1 pl-5 text-xs text-emerald-900">
              <li>
                <strong>ອັບໂຫຼດຮູບ QR &amp; ໃສ່ຊື່-ເລກບັນຊີ:</strong> ຈະໄປສະແດງໃຫ້ລູກຄ້າສະແກນຈ່າຍຢູ່ <strong>ຈໍທີ 1 (ຈໍບິນລູກຄ້າ &amp; QR)</strong> ແລະ ໜ້າຕ່າງຊຳລະເງິນ.
              </li>
              <li>
                <strong>ການສະແດງເມື່ອມີເງິນໂອນເຂົ້າບັນຊີ + ຈຳນວນເງິນ:</strong> ລະບົບຈະສະແດງຍອດເງິນ <strong>(+xxx,xxx ₭)</strong> ພ້ອມສຽງອ່ານອັດຕະໂນມັດ ເມື່ອເຊື່ອມ <strong>Webhook (MacroDroid)</strong> ຈາກມືຖື Android ທີ່ລົງ BCEL One / LDB Trust ຫຼື ເມື່ອອັບໂຫຼດຮູບສະລິບໂອນເງິນ.
              </li>
            </ul>
          </div>

          <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
            {state.settings.qrProfiles.map((profile) => (
              <div
                key={profile.id}
                className="space-y-4 rounded-xl border border-slate-200 bg-white p-5"
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <QrCode className="h-5 w-5 text-emerald-600" />
                    <h3 className="text-base font-semibold text-slate-900">
                      ບັນຊີ {profile.bank}
                    </h3>
                  </div>
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50">
                    <Upload className="h-3.5 w-3.5" />
                    ອັບໂຫຼດຮູບ QR
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        e.target.value = '';
                        if (f) handleQrImageUpload(profile.bank, f);
                      }}
                      className="hidden"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-medium text-slate-600">ຊື່ບັນຊີ</label>
                    <input
                      key={`${profile.id}-name-${profile.accountName}`}
                      type="text"
                      defaultValue={profile.accountName}
                      onBlur={(e) =>
                        handleUpdateQrAccount(profile.bank, 'accountName', e.target.value)
                      }
                      className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600">ເລກບັນຊີ</label>
                    <input
                      key={`${profile.id}-num-${profile.accountNumber}`}
                      type="text"
                      defaultValue={profile.accountNumber}
                      onBlur={(e) =>
                        handleUpdateQrAccount(profile.bank, 'accountNumber', e.target.value)
                      }
                      className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono-nums text-xs text-slate-900"
                    />
                  </div>
                </div>

                {profile.qrImageDataUrl ? (
                  <img
                    src={profile.qrImageDataUrl}
                    alt={`QR ${profile.bank}`}
                    referrerPolicy="no-referrer"
                    className="mx-auto max-h-56 rounded-lg border border-slate-200 object-contain p-2"
                  />
                ) : (
                  <LocalQrCode
                    value={`${profile.bank} | ${profile.accountName || state.settings.shopName} | ${profile.accountNumber || ''}`}
                    size={168}
                    title={`QR ຂໍ້ມູນບັນຊີ ${profile.bank}`}
                    subtitle={profile.accountNumber || undefined}
                    note="ສ້າງໃນເຄື່ອງຟຣີ (Offline) — ອັບໂຫຼດຮູບ QR ແອັບທະນາຄານແທ້ເພື່ອສະແກນໂອນໂດຍກົງ"
                  />
                )}
              </div>
            ))}
          </div>

          {/* Local Offline QR Code Generator */}
          <div className="rounded-xl border border-slate-200 bg-white p-6">
            <div className="grid grid-cols-1 gap-6 md:grid-cols-12 md:items-center">
              <div className="space-y-3 md:col-span-7">
                <div className="flex items-center gap-2">
                  <QrCode className="h-5 w-5 text-emerald-600" />
                  <h3 className="text-base font-semibold text-slate-900">
                    ຕົວສ້າງ QR Code ໃນເຄື່ອງ (ຟຣີ · ໃຊ້ Offline ໄດ້)
                  </h3>
                </div>
                <p className="text-xs leading-relaxed text-slate-600">
                  ສ້າງ QR Code ພາຍໃນເຄື່ອງໂດຍບໍ່ຜ່ານ API ເສຍເງິນ — ເໝາະສຳລັບ QR ໜ້າເມນູ, ລິ້ງຮ້ານ, Wi-Fi, ເບີໂທ, ຫຼື ຂໍ້ມູນບັນຊີທະນາຄານ ແລະ ດາວໂຫຼດເປັນ PNG ໄປພິມຕິດໂຕະໄດ້ເລີຍ.
                </p>

                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setLocalQrTitle(`QR ໜ້າຮ້ານ · ${state.settings.shopName}`);
                      setLocalQrValue(
                        typeof window !== 'undefined' ? window.location.origin : state.settings.shopName
                      );
                    }}
                    className="rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                  >
                    ລິ້ງແອັບຮ້ານ
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const base =
                        typeof window !== 'undefined' ? window.location.origin : state.settings.shopName;
                      setLocalQrTitle('QR ຈໍເມນູອອນລາຍ');
                      setLocalQrValue(`${base}/?mode=menu`);
                    }}
                    className="rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                  >
                    ຈໍເມນູ (ຈໍ 3)
                  </button>
                  {state.settings.qrProfiles[0] && (
                    <button
                      type="button"
                      onClick={() => {
                        const p = state.settings.qrProfiles[0];
                        setLocalQrTitle(`QR ບັນຊີ ${p.bank}`);
                        setLocalQrValue(`${p.bank} | ${p.accountName} | ${p.accountNumber}`);
                      }}
                      className="rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                    >
                      ບັນຊີ {state.settings.qrProfiles[0].bank}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setLocalQrTitle('QR Wi-Fi ຮ້ານ');
                      setLocalQrValue('WIFI:T:WPA;S:MiniHotPotShop;P:12345678;;');
                    }}
                    className="rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                  >
                    ຕົວຢ່າງ Wi-Fi
                  </button>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600">ຫົວຂໍ້ QR</label>
                  <input
                    type="text"
                    value={localQrTitle}
                    onChange={(e) => setLocalQrTitle(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600">
                    ຂໍ້ຄວາມ / URL / ເລກບັນຊີ ທີ່ຈະສ້າງເປັນ QR
                  </label>
                  <textarea
                    rows={2}
                    value={localQrValue}
                    onChange={(e) => setLocalQrValue(e.target.value)}
                    placeholder="ພິມ URL, ເບີໂທ, ເລກບັນຊີ ຫຼື ຂໍ້ຄວາມ..."
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-1.5 font-mono text-xs text-slate-900"
                  />
                </div>
              </div>

              <div className="md:col-span-5">
                <LocalQrCode
                  value={localQrValue}
                  size={210}
                  title={localQrTitle || 'QR Code'}
                  downloadFileName="mini-hot-pot-qr.png"
                  showDownload
                  note="ສ້າງໃນ Browser 100% · ບໍ່ເສຍຄ່າ API"
                />
              </div>
            </div>
          </div>

          {/* Android Notification Webhook Setup */}
          <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
            <h3 className="text-base font-semibold text-slate-900">
              ເຊື່ອມຕໍ່ແຈ້ງເຕືອນເງິນເຂົ້າຈາກມືຖື Android (BCEL One / LDB Trust)
            </h3>
            <p className="text-sm text-slate-600">
              ຕິດຕັ້ງແອັບ <strong>MacroDroid</strong> ໃນໂທລະສັບ Android ທີ່ລົງ BCEL One / LDB Trust ແລ້ວຕັ້ງຄ່າ HTTP POST ມາທີ່ URL ນີ້ເມື່ອມີ Notification ເງິນເຂົ້າ (ລະບົບຈະດຶງທະນາຄານ ແລະ ຈຳນວນເງິນໄປສະແດງຢູ່ ຈໍ 1 &amp; ຈໍ 2 ທັນທີ):
            </p>

            <div className="flex flex-wrap items-center gap-2">
              <code className="flex-1 truncate rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-800">
                {webhookUrl}
              </code>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(webhookUrl);
                  onNotify('ກັອບປີ້ Webhook URL ແລ້ວ', 'success');
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50"
              >
                <Copy className="h-3.5 w-3.5" />
                ກັອບປີ້ URL
              </button>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  ລະຫັດລັບ Webhook Secret
                </label>
                <div className="mt-1 flex gap-2">
                  <input
                    type="text"
                    value={webhookSecret}
                    onChange={(e) => setWebhookSecret(e.target.value)}
                    className="flex-1 rounded-lg border border-slate-300 px-3 py-1.5 font-mono text-xs text-slate-900"
                  />
                  <button
                    type="button"
                    onClick={handleSaveShopSettings}
                    className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
                  >
                    ບັນທຶກ
                  </button>
                </div>
              </div>
              <div>
                <div className="text-xs font-medium text-slate-700">ຕົວຢ່າງ JSON Body ໃນ MacroDroid:</div>
                <pre className="mt-1 overflow-x-auto rounded-lg border border-slate-200 bg-slate-50 p-2 font-mono text-[11px] text-slate-700">
{`{"secret":"${webhookSecret}","title":"[not_title]","text":"[notification]"}`}
                </pre>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Tab 3: Menu & Categories Manager */}
      {subTab === 'menu' && (
        <div className="space-y-6">
          {cloudSync?.rulesWarning && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950 space-y-1">
              <div className="font-bold">
                ຊື່ເມນູ, ລາຄາ ແລະ ໝວດໝູ່ບັນທຶກຂຶ້ນ Cloud ແລ້ວ — ແຕ່ຕ້ອງອັບເດດ Firestore Rules ເພື່ອສຳຮອງຮູບອັບໂຫຼດ
              </div>
              <div>
                {cloudSync.rulesWarning} — ເປີດ{' '}
                <a
                  href={`https://console.firebase.google.com/project/${cloudSync.projectId || 'mini-hot-pot-shop'}/firestore/databases/ai-studio-e9812940-0092-4dcc-af05-c95303806c5f/rules`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-semibold underline hover:text-amber-800"
                >
                  Firebase Console Rules
                </a>{' '}
                ແລ້ວວາງໄຟລ໌ <code className="font-mono font-semibold">firestore.rules</code> ກົດ Publish 1 ຄັ້ງ.
              </div>
            </div>
          )}
          {/* Categories Manager & Action Buttons Card */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  ຈັດການໝວດໝູ່ອາຫານ &amp; ລາຍການເມນູ
                </h3>
                <p className="text-xs text-slate-500">
                  ກົດເລືອກໝວດໝູ່ເພື່ອກອງເບິ່ງລາຍການ · ກົດປຸ່ມເພີ່ມໝວດໝູ່ ຫຼື ເພີ່ມເມນູໃໝ່ເພື່ອເປີດປັອບອັບບັນທຶກ
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {/* Menu/Bill display language switcher ONLY */}
                <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-xs">
                  <span className="text-slate-500 font-medium whitespace-nowrap">ພາສາຊື່ເມນູ:</span>
                  <select
                    value={state.settings.menuDisplayLanguage || 'lo'}
                    disabled={translatingMenuLang}
                    onChange={(e) =>
                      handleChangeMenuDisplayLanguage(e.target.value as MenuDisplayLang)
                    }
                    className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-xs font-semibold text-slate-800 focus:border-emerald-600 focus:outline-none"
                  >
                    {MENU_DISPLAY_LANG_OPTIONS.map((opt) => (
                      <option key={opt.code} value={opt.code}>
                        {opt.label} ({opt.short})
                      </option>
                    ))}
                  </select>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    if (onGuardLocked()) return;
                    setNewCatLabel('');
                    setCategoryModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
                >
                  <Plus className="h-3.5 w-3.5" />
                  ເພີ່ມໝວດໝູ່
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (onGuardLocked()) return;
                    setEditingMenuId(null);
                    setNewDishName('');
                    setNewDishPrice('50,000');
                    setNewDishCategory(
                      selectedMenuCatFilter !== 'all'
                        ? selectedMenuCatFilter
                        : state.categories[0]?.id || 'noodles'
                    );
                    setNewDishAliases('');
                    setNewDishImageHint('');
                    setPreviewDishImage(null);
                    setMenuModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap"
                >
                  <Plus className="h-3.5 w-3.5" />
                  ເພີ່ມເມນູໃໝ່
                </button>
              </div>
            </div>

            {/* Clickable Category Filter Pills */}
            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                onClick={() => setSelectedMenuCatFilter('all')}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                  selectedMenuCatFilter === 'all'
                    ? 'border-emerald-600 bg-emerald-600 text-white shadow-xs'
                    : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                }`}
              >
                <span>ທັງໝົດ ({state.menu.length})</span>
              </button>
              {state.categories.map((cat) => {
                const count = state.menu.filter((m) => m.category === cat.id).length;
                const isActive = selectedMenuCatFilter === cat.id;
                return (
                  <div
                    key={cat.id}
                    className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-xs transition-colors ${
                      isActive
                        ? 'border-emerald-600 bg-emerald-50 text-emerald-900'
                        : 'border-slate-200 bg-slate-50 text-slate-800 hover:bg-slate-100'
                    }`}
                  >
                    {editingCatId === cat.id ? (
                      <>
                        <input
                          type="text"
                          value={editingCatLabel}
                          onChange={(e) => setEditingCatLabel(e.target.value)}
                          className="w-28 rounded border border-slate-300 bg-white px-2 py-0.5 text-xs text-slate-900"
                        />
                        <button
                          type="button"
                          onClick={() => handleSaveRenameCategory(cat.id)}
                          className="rounded p-0.5 text-emerald-700 hover:bg-emerald-100"
                          title="ບັນທຶກ"
                        >
                          <Check className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingCatId(null)}
                          className="rounded p-0.5 text-slate-400 hover:bg-slate-200"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => setSelectedMenuCatFilter(cat.id)}
                          className="px-1 py-0.5 font-semibold"
                        >
                          {cat.label} ({count})
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingCatId(cat.id);
                            setEditingCatLabel(cat.label);
                          }}
                          className="rounded p-0.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700"
                          title="ແກ້ໄຂຊື່ໝວດໝູ່"
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
                        {state.categories.length > 1 && (
                          <button
                            type="button"
                            onClick={() => handleDeleteCategory(cat.id)}
                            className="rounded p-0.5 text-slate-400 hover:bg-red-100 hover:text-red-600"
                            title="ລຶບໝວດໝູ່"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        )}
                      </>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Default Automatic Bill Discount Configuration (% Only) */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50/70 px-3.5 py-2.5">
              <div>
                <div className="text-xs font-semibold text-amber-950">
                  ສ່ວນຫຼຸດເລີ່ມຕົ້ນອັດຕະໂນມັດໃນບິນ (%)
                </div>
                <div className="text-[11px] text-amber-800">
                  ເມື່ອຕັ້ງເປີເຊັນໄວ້ ບິນຈະຫັກສ່ວນຫຼຸດ % ອັດຕະໂນມັດ ແລະ ສາມາດປ້ອນສ່ວນຫຼຸດ ₭ ເພີ່ມໄດ້ໂດຍກົງຢູ່ໜ້າບິນ
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center overflow-hidden rounded-lg border border-amber-300 bg-white">
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={defaultDiscountValue}
                    onChange={(e) => setDefaultDiscountValue(e.target.value)}
                    placeholder="0"
                    className="w-20 px-2.5 py-1.5 font-mono-nums text-xs font-semibold text-slate-900 focus:outline-none"
                  />
                  <span className="border-l border-amber-200 bg-amber-100 px-2.5 py-1.5 text-xs font-bold text-amber-900">
                    %
                  </span>
                </div>
                <button
                  type="button"
                  disabled={savingDefaultDiscount}
                  onClick={handleSaveDefaultDiscount}
                  className="rounded-lg bg-amber-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50 whitespace-nowrap"
                >
                  {savingDefaultDiscount ? 'ກຳລັງບັນທຶກ...' : 'ບັນທຶກສ່ວນຫຼຸດ'}
                </button>
              </div>
            </div>
          </div>

          {/* Filtered Menu List with Edit, Custom Image Regeneration & Delete */}
          {(() => {
            const visibleMenu =
              selectedMenuCatFilter === 'all'
                ? state.menu
                : state.menu.filter((m) => m.category === selectedMenuCatFilter);
            const menuLang = state.settings.menuDisplayLanguage || 'lo';
            return (
              <div className="rounded-xl border border-slate-200 bg-white divide-y divide-slate-100">
                {visibleMenu.length === 0 ? (
                  <div className="py-10 text-center text-sm text-slate-400">
                    ຍັງບໍ່ມີເມນູໃນໝວດໝູ່ນີ້ — ກົດ “+ ເພີ່ມເມນູໃໝ່” ໄດ້ເລີຍ
                  </div>
                ) : (
                  visibleMenu.map((item) => {
                    const localizedName = getLocalizedMenuName(item, menuLang);
                    return (
                      <div
                        key={item.id}
                        className={`flex items-center justify-between gap-3 px-4 py-3 text-sm ${
                          editingMenuId === item.id ? 'bg-emerald-50/50' : ''
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          {item.imageUrl ? (
                            <img
                              src={item.imageUrl}
                              alt={localizedName}
                              referrerPolicy="no-referrer"
                              className="h-10 w-14 shrink-0 rounded-md border border-slate-200 object-cover bg-slate-50"
                            />
                          ) : (
                            <div className="flex h-10 w-14 shrink-0 items-center justify-center rounded-md border border-slate-200 bg-slate-50 text-slate-400">
                              <UtensilsCrossed className="h-4 w-4" />
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="truncate font-medium text-slate-900">
                              {localizedName}
                              {menuLang !== 'lo' && localizedName !== item.name && (
                                <span className="ml-2 text-xs font-normal text-slate-400">
                                  ({item.name})
                                </span>
                              )}
                            </div>
                            <div className="truncate text-xs text-slate-500">
                              {getCategoryLabel(item.category)} · ຄຳເອີ້ນ: {item.aliases.join(', ')}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="mr-2 font-mono-nums font-semibold text-slate-900">
                            {formatLak(item.price)}
                          </span>
                          <button
                            type="button"
                            disabled={regeneratingMenuId === item.id}
                            onClick={() => {
                              setImagePromptItem(item);
                              setImagePromptText('');
                            }}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                            title="ປ່ຽນຮູບເມນູໃໝ່ຕາມສັ່ງ"
                          >
                            <Sparkles className="h-3.5 w-3.5 text-emerald-600" />
                            <span className="hidden sm:inline">
                              {regeneratingMenuId === item.id ? 'ກຳລັງສ້າງ...' : 'ປ່ຽນຮູບ'}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleStartEditMenu(item)}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                            title="ແກ້ໄຂເມນູ"
                          >
                            <Pencil className="h-3.5 w-3.5 text-emerald-600" />
                            ແກ້ໄຂ
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteMenuItem(item.id)}
                            className="rounded-md p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                            title="ລຶບເມນູ"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            );
          })()}

          {/* Draggable Category Creation Popup */}
          {categoryModalOpen && (
            <DraggableModal
              title="ເພີ່ມໝວດໝູ່ອາຫານໃໝ່"
              subtitle="ບັນທຶກໝວດໝູ່ເພື່ອໃຊ້ແຍກເມນູໃນໜ້າຂາຍ ແລະ ຈໍສະແດງເມນູ"
              onClose={() => setCategoryModalOpen(false)}
              maxWidthClass="max-w-sm"
            >
              <form onSubmit={handleAddCategory} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    ຊື່ໝວດໝູ່ອາຫານ *
                  </label>
                  <input
                    type="text"
                    autoFocus
                    required
                    value={newCatLabel}
                    onChange={(e) => setNewCatLabel(e.target.value)}
                    placeholder="ເຊັ່ນ: ຂອງຫວານ, ອາຫານວ່າງ..."
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setCategoryModalOpen(false)}
                    className="rounded-lg border border-slate-300 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    ຍົກເລີກ
                  </button>
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                  >
                    <Check className="h-3.5 w-3.5" />
                    ບັນທຶກໝວດໝູ່
                  </button>
                </div>
              </form>
            </DraggableModal>
          )}

          {/* Draggable Add / Edit Menu Item Popup */}
          {menuModalOpen && (
            <DraggableModal
              title={editingMenuId ? 'ແກ້ໄຂລາຍການເມນູ' : 'ເພີ່ມເມນູໃໝ່'}
              subtitle="ກຳນົດຊື່, ລາຄາ, ໝວດໝູ່ ແລະ ຮູບພາບອາຫານຈິງ"
              onClose={resetMenuForm}
              maxWidthClass="max-w-xl"
            >
              <form onSubmit={handleSaveMenuItem} className="space-y-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                  <div className="sm:col-span-5">
                    <label className="block text-xs font-medium text-slate-700">ຊື່ເມນູ *</label>
                    <input
                      ref={dishNameInputRef}
                      type="text"
                      autoFocus
                      required
                      value={newDishName}
                      onChange={(e) => setNewDishName(e.target.value)}
                      placeholder="ເຊັ່ນ: ເຂົ້າປຽກຕີນໄກ່, ນ້ຳແປັບຊີ..."
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                    />
                  </div>
                  <div className="sm:col-span-4">
                    <label className="block text-xs font-medium text-slate-700">ໝວດໝູ່</label>
                    <select
                      value={newDishCategory}
                      onChange={(e) => setNewDishCategory(e.target.value as MenuCategory)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                    >
                      {state.categories.map((cat) => (
                        <option key={cat.id} value={cat.id}>
                          {cat.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-xs font-medium text-slate-700">ລາຄາ (ກີບ) *</label>
                    <input
                      type="text"
                      inputMode="numeric"
                      required
                      value={newDishPrice}
                      onChange={(e) => setNewDishPrice(formatNumberWithCommas(e.target.value))}
                      placeholder="0"
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono-nums text-sm text-slate-900"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      ຄຳເອີ້ນສຳຮອງສຳລັບສັ່ງດ້ວຍສຽງ (ຂັ້ນດ້ວຍໝາຍຈຸດ)
                    </label>
                    <input
                      type="text"
                      value={newDishAliases}
                      onChange={(e) => setNewDishAliases(e.target.value)}
                      placeholder="ເຊັ່ນ: ເຝີນ້ອຍ, ເຝີທຳມະດາ"
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      ຄຳສັ່ງລັກສະນະຮູບພາບ (ຖ້າມີ)
                    </label>
                    <input
                      type="text"
                      value={newDishImageHint}
                      onChange={(e) => setNewDishImageHint(e.target.value)}
                      placeholder="ເຊັ່ນ: ຖ້ວຍເຊລາມິກ, ແສງທຳມະຊາດ..."
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={generatingImg || addingMenu}
                    onClick={handlePreviewDishImage}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
                  >
                    <Sparkles className="h-3.5 w-3.5 text-emerald-600" />
                    {generatingImg ? 'ກຳລັງສ້າງຮູບ...' : 'ສ້າງຮູບອາຫານໂອໂຕ'}
                  </button>
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50">
                    <Upload className="h-3.5 w-3.5 text-emerald-600" />
                    <span>ອັບໂຫຼດຮູບເອງ</span>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={handleDishFileUpload}
                      className="hidden"
                    />
                  </label>
                </div>

                {previewDishImage && (
                  <div className="flex items-center gap-3 rounded-lg border border-emerald-200 bg-emerald-50/60 p-2.5">
                    <img
                      src={previewDishImage}
                      alt={newDishName || 'ຕົວຢ່າງຮູບເມນູ'}
                      referrerPolicy="no-referrer"
                      className="h-14 w-20 rounded-md border border-slate-200 bg-white object-cover"
                    />
                    <div className="text-xs text-emerald-900">
                      <div className="font-semibold">ຮູບພາບສຳລັບ: {newDishName || 'ເມນູ'}</div>
                      <div className="text-emerald-700">ກົດ “ບັນທຶກ” ເພື່ອເພີ່ມເຂົ້າໜ້າຂາຍ</div>
                    </div>
                  </div>
                )}

                <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
                  <button
                    type="button"
                    onClick={resetMenuForm}
                    className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    ຍົກເລີກ
                  </button>
                  <button
                    type="submit"
                    disabled={addingMenu}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                  >
                    {editingMenuId ? <Check className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
                    {addingMenu ? 'ກຳລັງບັນທຶກ...' : editingMenuId ? 'ບັນທຶກການແກ້ໄຂ' : 'ບັນທຶກເມນູໃໝ່'}
                  </button>
                </div>
              </form>
            </DraggableModal>
          )}

          {/* Custom Image Change Modal (Draggable) */}
          {imagePromptItem && (
            <DraggableModal
              title={`ປ່ຽນຮູບເມນູ: ${imagePromptItem.name}`}
              subtitle="ສັ່ງລັກສະນະຮູບພາບໃໝ່ ຫຼື ອັບໂຫຼດຮູບຈາກເຄື່ອງເອງໄດ້ເລີຍ"
              onClose={() => setImagePromptItem(null)}
              maxWidthClass="max-w-md"
            >
              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    ຄຳສັ່ງລັກສະນະຮູບໃໝ່ (ປະວ່າງໄດ້ ຖ້າຕ້ອງການຮູບທຳມະຊາດອັດຕະໂນມັດ)
                  </label>
                  <input
                    type="text"
                    autoFocus
                    value={imagePromptText}
                    onChange={(e) => setImagePromptText(e.target.value)}
                    placeholder="ເຊັ່ນ: ຖ້ວຍເຊລາມິກສີຂາວ, ໃສ່ຜັກຫອມຫຼາຍໆ, ວາງເທິງໂຕະໄມ້..."
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50">
                    <Upload className="h-3.5 w-3.5 text-emerald-600" />
                    ອັບໂຫຼດຮູບເອງ
                    <input
                      type="file"
                      accept="image/*"
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        e.target.value = '';
                        if (!f || !imagePromptItem) return;
                        try {
                          const { dataUrl } = await fileToDataUrl(f);
                          await handleRegenerateExistingDishImage(imagePromptItem, undefined, dataUrl);
                        } catch {
                          onNotify('ອ່ານຮູບພາບບໍ່ສຳເລັດ', 'error');
                        }
                      }}
                      className="hidden"
                    />
                  </label>

                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setImagePromptItem(null)}
                      className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-medium text-slate-700"
                    >
                      ຍົກເລີກ
                    </button>
                    <button
                      type="button"
                      disabled={regeneratingMenuId === imagePromptItem.id}
                      onClick={() =>
                        handleRegenerateExistingDishImage(imagePromptItem, imagePromptText)
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      {regeneratingMenuId === imagePromptItem.id
                        ? 'ກຳລັງສ້າງ...'
                        : 'ສ້າງຮູບໃໝ່ຕາມສັ່ງ'}
                    </button>
                  </div>
                </div>
              </div>
            </DraggableModal>
          )}
        </div>
      )}

      {/* Tab 4: Table Manager (Full-Width Grid) */}
      {subTab === 'tables' && (
        <div className="w-full space-y-6">
          <form
            onSubmit={handleAddTable}
            className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 bg-white p-5"
          >
            <div className="flex-1 min-w-[200px]">
              <label className="block text-xs font-medium text-slate-700">
                ຊື່ໂຕະໃໝ່ (ປະວ່າງຈະໃສ່ຊື່ອັດຕະໂນມັດ ເຊັ່ນ: ໂຕະ 9)
              </label>
              <input
                type="text"
                value={newTableLabel}
                onChange={(e) => setNewTableLabel(e.target.value)}
                placeholder="ເຊັ່ນ: ໂຕະ 9 ຫຼື ໂຕະ VIP 1"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
              />
            </div>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700 whitespace-nowrap"
            >
              <Plus className="h-4 w-4" />
              ເພີ່ມໂຕະໃໝ່
            </button>
          </form>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {state.tables.map((t) => {
              const hasItems = t.items.length > 0;
              const isTakeaway = t.tableId === 'TAKEAWAY' || /^TAKEAWAY-\d+$/i.test(t.tableId);
              const itemCount = t.items.reduce((s, i) => s + i.quantity, 0);
              return (
                <div
                  key={t.tableId}
                  className={`flex flex-col justify-between gap-2.5 rounded-xl border p-3 text-sm transition-colors ${
                    hasItems
                      ? 'border-amber-300 bg-amber-50/90 shadow-xs'
                      : isTakeaway
                        ? 'border-sky-200 bg-sky-50/50'
                        : 'border-emerald-200 bg-emerald-50/35'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-mono text-[10px] font-semibold text-slate-500">
                          {t.tableId}
                        </span>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                            hasItems
                              ? 'bg-amber-500 text-white'
                              : isTakeaway
                                ? 'bg-sky-600 text-white'
                                : 'bg-emerald-600 text-white'
                          }`}
                        >
                          {hasItems ? `ມີແຂກ (${itemCount})` : isTakeaway ? 'ກັບບ້ານ' : 'ວ່າງ'}
                        </span>
                      </div>
                      {editingTableId === t.tableId ? (
                        <div className="mt-1.5 flex items-center gap-1">
                          <input
                            type="text"
                            value={editingTableLabel}
                            onChange={(e) => setEditingTableLabel(e.target.value)}
                            className="min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900"
                          />
                          <button
                            type="button"
                            onClick={() => handleSaveRenameTable(t.tableId)}
                            className="rounded-md bg-emerald-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700"
                          >
                            ບັນທຶກ
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingTableId(null)}
                            className="rounded-md border border-slate-300 bg-white p-1 text-slate-600 hover:bg-slate-50"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                      ) : (
                        <>
                          <div className="mt-1 truncate font-bold text-slate-900">{t.label}</div>
                          <div
                            className={`text-[11px] ${
                              hasItems ? 'font-medium text-amber-800' : 'text-slate-500'
                            }`}
                          >
                            {hasItems
                              ? `ກຳລັງມີບິນ ${itemCount} ລາຍການ`
                              : isTakeaway
                                ? 'ຊື້ກັບບ້ານ'
                                : 'ພ້ອມຮັບແຂກ'}
                          </div>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingTableId(t.tableId);
                        setEditingTableLabel(t.label);
                      }}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <Pencil className="h-3.5 w-3.5 text-emerald-600" />
                      ປ່ຽນຊື່
                    </button>
                    {!isTakeaway && (
                      <button
                        type="button"
                        disabled={hasItems}
                        onClick={() => handleDeleteTable(t.tableId)}
                        className="rounded-md p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:text-slate-400"
                        title={hasItems ? 'ໂຕະນີ້ມີບິນຄ້າງຢູ່ ລຶບບໍ່ໄດ້' : 'ລຶບໂຕະ'}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Tab 4: About System & "ປັບປຸງລະບົບ" (Full Width, Always Clickable Manually Even When Expired) */}
      {subTab === 'about' && (
        <div className="w-full space-y-6 rounded-xl border border-slate-200 bg-white p-6">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4">
            <div>
              <h3 className="text-lg font-semibold text-slate-900">ກ່ຽວກັບລະບົບ &amp; ອາຍຸການໃຊ້ງານ</h3>
              <p className="mt-1 text-xs text-slate-500">
                ລະຫັດເຄື່ອງ (Device ID): <span className="font-mono font-semibold text-slate-800">{state.license.deviceId}</span>
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setCreatorModalOpen(true);
                setCreatorUnlocked(false);
              }}
              className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <KeyRound className="h-4 w-4" />
              ປັບປຸງລະບົບ (ຕໍ່ອາຍຸ)
            </button>
          </div>

          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <div className="rounded-lg border border-slate-100 bg-slate-50/70 p-4">
              <div className="text-xs text-slate-500">ສະຖານະລະບົບ</div>
              <div
                className={`mt-1 text-sm font-bold ${
                  state.license.isPermanent
                    ? 'text-emerald-700'
                    : state.license.isExpired
                      ? 'text-red-600'
                      : 'text-emerald-700'
                }`}
              >
                {state.license.isPermanent
                  ? 'ບໍ່ມີກຳນົດ (ຖາວອນ)'
                  : state.license.isExpired
                    ? 'ໝົດອາຍຸ / ລັອກແລ້ວ'
                    : 'ກຳລັງໃຊ້ງານໄດ້ປົກກະຕິ'}
              </div>
            </div>
            <div className="rounded-lg border border-slate-100 bg-slate-50/70 p-4">
              <div className="text-xs text-slate-500">ໃຊ້ໄປແລ້ວ / ທັງໝົດ</div>
              <div className="mt-1 font-mono-nums text-sm font-bold text-slate-900">
                {state.license.isPermanent
                  ? `${state.license.elapsedDays} ວັນ · ບໍ່ມີກຳນົດ`
                  : `${state.license.elapsedDays} / ${state.license.totalDays} ວັນ`}
              </div>
            </div>
            <div className="rounded-lg border border-slate-100 bg-slate-50/70 p-4">
              <div className="text-xs text-slate-500">ເຫຼືອເວລາອີກ</div>
              <div className="mt-1 font-mono-nums text-sm font-bold text-slate-900">
                {state.license.isPermanent ? 'ບໍ່ມີກຳນົດ (ຖາວອນ)' : `${state.license.remainingDays} ວັນ`}
              </div>
            </div>
            <div className="rounded-lg border border-slate-100 bg-slate-50/70 p-4">
              <div className="text-xs text-slate-500">ການຄວບຄຸມດ້ວຍສຽງ</div>
              <div className="mt-1 text-sm font-bold text-slate-800">
                ປ້ອງກັນສິດ (ຕ້ອງກົດເອງ)
              </div>
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600 space-y-1.5">
            <div>
              <strong>ການເຕືອນ:</strong>{' '}
              {state.license.isPermanent
                ? 'ປິດການແຈ້ງເຕືອນໝົດອາຍຸ (ອະນຸມັດໃຊ້ແບບຖາວອນ)'
                : state.license.warningMode === 'interval'
                  ? `ເຕືອນທຸກໆ ${state.license.intervalDays} ວັນ (ສູງສຸດ ${state.license.maxWarnings} ຄັ້ງ)`
                  : `ເຕືອນໃນວັນທີ: ${state.license.specificWarningDays.join(', ')}`}
            </div>
            <div>
              <strong>ລະຫັດຕິດຕັ້ງໃໝ່ &amp; ປັບປຸງລະບົບ:</strong> ຖືກເຊື່ອງໄວ້ເພື່ອຄວາມປອດໄພ — ໃຊ້ປຸ່ມ “ປັບປຸງລະບົບ” ເພື່ອຢືນຢັນສິດດ້ວຍລະຫັດຜູ້ສ້າງ (ບໍ່ສະແດງລະຫັດໃຫ້ຜູ້ອື່ນເຫັນ).
            </div>
            <div>
              <strong>ຖານຂໍ້ມູນ Firebase Cloud:</strong> Project Name: <code className="font-mono font-semibold text-slate-900">Mini Hot Pot Shop</code> · Project ID: <code className="font-mono font-semibold text-slate-900">{cloudSync?.projectId || 'mini-hot-pot-shop'}</code> (325212163534) · Admin Email: <code className="font-mono font-semibold text-slate-900">designingwebappsalls@gmail.com</code>.
            </div>
          </div>

          {typeof window !== 'undefined' && window.desktopAPI?.setVoiceBackendUrl && (
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5">
              <div>
                <h4 className="text-sm font-bold text-slate-900">
                  ຕັ້ງຄ່າ Voice Backend URL (ສະເພາະແອັບ Windows)
                </h4>
                <p className="mt-0.5 text-xs text-slate-500">
                  ປະໄວ້ໃຫ້ຫວ່າງເພື່ອໃຊ້ Local Mode ໃນເຄື່ອງ (ຫຼື ວາງລິ້ງ Cloud Run <code className="font-mono">https://...run.app</code> ຖ້າມີ Backend ກາງ).
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="url"
                  value={desktopBackendUrl}
                  onChange={(e) => setDesktopBackendUrl(e.target.value)}
                  placeholder="https://your-backend.run.app (ປະຫວ່າງ = Local Mode)"
                  className="min-w-[220px] flex-1 rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-emerald-500 focus:outline-none"
                />
                <button
                  type="button"
                  disabled={savingDesktopBackend}
                  onClick={async () => {
                    if (!window.desktopAPI?.setVoiceBackendUrl) return;
                    setSavingDesktopBackend(true);
                    try {
                      const res = await window.desktopAPI.setVoiceBackendUrl(desktopBackendUrl.trim());
                      setDesktopBackendUrl(res.voiceBackendUrl || '');
                      onNotify(
                        res.voiceBackendUrl
                          ? `ບັນທຶກ Voice Backend ແລ້ວ: ${res.voiceBackendUrl}`
                          : 'ລຶບລິ້ງ Backend — ກັບໄປໃຊ້ Local Mode ແລ້ວ',
                        'success'
                      );
                    } catch (err) {
                      onNotify(err instanceof Error ? err.message : 'ບັນທຶກ URL ບໍ່ສຳເລັດ', 'error');
                    } finally {
                      setSavingDesktopBackend(false);
                    }
                  }}
                  className="rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  {savingDesktopBackend ? 'ກຳລັງບັນທຶກ...' : 'ບັນທຶກ'}
                </button>
                <button
                  type="button"
                  disabled={savingDesktopBackend || !desktopBackendUrl}
                  onClick={async () => {
                    if (!window.desktopAPI?.setVoiceBackendUrl) return;
                    setSavingDesktopBackend(true);
                    try {
                      await window.desktopAPI.setVoiceBackendUrl('');
                      setDesktopBackendUrl('');
                      onNotify('ລຶບລິ້ງ Backend ແລ້ວ — ກັບໄປໃຊ້ Local Mode', 'success');
                    } catch (err) {
                      onNotify(err instanceof Error ? err.message : 'ລຶບ URL ບໍ່ສຳເລັດ', 'error');
                    } finally {
                      setSavingDesktopBackend(false);
                    }
                  }}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  ລຶບລິ້ງ
                </button>
              </div>
            </div>
          )}

          <OwnerMobileShareCard
            onNotify={onNotify}
            userEmail={cloudSync?.userEmail ?? null}
          />

          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <div className="space-y-1.5">
              <h4 className="text-sm font-bold text-slate-900">
                ຕິດຕັ້ງເປັນໂປຣແກຣມ Windows (ລວມໃນໂຄດແອັບແລ້ວ)
              </h4>
              <p className="text-xs text-slate-600 leading-relaxed">
                ເມື່ອໂຫຼດໄຟລ໌ໂຄດແອັບ (ZIP) ອອກໄປແຕກໄຟລ໌ ໃຫ້ດັບເບິ້ນຄລິກໄຟລ໌ <code className="font-mono font-semibold text-slate-900">Install Mini Hot Pot Shop.bat</code> ທີ່ຢູ່ໜ້າແລກຂອງໂຟນເດີ (ຫຼື <code className="font-mono font-semibold text-slate-900">windows\Install-Mini-Hot-Pot-Shop.bat</code>) ເພື່ອຕິດຕັ້ງເປັນໂປຣແກຣມ Desktop ແທ້ທີ່ <strong>ບໍ່ມີຊ່ອງ Browser</strong>.
              </p>
              <p className="text-xs text-slate-500 leading-relaxed">
                ຫາກກຳນົດ URL ອອນໄລນ໌ຂອງເວັບທີ່ Publish ແລ້ວ ແອັບຈະດຶງໜ້າອອນໄລນ໌ມາສະແດງ ແລະ ອັບເດດອັດຕະໂນມັດເມື່ອປິດ-ເປີດໃໝ່ ຫຼື ກົດ <code className="font-mono font-semibold text-slate-800">F5</code> / <code className="font-mono font-semibold text-slate-800">Ctrl+R</code> — ແລະ ຫາກຍັງບໍ່ໄດ້ Publish ຫຼື ອິນເຕີເນັດ/ເຊີບເວີອອນໄລນ໌ເຂົ້າບໍ່ໄດ້ ແອັບຈະສະຫຼັບໄປໃຊ້ລະບົບພາຍໃນເຄື່ອງ (Local Server) ໃຫ້ອັດຕະໂນມັດທັນທີ.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <PWAInstallButton />
            </div>
          </div>
        </div>
      )}

      {/* Creator Passcode & License Management Modal (Draggable, Secret Hidden) */}
      {creatorModalOpen && (
        <DraggableModal
          title={
            !creatorUnlocked
              ? 'ປ້ອນລະຫັດຜູ້ສ້າງ (ປັບປຸງລະບົບ)'
              : 'ຕັ້ງຄ່າອາຍຸການໃຊ້ງານ & ການເຕືອນ (ຜູ້ສ້າງ)'
          }
          onClose={() => {
            setCreatorModalOpen(false);
            setCreatorUnlocked(false);
            setPasscodeInput('');
            setShowPasscodeInput(false);
            setNewPasscode('');
            setShowNewPasscode(false);
          }}
          maxWidthClass="max-w-lg"
        >
          {!creatorUnlocked ? (
            <form onSubmit={handleVerifyCreatorPasscode} className="space-y-4">
              <div className="flex items-center gap-2 text-xs text-slate-500">
                <Lock className="h-4 w-4 shrink-0 text-slate-600" />
                <span>ສະເພາະຜູ້ສ້າງລະບົບເທົ່ານັ້ນທີ່ສາມາດຕັ້ງຄ່າອາຍຸການໃຊ້ງານ ແລະ ຕໍ່ອາຍຸໄດ້</span>
              </div>
              <div className="relative">
                <input
                  type={showPasscodeInput ? 'text' : 'password'}
                  autoFocus
                  value={passcodeInput}
                  onChange={(e) => setPasscodeInput(e.target.value)}
                  placeholder="ປ້ອນລະຫັດຜູ້ສ້າງ..."
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 pr-10 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPasscodeInput((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                  title={showPasscodeInput ? 'ເຊື່ອງລະຫັດ' : 'ສະແດງລະຫັດ'}
                >
                  {showPasscodeInput ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setCreatorModalOpen(false);
                    setPasscodeInput('');
                    setShowPasscodeInput(false);
                  }}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  ຍົກເລີກ
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
                >
                  ຢືນຢັນລະຫັດ
                </button>
              </div>
            </form>
          ) : (
            <div className="space-y-4">
              {/* Clear 2-option toggle: ບໍ່ມີກຳນົດ vs ມີກຳນົດ */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-slate-800">
                    ຮູບແບບອາຍຸການໃຊ້ງານ
                  </span>
                  <span className="text-[11px] text-slate-500">
                    Device ID: {state.license.deviceId}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setExpiryMode('unlimited')}
                    className={`flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2.5 text-xs font-bold transition-colors ${
                      expiryMode === 'unlimited'
                        ? 'border-emerald-600 bg-emerald-600 text-white shadow-sm'
                        : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <ShieldCheck className="h-4 w-4" />
                    <span>ບໍ່ມີກຳນົດ (ຖາວອນ)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setExpiryMode('limited')}
                    className={`flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2.5 text-xs font-bold transition-colors ${
                      expiryMode === 'limited'
                        ? 'border-amber-600 bg-amber-600 text-white shadow-sm'
                        : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <span>ມີກຳນົດເວລາ</span>
                  </button>
                </div>
              </div>

              {expiryMode === 'unlimited' ? (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 text-xs text-emerald-900 space-y-1">
                  <div className="font-bold">ໂໝດບໍ່ມີກຳນົດ (ຖາວອນ)</div>
                  <p className="text-emerald-800 leading-relaxed">
                    ເມື່ອກົດ <strong>ບັນທຶກ</strong> ດ້ານລຸ່ມ ລະບົບຈະບໍ່ມີກຳນົດອາຍຸການໃຊ້ງານ, ບໍ່ນັບ 30 ວັນ ແລະ ຈະບໍ່ຂຶ້ນແຈ້ງເຕືອນໝົດອາຍຸອີກ.
                  </p>
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-medium text-slate-700">
                        ຈຳນວນວັນໃຊ້ງານ (ວັນ)
                      </label>
                      <input
                        type="number"
                        min={1}
                        value={totalDays}
                        onChange={(e) => setTotalDays(Math.max(1, Number(e.target.value) || 1))}
                        className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 font-mono-nums text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700">
                        ຮູບແບບການແຈ້ງເຕືອນ
                      </label>
                      <div className="mt-1 flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => setWarningMode('interval')}
                          className={`flex-1 rounded-lg border px-2 py-1.5 text-[11px] font-medium ${
                            warningMode === 'interval'
                              ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                              : 'border-slate-200 text-slate-700'
                          }`}
                        >
                          ເປັນຮອບ
                        </button>
                        <button
                          type="button"
                          onClick={() => setWarningMode('specific')}
                          className={`flex-1 rounded-lg border px-2 py-1.5 text-[11px] font-medium ${
                            warningMode === 'specific'
                              ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                              : 'border-slate-200 text-slate-700'
                          }`}
                        >
                          ກຳນົດວັນ
                        </button>
                      </div>
                    </div>
                  </div>

                  {warningMode === 'interval' ? (
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-slate-700">
                          ເຕືອນທຸກໆ (ວັນ)
                        </label>
                        <input
                          type="number"
                          min={1}
                          value={intervalDays}
                          onChange={(e) => setIntervalDays(Number(e.target.value))}
                          className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 font-mono-nums text-sm"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700">
                          ຈຳນວນຄັ້ງທີ່ເຕືອນ
                        </label>
                        <input
                          type="number"
                          min={1}
                          value={maxWarnings}
                          onChange={(e) => setMaxWarnings(Number(e.target.value))}
                          className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 font-mono-nums text-sm"
                        />
                      </div>
                    </div>
                  ) : (
                    <div>
                      <label className="block text-xs font-medium text-slate-700">
                        ລະບຸວັນທີ່ໃຫ້ຂຶ້ນເຕືອນ (ຂັ້ນດ້ວຍໝາຍຈຸດ)
                      </label>
                      <input
                        type="text"
                        value={specificDaysText}
                        onChange={(e) => setSpecificDaysText(e.target.value)}
                        placeholder="20, 25"
                        className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 font-mono-nums text-sm"
                      />
                    </div>
                  )}
                </>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700">
                  ປ່ຽນລະຫັດຜູ້ສ້າງໃໝ່ (ຖ້າຕ້ອງການ)
                </label>
                <div className="relative mt-1">
                  <input
                    type={showNewPasscode ? 'text' : 'password'}
                    value={newPasscode}
                    onChange={(e) => setNewPasscode(e.target.value)}
                    placeholder="ປະວ່າງຖ້າບໍ່ປ່ຽນ"
                    className="w-full rounded-lg border border-slate-300 px-3 py-1.5 pr-9 text-sm"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPasscode((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                    title={showNewPasscode ? 'ເຊື່ອງລະຫັດ' : 'ສະແດງລະຫັດ'}
                  >
                    {showNewPasscode ? (
                      <EyeOff className="h-3.5 w-3.5" />
                    ) : (
                      <Eye className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={requireInstallGate}
                  onChange={(e) => setRequireInstallGate(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-emerald-600"
                />
                <span>ບັງຄັບໃສ່ລະຫັດອະນຸຍາດກ່ອນຕິດຕັ້ງໃໝ່ (ກັນຄົນລົງເອງ)</span>
              </label>

              <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-3">
                <button
                  type="button"
                  disabled={savingLicense}
                  onClick={() =>
                    handleUpdateLicense({ isPermanent: expiryMode === 'unlimited' })
                  }
                  className={`flex-1 rounded-lg px-4 py-2.5 text-xs font-bold text-white shadow-sm transition-colors disabled:opacity-60 ${
                    expiryMode === 'unlimited'
                      ? 'bg-emerald-600 hover:bg-emerald-700'
                      : 'bg-slate-900 hover:bg-slate-800'
                  }`}
                >
                  {savingLicense
                    ? 'ກຳລັງບັນທຶກ...'
                    : expiryMode === 'unlimited'
                      ? 'ບັນທຶກ (ບໍ່ມີກຳນົດ)'
                      : `ບັນທຶກ (ມີກຳນົດ ${totalDays} ວັນ)`}
                </button>
                {expiryMode === 'limited' && (
                  <button
                    type="button"
                    disabled={savingLicense}
                    onClick={() =>
                      handleUpdateLicense({ isPermanent: false, resetStartDate: true })
                    }
                    className="flex-1 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-60"
                  >
                    ບັນທຶກ &amp; ເລີ່ມວັນທີ 1 ໃໝ່
                  </button>
                )}
              </div>

              {/* Testing Simulator Controls (only shown in ມີກຳນົດ mode) */}
              {expiryMode === 'limited' && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
                  <div className="text-xs font-semibold text-slate-700">
                    ທົດສອບຈຳລອງວັນເວລາ (ເພື່ອເບິ່ງຕອນເຕືອນ ແລະ ຕອນລັອກ):
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={savingLicense}
                      onClick={() =>
                        handleUpdateLicense({ isPermanent: false, simulatedDayOffset: 10 })
                      }
                      className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-700 hover:bg-slate-100 disabled:opacity-60"
                    >
                      ຈຳລອງວັນທີ 10 (ເຕືອນ)
                    </button>
                    <button
                      type="button"
                      disabled={savingLicense}
                      onClick={() =>
                        handleUpdateLicense({ isPermanent: false, simulatedDayOffset: 20 })
                      }
                      className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-700 hover:bg-slate-100 disabled:opacity-60"
                    >
                      ຈຳລອງວັນທີ 20 (ເຕືອນ)
                    </button>
                    <button
                      type="button"
                      disabled={savingLicense}
                      onClick={() =>
                        handleUpdateLicense({ isPermanent: false, simulatedDayOffset: totalDays })
                      }
                      className="rounded-md border border-red-300 bg-red-50 px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-100 disabled:opacity-60"
                    >
                      ຈຳລອງຮອດວັນທີ {totalDays} (ລັອກແອັບ)
                    </button>
                    <button
                      type="button"
                      disabled={savingLicense}
                      onClick={() => handleUpdateLicense({ lockInstallNow: true })}
                      className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-700 hover:bg-slate-100 disabled:opacity-60"
                    >
                      ທົດສອບໜ້າລັອກຕອນຕິດຕັ້ງ
                    </button>
                  </div>
                </div>
              )}
            </div>
            )}
        </DraggableModal>
      )}
    </div>
  );
};
