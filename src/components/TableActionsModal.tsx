import React, { useEffect, useState } from 'react';
import {
  ArrowRightLeft,
  HandCoins,
  Plus,
  Users,
  UtensilsCrossed,
} from 'lucide-react';
import type { BankCode, MenuDisplayLang, MenuItem, TableBill } from '../types/pos';
import { formatLak, formatNumberWithCommas, parseNumberInput } from '../utils/audio';
import { computeBillSummary } from '../utils/billing';
import { getLocalizedMenuName, getLocalizedOrderItemName } from '../utils/menuLang';
import { ConfirmPaymentModal } from './ConfirmPaymentModal';
import { DraggableModal } from './DraggableModal';

export type TableActionTab = 'merge' | 'combined' | 'items' | 'sponsor';

interface TableActionsModalProps {
  open: boolean;
  initialTab?: TableActionTab;
  activeTable: TableBill | null;
  tables: TableBill[];
  menu: MenuItem[];
  menuDisplayLanguage?: MenuDisplayLang;
  onClose: () => void;
  onMergeTables: (fromTableId: string, toTableId: string) => Promise<boolean>;
  onMoveItems: (
    fromTableId: string,
    toTableId: string,
    items: Array<{ orderItemId: string; quantity: number }>
  ) => Promise<boolean>;
  onAssignItemFor: (payload: {
    payerTableId: string;
    targetTableId: string;
    menuItemId?: string;
    customName?: string;
    unitPrice?: number;
    quantity: number;
  }) => Promise<boolean>;
  onPayCombined: (payload: {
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
  }) => Promise<boolean>;
  onSponsorPartial: (payload: {
    tableIds: string[];
    amount: number;
    paymentMethod: 'CASH' | 'TRANSFER';
    bank?: BankCode;
    payerTableId?: string;
    customerName?: string;
    note?: string;
    putOnPayerBill?: boolean;
  }) => Promise<boolean>;
}

export const TableActionsModal: React.FC<TableActionsModalProps> = ({
  open,
  initialTab = 'merge',
  activeTable,
  tables,
  menu,
  menuDisplayLanguage = 'lo',
  onClose,
  onMergeTables,
  onMoveItems,
  onAssignItemFor,
  onPayCombined,
  onSponsorPartial,
}) => {
  const [tab, setTab] = useState<TableActionTab>(initialTab);
  const [busy, setBusy] = useState(false);

  // Tab 1: Merge/Move entire table
  const [mergeTargetId, setMergeTargetId] = useState('');

  // Tab 2: Combined Pay (Table 1 pays Table 2, or walk-in sponsor pays T1 + T2)
  const [combinedSelectedIds, setCombinedSelectedIds] = useState<string[]>([]);
  const [combinedPayerMode, setCombinedPayerMode] = useState<'table' | 'walkin'>('table');
  const [combinedPayerTableId, setCombinedPayerTableId] = useState('');
  const [combinedCustomerName, setCombinedCustomerName] = useState('');
  const [combinedMethod, setCombinedMethod] = useState<'CASH' | 'TRANSFER' | 'DEBT'>('CASH');
  const [combinedBank, setCombinedBank] = useState<BankCode>('BCEL');
  const [combinedNote, setCombinedNote] = useState('');

  // Tab 3: Move items OR Order item for another table
  const [itemMode, setItemMode] = useState<'move' | 'order_for'>('move');
  const [itemTargetTableId, setItemTargetTableId] = useState('');
  const [moveQtyMap, setMoveQtyMap] = useState<Record<string, number>>({});
  const [orderMenuId, setOrderMenuId] = useState('');
  const [orderQty, setOrderQty] = useState('1');

  // Tab 4: Partial Amount Sponsorship
  const [sponsorTargetIds, setSponsorTargetIds] = useState<string[]>([]);
  const [sponsorPayerMode, setSponsorPayerMode] = useState<'table' | 'walkin'>('table');
  const [sponsorPayerTableId, setSponsorPayerTableId] = useState('');
  const [sponsorName, setSponsorName] = useState('');
  const [sponsorAmount, setSponsorAmount] = useState('');
  const [sponsorMethod, setSponsorMethod] = useState<'CASH' | 'TRANSFER'>('CASH');
  const [sponsorBank, setSponsorBank] = useState<BankCode>('BCEL');
  const [sponsorPutOnPayerBill, setSponsorPutOnPayerBill] = useState(false);
  const [sponsorNote, setSponsorNote] = useState('');
  const [confirmKind, setConfirmKind] = useState<'combined' | 'sponsor' | null>(null);

  const occupiedTables = tables.filter((t) => t.items.length > 0);
  const otherTables = activeTable
    ? tables.filter((t) => t.tableId !== activeTable.tableId)
    : tables;

  useEffect(() => {
    if (open && initialTab) {
      setTab(initialTab);
    }
  }, [open, initialTab]);

  useEffect(() => {
    if (!open || !activeTable) return;
    const firstOther = otherTables[0]?.tableId || '';
    setMergeTargetId(firstOther);
    setItemTargetTableId(firstOther);
    setCombinedPayerTableId(activeTable.tableId);
    setSponsorPayerTableId(activeTable.tableId);
    setCombinedSelectedIds(
      activeTable.items.length > 0 ? [activeTable.tableId] : occupiedTables.slice(0, 1).map((t) => t.tableId)
    );
    setSponsorTargetIds(
      occupiedTables.find((t) => t.tableId !== activeTable.tableId)
        ? [occupiedTables.find((t) => t.tableId !== activeTable.tableId)!.tableId]
        : occupiedTables.slice(0, 1).map((t) => t.tableId)
    );
    setMoveQtyMap({});
    setOrderMenuId(menu[0]?.id || '');
    setOrderQty('1');
    setSponsorAmount('');
    setSponsorName('');
    setSponsorNote('');
    setCombinedCustomerName('');
    setCombinedNote('');
  }, [open, activeTable?.tableId]);

  if (!open || !activeTable) return null;

  const toggleId = (list: string[], id: string, setter: (v: string[]) => void) => {
    setter(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  };

  const combinedTotal = combinedSelectedIds.reduce((sum, id) => {
    const t = tables.find((x) => x.tableId === id);
    return sum + (t ? computeBillSummary(t).netDue : 0);
  }, 0);

  const sponsorRemaining = sponsorTargetIds.reduce((sum, id) => {
    const t = tables.find((x) => x.tableId === id);
    return sum + (t ? computeBillSummary(t).netDue : 0);
  }, 0);

  const handleDoMerge = async () => {
    if (!mergeTargetId || busy) return;
    setBusy(true);
    try {
      const ok = await onMergeTables(activeTable.tableId, mergeTargetId);
      if (ok) onClose();
    } finally {
      setBusy(false);
    }
  };

  const handleDoCombinedPay = () => {
    if (combinedSelectedIds.length === 0 || busy) return;
    setConfirmKind('combined');
  };

  const executeConfirmedCombinedPay = async () => {
    if (combinedSelectedIds.length === 0 || busy) return;
    const payerTable =
      combinedPayerMode === 'table'
        ? tables.find((t) => t.tableId === combinedPayerTableId)
        : undefined;
    const payerLabel =
      combinedPayerMode === 'walkin'
        ? combinedCustomerName.trim() || 'ຜູ້ມາຈ່າຍແທນ (ບໍ່ນັ່ງໂຕະ)'
        : payerTable?.label;
    setBusy(true);
    try {
      const ok = await onPayCombined({
        tableIds: combinedSelectedIds,
        payerLabel,
        paymentMethod: combinedMethod,
        bank: combinedMethod === 'TRANSFER' ? combinedBank : undefined,
        customerName: combinedCustomerName.trim() || payerLabel,
        note: combinedNote.trim() || undefined,
      });
      if (ok) {
        setConfirmKind(null);
        onClose();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleDoMoveItems = async () => {
    if (!itemTargetTableId || busy) return;
    const items = Object.entries(moveQtyMap)
      .filter(([, q]) => q > 0)
      .map(([orderItemId, quantity]) => ({ orderItemId, quantity }));
    if (items.length === 0) return;
    setBusy(true);
    try {
      const ok = await onMoveItems(activeTable.tableId, itemTargetTableId, items);
      if (ok) onClose();
    } finally {
      setBusy(false);
    }
  };

  const handleDoOrderFor = async () => {
    if (!itemTargetTableId || !orderMenuId || busy) return;
    const qty = Math.max(1, Math.round(Number(orderQty) || 1));
    setBusy(true);
    try {
      const ok = await onAssignItemFor({
        payerTableId: activeTable.tableId,
        targetTableId: itemTargetTableId,
        menuItemId: orderMenuId,
        quantity: qty,
      });
      if (ok) onClose();
    } finally {
      setBusy(false);
    }
  };

  const handleDoSponsor = () => {
    if (sponsorTargetIds.length === 0 || busy) return;
    const amt = parseNumberInput(sponsorAmount);
    if (amt <= 0) return;
    setConfirmKind('sponsor');
  };

  const executeConfirmedSponsor = async () => {
    if (sponsorTargetIds.length === 0 || busy) return;
    const amt = parseNumberInput(sponsorAmount);
    if (amt <= 0) return;
    setBusy(true);
    try {
      const ok = await onSponsorPartial({
        tableIds: sponsorTargetIds,
        amount: amt,
        paymentMethod: sponsorMethod,
        bank: sponsorMethod === 'TRANSFER' ? sponsorBank : undefined,
        payerTableId: sponsorPayerMode === 'table' ? sponsorPayerTableId : undefined,
        customerName:
          sponsorName.trim() ||
          (sponsorPayerMode === 'walkin' ? 'ຜູ້ມາຈ່າຍຊ່ວຍ (ບໍ່ນັ່ງໂຕະ)' : undefined),
        note: sponsorNote.trim() || undefined,
        putOnPayerBill: sponsorPayerMode === 'table' ? sponsorPutOnPayerBill : false,
      });
      if (ok) {
        setConfirmKind(null);
        onClose();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <DraggableModal
      title={`ຈັດການໂຕະ, ໂຮມໂຕະ & ຈ່າຍແທນ (${activeTable.label})`}
      subtitle="ຍ້າຍ/ໂຮມໂຕະ · ຈ່າຍລວມຫຼາຍໂຕະ · ແຍກ/ສັ່ງເມນູໃຫ້ໂຕະອື່ນ · ຈ່າຍຊ່ວຍບາງສ່ວນ"
      maxWidthClass="max-w-xl"
      bodyClassName="space-y-4 p-5"
      onClose={onClose}
    >

        {/* 4 Tabs */}
        <div className="grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1 sm:grid-cols-4">
          {(
            [
              ['merge', 'ຍ້າຍ/ໂຮມໂຕະ', ArrowRightLeft],
              ['combined', 'ຈ່າຍແທນ/ລວມບິນ', Users],
              ['items', 'ຍ້າຍ/ສັ່ງເມນູ', UtensilsCrossed],
              ['sponsor', 'ຈ່າຍຊ່ວຍບາງສ່ວນ', HandCoins],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`inline-flex items-center justify-center gap-1 rounded-md px-2 py-2 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                tab === id
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" />
              <span>{label}</span>
            </button>
          ))}
        </div>

        {/* TAB 1: MERGE / MOVE ENTIRE TABLE */}
        {tab === 'merge' && (
          <div className="space-y-4">
            <div className="rounded-lg bg-slate-50 p-3 text-xs text-slate-600">
              ຍ້າຍລາຍການທັງໝົດຈາກ <strong>{activeTable.label}</strong> (
              {formatLak(computeBillSummary(activeTable).netDue)}) ໄປນັ່ງໂຮມກັບໂຕະປາຍທາງ
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700">ເລືອກໂຕະປາຍທາງ</label>
              <select
                value={mergeTargetId}
                onChange={(e) => setMergeTargetId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
              >
                {otherTables.map((t) => {
                  const due = computeBillSummary(t).netDue;
                  return (
                    <option key={t.tableId} value={t.tableId}>
                      {t.label} ({due > 0 ? `ມີບິນ ${formatLak(due)}` : 'ວ່າງ'})
                    </option>
                  );
                })}
              </select>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700"
              >
                ຍົກເລີກ
              </button>
              <button
                type="button"
                disabled={activeTable.items.length === 0 || !mergeTargetId || busy}
                onClick={handleDoMerge}
                className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-40"
              >
                {busy ? 'ກຳລັງຍ້າຍ...' : `ຢືນຢັນຍ້າຍ/ໂຮມໂຕະ`}
              </button>
            </div>
          </div>
        )}

        {/* TAB 2: COMBINED PAY / PAY FOR OTHER TABLES (includes Walk-in Sponsor) */}
        {tab === 'combined' && (
          <div className="space-y-3.5">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                ເລືອກໂຕະທີ່ຕ້ອງການຈ່າຍລວມ (ເລືອກໄດ້ຫຼາຍໂຕະ)
              </label>
              {occupiedTables.length === 0 ? (
                <div className="rounded-lg border border-dashed border-slate-300 p-4 text-center text-xs text-slate-500">
                  ບໍ່ມີໂຕະທີ່ມີບິນຄ້າງຢູ່
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  {occupiedTables.map((t) => {
                    const due = computeBillSummary(t).netDue;
                    const checked = combinedSelectedIds.includes(t.tableId);
                    return (
                      <button
                        key={t.tableId}
                        type="button"
                        onClick={() =>
                          toggleId(combinedSelectedIds, t.tableId, setCombinedSelectedIds)
                        }
                        className={`flex items-center justify-between rounded-lg border px-3 py-2 text-xs transition-colors ${
                          checked
                            ? 'border-emerald-600 bg-emerald-50 font-semibold text-emerald-900'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <span>{t.label}</span>
                        <span className="font-mono-nums">{formatLak(due)}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setCombinedPayerMode('table')}
                className={`rounded-lg border px-3 py-2 text-xs font-medium ${
                  combinedPayerMode === 'table'
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : 'border-slate-200 bg-white text-slate-700'
                }`}
              >
                ໂຕະໃນຮ້ານເປັນຜູ້ຈ່າຍ
              </button>
              <button
                type="button"
                onClick={() => setCombinedPayerMode('walkin')}
                className={`rounded-lg border px-3 py-2 text-xs font-medium ${
                  combinedPayerMode === 'walkin'
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : 'border-slate-200 bg-white text-slate-700'
                }`}
              >
                ຜູ້ມາຈ່າຍແທນ (ບໍ່ນັ່ງໂຕະ)
              </button>
            </div>

            {combinedPayerMode === 'table' ? (
              <select
                value={combinedPayerTableId}
                onChange={(e) => setCombinedPayerTableId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                {tables.map((t) => (
                  <option key={t.tableId} value={t.tableId}>
                    ຜູ້ຈ່າຍ: {t.label}
                  </option>
                ))}
              </select>
            ) : (
              <input
                type="text"
                value={combinedCustomerName}
                onChange={(e) => setCombinedCustomerName(e.target.value)}
                placeholder="ຊື່ຜູ້ມາຈ່າຍແທນ ເຊັ່ນ: ອ້າຍສົມຊາຍ..."
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            )}

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <select
                value={combinedMethod === 'TRANSFER' ? `TRANSFER_${combinedBank}` : combinedMethod}
                onChange={(e) => {
                  const v = e.target.value;
                  if (v === 'CASH') setCombinedMethod('CASH');
                  else if (v === 'DEBT') setCombinedMethod('DEBT');
                  else {
                    setCombinedMethod('TRANSFER');
                    setCombinedBank(v.replace('TRANSFER_', '') as BankCode);
                  }
                }}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold"
              >
                <option value="CASH">ຈ່າຍເງິນສົດ</option>
                <option value="TRANSFER_BCEL">ໂອນ BCEL</option>
                <option value="TRANSFER_LDB">ໂອນ LDB</option>
                <option value="TRANSFER_JDB">ໂອນ JDB</option>
                <option value="DEBT">ຕິດໜີ້ລວມບິນ</option>
              </select>
              <input
                type="text"
                value={combinedNote}
                onChange={(e) => setCombinedNote(e.target.value)}
                placeholder="ໝາຍເຫດ (ຖ້າມີ)..."
                className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
            </div>

            <div className="flex items-center justify-between rounded-lg bg-emerald-50 px-3.5 py-2.5 text-sm font-bold text-emerald-900">
              <span>ຍອດລວມ ({combinedSelectedIds.length} ໂຕະ):</span>
              <span className="font-mono-nums text-lg">{formatLak(combinedTotal)}</span>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700"
              >
                ຍົກເລີກ
              </button>
              <button
                type="button"
                disabled={combinedSelectedIds.length === 0 || busy}
                onClick={handleDoCombinedPay}
                className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-40"
              >
                {busy ? 'ກຳລັງບັນທຶກ...' : 'ຢືນຢັນປິດບິນລວມ'}
              </button>
            </div>
          </div>
        )}

        {/* TAB 3: MOVE SPECIFIC ITEMS OR ORDER ITEM FOR ANOTHER TABLE */}
        {tab === 'items' && (
          <div className="space-y-3.5">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setItemMode('move')}
                className={`rounded-lg border px-3 py-2 text-xs font-medium ${
                  itemMode === 'move'
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : 'border-slate-200 bg-white text-slate-700'
                }`}
              >
                ຍ້າຍບາງລາຍການໄປໃຫ້ໂຕະອື່ນຈ່າຍ
              </button>
              <button
                type="button"
                onClick={() => setItemMode('order_for')}
                className={`rounded-lg border px-3 py-2 text-xs font-medium ${
                  itemMode === 'order_for'
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : 'border-slate-200 bg-white text-slate-700'
                }`}
              >
                ສັ່ງໃຫ້ໂຕະອື່ນ ({activeTable.label} ຈ່າຍ)
              </button>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">
                {itemMode === 'move'
                  ? 'ເລືອກໂຕະທີ່ຈະຮັບຈ່າຍລາຍການທີ່ເລືອກ'
                  : `ເລືອກໂຕະປາຍທາງ (ທີ່ ${activeTable.label} ສັ່ງໃຫ້)`}
              </label>
              <select
                value={itemTargetTableId}
                onChange={(e) => setItemTargetTableId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                {otherTables.map((t) => (
                  <option key={t.tableId} value={t.tableId}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>

            {itemMode === 'move' ? (
              <div className="space-y-2">
                {activeTable.items.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-slate-300 p-4 text-center text-xs text-slate-500">
                    {activeTable.label} ຍັງບໍ່ມີລາຍການອາຫານ
                  </div>
                ) : (
                  activeTable.items.map((it) => {
                    const qty = moveQtyMap[it.id] || 0;
                    return (
                      <div
                        key={it.id}
                        className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900">
                            {getLocalizedOrderItemName(it, menu, menuDisplayLanguage)}
                          </div>
                          <div className="font-mono-nums text-slate-500">
                            ມີ {it.quantity} · {formatLak(it.unitPrice)}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              setMoveQtyMap((p) => ({ ...p, [it.id]: Math.max(0, qty - 1) }))
                            }
                            className="h-6 w-6 rounded border border-slate-300 text-slate-700"
                          >
                            -
                          </button>
                          <span className="w-6 text-center font-mono-nums font-bold">{qty}</span>
                          <button
                            type="button"
                            onClick={() =>
                              setMoveQtyMap((p) => ({
                                ...p,
                                [it.id]: Math.min(it.quantity, qty + 1),
                              }))
                            }
                            className="h-6 w-6 rounded border border-slate-300 text-slate-700"
                          >
                            +
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={onClose}
                    className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700"
                  >
                    ຍົກເລີກ
                  </button>
                  <button
                    type="button"
                    disabled={
                      busy || !Object.values(moveQtyMap).some((q) => q > 0) || !itemTargetTableId
                    }
                    onClick={handleDoMoveItems}
                    className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-40"
                  >
                    {busy ? 'ກຳລັງຍ້າຍ...' : 'ຢືນຢັນຍ້າຍລາຍການ'}
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
                  <select
                    value={orderMenuId}
                    onChange={(e) => setOrderMenuId(e.target.value)}
                    className="sm:col-span-3 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    {menu.map((m) => (
                      <option key={m.id} value={m.id}>
                        {getLocalizedMenuName(m, menuDisplayLanguage)} ({formatLak(m.price)})
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min={1}
                    value={orderQty}
                    onChange={(e) => setOrderQty(e.target.value)}
                    className="rounded-lg border border-slate-300 px-3 py-2 font-mono-nums text-sm text-center"
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={onClose}
                    className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700"
                  >
                    ຍົກເລີກ
                  </button>
                  <button
                    type="button"
                    disabled={busy || !orderMenuId || !itemTargetTableId}
                    onClick={handleDoOrderFor}
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-40"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    {busy ? 'ກຳລັງເພີ່ມ...' : `ເພີ່ມລົງບິນ ${activeTable.label}`}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB 4: PARTIAL AMOUNT SPONSORSHIP */}
        {tab === 'sponsor' && (
          <div className="space-y-3.5">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                ເລືອກໂຕະທີ່ຕ້ອງການຈ່າຍຊ່ວຍບາງສ່ວນ (ເລືອກໄດ້ຫຼາຍໂຕະ)
              </label>
              {occupiedTables.length === 0 ? (
                <div className="rounded-lg border border-dashed border-slate-300 p-4 text-center text-xs text-slate-500">
                  ບໍ່ມີໂຕະທີ່ມີບິນຄ້າງຢູ່
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  {occupiedTables.map((t) => {
                    const due = computeBillSummary(t).netDue;
                    const checked = sponsorTargetIds.includes(t.tableId);
                    return (
                      <button
                        key={t.tableId}
                        type="button"
                        onClick={() =>
                          toggleId(sponsorTargetIds, t.tableId, setSponsorTargetIds)
                        }
                        className={`flex items-center justify-between rounded-lg border px-3 py-2 text-xs transition-colors ${
                          checked
                            ? 'border-sky-600 bg-sky-50 font-semibold text-sky-900'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <span>{t.label}</span>
                        <span className="font-mono-nums">{formatLak(due)}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setSponsorPayerMode('table')}
                className={`rounded-lg border px-3 py-2 text-xs font-medium ${
                  sponsorPayerMode === 'table'
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : 'border-slate-200 bg-white text-slate-700'
                }`}
              >
                ໂຕະໃນຮ້ານຈ່າຍຊ່ວຍ
              </button>
              <button
                type="button"
                onClick={() => setSponsorPayerMode('walkin')}
                className={`rounded-lg border px-3 py-2 text-xs font-medium ${
                  sponsorPayerMode === 'walkin'
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : 'border-slate-200 bg-white text-slate-700'
                }`}
              >
                ຜູ້ມາຈ່າຍຊ່ວຍ (ບໍ່ນັ່ງໂຕະ)
              </button>
            </div>

            {sponsorPayerMode === 'table' ? (
              <div className="space-y-2">
                <select
                  value={sponsorPayerTableId}
                  onChange={(e) => setSponsorPayerTableId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  {tables.map((t) => (
                    <option key={t.tableId} value={t.tableId}>
                      ຜູ້ຈ່າຍຊ່ວຍ: {t.label}
                    </option>
                  ))}
                </select>
                <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-sky-200 bg-sky-50/70 px-3 py-2 text-xs text-sky-900">
                  <input
                    type="checkbox"
                    checked={sponsorPutOnPayerBill}
                    onChange={(e) => setSponsorPutOnPayerBill(e.target.checked)}
                    className="mt-0.5 h-3.5 w-3.5 rounded border-slate-300 text-sky-600 focus:ring-sky-500"
                  />
                  <span>
                    ລົງເປັນລາຍການໄວ້ໃນບິນ{' '}
                    <strong>{tables.find((t) => t.tableId === sponsorPayerTableId)?.label || 'ໂຕະຜູ້ຈ່າຍ'}</strong>{' '}
                    ເພື່ອຈ່າຍລວມຕອນເຊັກບິນ (ສະແດງຍອດຄົງເຫຼືອຂອງໂຕະທີ່ຖືກຊ່ວຍຊັດເຈນ)
                  </span>
                </label>
              </div>
            ) : (
              <input
                type="text"
                value={sponsorName}
                onChange={(e) => setSponsorName(e.target.value)}
                placeholder="ຊື່ຜູ້ຈ່າຍຊ່ວຍ..."
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            )}

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div>
                <label className="block text-[11px] font-medium text-slate-600">
                  ຈຳນວນເງິນຈ່າຍຊ່ວຍ (ສູງສຸດ {formatLak(sponsorRemaining)})
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={sponsorAmount}
                  onChange={(e) => setSponsorAmount(formatNumberWithCommas(e.target.value))}
                  placeholder="ເຊັ່ນ: 30,000"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono-nums text-sm font-semibold"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600">ຊ່ອງທາງຮັບເງິນ</label>
                <select
                  value={sponsorMethod === 'TRANSFER' ? `TRANSFER_${sponsorBank}` : 'CASH'}
                  onChange={(e) => {
                    const v = e.target.value;
                    if (v === 'CASH') setSponsorMethod('CASH');
                    else {
                      setSponsorMethod('TRANSFER');
                      setSponsorBank(v.replace('TRANSFER_', '') as BankCode);
                    }
                  }}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="CASH">ເງິນສົດ</option>
                  <option value="TRANSFER_BCEL">ໂອນ BCEL</option>
                  <option value="TRANSFER_LDB">ໂອນ LDB</option>
                  <option value="TRANSFER_JDB">ໂອນ JDB</option>
                </select>
              </div>
            </div>

            <input
              type="text"
              value={sponsorNote}
              onChange={(e) => setSponsorNote(e.target.value)}
              placeholder="ໝາຍເຫດ (ຖ້າມີ)..."
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
            />

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700"
              >
                ຍົກເລີກ
              </button>
              <button
                type="button"
                disabled={
                  busy ||
                  sponsorTargetIds.length === 0 ||
                  !(parseNumberInput(sponsorAmount) > 0)
                }
                onClick={handleDoSponsor}
                className="rounded-lg bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-700 disabled:opacity-40"
              >
                {busy ? 'ກຳລັງບັນທຶກ...' : 'ບັນທຶກຈ່າຍຊ່ວຍບາງສ່ວນ'}
              </button>
            </div>
          </div>
        )}

        <ConfirmPaymentModal
          open={confirmKind === 'combined'}
          title={
            combinedMethod === 'DEBT'
              ? 'ຢືນຢັນບັນທຶກຕິດໜີ້ລວມບິນ'
              : combinedMethod === 'CASH'
                ? 'ຢືນຢັນຮັບເງິນສົດລວມບິນ'
                : `ຢືນຢັນຮັບໂອນລວມບິນ (${combinedBank})`
          }
          amount={combinedTotal}
          tone={combinedMethod === 'DEBT' ? 'amber' : 'emerald'}
          busy={busy}
          details={[
            {
              label: 'ໂຕະທີ່ລວມບິນ',
              value: combinedSelectedIds
                .map((id) => tables.find((t) => t.tableId === id)?.label || id)
                .join(', '),
            },
            {
              label: 'ຊ່ອງທາງ',
              value:
                combinedMethod === 'DEBT'
                  ? 'ຕິດໜີ້ລວມບິນ'
                  : combinedMethod === 'CASH'
                    ? 'ເງິນສົດ'
                    : `ໂອນ ${combinedBank}`,
            },
            ...(combinedCustomerName.trim()
              ? [{ label: 'ຊື່ລູກຄ້າ / ຜູ້ຈ່າຍ', value: combinedCustomerName.trim() }]
              : []),
          ]}
          question={
            combinedMethod === 'DEBT'
              ? 'ກວດຂໍ້ມູນລູກຄ້າຕິດໜີ້ຄົບຖ້ວນແລ້ວບໍເຈົ້າ? ແນ່ໃຈທີ່ຈະບັນທຶກບິນຕິດໜີ້ເຂົ້າລະບົບບໍ?'
              : combinedMethod === 'CASH'
                ? 'ໄດ້ຮັບເງິນສົດຄົບລະບໍເຈົ້າ? ແນ່ໃຈທີ່ຈະບັນທຶກບິນເຂົ້າລະບົບບໍ?'
                : 'ເຫັນລາຍການໂອນເຂົ້າຄົບລະບໍເຈົ້າ? ແນ່ໃຈທີ່ຈະບັນທຶກບິນເຂົ້າລະບົບບໍ?'
          }
          confirmLabel="ຢືນຢັນບັນທຶກບິນ"
          onCancel={() => setConfirmKind(null)}
          onConfirm={() => {
            void executeConfirmedCombinedPay();
          }}
        />

        <ConfirmPaymentModal
          open={confirmKind === 'sponsor'}
          title={
            sponsorMethod === 'CASH'
              ? 'ຢືນຢັນຮັບຈ່າຍຊ່ວຍບາງສ່ວນ (ເງິນສົດ)'
              : `ຢືນຢັນຮັບຈ່າຍຊ່ວຍບາງສ່ວນ (ໂອນ ${sponsorBank})`
          }
          amount={parseNumberInput(sponsorAmount)}
          tone="emerald"
          busy={busy}
          details={[
            {
              label: 'ໂຕະທີ່ຖືກຊ່ວຍ',
              value: sponsorTargetIds
                .map((id) => tables.find((t) => t.tableId === id)?.label || id)
                .join(', '),
            },
            {
              label: 'ຊ່ອງທາງ',
              value: sponsorMethod === 'CASH' ? 'ເງິນສົດ' : `ໂອນ ${sponsorBank}`,
            },
            ...(sponsorName.trim()
              ? [{ label: 'ຜູ້ຈ່າຍຊ່ວຍ', value: sponsorName.trim() }]
              : []),
          ]}
          question={
            sponsorMethod === 'CASH'
              ? 'ໄດ້ຮັບເງິນສົດຈ່າຍຊ່ວຍຄົບລະບໍເຈົ້າ? ແນ່ໃຈທີ່ຈະບັນທຶກບິນເຂົ້າລະບົບບໍ?'
              : 'ເຫັນລາຍການໂອນເງິນຈ່າຍຊ່ວຍເຂົ້າຄົບລະບໍເຈົ້າ? ແນ່ໃຈທີ່ຈະບັນທຶກບິນເຂົ້າລະບົບບໍ?'
          }
          confirmLabel="ຢືນຢັນບັນທຶກບິນ"
          onCancel={() => setConfirmKind(null)}
          onConfirm={() => {
            void executeConfirmedSponsor();
          }}
        />
    </DraggableModal>
  );
};
