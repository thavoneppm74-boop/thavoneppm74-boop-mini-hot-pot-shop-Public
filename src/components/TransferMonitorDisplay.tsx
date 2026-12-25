import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Maximize2,
  Minimize2,
  QrCode,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { IncomingTransfer, PosStatePayload } from '../types/pos';
import { formatLak } from '../utils/audio';

interface TransferMonitorDisplayProps {
  state: PosStatePayload;
  soundEnabled: boolean;
  onToggleSound: () => void;
  onSwitchScreen?: (mode: 'customer' | 'transfers' | 'menu') => void;
  onCloseStandalone?: () => void;
}

export const TransferMonitorDisplay: React.FC<TransferMonitorDisplayProps> = ({
  state,
  soundEnabled,
  onToggleSound,
  onCloseStandalone,
}) => {
  const [previewSlip, setPreviewSlip] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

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

  // Show ONLY the latest transfer to customers (no transfer history or shop totals exposed)
  const latest: IncomingTransfer | null =
    state.customerDisplay.latestPayment || state.transfers[0] || null;

  return (
    <div className="min-h-screen bg-[#F8F9FA] p-5 md:p-8 text-slate-900 flex flex-col">
      <div className="mx-auto flex w-full max-w-[1100px] flex-1 flex-col space-y-6">
        {/* Clean Header (no screen-switcher buttons exposed on customer-facing display) */}
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
          <div>
            <div className="text-xs font-semibold uppercase tracking-wide text-emerald-700">
              {state.settings.shopName}
            </div>
            <h1 className="mt-0.5 text-2xl font-bold text-slate-900">
              ແຈ້ງເຕືອນເງິນໂອນເຂົ້າລ່າສຸດ
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onToggleSound}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors ${
                soundEnabled
                  ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                  : 'border-slate-300 bg-white text-slate-600'
              }`}
            >
              {soundEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
              {soundEnabled ? 'ເປີດສຽງແຈ້ງເຕືອນ' : 'ປິດສຽງແຈ້ງເຕືອນ'}
            </button>

            <button
              type="button"
              onClick={() => void toggleFullscreen()}
              title="ຂະຫຍາຍເຕັມຈໍ (ຫຼື ກົດ F11)"
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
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
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-medium text-white hover:bg-slate-800"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                ປິດຈໍນີ້
              </button>
            )}
          </div>
        </header>

        {/* Hero Latest Transfer Spotlight ONLY (privacy-safe: no transfer history list) */}
        <div className="flex flex-1 items-center justify-center py-4">
          <div className="w-full rounded-3xl border border-emerald-200 bg-white p-8 md:p-12 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-4">
              <div className="flex items-center gap-2.5">
                <span className="h-3 w-3 rounded-full bg-emerald-500 animate-pulse" />
                <span className="text-base font-semibold text-slate-700">
                  ຜູ້ໂອນລ່າສຸດ
                </span>
              </div>
              {latest && (
                <span className="font-mono-nums text-sm text-slate-500">
                  {new Date(latest.receivedAt).toLocaleString('lo-LA')}
                </span>
              )}
            </div>

            {latest ? (
              <div className="mt-8 flex flex-col items-center gap-8 text-center sm:flex-row sm:items-center sm:justify-between sm:text-left">
                <div className="space-y-4">
                  <div className="inline-flex items-center gap-2 text-lg font-bold text-emerald-700">
                    <CheckCircle2 className="h-6 w-6" />
                    <span>ໄດ້ຮັບເງິນໂອນເຂົ້າບັນຊີ {latest.bank} ແລ້ວ!</span>
                  </div>
                  <div className="font-mono-nums text-6xl md:text-7xl font-extrabold tracking-tight text-emerald-600">
                    +{formatLak(latest.amount)}
                  </div>
                  <div className="space-y-1.5 text-lg text-slate-700">
                    <div>
                      <span className="text-slate-500">ຜູ້ໂອນ: </span>
                      <strong className="font-bold text-slate-900">
                        {latest.senderName || 'ລູກຄ້າໂອນຜ່ານ QR'}
                      </strong>
                    </div>
                    <div className="font-mono text-xs text-slate-400">
                      ເລກອ້າງອີງ: {latest.referenceId}
                    </div>
                  </div>
                  {latest.matchedTableId && (
                    <div className="text-base font-semibold text-emerald-800">
                      ກົງກັບບິນ: {latest.matchedTableId} (
                      {latest.status === 'matched' ? 'ຕັດຍອດແລ້ວ' : 'ລໍຖ້າຕັດຍອດ'})
                    </div>
                  )}
                </div>

                {latest.slipImageDataUrl && (
                  <button
                    type="button"
                    onClick={() => setPreviewSlip(latest.slipImageDataUrl || null)}
                    className="h-56 w-40 shrink-0 overflow-hidden rounded-2xl border border-emerald-200 bg-slate-50 shadow-sm"
                  >
                    <img
                      src={latest.slipImageDataUrl}
                      alt="ສະລິບໂອນເງິນ"
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover"
                    />
                  </button>
                )}
              </div>
            ) : (
              <div className="py-20 text-center">
                <QrCode className="mx-auto h-16 w-16 text-slate-300" />
                <p className="mt-4 text-xl font-semibold text-slate-600">
                  ກຳລັງລໍຖ້າການໂອນເງິນເຂົ້າ...
                </p>
                <p className="mt-1.5 text-sm text-slate-400">
                  ເມື່ອລູກຄ້າສະແກນ QR ໂອນເຂົ້າ, ຍອດ ແລະ ຊື່ຜູ້ໂອນລ່າສຸດຈະສະແດງຢູ່ໜ້າຈໍນີ້ທັນທີ
                </p>
              </div>
            )}
          </div>
        </div>
      </div>

      {previewSlip && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4"
          onClick={() => setPreviewSlip(null)}
        >
          <div
            className="relative max-h-[90vh] max-w-md overflow-hidden rounded-xl bg-white p-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-2 flex items-center justify-between px-1">
              <span className="text-sm font-semibold text-slate-900">ສະລິບໂອນເງິນ</span>
              <button
                type="button"
                onClick={() => setPreviewSlip(null)}
                className="rounded-md p-1 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <img
              src={previewSlip}
              alt="ສະລິບ"
              referrerPolicy="no-referrer"
              className="max-h-[78vh] w-full rounded-lg object-contain"
            />
          </div>
        </div>
      )}
    </div>
  );
};
