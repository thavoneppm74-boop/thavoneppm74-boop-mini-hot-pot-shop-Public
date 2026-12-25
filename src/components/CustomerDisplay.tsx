import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Copy,
  ExternalLink,
  Image as ImageIcon,
  Maximize2,
  Minimize2,
  QrCode,
  Send,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  BankCode,
  IncomingTransfer,
  PosStatePayload,
} from '../types/pos';
import {
  fileToDataUrl,
  formatLak,
  formatNumberWithCommas,
  playStreamingTts,
} from '../utils/audio';
import {
  loadAudioRoutingSettings,
  saveAudioRoutingSettings,
  subscribeAudioRoutingSettings,
} from '../utils/audioSettings';
import { getItemNoteBadgeClass, groupBillItemsByOrigin } from '../utils/billing';
import { getLocalizedOrderItemName } from '../utils/menuLang';
import { DraggableModal } from './DraggableModal';
import { LocalQrCode } from './LocalQrCode';

interface CustomerDisplayProps {
  state: PosStatePayload;
  standalone?: boolean;
  isLocked: boolean;
  onGuardLocked: () => boolean;
  onSelectBank: (bank: BankCode) => Promise<void>;
  onClearLatestPayment: () => Promise<void>;
  onMatchTransfer: (transferId: string, tableId: string) => Promise<void>;
  onStateUpdate: (nextState: PosStatePayload) => void;
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
  onOpenDisplayScreen?: (mode: 'customer' | 'transfers' | 'menu') => void;
  onExternalScreenClick?: (mode: 'customer' | 'transfers' | 'menu') => void;
  onCloseStandalone?: () => void;
}


export const CustomerDisplay: React.FC<CustomerDisplayProps> = ({
  state,
  standalone = false,
  isLocked,
  onGuardLocked,
  onSelectBank,
  onClearLatestPayment,
  onMatchTransfer,
  onStateUpdate,
  onNotify,
  onOpenDisplayScreen,
  onExternalScreenClick,
  onCloseStandalone,
}) => {
  const { customerDisplay, settings, transfers, tables } = state;
  const enabledProfiles = settings.qrProfiles.filter((q) => q.enabled);
  const activeQr =
    enabledProfiles.find((q) => q.bank === customerDisplay.selectedBank) ||
    enabledProfiles[0] ||
    settings.qrProfiles[0];

  const [uploadingSlip, setUploadingSlip] = useState(false);
  const [simAmount, setSimAmount] = useState(
    customerDisplay.totalAmount > 0 ? String(customerDisplay.totalAmount) : '50000'
  );
  const [simBank, setSimBank] = useState<BankCode>('BCEL');
  const [simLoading, setSimLoading] = useState(false);
  const [selectedMatchTable, setSelectedMatchTable] = useState<Record<string, string>>({});
  const [previewSlip, setPreviewSlip] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [audioCfg, setAudioCfg] = useState(() => loadAudioRoutingSettings());
  const lastAnnouncedBillSigRef = useRef<string>('');
  const billAnnounceTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  useEffect(() => {
    return subscribeAudioRoutingSettings((next) => setAudioCfg(next));
  }, []);

  // Optional bill-specific voice announcement on Screen 1 when enabled from Settings or Screen 1 toggle
  useEffect(() => {
    if (!standalone || !audioCfg.customerScreenAudioEnabled) return;
    if (!customerDisplay.activeTableId || customerDisplay.totalAmount <= 0) return;
    const sig = `${customerDisplay.activeTableId}|${customerDisplay.totalAmount}|${customerDisplay.items.length}`;
    if (sig === lastAnnouncedBillSigRef.current) return;
    if (billAnnounceTimerRef.current) window.clearTimeout(billAnnounceTimerRef.current);
    billAnnounceTimerRef.current = window.setTimeout(() => {
      lastAnnouncedBillSigRef.current = sig;
      const label = customerDisplay.activeTableLabel || customerDisplay.activeTableId;
      const speech = `ຍອດບິນ ${label} ລວມ ${Math.round(customerDisplay.totalAmount).toLocaleString('en-US')} ກີບ`;
      void playStreamingTts(
        speech,
        settings.assistantReplyLanguage || 'lo-LA',
        audioCfg.customerScreenOutputDeviceId || '',
        audioCfg.customerScreenOutputDeviceLabel || ''
      );
    }, 1000);
    return () => {
      if (billAnnounceTimerRef.current) window.clearTimeout(billAnnounceTimerRef.current);
    };
  }, [
    standalone,
    audioCfg.customerScreenAudioEnabled,
    audioCfg.customerScreenOutputDeviceId,
    audioCfg.customerScreenOutputDeviceLabel,
    customerDisplay.activeTableId,
    customerDisplay.activeTableLabel,
    customerDisplay.totalAmount,
    customerDisplay.items.length,
    settings.assistantReplyLanguage,
  ]);

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await document.documentElement.requestFullscreen();
      }
    } catch {
      // Fullscreen may be restricted inside sandboxed preview iframe
    }
  };

  const handleCopyScreenUrl = async (mode: 'customer' | 'transfers' | 'menu') => {
    const url = `${window.location.origin}/?mode=${mode}`;
    const label = mode === 'customer' ? '1 (ບິນ)' : mode === 'transfers' ? '2 (ເງິນໂອນ)' : '3 (ເມນູ)';
    try {
      await navigator.clipboard.writeText(url);
      onNotify(`ກັອບປີ້ລິ້ງຈໍ ${label} ແລ້ວ — ວາງໃນໜ້າຕ່າງໃໝ່ເພື່ອລາກໄປຈໍທີ 2/3`, 'success');
    } catch {
      const ta = document.createElement('textarea');
      ta.value = url;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
        onNotify(`ກັອບປີ້ລິ້ງຈໍ ${label} ແລ້ວ — ວາງໃນໜ້າຕ່າງໃໝ່ເພື່ອລາກໄປຈໍທີ 2/3`, 'success');
      } catch {
        onNotify(`ລິ້ງຈໍ ${label}: ${url}`, 'info');
      } finally {
        document.body.removeChild(ta);
      }
    }
  };

  const handleSlipUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (onGuardLocked()) return;

    setUploadingSlip(true);
    try {
      const { base64, mimeType } = await fileToDataUrl(file);
      const res = await fetch('/api/payments/verify-slip', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: base64,
          mimeType,
          tableId: customerDisplay.activeTableId || undefined,
          autoCheckout: Boolean(customerDisplay.activeTableId && customerDisplay.items.length > 0),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        onNotify(data.error || 'ກວດສອບສະລິບບໍ່ສຳເລັດ', 'error');
        return;
      }
      if (data.state) onStateUpdate(data.state);
      onNotify(
        `ກວດສະລິບ ${data.transfer.bank} ຈຳນວນ ${formatLak(data.transfer.amount)} ສຳເລັດ!`,
        'success'
      );
    } catch {
      onNotify('ເກີດຂໍ້ຜິດພາດໃນການອ່ານສະລິບ', 'error');
    } finally {
      setUploadingSlip(false);
    }
  };

  const handleSimulateWebhook = async () => {
    if (onGuardLocked()) return;
    const numeric = Number(simAmount.replace(/[.,\s]/g, ''));
    if (!numeric || numeric <= 0) {
      onNotify('ກະລຸນາໃສ່ຈຳນວນເງິນທົດສອບ', 'error');
      return;
    }
    setSimLoading(true);
    try {
      const res = await fetch('/api/payments/webhook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          secret: settings.webhookSecret,
          bank: simBank,
          amount: numeric,
          senderName: 'ທົດສອບລູກຄ້າໂອນ',
          message: `ທ່ານໄດ້ຮັບເງິນ ${numeric.toLocaleString()} LAK ເຂົ້າບັນຊີ ${simBank}`,
          source: 'simulator',
          tableId: customerDisplay.activeTableId || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        onNotify(data.error || 'ສົ່ງທົດສອບບໍ່ສຳເລັດ', 'error');
        return;
      }
      if (data.state) onStateUpdate(data.state);
    } catch {
      onNotify('ບໍ່ສາມາດເຊື່ອມຕໍ່ Webhook ໄດ້', 'error');
    } finally {
      setSimLoading(false);
    }
  };

  const latest = customerDisplay.latestPayment;
  const occupiedTables = tables.filter((t) => t.items.length > 0);

  return (
    <div className={standalone ? 'min-h-screen bg-[#F8F9FA] p-6 md:p-10' : 'space-y-6'}>
      {standalone ? (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
          <div className="text-xs font-semibold uppercase tracking-wide text-emerald-700">
            {settings.shopName} · ໜ້າຈໍບິນລູກຄ້າ &amp; ສະແກນ QR
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() =>
                saveAudioRoutingSettings({
                  customerScreenAudioEnabled: !audioCfg.customerScreenAudioEnabled,
                })
              }
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                audioCfg.customerScreenAudioEnabled
                  ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                  : 'border-slate-300 bg-white text-slate-600'
              }`}
            >
              {audioCfg.customerScreenAudioEnabled ? (
                <Volume2 className="h-3.5 w-3.5" />
              ) : (
                <VolumeX className="h-3.5 w-3.5" />
              )}
              {audioCfg.customerScreenAudioEnabled ? 'ເປີດສຽງຈໍບິນ' : 'ປິດສຽງຈໍບິນ'}
            </button>
            <button
              type="button"
              onClick={() => void toggleFullscreen()}
              title="ຂະຫຍາຍເຕັມຈໍ (ຫຼື ກົດ F11)"
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
            >
              {isFullscreen ? (
                <Minimize2 className="h-3.5 w-3.5" />
              ) : (
                <Maximize2 className="h-3.5 w-3.5" />
              )}
              {isFullscreen ? 'ອອກຈາກເຕັມຈໍ' : 'ເຕັມຈໍ (F11)'}
            </button>
            {onCloseStandalone && (
              <button
                type="button"
                onClick={onCloseStandalone}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                ປິດຈໍນີ້
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
          <div>
            <h1 className="text-xl font-semibold text-slate-900">
              ໜ້າຈໍສະແດງຜົນໃຫ້ລູກຄ້າ &amp; ຮັບໂອນ QR ລຽວທາມ
            </h1>
            <p className="mt-1 text-sm text-slate-500">
              ເປີດແຍກໜ້າຕ່າງລຽວທາມ (Win+P → Extend) ແລ້ວລາກໄປຈໍທີ 2/3 ແລະ ກົດເຕັມຈໍ (F11)
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                ['customer', 'ຈໍ 1: ບິນລູກຄ້າ'],
                ['transfers', 'ຈໍ 2: ເງິນໂອນ'],
                ['menu', 'ຈໍ 3: ເມນູ'],
              ] as const
            ).map(([mode, label]) => (
              <div
                key={mode}
                className="inline-flex items-center overflow-hidden rounded-lg border border-slate-300 bg-white"
              >
                <a
                  href={`/?mode=${mode}`}
                  target={`mhp_screen_${mode}`}
                  rel="noopener noreferrer"
                  onClick={() => onExternalScreenClick?.(mode)}
                  title={`ເປີດໜ້າຕ່າງແຍກ ${label} ສຳລັບລາກໄປຈໍທີ 2/3 (Win+P Extend)`}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                >
                  <ExternalLink className="h-3.5 w-3.5 text-emerald-600" />
                  {label}
                </a>
                <button
                  type="button"
                  onClick={() => void handleCopyScreenUrl(mode)}
                  title="ກັອບປີ້ລິ້ງເປີດຈໍແຍກ"
                  className="border-l border-slate-200 px-2 py-2 text-slate-500 hover:bg-slate-50 hover:text-slate-900"
                >
                  <Copy className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Main Customer Display Frame */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-stretch">
        {/* Left: Live Bill + Latest Transfer Confirmation */}
        <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-6 lg:col-span-7">
          <div>
            <div className="flex items-center justify-between border-b border-slate-100 pb-4">
              <div>
                <div className="text-xs font-medium text-slate-500">
                  {settings.shopName}
                </div>
                <h2 className="mt-0.5 text-2xl font-bold text-slate-900">
                  {customerDisplay.activeTableLabel || 'ຍັງບໍ່ໄດ້ເລືອກໂຕະ'}
                </h2>
              </div>
              <div className="text-right">
                <div className="text-xs text-slate-500">ຍອດຕ້ອງຊຳລະ</div>
                <div className="font-mono-nums text-3xl font-bold text-emerald-700">
                  {formatLak(customerDisplay.totalAmount)}
                </div>
                {((customerDisplay.discountAmount || 0) > 0 ||
                  (customerDisplay.prepaidAmount || 0) > 0) && (
                  <div className="mt-1 space-y-0.5 font-mono-nums text-xs text-slate-500">
                    <div>
                      ລວມກ່ອນຫຼຸດ: {formatLak(customerDisplay.subtotalAmount || customerDisplay.totalAmount)}
                    </div>
                    {(customerDisplay.discountAmount || 0) > 0 && (
                      <div className="text-amber-700">
                        ສ່ວນຫຼຸດ: -{formatLak(customerDisplay.discountAmount || 0)}
                      </div>
                    )}
                    {(customerDisplay.prepaidAmount || 0) > 0 && (
                      <div className="text-sky-700">
                        <div>ຈ່າຍຊ່ວຍແລ້ວ: -{formatLak(customerDisplay.prepaidAmount || 0)}</div>
                        {(customerDisplay.prepaidNotes || []).map((n, idx) => (
                          <div key={idx} className="text-[10px] font-sans text-sky-800/90">
                            • {n}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {customerDisplay.items.length === 0 ? (
              <div className="py-12 text-center">
                <QrCode className="mx-auto h-10 w-10 text-slate-300" />
                <p className="mt-3 text-sm font-medium text-slate-600">
                  ກຽມພ້ອມຮັບອໍເດີ້ ແລະ ສະແດງຍອດຊຳລະໃຫ້ລູກຄ້າ
                </p>
                <p className="mt-1 text-xs text-slate-400">
                  ເລືອກໂຕະຈາກໜ້າຂາຍ ຫຼື ສັ່ງດ້ວຍສຽງ “ໄລ່ເງິນໂຕະ 1” ເພື່ອສະແດງບິນຢູ່ໜ້ານີ້
                </p>
              </div>
            ) : (
              <div className="mt-4 space-y-2.5">
                {(() => {
                  const grouped = groupBillItemsByOrigin(customerDisplay.items);
                  return grouped.groups.map((grp) => (
                    <div
                      key={grp.key}
                      className={
                        grouped.hasGrouping
                          ? 'rounded-lg border border-slate-200/80 bg-slate-50/40 px-3 py-1.5'
                          : ''
                      }
                    >
                      {grouped.hasGrouping && (
                        <div className="flex items-center justify-between border-b border-slate-200/70 pb-1 mb-1 text-xs font-bold text-slate-700">
                          <span>{grp.label}</span>
                          <span className="font-mono-nums">{formatLak(grp.subtotal)}</span>
                        </div>
                      )}
                      <div className="divide-y divide-slate-100">
                        {grp.items.map((item) => (
                          <div
                            key={item.id}
                            className="flex items-center justify-between py-2 text-sm"
                          >
                            <div className="min-w-0 pr-4">
                              <span className="font-medium text-slate-900">
                                {getLocalizedOrderItemName(
                                  item,
                                  state.menu,
                                  settings.billDisplayLanguage || settings.menuDisplayLanguage || 'lo'
                                )}
                              </span>
                              <span className="ml-2 font-mono-nums text-xs text-slate-500">
                                x{item.quantity} · {formatLak(item.unitPrice)}
                              </span>
                              {item.note && (
                                <div
                                  className={`mt-1 inline-block rounded px-1.5 py-0.5 text-[11px] font-medium ${getItemNoteBadgeClass(
                                    item.note
                                  )}`}
                                >
                                  {item.note}
                                </div>
                              )}
                            </div>
                            <div className="font-mono-nums font-semibold text-slate-900 whitespace-nowrap">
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
          </div>

          {/* Latest Real-Time Incoming Transfer Confirmation */}
          {latest && (
            <div className="mt-6 rounded-xl border border-emerald-200 bg-emerald-50/70 p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0 text-emerald-600" />
                  <div>
                    <div className="flex flex-wrap items-center gap-2 text-sm font-bold text-emerald-900">
                      <span>ໂອນເງິນສຳເລັດແລ້ວ</span>
                      <span aria-hidden="true">·</span>
                      <span>ທະນາຄານ {latest.bank}</span>
                    </div>
                    <div className="mt-1 font-mono-nums text-2xl font-bold text-emerald-700">
                      +{formatLak(latest.amount)}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-emerald-800/80">
                      <span>ເລກອ້າງອີງ: {latest.referenceId}</span>
                      <span aria-hidden="true">·</span>
                      <span>{new Date(latest.receivedAt).toLocaleTimeString('lo-LA')}</span>
                      {latest.senderName && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{latest.senderName}</span>
                        </>
                      )}
                    </div>
                  </div>
                </div>
                {!standalone && (
                  <button
                    type="button"
                    onClick={() => onClearLatestPayment()}
                    className="rounded-md p-1 text-emerald-700 hover:bg-emerald-100"
                    title="ປິດແຈ້ງເຕືອນນີ້"
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>

              {latest.slipImageDataUrl && (
                <div className="mt-3 flex items-center gap-3 border-t border-emerald-200/70 pt-3">
                  <button
                    type="button"
                    onClick={() => setPreviewSlip(latest.slipImageDataUrl || null)}
                    className="group relative h-20 w-16 shrink-0 overflow-hidden rounded-lg border border-emerald-300 bg-white"
                  >
                    <img
                      src={latest.slipImageDataUrl}
                      alt="ສະລິບໂອນເງິນທະນາຄານ"
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover"
                    />
                  </button>
                  <div className="text-xs text-emerald-900">
                    <div className="font-semibold">ສະລິບທະນາຄານທີ່ກວດສອບແລ້ວ</div>
                    <p className="mt-0.5 text-emerald-800/80">
                      ກົດທີ່ຮູບສະລິບເພື່ອຂະຫຍາຍໃຫ້ລູກຄ້າ ແລະ ເຈົ້າຂອງຮ້ານເບິ່ງຊັດເຈນ
                    </p>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right: Bank QR Switcher + QR Code */}
        <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-6 lg:col-span-5">
          <div>
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-semibold text-slate-900">ສະແກນ QR ເພື່ອໂອນເງິນ</h3>
              <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
                {enabledProfiles.map((profile) => (
                  <button
                    key={profile.id}
                    type="button"
                    onClick={() => {
                      if (!isLocked) onSelectBank(profile.bank);
                    }}
                    className={`rounded-md px-3 py-1 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                      activeQr?.bank === profile.bank
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {profile.bank}
                  </button>
                ))}
              </div>
            </div>

            <div className="mt-4">
              {activeQr?.qrImageDataUrl ? (
                <div className="flex flex-col items-center rounded-xl border border-slate-200 bg-slate-50/60 p-4">
                  <div className="mb-2 text-xs font-semibold text-slate-600">
                    {activeQr.bank} · {activeQr.accountName}
                  </div>
                  <img
                    src={activeQr.qrImageDataUrl}
                    alt={`QR ${activeQr.bank}`}
                    referrerPolicy="no-referrer"
                    className="max-h-72 w-auto rounded-lg border border-slate-200 bg-white object-contain p-2"
                  />
                  <div className="mt-2 font-mono-nums text-xs text-slate-600">
                    {activeQr.accountNumber}
                  </div>
                </div>
              ) : (
                <LocalQrCode
                  value={`${activeQr?.bank || 'BCEL'} | ${activeQr?.accountName || settings.shopName} | ${activeQr?.accountNumber || '010-12-00-XXXX88-001'}${customerDisplay.totalAmount > 0 ? ` | ${customerDisplay.totalAmount} LAK` : ''}`}
                  size={220}
                  title={`QR ຂໍ້ມູນບັນຊີ · ${activeQr?.bank || 'BCEL'}`}
                  subtitle={activeQr?.accountNumber || '010-12-00-XXXX88-001'}
                  note="ສ້າງ QR ໃນເຄື່ອງຟຣີ (Offline) — ອັບໂຫຼດຮູບ QR ແອັບທະນາຄານແທ້ໄດ້ໃນໜ້າ ຕັ້ງຄ່າ"
                />
              )}
            </div>
          </div>

          {!standalone && (
            <div className="mt-4 border-t border-slate-100 pt-4">
              <label className="flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50">
                <Upload className="h-4 w-4 text-emerald-600" />
                <span>
                  {uploadingSlip
                    ? 'AI ກຳລັງອ່ານສະລິບ...'
                    : 'ອັບໂຫຼດຮູບສະລິບ (BCEL / LDB) ກວດສອບ & ສະແດງ'}
                </span>
                <input
                  type="file"
                  accept="image/*"
                  disabled={uploadingSlip}
                  onChange={handleSlipUpload}
                  className="hidden"
                />
              </label>
            </div>
          )}
        </div>
      </div>

      {/* Cashier-only Incoming Transfers Feed + Webhook Simulator */}
      {!standalone && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Incoming Transfer Log */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-8">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-base font-semibold text-slate-900">
                ລາຍການເງິນໂອນເຂົ້າລຽວທາມ (Webhook &amp; ສະລິບ)
              </h3>
              <span className="font-mono-nums text-xs text-slate-500">
                {transfers.length} ລາຍການ
              </span>
            </div>

            {transfers.length === 0 ? (
              <div className="py-10 text-center text-sm text-slate-500">
                ຍັງບໍ່ມີເງິນໂອນເຂົ້າ — ລອງກົດ "ທົດສອບເງິນເຂົ້າ" ດ້ານຂວາ ຫຼື ອັບໂຫຼດສະລິບ BCEL/LDB
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {transfers.slice(0, 12).map((tx: IncomingTransfer) => {
                  const targetTable =
                    selectedMatchTable[tx.id] ||
                    tx.matchedTableId ||
                    occupiedTables[0]?.tableId ||
                    'T1';
                  return (
                    <div
                      key={tx.id}
                      className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        {tx.slipImageDataUrl ? (
                          <button
                            type="button"
                            onClick={() => setPreviewSlip(tx.slipImageDataUrl || null)}
                            className="h-11 w-11 shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-slate-50"
                            title="ເບິ່ງຮູບສະລິບ"
                          >
                            <img
                              src={tx.slipImageDataUrl}
                              alt="Slip"
                              referrerPolicy="no-referrer"
                              className="h-full w-full object-cover"
                            />
                          </button>
                        ) : (
                          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-xs font-bold text-slate-700">
                            {tx.bank}
                          </div>
                        )}
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2 font-medium text-slate-900">
                            <span className="font-mono-nums text-emerald-700 font-bold">
                              +{formatLak(tx.amount)}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>{tx.bank}</span>
                            <span aria-hidden="true">·</span>
                            <span className="text-xs text-slate-500">{tx.referenceId}</span>
                          </div>
                          <div className="mt-0.5 truncate text-xs text-slate-500">
                            {new Date(tx.receivedAt).toLocaleTimeString('lo-LA')}
                            {' · '}
                            {tx.source === 'slip_ai'
                              ? 'ກວດຈາກສະລິບ AI'
                              : tx.source === 'simulator'
                                ? 'ທົດສອບ Webhook'
                                : 'ແຈ້ງເຕືອນມືຖື Webhook'}
                            {tx.matchedTableId ? ` · ກົງກັບ ${tx.matchedTableId}` : ''}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {tx.status === 'matched' ? (
                          <span className="text-xs font-medium text-emerald-700">
                            ບັນທຶກບິນແລ້ວ ({tx.matchedTableId})
                          </span>
                        ) : (
                          <>
                            <select
                              value={targetTable}
                              onChange={(e) =>
                                setSelectedMatchTable((prev) => ({
                                  ...prev,
                                  [tx.id]: e.target.value,
                                }))
                              }
                              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700"
                            >
                              {tables.map((t) => (
                                <option key={t.tableId} value={t.tableId}>
                                  {t.label}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              onClick={() => {
                                if (!onGuardLocked()) onMatchTransfer(tx.id, targetTable);
                              }}
                              className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 whitespace-nowrap"
                            >
                              ຕັດຍອດບິນ
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Webhook Live Simulator */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-4">
            <h3 className="text-base font-semibold text-slate-900">
              ທົດສອບແຈ້ງເຕືອນເງິນເຂົ້າ
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              ຈຳລອງເວລາມືຖື BCEL One ຫຼື LDB Trust ສົ່ງ Webhook ເຂົ້າມາແອັບແບບລຽວທາມ
            </p>
            <div className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700">ທະນາຄານ</label>
                <div className="mt-1 grid grid-cols-3 gap-1.5">
                  {(['BCEL', 'LDB', 'JDB'] as BankCode[]).map((b) => (
                    <button
                      key={b}
                      type="button"
                      onClick={() => setSimBank(b)}
                      className={`rounded-lg border px-2 py-1.5 text-xs font-semibold transition-colors ${
                        simBank === b
                          ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {b}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  ຈຳນວນເງິນ (ກີບ)
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={formatNumberWithCommas(simAmount)}
                  onChange={(e) => setSimAmount(formatNumberWithCommas(e.target.value))}
                  placeholder="0"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono-nums text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                />
              </div>
              <button
                type="button"
                disabled={simLoading}
                onClick={handleSimulateWebhook}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-slate-800 disabled:opacity-50"
              >
                <Send className="h-4 w-4" />
                {simLoading ? 'ກຳລັງສົ່ງ...' : 'ຈຳລອງເງິນເຂົ້າດຽວນີ້'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Slip Lightbox */}
      {previewSlip && (
        <DraggableModal
          title={
            <span className="inline-flex items-center gap-2">
              <ImageIcon className="h-4 w-4 text-emerald-600" />
              ສະລິບໂອນເງິນທະນາຄານ
            </span>
          }
          maxWidthClass="max-w-md"
          backdropClassName="bg-slate-950/70"
          bodyClassName="p-3"
          onClose={() => setPreviewSlip(null)}
        >
          <img
            src={previewSlip}
            alt="ສະລິບໂອນເງິນ"
            referrerPolicy="no-referrer"
            className="max-h-[78vh] w-full rounded-lg object-contain"
          />
        </DraggableModal>
      )}
    </div>
  );
};
