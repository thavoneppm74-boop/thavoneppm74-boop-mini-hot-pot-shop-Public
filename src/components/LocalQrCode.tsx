import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Download } from 'lucide-react';

interface LocalQrCodeProps {
  value: string;
  size?: number;
  title?: string;
  subtitle?: string;
  note?: string;
  downloadFileName?: string;
  showDownload?: boolean;
  className?: string;
}

/**
 * Generates a real scannable QR Code 100% locally in the browser using `qrcode`.
 * Works completely offline with zero external API requests or fees.
 */
export const LocalQrCode: React.FC<LocalQrCodeProps> = ({
  value,
  size = 220,
  title,
  subtitle,
  note,
  downloadFileName = 'mini-hot-pot-qr.png',
  showDownload = false,
  className = '',
}) => {
  const [dataUrl, setDataUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const trimmed = value.trim();
    if (!trimmed) {
      setDataUrl(null);
      setError(null);
      return;
    }
    let cancelled = false;
    QRCode.toDataURL(trimmed, {
      width: Math.max(120, Math.min(640, size)),
      margin: 2,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#0f172a',
        light: '#ffffff',
      },
    })
      .then((url) => {
        if (!cancelled) {
          setDataUrl(url);
          setError(null);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setDataUrl(null);
          setError('ສ້າງ QR Code ບໍ່ສຳເລັດ');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [value, size]);

  const handleDownload = () => {
    if (!dataUrl) return;
    const link = document.createElement('a');
    link.href = dataUrl;
    link.download = downloadFileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div
      className={`flex flex-col items-center justify-center rounded-xl border border-slate-200 bg-white p-4 ${className}`}
    >
      {title && (
        <div className="mb-2 text-center text-xs font-semibold tracking-wide text-slate-700">
          {title}
        </div>
      )}
      {dataUrl ? (
        <img
          src={dataUrl}
          alt={title || 'QR Code'}
          width={size}
          height={size}
          className="rounded-lg border border-slate-100 bg-white object-contain"
          style={{ width: size, height: size, maxWidth: '100%' }}
        />
      ) : (
        <div
          className="flex items-center justify-center rounded-lg border border-dashed border-slate-200 bg-slate-50 px-3 text-center text-xs text-slate-400"
          style={{ width: size, height: size, maxWidth: '100%' }}
        >
          {error || 'ພິມຂໍ້ມູນເພື່ອສ້າງ QR'}
        </div>
      )}
      {subtitle && (
        <div className="mt-2 max-w-full break-all text-center font-mono-nums text-xs text-slate-600">
          {subtitle}
        </div>
      )}
      {note && <p className="mt-1 max-w-xs text-center text-[11px] leading-snug text-slate-400">{note}</p>}
      {showDownload && dataUrl && (
        <button
          type="button"
          onClick={handleDownload}
          className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50"
        >
          <Download className="h-3.5 w-3.5 text-emerald-600" />
          ດາວໂຫຼດ QR (PNG)
        </button>
      )}
    </div>
  );
};
