import React from 'react';
import { AlertCircle, CheckCircle2 } from 'lucide-react';
import { formatLak } from '../utils/audio';
import { DraggableModal } from './DraggableModal';

export interface ConfirmDetailRow {
  label: string;
  value: string;
}

interface ConfirmPaymentModalProps {
  open: boolean;
  title: string;
  subtitle?: string;
  amount: number;
  amountLabel?: string;
  details?: ConfirmDetailRow[];
  question: string;
  confirmLabel: string;
  cancelLabel?: string;
  tone?: 'emerald' | 'amber' | 'indigo' | 'slate';
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

const TONE_BOX: Record<NonNullable<ConfirmPaymentModalProps['tone']>, string> = {
  emerald: 'border-emerald-200 bg-emerald-50 text-emerald-900',
  amber: 'border-amber-200 bg-amber-50 text-amber-900',
  indigo: 'border-indigo-200 bg-indigo-50 text-indigo-900',
  slate: 'border-slate-200 bg-slate-50 text-slate-900',
};

const TONE_BTN: Record<NonNullable<ConfirmPaymentModalProps['tone']>, string> = {
  emerald: 'bg-emerald-600 hover:bg-emerald-700 text-white',
  amber: 'bg-amber-600 hover:bg-amber-700 text-white',
  indigo: 'bg-indigo-600 hover:bg-indigo-700 text-white',
  slate: 'bg-slate-900 hover:bg-slate-800 text-white',
};

export const ConfirmPaymentModal: React.FC<ConfirmPaymentModalProps> = ({
  open,
  title,
  subtitle,
  amount,
  amountLabel = 'ຍອດບັນທຶກບິນ',
  details = [],
  question,
  confirmLabel,
  cancelLabel = 'ຍົກເລີກ / ກວດຄືນ',
  tone = 'emerald',
  busy = false,
  onCancel,
  onConfirm,
}) => {
  if (!open) return null;

  return (
    <DraggableModal
      title={title}
      subtitle={subtitle}
      maxWidthClass="max-w-md"
      bodyClassName="space-y-4 p-5"
      onClose={() => {
        if (!busy) onCancel();
      }}
    >
      <div className={`rounded-xl border px-4 py-3 ${TONE_BOX[tone]}`}>
        <div className="text-xs font-medium opacity-80">{amountLabel}</div>
        <div className="mt-0.5 font-mono-nums text-2xl font-bold">{formatLak(amount)}</div>
      </div>

      {details.length > 0 && (
        <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white text-xs">
          {details.map((row, idx) => (
            <div key={idx} className="flex items-start justify-between gap-3 px-3.5 py-2">
              <span className="text-slate-500 shrink-0">{row.label}</span>
              <span className="text-right font-semibold text-slate-900 break-words">
                {row.value}
              </span>
            </div>
          ))}
        </div>
      )}

      <div className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-sm font-medium text-amber-950">
        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
        <span>{question}</span>
      </div>

      <div className="flex justify-end gap-2 pt-1">
        <button
          type="button"
          disabled={busy}
          onClick={onCancel}
          className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          {cancelLabel}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={onConfirm}
          className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-sm font-semibold disabled:opacity-50 ${TONE_BTN[tone]}`}
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{busy ? 'ກຳລັງບັນທຶກ...' : confirmLabel}</span>
        </button>
      </div>
    </DraggableModal>
  );
};
