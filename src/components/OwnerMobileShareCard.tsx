import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  ExternalLink,
  RotateCcw,
  Share2,
  Smartphone,
  X,
} from 'lucide-react';
import { LocalQrCode } from './LocalQrCode';
import { PWAInstallButton } from './PWAInstallButton';

const STORAGE_KEY = 'mhp_owner_app_url_v1';
const DEFAULT_PUBLISHED_URL =
  'https://ais-pre-csovahqiq6qk3iw3miufy5-921124622376.asia-northeast1.run.app';

function getInitialOwnerUrl(): string {
  if (typeof window !== 'undefined') {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY)?.trim();
      if (saved) return saved;
    } catch {
      // ignore storage errors
    }
    const { protocol, hostname, origin } = window.location;
    const isLocal =
      hostname === 'localhost' ||
      hostname === '127.0.0.1' ||
      hostname === '0.0.0.0' ||
      hostname.endsWith('.local');
    const isElectron = Boolean(window.desktopAPI?.isDesktop);
    if (protocol === 'https:' && !isLocal && !isElectron) {
      return origin;
    }
  }
  return DEFAULT_PUBLISHED_URL;
}

function getRecommendedDefaultUrl(): string {
  if (typeof window !== 'undefined') {
    const { protocol, hostname, origin } = window.location;
    const isLocal =
      hostname === 'localhost' ||
      hostname === '127.0.0.1' ||
      hostname === '0.0.0.0' ||
      hostname.endsWith('.local');
    if (protocol === 'https:' && !isLocal && !window.desktopAPI?.isDesktop) {
      return origin;
    }
  }
  return DEFAULT_PUBLISHED_URL;
}

function normalizeUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

interface OwnerMobileShareCardProps {
  onNotify?: (msg: string, tone?: 'success' | 'error' | 'info') => void;
  userEmail?: string | null;
  compact?: boolean;
}

export const OwnerMobileShareCard: React.FC<OwnerMobileShareCardProps> = ({
  onNotify,
  userEmail,
  compact = false,
}) => {
  const [urlInput, setUrlInput] = useState<string>(() => getInitialOwnerUrl());
  const [copied, setCopied] = useState(false);

  const normalizedUrl = useMemo(() => normalizeUrl(urlInput), [urlInput]);
  const isLocalhostUrl = useMemo(
    () => /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0)(:\d+)?(\/|$)/i.test(normalizedUrl),
    [normalizedUrl]
  );

  const handleSaveUrl = (nextVal: string) => {
    setUrlInput(nextVal);
    if (typeof window !== 'undefined') {
      try {
        const trimmed = nextVal.trim();
        if (trimmed) {
          window.localStorage.setItem(STORAGE_KEY, trimmed);
        } else {
          window.localStorage.removeItem(STORAGE_KEY);
        }
      } catch {
        // ignore
      }
    }
  };

  const handleCopy = async () => {
    if (!normalizedUrl) return;
    try {
      await navigator.clipboard.writeText(normalizedUrl);
      setCopied(true);
      onNotify?.('ຄັດລອກລິ້ງສຳລັບມືຖືເຈົ້າຂອງແລ້ວ', 'success');
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      onNotify?.('ບໍ່ສາມາດຄັດລອກອັດຕະໂນມັດໄດ້ — ກະລຸນາເລືອກຂໍ້ຄວາມແລ້ວ Copy', 'error');
    }
  };

  const handleShare = async () => {
    if (!normalizedUrl) return;
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: 'Mini Hot Pot Shop (ເຈົ້າຂອງຮ້ານ)',
          text: 'ລິ້ງຕິດຕາມຮ້ານ Mini Hot Pot Shop ສຳລັບເຈົ້າຂອງຮ້ານ',
          url: normalizedUrl,
        });
        return;
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') return;
      }
    }
    await handleCopy();
  };

  return (
    <div
      className={`rounded-xl border border-emerald-200 bg-gradient-to-br from-emerald-50/60 via-white to-slate-50 ${
        compact ? 'p-4 space-y-4' : 'p-5 space-y-4'
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h4 className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <Smartphone className="h-4 w-4 text-emerald-600" />
            <span>ແຊລິ້ງ / QR ສຳລັບເຈົ້າຂອງຮ້ານ (ມືຖື &amp; ແທັບເລັດ)</span>
          </h4>
          <p className="text-xs text-slate-600 leading-relaxed">
            ສະແກນ QR ຫຼື ແຊລິ້ງນີ້ໃສ່ໂທລະສັບເຈົ້າຂອງຮ້ານ ເພື່ອຕິດຕາມຍອດຂາຍ, ບິນ, ໜີ້ຄ້າງ ແລະ ເມນູໄດ້ຕະຫຼອດ <strong>ເຖິງຈະປິດຄອມພິວເຕີ</strong>.
            {userEmail ? (
              <>
                {' '}
                ໃຫ້ເຂົ້າສູ່ລະບົບ Google ດ້ວຍບັນຊີດຽວກັນ (<span className="font-semibold text-slate-800">{userEmail}</span>).
              </>
            ) : (
              ' ໃຫ້ເຂົ້າສູ່ລະບົບ Google ບັນຊີດຽວກັນກັບເຄື່ອງຫຼັກ.'
            )}
          </p>
        </div>
      </div>

      <div className={`grid grid-cols-1 gap-4 ${compact ? 'sm:grid-cols-[200px_1fr]' : 'md:grid-cols-[220px_1fr]'}`}>
        <div className="flex justify-center">
          <LocalQrCode
            value={normalizedUrl || DEFAULT_PUBLISHED_URL}
            size={compact ? 180 : 200}
            title="ສະແກນດ້ວຍມືຖືເຈົ້າຂອງ"
            downloadFileName="mini-hot-pot-owner-qr.png"
            showDownload
          />
        </div>

        <div className="space-y-3 min-w-0">
          <div>
            <label className="block text-xs font-semibold text-slate-700">
              ລິ້ງ Cloud ຂອງຮ້ານ (Public HTTPS URL)
            </label>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <input
                type="url"
                value={urlInput}
                onChange={(e) => handleSaveUrl(e.target.value)}
                placeholder="https://...run.app"
                className="min-w-[200px] flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-emerald-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => handleSaveUrl(getRecommendedDefaultUrl())}
                title="ກັບຄືນລິ້ງເລີ່ມຕົ້ນ"
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                ຄ່າເລີ່ມຕົ້ນ
              </button>
            </div>
            {isLocalhostUrl && (
              <div className="mt-1.5 flex items-start gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-900">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                <span>
                  ລິ້ງ <code className="font-mono">localhost</code> ເປີດຈາກມືຖືຫຼືຕອນປິດຄອມບໍ່ໄດ້ — ກະລຸນາໃຊ້ລິ້ງ Publish ຂອງ Cloud (ຂຶ້ນຕົ້ນດ້ວຍ <code className="font-mono">https://</code>).
                </span>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
              <span>{copied ? 'ຄັດລອກແລ້ວ!' : 'ຄັດລອກລິ້ງ'}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleShare()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
            >
              <Share2 className="h-3.5 w-3.5 text-emerald-600" />
              <span>ແຊລິ້ງ</span>
            </button>
            {normalizedUrl && !isLocalhostUrl && (
              <a
                href={normalizedUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                <span>ເປີດເບິ່ງ</span>
              </a>
            )}
          </div>

          <div className="rounded-lg border border-emerald-200 bg-white p-3 space-y-2">
            <div className="text-xs font-bold text-slate-900">
              ຕິດຕັ້ງໄອຄ້ອນແອັບໄວ້ໜ້າຈໍມືຖື / ຄອມ (Install page as app)
            </div>
            <PWAInstallButton />
            <div className="space-y-1 text-[11px] leading-relaxed text-slate-600">
              <div>
                <strong>Android / Chrome / Edge:</strong> ເປີດລິ້ງແລ້ວກົດ <strong>Install page as app</strong> ຫຼື ເມນູ ⋮ → <strong>Apps → Install this site as an app</strong>.
              </div>
              <div>
                <strong>iPhone / iPad (Safari):</strong> ກົດປຸ່ມ <strong>Share</strong> → ເລືອກ <strong>Add to Home Screen</strong> → <strong>Add</strong>.
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

interface OwnerMobileShareModalProps {
  onClose: () => void;
  onNotify?: (msg: string, tone?: 'success' | 'error' | 'info') => void;
  userEmail?: string | null;
}

export const OwnerMobileShareModal: React.FC<OwnerMobileShareModalProps> = ({
  onClose,
  onNotify,
  userEmail,
}) => {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl bg-white p-4 sm:p-5 text-slate-900 shadow-2xl space-y-3"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
          <div className="text-sm font-bold text-slate-900">
            ເປີດ Mini Hot Pot Shop ເທິງມືຖື / ແທັບເລັດເຈົ້າຂອງ
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            title="ປິດ"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <OwnerMobileShareCard onNotify={onNotify} userEmail={userEmail} compact />
      </div>
    </div>
  );
};
