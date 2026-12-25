import React, { useEffect, useState } from 'react';
import { Banknote, CheckCircle2, ClipboardList, CreditCard, Split } from 'lucide-react';
import type { BankCode, TableBill } from '../types/pos';
import { formatLak, formatNumberWithCommas, parseNumberInput } from '../utils/audio';
import { computeBillSummary } from '../utils/billing';
import { ConfirmPaymentModal } from './ConfirmPaymentModal';
import { DraggableModal } from './DraggableModal';

export interface SplitPaymentPrefill {
  cashAmount?: number;
  transferAmount?: number;
  debtAmount?: number;
  bank?: BankCode;
  customerName?: string;
  customerPhone?: string;
  note?: string;
}

interface SplitPaymentModalProps {
  open: boolean;
  table: TableBill | null;
  prefill?: SplitPaymentPrefill | null;
  onClose: () => void;
  onConfirm: (payload: {
    cashAmount: number;
    transferAmount: number;
    debtAmount: number;
    bank: BankCode;
    customerName?: string;
    customerPhone?: string;
    note?: string;
  }) => Promise<boolean>;
}

export const SplitPaymentModal: React.FC<SplitPaymentModalProps> = ({
  open,
  table,
  prefill,
  onClose,
  onConfirm,
}) => {
  const [cashStr, setCashStr] = useState('0');
  const [transferStr, setTransferStr] = useState('0');
  const [debtStr, setDebtStr] = useState('0');
  const [bank, setBank] = useState<BankCode>('BCEL');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const summary = table ? computeBillSummary(table) : null;
  const netDue = summary?.netDue || 0;

  useEffect(() => {
    if (!open) return;
    setCashStr(formatNumberWithCommas(prefill?.cashAmount || 0));
    setTransferStr(formatNumberWithCommas(prefill?.transferAmount || 0));
    setDebtStr(formatNumberWithCommas(prefill?.debtAmount || 0));
    setBank(prefill?.bank || 'BCEL');
    setCustomerName(prefill?.customerName || '');
    setCustomerPhone(prefill?.customerPhone || '');
    setNote(prefill?.note || '');
    setConfirmOpen(false);
  }, [open, table?.tableId, prefill]);

  if (!open || !table || !summary) return null;

  const cashVal = parseNumberInput(cashStr);
  const transferVal = parseNumberInput(transferStr);
  const debtVal = parseNumberInput(debtStr);
  const allocated = cashVal + transferVal + debtVal;
  const remaining = netDue - allocated;
  const isMatched = remaining === 0 && netDue > 0;
  const needsDebtName = debtVal > 0 && !customerName.trim();

  const fillRemaining = (target: 'cash' | 'transfer' | 'debt') => {
    if (remaining === 0) return;
    if (target === 'cash') setCashStr(formatNumberWithCommas(Math.max(0, cashVal + remaining)));
    else if (target === 'transfer')
      setTransferStr(formatNumberWithCommas(Math.max(0, transferVal + remaining)));
    else setDebtStr(formatNumberWithCommas(Math.max(0, debtVal + remaining)));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isMatched || submitting || needsDebtName) return;
    setConfirmOpen(true);
  };

  const executeSplitConfirm = async () => {
    if (!isMatched || submitting || needsDebtName) return;
    setSubmitting(true);
    try {
      const ok = await onConfirm({
        cashAmount: cashVal,
        transferAmount: transferVal,
        debtAmount: debtVal,
        bank,
        customerName: customerName.trim() || undefined,
        customerPhone: customerPhone.trim() || undefined,
        note: note.trim() || undefined,
      });
      if (ok) {
        setConfirmOpen(false);
        onClose();
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <DraggableModal
      title={
        <span className="inline-flex items-center gap-1.5 font-mono-nums">
          <Split className="h-4 w-4 text-indigo-600" />
          ແຍກຈ່າຍ · {table.label} · {formatLak(netDue)}
        </span>
      }
      subtitle={
        summary.discountAmount > 0 || summary.prepaidAmount > 0 ? (
          <span className="font-mono-nums">
            ລວມ {formatLak(summary.subtotal)}
            {summary.discountAmount > 0 ? ` · ຫຼຸດ -${formatLak(summary.discountAmount)}` : ''}
            {summary.prepaidAmount > 0 ? ` · ຈ່າຍຊ່ວຍແລ້ວ -${formatLak(summary.prepaidAmount)}` : ''}
          </span>
        ) : undefined
      }
      maxWidthClass="max-w-md"
      bodyClassName="p-5"
      onClose={onClose}
    >
      <form onSubmit={handleSubmit} className="space-y-4">

        {/* 3 Split Payment Fields */}
        <div className="space-y-3">
          {/* 1. Cash */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
            <div className="flex items-center justify-between">
              <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                <Banknote className="h-4 w-4 text-emerald-600" />
                1. ເງິນສົດ (ກີບ)
              </label>
              <button
                type="button"
                onClick={() => fillRemaining('cash')}
                disabled={remaining === 0}
                className="text-[11px] font-semibold text-emerald-700 hover:underline disabled:opacity-40"
              >
                ໃສ່ຍອດທີ່ເຫຼືອ
              </button>
            </div>
            <input
              type="text"
              inputMode="numeric"
              value={cashStr}
              onChange={(e) => setCashStr(formatNumberWithCommas(e.target.value))}
              placeholder="0"
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono-nums text-sm font-semibold text-slate-900 focus:border-emerald-600 focus:outline-none"
            />
          </div>

          {/* 2. Transfer */}
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3">
            <div className="flex items-center justify-between">
              <label className="flex items-center gap-1.5 text-xs font-semibold text-emerald-900">
                <CreditCard className="h-4 w-4 text-emerald-600" />
                2. QR / ໂອນທະນາຄານ (ກີບ)
              </label>
              <button
                type="button"
                onClick={() => fillRemaining('transfer')}
                disabled={remaining === 0}
                className="text-[11px] font-semibold text-emerald-700 hover:underline disabled:opacity-40"
              >
                ໃສ່ຍອດທີ່ເຫຼືອ
              </button>
            </div>
            <div className="mt-1.5 flex gap-2">
              <input
                type="text"
                inputMode="numeric"
                value={transferStr}
                onChange={(e) => setTransferStr(formatNumberWithCommas(e.target.value))}
                placeholder="0"
                className="flex-1 rounded-lg border border-emerald-300 bg-white px-3 py-2 font-mono-nums text-sm font-semibold text-slate-900 focus:border-emerald-600 focus:outline-none"
              />
              <select
                value={bank}
                onChange={(e) => setBank(e.target.value as BankCode)}
                className="rounded-lg border border-emerald-300 bg-white px-2.5 py-2 text-xs font-semibold text-slate-800"
              >
                <option value="BCEL">BCEL</option>
                <option value="LDB">LDB</option>
                <option value="JDB">JDB</option>
                <option value="OTHER">ອື່ນໆ</option>
              </select>
            </div>
          </div>

          {/* 3. Debt / Credit */}
          <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3">
            <div className="flex items-center justify-between">
              <label className="flex items-center gap-1.5 text-xs font-semibold text-amber-900">
                <ClipboardList className="h-4 w-4 text-amber-700" />
                3. ຕິດໜີ້ໄວ້ (ກີບ)
              </label>
              <button
                type="button"
                onClick={() => fillRemaining('debt')}
                disabled={remaining === 0}
                className="text-[11px] font-semibold text-amber-800 hover:underline disabled:opacity-40"
              >
                ໃສ່ຍອດທີ່ເຫຼືອ
              </button>
            </div>
            <input
              type="text"
              inputMode="numeric"
              value={debtStr}
              onChange={(e) => setDebtStr(formatNumberWithCommas(e.target.value))}
              placeholder="0"
              className="mt-1.5 w-full rounded-lg border border-amber-300 bg-white px-3 py-2 font-mono-nums text-sm font-semibold text-amber-950 focus:border-amber-600 focus:outline-none"
            />
          </div>
        </div>

        {/* Live Remaining Status */}
        <div
          className={`flex items-center justify-between rounded-lg px-3.5 py-2.5 text-xs font-semibold ${
            isMatched
              ? 'border border-emerald-200 bg-emerald-50 text-emerald-800'
              : remaining > 0
                ? 'border border-amber-200 bg-amber-50 text-amber-900'
                : 'border border-red-200 bg-red-50 text-red-700'
          }`}
        >
          <span className="flex items-center gap-1.5">
            {isMatched && <CheckCircle2 className="h-4 w-4 text-emerald-600" />}
            {isMatched
              ? 'ຍອດແຍກຈ່າຍຄົບພໍດີແລ້ວ!'
              : remaining > 0
                ? 'ຍັງຂາດອີກ:'
                : 'ເກີນຍອດບິນ:'}
          </span>
          <span className="font-mono-nums text-sm">
            {isMatched ? formatLak(allocated) : formatLak(Math.abs(remaining))}
          </span>
        </div>

        {/* Customer Name & Phone (Required if Debt > 0) */}
        <div className="space-y-2.5">
          <div>
            <label className="block text-xs font-medium text-slate-700">
              ຊື່ລູກຄ້າ / ຜູ້ຕິດໜີ້ {debtVal > 0 ? '*' : '(ຖ້າມີ)'}
            </label>
            <input
              type="text"
              required={debtVal > 0}
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              placeholder={debtVal > 0 ? 'ຈຳເປັນຕ້ອງໃສ່ຊື່ເພື່ອຈົດໜີ້...' : 'ຊື່ລູກຄ້າ (ຖ້າມີ)...'}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
            />
          </div>
          {debtVal > 0 && (
            <div>
              <label className="block text-xs font-medium text-slate-700">ເບີໂທ (ຖ້າມີ)</label>
              <input
                type="text"
                value={customerPhone}
                onChange={(e) => setCustomerPhone(e.target.value)}
                placeholder="020 xxxx xxxx"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono-nums text-sm text-slate-900"
              />
            </div>
          )}
          <div>
            <label className="block text-xs font-medium text-slate-700">ໝາຍເຫດ (ຖ້າມີ)</label>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="ໝາຍເຫດເພີ່ມເຕີມ..."
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
            />
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
          >
            ຍົກເລີກ
          </button>
          <button
            type="submit"
            disabled={!isMatched || submitting || needsDebtName}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-40"
          >
            <Split className="h-4 w-4" />
            {submitting ? 'ກຳລັງບັນທຶກ...' : 'ຢືນຢັນແຍກຈ່າຍ'}
          </button>
        </div>
      </form>
      <ConfirmPaymentModal
        open={confirmOpen}
        title="ຢືນຢັນບັນທຶກບິນແຍກຈ່າຍ"
        subtitle={table.label}
        amount={netDue}
        tone="indigo"
        busy={submitting}
        details={[
          ...(cashVal > 0 ? [{ label: 'ເງິນສົດ', value: formatLak(cashVal) }] : []),
          ...(transferVal > 0
            ? [{ label: `ໂອນ (${bank})`, value: formatLak(transferVal) }]
            : []),
          ...(debtVal > 0 ? [{ label: 'ຕິດໜີ້', value: formatLak(debtVal) }] : []),
          ...(customerName.trim() ? [{ label: 'ຊື່ລູກຄ້າ', value: customerName.trim() }] : []),
          ...(note.trim() ? [{ label: 'ໝາຍເຫດ', value: note.trim() }] : []),
        ]}
        question="ໄດ້ຮັບເງິນສົດ/ເຫັນຍອດໂອນ ແລະ ກວດຂໍ້ມູນຕິດໜີ້ຄົບລະບໍເຈົ້າ? ແນ່ໃຈທີ່ຈະບັນທຶກບິນເຂົ້າລະບົບບໍ?"
        confirmLabel="ຢືນຢັນບັນທຶກບິນ"
        onCancel={() => setConfirmOpen(false)}
        onConfirm={() => {
          void executeSplitConfirm();
        }}
      />
    </DraggableModal>
  );
};
