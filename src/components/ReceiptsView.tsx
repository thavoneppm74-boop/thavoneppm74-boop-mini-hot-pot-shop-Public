import React, { useEffect, useMemo, useState } from 'react';
import {
  Banknote,
  Calendar,
  CheckCircle2,
  CreditCard,
  Image as ImageIcon,
  Plus,
  Receipt,
  Search,
  UserCheck,
  X,
} from 'lucide-react';
import type {
  BankCode,
  CreditDebtRecord,
  MenuDisplayLang,
  MenuItem,
  SalesReceipt,
} from '../types/pos';
import { formatLak, formatNumberWithCommas, parseNumberInput } from '../utils/audio';
import {
  getItemNoteBadgeClass,
  getReceiptCashPortion,
  getReceiptDebtPortion,
  getReceiptTransferPortion,
  groupBillItemsByOrigin,
  summarizeReceipts,
} from '../utils/billing';
import { getLocalizedOrderItemName } from '../utils/menuLang';
import {
  addDaysToKey,
  computeMonthlyBreakdownForRange,
  computePeriodComparisons,
  computeSalesStatsForRange,
  computeWeeklyBreakdownForMonth,
  formatShortDayLabel,
  getMonthRangeDates,
  getYearRangeDates,
  isDateInRange,
} from '../utils/reporting';
import { ConfirmPaymentModal } from './ConfirmPaymentModal';
import { DraggableModal } from './DraggableModal';

interface ReceiptsViewProps {
  receipts: SalesReceipt[];
  debts: CreditDebtRecord[];
  menu?: MenuItem[];
  menuDisplayLanguage?: MenuDisplayLang;
  ledgerTab: 'sales' | 'debts';
  onChangeLedgerTab: (tab: 'sales' | 'debts') => void;
  viewReceiptId?: string | null;
  onClearViewReceiptId?: () => void;
  onGuardLocked: () => boolean;
  onPayDebt: (debtId: string, method: 'CASH' | 'TRANSFER', bank?: BankCode) => Promise<void>;
  onRecordManualReceipt?: (payload: {
    customerName?: string;
    description?: string;
    amount: number;
    paymentMethod: 'CASH' | 'TRANSFER';
    bank?: BankCode;
    note?: string;
  }) => Promise<boolean>;
}

function getLocalDateKey(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function getLocalMonthKey(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

function getLocalYearKey(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return String(d.getFullYear());
}

export const ReceiptsView: React.FC<ReceiptsViewProps> = ({
  receipts,
  debts,
  menu = [],
  menuDisplayLanguage = 'lo',
  ledgerTab,
  onChangeLedgerTab,
  viewReceiptId,
  onClearViewReceiptId,
  onGuardLocked,
  onPayDebt,
  onRecordManualReceipt,
}) => {
  const todayStr = getLocalDateKey(new Date().toISOString());
  const thisMonthStr = todayStr.slice(0, 7);
  const thisYearStr = todayStr.slice(0, 4);
  const prevMonthDate = new Date();
  prevMonthDate.setDate(1);
  prevMonthDate.setMonth(prevMonthDate.getMonth() - 1);
  const prevMonthStr = `${prevMonthDate.getFullYear()}-${String(prevMonthDate.getMonth() + 1).padStart(2, '0')}`;
  const prevYearStr = String(Number(thisYearStr) - 1);

  const [periodMode, setPeriodMode] = useState<'day' | 'week' | 'month' | 'year' | 'range' | 'all'>('day');
  const [selectedDate, setSelectedDate] = useState(todayStr);
  const [selectedMonth, setSelectedMonth] = useState(thisMonthStr);
  const [selectedYear, setSelectedYear] = useState(thisYearStr);
  const [weekViewMode, setWeekViewMode] = useState<'monthly_weeks' | 'rolling'>('monthly_weeks');
  const [rollingWeeks, setRollingWeeks] = useState<1 | 2 | 3>(1);
  const [rangeStart, setRangeStart] = useState(`${thisYearStr}-01-01`);
  const [rangeEnd, setRangeEnd] = useState(todayStr);
  const [activeMonthRange, setActiveMonthRange] = useState<{
    year: number;
    startMonth: number;
    endMonth: number;
    label: string;
  } | null>(null);
  const [compareMode, setCompareMode] = useState<'none' | 'months' | 'years' | 'ranges'>('none');
  const [cmpMonthA, setCmpMonthA] = useState(prevMonthStr);
  const [cmpMonthB, setCmpMonthB] = useState(thisMonthStr);
  const [cmpYearA, setCmpYearA] = useState(prevYearStr);
  const [cmpYearB, setCmpYearB] = useState(thisYearStr);
  const [cmpRangeAStart, setCmpRangeAStart] = useState(`${thisYearStr}-01-01`);
  const [cmpRangeAEnd, setCmpRangeAEnd] = useState(`${thisYearStr}-06-30`);
  const [cmpRangeBStart, setCmpRangeBStart] = useState(`${thisYearStr}-07-01`);
  const [cmpRangeBEnd, setCmpRangeBEnd] = useState(`${thisYearStr}-12-31`);
  const [filterMethod, setFilterMethod] = useState<'ALL' | 'CASH' | 'TRANSFER' | 'SPLIT'>('ALL');
  const [query, setQuery] = useState('');
  const [debtQuery, setDebtQuery] = useState('');
  const [payingDebtId, setPayingDebtId] = useState<string | null>(null);
  const [slipModal, setSlipModal] = useState<SalesReceipt | null>(null);
  const [manualModalOpen, setManualModalOpen] = useState(false);
  const [manualCustomerName, setManualCustomerName] = useState('');
  const [manualDescription, setManualDescription] = useState('');
  const [manualAmount, setManualAmount] = useState('');
  const [manualMethod, setManualMethod] = useState<'CASH' | 'TRANSFER'>('CASH');
  const [manualBank, setManualBank] = useState<BankCode>('BCEL');
  const [manualNote, setManualNote] = useState('');
  const [savingManual, setSavingManual] = useState(false);
  const [pendingDebtSettle, setPendingDebtSettle] = useState<{
    debt: CreditDebtRecord;
    method: 'CASH' | 'TRANSFER';
    bank?: BankCode;
  } | null>(null);
  const [confirmManualOpen, setConfirmManualOpen] = useState(false);

  useEffect(() => {
    if (!viewReceiptId) return;
    const target = receipts.find((r) => r.id === viewReceiptId) || receipts[0] || null;
    if (target) setSlipModal(target);
    onClearViewReceiptId?.();
  }, [onClearViewReceiptId, receipts, viewReceiptId]);

  const unpaidDebts = useMemo(() => debts.filter((d) => d.status === 'unpaid'), [debts]);
  const paidDebts = useMemo(() => debts.filter((d) => d.status === 'paid'), [debts]);
  const totalUnpaidAmount = useMemo(
    () => unpaidDebts.reduce((s, d) => s + d.totalAmount, 0),
    [unpaidDebts]
  );
  const totalPaidDebtAmount = useMemo(
    () => paidDebts.reduce((s, d) => s + d.totalAmount, 0),
    [paidDebts]
  );

  const filteredUnpaidDebts = useMemo(() => {
    const q = debtQuery.trim().toLowerCase();
    if (!q) return unpaidDebts;
    return unpaidDebts.filter((d) =>
      `${d.customerName} ${d.customerPhone || ''} ${d.debtNumber} ${d.tableLabel} ${d.note || ''}`
        .toLowerCase()
        .includes(q)
    );
  }, [unpaidDebts, debtQuery]);

  const handleSettle = (debtId: string, method: 'CASH' | 'TRANSFER', bank?: BankCode) => {
    if (onGuardLocked() || payingDebtId) return;
    const debt = debts.find((d) => d.id === debtId);
    if (!debt) return;
    setPendingDebtSettle({ debt, method, bank });
  };

  const executeConfirmedSettle = async () => {
    if (!pendingDebtSettle || onGuardLocked() || payingDebtId) return;
    const { debt, method, bank } = pendingDebtSettle;
    setPayingDebtId(debt.id);
    try {
      await onPayDebt(debt.id, method, bank);
      setPendingDebtSettle(null);
    } finally {
      setPayingDebtId(null);
    }
  };

  const handleSubmitManualReceipt = (e: React.FormEvent) => {
    e.preventDefault();
    if (onGuardLocked() || !onRecordManualReceipt || savingManual) return;
    const amt = parseNumberInput(manualAmount);
    if (amt <= 0) return;
    setConfirmManualOpen(true);
  };

  const executeConfirmedManualReceipt = async () => {
    if (onGuardLocked() || !onRecordManualReceipt || savingManual) return;
    const amt = parseNumberInput(manualAmount);
    if (amt <= 0) return;
    setSavingManual(true);
    try {
      const ok = await onRecordManualReceipt({
        customerName: manualCustomerName.trim() || undefined,
        description: manualDescription.trim() || undefined,
        amount: amt,
        paymentMethod: manualMethod,
        bank: manualMethod === 'TRANSFER' ? manualBank : undefined,
        note: manualNote.trim() || undefined,
      });
      if (ok) {
        setManualCustomerName('');
        setManualDescription('');
        setManualAmount('');
        setManualNote('');
        setConfirmManualOpen(false);
        setManualModalOpen(false);
      }
    } finally {
      setSavingManual(false);
    }
  };

  const availableYears = useMemo(() => {
    const years = new Set<string>([thisYearStr]);
    for (const r of receipts) {
      const y = getLocalYearKey(r.paidAt);
      if (y) years.add(y);
    }
    for (const d of debts) {
      const y1 = getLocalYearKey(d.createdAt);
      const y2 = getLocalYearKey(d.paidAt);
      if (y1) years.add(y1);
      if (y2) years.add(y2);
    }
    return Array.from(years).sort((a, b) => Number(b) - Number(a));
  }, [receipts, debts, thisYearStr]);

  const activeRangeBounds = useMemo((): { startDate: string; endDate: string } | null => {
    if (periodMode === 'week') {
      if (weekViewMode === 'rolling') {
        const s = addDaysToKey(todayStr, -(rollingWeeks * 7 - 1));
        return { startDate: s, endDate: todayStr };
      }
      const [yStr, mStr] = selectedMonth.split('-');
      const y = Number(yStr) || Number(thisYearStr);
      const m = Number(mStr) || 1;
      return getMonthRangeDates(y, m);
    }
    if (periodMode === 'range') {
      const a = rangeStart <= rangeEnd ? rangeStart : rangeEnd;
      const b = rangeStart <= rangeEnd ? rangeEnd : rangeStart;
      return { startDate: a, endDate: b };
    }
    return null;
  }, [periodMode, weekViewMode, rollingWeeks, todayStr, selectedMonth, thisYearStr, rangeStart, rangeEnd]);

  const periodLabel = useMemo(() => {
    if (periodMode === 'day') {
      return selectedDate === todayStr ? `ມື້ນີ້ (${selectedDate})` : `ວັນທີ ${selectedDate}`;
    }
    if (periodMode === 'week') {
      if (weekViewMode === 'rolling' && activeRangeBounds) {
        return `${rollingWeeks} ອາທິດ (${formatShortDayLabel(activeRangeBounds.startDate)}–${formatShortDayLabel(activeRangeBounds.endDate)})`;
      }
      return `ແຍກອາທິດ ເດືອນ ${selectedMonth}`;
    }
    if (periodMode === 'month') return `ເດືອນ ${selectedMonth}`;
    if (periodMode === 'year') return `ປີ ${selectedYear}`;
    if (periodMode === 'range' && activeRangeBounds) {
      return activeMonthRange
        ? `${activeMonthRange.label} (${activeRangeBounds.startDate} – ${activeRangeBounds.endDate})`
        : `${activeRangeBounds.startDate} ຫາ ${activeRangeBounds.endDate}`;
    }
    return 'ທັງໝົດ';
  }, [periodMode, selectedDate, selectedMonth, selectedYear, todayStr, weekViewMode, rollingWeeks, activeRangeBounds, activeMonthRange]);

  const periodUnpaidDebts = useMemo(() => {
    return unpaidDebts.filter((d) => {
      if (periodMode === 'day') return getLocalDateKey(d.createdAt) === selectedDate;
      if (periodMode === 'month') return getLocalMonthKey(d.createdAt) === selectedMonth;
      if (periodMode === 'year') return getLocalYearKey(d.createdAt) === selectedYear;
      if ((periodMode === 'week' || periodMode === 'range') && activeRangeBounds) {
        return isDateInRange(
          getLocalDateKey(d.createdAt),
          activeRangeBounds.startDate,
          activeRangeBounds.endDate
        );
      }
      return true;
    });
  }, [unpaidDebts, periodMode, selectedDate, selectedMonth, selectedYear, activeRangeBounds]);

  const periodUnpaidAmount = useMemo(
    () => periodUnpaidDebts.reduce((s, d) => s + d.totalAmount, 0),
    [periodUnpaidDebts]
  );

  const periodPaidDebts = useMemo(() => {
    return paidDebts.filter((d) => {
      const refIso = d.paidAt || d.createdAt;
      if (periodMode === 'day') return getLocalDateKey(refIso) === selectedDate;
      if (periodMode === 'month') return getLocalMonthKey(refIso) === selectedMonth;
      if (periodMode === 'year') return getLocalYearKey(refIso) === selectedYear;
      if ((periodMode === 'week' || periodMode === 'range') && activeRangeBounds) {
        return isDateInRange(
          getLocalDateKey(refIso),
          activeRangeBounds.startDate,
          activeRangeBounds.endDate
        );
      }
      return true;
    });
  }, [paidDebts, periodMode, selectedDate, selectedMonth, selectedYear, activeRangeBounds]);

  const periodPaidDebtAmount = useMemo(
    () => periodPaidDebts.reduce((s, d) => s + d.totalAmount, 0),
    [periodPaidDebts]
  );

  const periodReceipts = useMemo(() => {
    return receipts.filter((r) => {
      if (periodMode === 'day') return getLocalDateKey(r.paidAt) === selectedDate;
      if (periodMode === 'month') return getLocalMonthKey(r.paidAt) === selectedMonth;
      if (periodMode === 'year') return getLocalYearKey(r.paidAt) === selectedYear;
      if ((periodMode === 'week' || periodMode === 'range') && activeRangeBounds) {
        return isDateInRange(
          getLocalDateKey(r.paidAt),
          activeRangeBounds.startDate,
          activeRangeBounds.endDate
        );
      }
      return true;
    });
  }, [receipts, periodMode, selectedDate, selectedMonth, selectedYear, activeRangeBounds]);

  const weeklyMonthAnalysis = useMemo(() => {
    if (periodMode !== 'week' || weekViewMode !== 'monthly_weeks') return null;
    const [yStr, mStr] = selectedMonth.split('-');
    const y = Number(yStr) || Number(thisYearStr);
    const m = Math.max(1, Math.min(12, Number(mStr) || 1));
    return computeWeeklyBreakdownForMonth(receipts, debts, y, m);
  }, [periodMode, weekViewMode, selectedMonth, thisYearStr, receipts, debts]);

  const rollingRangeAnalysis = useMemo(() => {
    if (!activeRangeBounds) return null;
    if (periodMode === 'week' && weekViewMode === 'rolling') {
      return computeSalesStatsForRange(
        receipts,
        debts,
        activeRangeBounds.startDate,
        activeRangeBounds.endDate,
        `${rollingWeeks} ອາທິດຫຼ້າສຸດ`
      );
    }
    if (periodMode === 'range') {
      return computeSalesStatsForRange(
        receipts,
        debts,
        activeRangeBounds.startDate,
        activeRangeBounds.endDate
      );
    }
    return null;
  }, [periodMode, weekViewMode, rollingWeeks, activeRangeBounds, receipts, debts]);

  const monthlyRangeBreakdown = useMemo(() => {
    if (periodMode !== 'range' || !activeMonthRange) return null;
    return computeMonthlyBreakdownForRange(
      receipts,
      debts,
      activeMonthRange.year,
      activeMonthRange.startMonth,
      activeMonthRange.endMonth
    );
  }, [periodMode, activeMonthRange, receipts, debts]);

  const comparisonResult = useMemo(() => {
    if (periodMode !== 'range' || compareMode === 'none') return null;
    if (compareMode === 'months') {
      const parseYM = (ym: string) => {
        const [y, m] = ym.split('-').map(Number);
        return { year: y || Number(thisYearStr), month: Math.max(1, Math.min(12, m || 1)) };
      };
      const a = parseYM(cmpMonthA);
      const b = parseYM(cmpMonthB);
      return computePeriodComparisons(receipts, debts, [
        { label: `ເດືອນ ${a.month}/${a.year}`, ...getMonthRangeDates(a.year, a.month) },
        { label: `ເດືອນ ${b.month}/${b.year}`, ...getMonthRangeDates(b.year, b.month) },
      ]);
    }
    if (compareMode === 'years') {
      const yA = Number(cmpYearA) || Number(prevYearStr);
      const yB = Number(cmpYearB) || Number(thisYearStr);
      return computePeriodComparisons(receipts, debts, [
        { label: `ປີ ${yA}`, ...getYearRangeDates(yA) },
        { label: `ປີ ${yB}`, ...getYearRangeDates(yB) },
      ]);
    }
    const a1 = cmpRangeAStart <= cmpRangeAEnd ? cmpRangeAStart : cmpRangeAEnd;
    const a2 = cmpRangeAStart <= cmpRangeAEnd ? cmpRangeAEnd : cmpRangeAStart;
    const b1 = cmpRangeBStart <= cmpRangeBEnd ? cmpRangeBStart : cmpRangeBEnd;
    const b2 = cmpRangeBStart <= cmpRangeBEnd ? cmpRangeBEnd : cmpRangeBStart;
    return computePeriodComparisons(receipts, debts, [
      { label: `ຊ່ວງ A (${a1}–${a2})`, startDate: a1, endDate: a2 },
      { label: `ຊ່ວງ B (${b1}–${b2})`, startDate: b1, endDate: b2 },
    ]);
  }, [
    periodMode,
    compareMode,
    cmpMonthA,
    cmpMonthB,
    cmpYearA,
    cmpYearB,
    cmpRangeAStart,
    cmpRangeAEnd,
    cmpRangeBStart,
    cmpRangeBEnd,
    prevYearStr,
    thisYearStr,
    receipts,
    debts,
  ]);

  const summary = useMemo(() => {
    const s = summarizeReceipts(periodReceipts);
    let totalItemsQty = 0;
    let discountedBillsCount = 0;
    for (const r of periodReceipts) {
      if ((r.discountAmount || 0) > 0) discountedBillsCount += 1;
      if (r.receiptKind === 'DEBT_PAYMENT' || r.receiptKind === 'SPONSOR_PAYMENT') continue;
      for (const it of r.items) totalItemsQty += it.quantity;
    }
    return {
      total: s.paidRevenue,
      cash: s.cash,
      transfer: s.transfer,
      splitDebtIssued: s.splitDebtIssued,
      totalDiscount: s.totalDiscount,
      discountedBillsCount,
      cashCount: s.cashCount,
      transferCount: s.transferCount,
      splitCount: s.splitCount,
      count: s.count,
      totalItemsQty,
      byBank: s.byBank,
    };
  }, [periodReceipts]);

  const filtered = useMemo(() => {
    return periodReceipts.filter((r) => {
      if (filterMethod === 'CASH' && getReceiptCashPortion(r) <= 0) return false;
      if (filterMethod === 'TRANSFER' && getReceiptTransferPortion(r) <= 0) return false;
      if (filterMethod === 'SPLIT' && r.paymentMethod !== 'SPLIT') return false;
      if (query.trim()) {
        const q = query.trim().toLowerCase();
        const hay = `${r.receiptNumber} ${r.tableLabel} ${r.customerName || ''} ${r.note || ''} ${r.bank || ''} ${r.referenceId || ''} ${r.items
          .map((i) => `${i.name} ${getLocalizedOrderItemName(i, menu, menuDisplayLanguage)}`)
          .join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [filterMethod, menu, menuDisplayLanguage, periodReceipts, query]);

  const methodBreakdown = useMemo(() => {
    let cashTotal = 0;
    let cashOnlyAmount = 0;
    let cashFromSplitAmount = 0;
    let cashFromDebtAmount = 0;
    let cashOnlyCount = 0;
    let splitWithCashCount = 0;

    let transferTotal = 0;
    let transferOnlyCount = 0;
    let splitWithTransferCount = 0;
    const byBank: Record<BankCode, number> = { BCEL: 0, LDB: 0, JDB: 0, OTHER: 0 };

    let splitBillTotal = 0;
    let splitCashTotal = 0;
    let splitTransferTotal = 0;
    let splitDebtTotal = 0;

    for (const r of periodReceipts) {
      const c = getReceiptCashPortion(r);
      const t = getReceiptTransferPortion(r);
      const d = getReceiptDebtPortion(r);

      if (c > 0) {
        cashTotal += c;
        if (r.receiptKind === 'DEBT_PAYMENT') cashFromDebtAmount += c;
        if (r.paymentMethod === 'CASH') {
          cashOnlyCount += 1;
          cashOnlyAmount += c;
        } else if (r.paymentMethod === 'SPLIT') {
          splitWithCashCount += 1;
          cashFromSplitAmount += c;
        }
      }

      if (t > 0) {
        transferTotal += t;
        const b = r.bank || 'OTHER';
        byBank[b] = (byBank[b] || 0) + t;
        if (r.paymentMethod === 'TRANSFER') transferOnlyCount += 1;
        else if (r.paymentMethod === 'SPLIT') splitWithTransferCount += 1;
      }

      if (r.paymentMethod === 'SPLIT') {
        splitBillTotal += r.totalAmount;
        splitCashTotal += c;
        splitTransferTotal += t;
        splitDebtTotal += d;
      }
    }

    return {
      cashTotal,
      cashOnlyAmount,
      cashFromSplitAmount,
      cashFromDebtAmount,
      cashOnlyCount,
      splitWithCashCount,
      transferTotal,
      transferOnlyCount,
      splitWithTransferCount,
      byBank,
      splitBillTotal,
      splitCashTotal,
      splitTransferTotal,
      splitDebtTotal,
    };
  }, [periodReceipts]);

  // Itemized summary grouped by dish name for the currently active tab/filter
  // (skips DEBT_PAYMENT and SPONSOR_PAYMENT to prevent double-counting)
  const dishSummary = useMemo(() => {
    const map = new Map<
      string,
      {
        name: string;
        quantity: number;
        unitPrice: number;
        totalAmount: number;
        byTable: Map<string, number>;
      }
    >();
    const normalizeCompactTableLabel = (raw?: string) => {
      const cleaned = (raw || '').split('(')[0].trim();
      if (!cleaned) return 'ອື່ນໆ';
      return cleaned.replace(/\s+/g, '');
    };
    const sortTableEntries = (entries: Array<[string, number]>) => {
      const parseRank = (label: string): [number, number, string] => {
        const m = label.match(/ໂຕະ(\d+)/i);
        if (m) return [0, Number(m[1]), label];
        if (/ກັບບ້ານ|takeaway/i.test(label)) {
          const tm = label.match(/(\d+)/);
          return [1, tm ? Number(tm[1]) : 0, label];
        }
        return [2, 0, label];
      };
      return [...entries].sort((a, b) => {
        const ra = parseRank(a[0]);
        const rb = parseRank(b[0]);
        if (ra[0] !== rb[0]) return ra[0] - rb[0];
        if (ra[1] !== rb[1]) return ra[1] - rb[1];
        return ra[2].localeCompare(rb[2], 'lo');
      });
    };
    for (const r of filtered) {
      if (r.receiptKind === 'DEBT_PAYMENT' || r.receiptKind === 'SPONSOR_PAYMENT') continue;
      const tblTag = normalizeCompactTableLabel(r.tableLabel);
      for (const it of r.items) {
        const displayName = getLocalizedOrderItemName(it, menu, menuDisplayLanguage);
        const key = `${it.menuItemId || displayName}::${it.unitPrice}`;
        const existing = map.get(key);
        if (existing) {
          existing.quantity += it.quantity;
          existing.totalAmount += it.unitPrice * it.quantity;
          existing.byTable.set(tblTag, (existing.byTable.get(tblTag) || 0) + it.quantity);
        } else {
          const byTable = new Map<string, number>();
          byTable.set(tblTag, it.quantity);
          map.set(key, {
            name: displayName,
            quantity: it.quantity,
            unitPrice: it.unitPrice,
            totalAmount: it.unitPrice * it.quantity,
            byTable,
          });
        }
      }
    }
    return Array.from(map.values())
      .map((row) => ({
        name: row.name,
        quantity: row.quantity,
        unitPrice: row.unitPrice,
        totalAmount: row.totalAmount,
        tableBreakdown: sortTableEntries(Array.from(row.byTable.entries())).map(
          ([label, qty]) => `${label}=${qty}`
        ),
      }))
      .sort((a, b) => b.quantity - a.quantity);
  }, [filtered, menu, menuDisplayLanguage]);

  const dishTotals = useMemo(
    () =>
      dishSummary.reduce(
        (acc, row) => {
          acc.quantity += row.quantity;
          acc.amount += row.totalAmount;
          return acc;
        },
        { quantity: 0, amount: 0 }
      ),
    [dishSummary]
  );

  const methodTitleLabel = useMemo(() => {
    if (filterMethod === 'CASH') return 'ເງິນສົດ';
    if (filterMethod === 'TRANSFER') return 'ໂອນທະນາຄານ';
    if (filterMethod === 'SPLIT') return 'ແຍກຈ່າຍ';
    return 'ທັງໝົດ';
  }, [filterMethod]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">
            ລາຍງານຍອດຂາຍ, ປະຫວັດບິນ &amp; ບິນຕິດໜີ້
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            ສະຫຼຸບລາຍຮັບລາຍວັນ-ລາຍເດືອນ-ລາຍປີ ແລະ ຕິດຕາມບິນຕິດໜີ້ເພື່ອມາຈ່າຍນຳຫຼັງ
          </p>
        </div>

        {/* Single merged bar: ປະຫວັດບິນ & ຍອດຂາຍ ທັງໝົດ | ເງິນສົດ | ໂອນທະນາຄານ | ແຍກຈ່າຍ | ບິນຕິດໜີ້ */}
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-slate-100/80 p-1.5">
          <button
            type="button"
            onClick={() => {
              setFilterMethod('ALL');
              if (ledgerTab !== 'sales') onChangeLedgerTab('sales');
            }}
            className={`rounded-lg border px-3.5 py-2 text-xs font-semibold transition-all whitespace-nowrap shrink-0 ${
              ledgerTab === 'sales' && filterMethod === 'ALL'
                ? 'border-slate-950 bg-gradient-to-r from-slate-900 via-slate-800 to-slate-700 text-white shadow-md ring-2 ring-slate-400/50'
                : 'border-slate-300 bg-gradient-to-r from-slate-200 via-slate-100 to-slate-200 text-slate-900 hover:from-slate-300 hover:to-slate-200'
            }`}
          >
            ປະຫວັດບິນ &amp; ຍອດຂາຍ ທັງໝົດ
          </button>

          {(
            [
              [
                'CASH',
                'ເງິນສົດ',
                'border-emerald-800 bg-gradient-to-r from-emerald-700 via-emerald-600 to-teal-600 text-white shadow-md ring-2 ring-emerald-400/50',
                'border-emerald-300 bg-gradient-to-r from-emerald-100 via-emerald-50 to-teal-100 text-emerald-950 hover:from-emerald-200 hover:to-teal-200',
              ],
              [
                'TRANSFER',
                'ໂອນທະນາຄານ',
                'border-blue-900 bg-gradient-to-r from-blue-800 via-blue-700 to-indigo-700 text-white shadow-md ring-2 ring-blue-400/50',
                'border-blue-300 bg-gradient-to-r from-blue-100 via-sky-50 to-indigo-100 text-blue-950 hover:from-blue-200 hover:to-indigo-200',
              ],
              [
                'SPLIT',
                'ແຍກຈ່າຍ',
                'border-violet-900 bg-gradient-to-r from-violet-800 via-purple-700 to-fuchsia-700 text-white shadow-md ring-2 ring-purple-400/50',
                'border-purple-300 bg-gradient-to-r from-violet-100 via-purple-50 to-fuchsia-100 text-purple-950 hover:from-violet-200 hover:to-fuchsia-200',
              ],
            ] as const
          ).map(([key, label, activeClass, inactiveClass]) => (
            <button
              key={key}
              type="button"
              onClick={() => {
                setFilterMethod(key);
                if (ledgerTab !== 'sales') onChangeLedgerTab('sales');
              }}
              className={`rounded-lg border px-3.5 py-2 text-xs font-semibold transition-all whitespace-nowrap shrink-0 ${
                ledgerTab === 'sales' && filterMethod === key ? activeClass : inactiveClass
              }`}
            >
              {label}
            </button>
          ))}

          <button
            type="button"
            onClick={() => onChangeLedgerTab('debts')}
            className={`rounded-lg border px-3.5 py-2 text-xs font-semibold transition-all whitespace-nowrap shrink-0 ${
              ledgerTab === 'debts'
                ? 'border-red-900 bg-gradient-to-r from-amber-700 via-orange-600 to-red-700 text-white shadow-md ring-2 ring-orange-400/50'
                : 'border-orange-300 bg-gradient-to-r from-amber-100 via-orange-100 to-red-100 text-amber-950 hover:from-amber-200 hover:to-red-200'
            }`}
          >
            ບິນຕິດໜີ້ ({unpaidDebts.length})
          </button>
        </div>
      </div>

      {/* Period Switcher Row — ALWAYS visible on ALL tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1">
            {(
              [
                ['day', 'ລາຍວັນ'],
                ['week', 'ລາຍອາທິດ'],
                ['month', 'ລາຍເດືອນ'],
                ['year', 'ລາຍປີ'],
                ['range', 'ຊ່ວງ / ປຽບທຽບ'],
                ['all', 'ທັງໝົດ'],
              ] as const
            ).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                onClick={() => {
                  setPeriodMode(mode);
                  if (mode === 'day') setSelectedDate(todayStr);
                  else if (mode === 'month') setSelectedMonth(thisMonthStr);
                  else if (mode === 'year') setSelectedYear(thisYearStr);
                  else if (mode === 'week') setSelectedMonth(thisMonthStr);
                }}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  periodMode === mode
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {periodMode === 'day' && (
            <div className="flex items-center gap-1.5">
              <div className="relative flex items-center">
                <Calendar className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="date"
                  value={selectedDate}
                  onChange={(e) => setSelectedDate(e.target.value || todayStr)}
                  className="rounded-lg border border-slate-300 bg-white py-1.5 pl-8 pr-2.5 font-mono-nums text-xs text-slate-900"
                />
              </div>
              {selectedDate !== todayStr && (
                <button
                  type="button"
                  onClick={() => setSelectedDate(todayStr)}
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-emerald-700 hover:bg-emerald-50 whitespace-nowrap"
                >
                  ມື້ນີ້
                </button>
              )}
            </div>
          )}

          {periodMode === 'week' && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setWeekViewMode('monthly_weeks')}
                className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap ${
                  weekViewMode === 'monthly_weeks'
                    ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                ແຍກອາທິດໃນເດືອນ
              </button>
              {([1, 2, 3] as const).map((wk) => (
                <button
                  key={wk}
                  type="button"
                  onClick={() => {
                    setWeekViewMode('rolling');
                    setRollingWeeks(wk);
                  }}
                  className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap ${
                    weekViewMode === 'rolling' && rollingWeeks === wk
                      ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {wk} ອາທິດ
                </button>
              ))}
              {weekViewMode === 'monthly_weeks' && (
                <div className="relative flex items-center">
                  <Calendar className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate-400" />
                  <input
                    type="month"
                    value={selectedMonth}
                    onChange={(e) => setSelectedMonth(e.target.value || thisMonthStr)}
                    className="rounded-lg border border-slate-300 bg-white py-1.5 pl-8 pr-2.5 font-mono-nums text-xs text-slate-900"
                  />
                </div>
              )}
            </div>
          )}

          {periodMode === 'month' && (
            <div className="relative flex items-center">
              <Calendar className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate-400" />
              <input
                type="month"
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(e.target.value || thisMonthStr)}
                className="rounded-lg border border-slate-300 bg-white py-1.5 pl-8 pr-2.5 font-mono-nums text-xs text-slate-900"
              />
            </div>
          )}

          {periodMode === 'year' && (
            <div className="relative flex items-center">
              <Calendar className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate-400" />
              <select
                value={selectedYear}
                onChange={(e) => setSelectedYear(e.target.value)}
                className="rounded-lg border border-slate-300 bg-white py-1.5 pl-8 pr-3 font-mono-nums text-xs font-medium text-slate-900"
              >
                {availableYears.map((y) => (
                  <option key={y} value={y}>
                    ປີ {y}
                  </option>
                ))}
              </select>
            </div>
          )}

          {periodMode === 'range' && (
            <div className="flex flex-wrap items-center gap-1.5">
              <input
                type="date"
                value={rangeStart}
                onChange={(e) => {
                  setRangeStart(e.target.value || todayStr);
                  setActiveMonthRange(null);
                }}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono-nums text-xs text-slate-900"
              />
              <span className="text-xs text-slate-400">ຫາ</span>
              <input
                type="date"
                value={rangeEnd}
                onChange={(e) => {
                  setRangeEnd(e.target.value || todayStr);
                  setActiveMonthRange(null);
                }}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono-nums text-xs text-slate-900"
              />
            </div>
          )}

          <span className="text-xs text-slate-500 whitespace-nowrap">
            ຊ່ວງ:{' '}
            <span className="font-medium text-slate-700">{periodLabel}</span>
            {' · '}
            {ledgerTab === 'debts' ? (
              periodUnpaidDebts.length > 0 || periodPaidDebts.length > 0 ? (
                <span className="font-mono-nums text-amber-800">
                  ຄ້າງ {periodUnpaidDebts.length} / ຊຳລະແລ້ວ {periodPaidDebts.length} ບິນ
                </span>
              ) : (
                <span className="text-slate-400">ບໍ່ມີບິນໜີ້ເກີດໃນຊ່ວງນີ້</span>
              )
            ) : filtered.length > 0 ? (
              <span className="font-mono-nums text-emerald-700">
                ພົບ {filtered.length} ບິນ
              </span>
            ) : (
              <span className="text-slate-400">ບໍ່ມີຂໍ້ມູນໃນຊ່ວງນີ້</span>
            )}
          </span>
        </div>

        {onRecordManualReceipt && (
          <button
            type="button"
            onClick={() => {
              if (!onGuardLocked()) setManualModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            ລົງບັນຊີຮັບເງິນ (ສົດ / ໂອນ)
          </button>
        )}
      </div>

      {/* Range Presets & Comparison Controls */}
      {periodMode === 'range' && (
        <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-semibold text-slate-600 mr-1">ຊ່ວງດ່ວນ (ປີ {selectedYear}):</span>
              <select
                value={selectedYear}
                onChange={(e) => {
                  const y = Number(e.target.value);
                  setSelectedYear(e.target.value);
                  if (activeMonthRange) {
                    const s = getMonthRangeDates(y, activeMonthRange.startMonth).startDate;
                    const endD = getMonthRangeDates(y, activeMonthRange.endMonth).endDate;
                    setRangeStart(s);
                    setRangeEnd(endD);
                    setActiveMonthRange({
                      ...activeMonthRange,
                      year: y,
                    });
                  }
                }}
                className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 font-mono-nums text-xs font-medium text-slate-800"
              >
                {availableYears.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
              {(
                [
                  [1, 3, '3 ເດືອນ (1-3)'],
                  [1, 6, '6 ເດືອນຕົ້ນປີ (1-6)'],
                  [7, 12, '6 ເດືອນທ້າຍປີ (7-12)'],
                  [6, 12, 'ເດືອນ 6-12'],
                  [1, 12, 'ທັງປີ (1-12)'],
                ] as const
              ).map(([sM, eM, label]) => {
                const y = Number(selectedYear) || Number(thisYearStr);
                const isSelected =
                  activeMonthRange?.year === y &&
                  activeMonthRange?.startMonth === sM &&
                  activeMonthRange?.endMonth === eM;
                return (
                  <button
                    key={label}
                    type="button"
                    onClick={() => {
                      setRangeStart(getMonthRangeDates(y, sM).startDate);
                      setRangeEnd(getMonthRangeDates(y, eM).endDate);
                      setActiveMonthRange({ year: y, startMonth: sM, endMonth: eM, label });
                    }}
                    className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                      isSelected
                        ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-0.5">
              {(
                [
                  ['none', 'ບໍ່ປຽບທຽບ'],
                  ['months', 'ທຽບເດືອນ'],
                  ['years', 'ທຽບປີ'],
                  ['ranges', 'ທຽບຊ່ວງ'],
                ] as const
              ).map(([m, label]) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setCompareMode(m)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                    compareMode === m
                      ? 'bg-slate-900 text-white shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {compareMode === 'months' && (
            <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3 text-xs">
              <span className="font-semibold text-slate-700">ປຽບທຽບ:</span>
              <input
                type="month"
                value={cmpMonthA}
                onChange={(e) => setCmpMonthA(e.target.value || prevMonthStr)}
                className="rounded-lg border border-slate-300 px-2.5 py-1 font-mono-nums text-xs"
              />
              <span className="text-slate-400">ກັບ</span>
              <input
                type="month"
                value={cmpMonthB}
                onChange={(e) => setCmpMonthB(e.target.value || thisMonthStr)}
                className="rounded-lg border border-slate-300 px-2.5 py-1 font-mono-nums text-xs"
              />
            </div>
          )}

          {compareMode === 'years' && (
            <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3 text-xs">
              <span className="font-semibold text-slate-700">ປຽບທຽບປີ:</span>
              <input
                type="number"
                min={2000}
                max={2100}
                value={cmpYearA}
                onChange={(e) => setCmpYearA(e.target.value)}
                className="w-24 rounded-lg border border-slate-300 px-2.5 py-1 font-mono-nums text-xs"
              />
              <span className="text-slate-400">ກັບ</span>
              <input
                type="number"
                min={2000}
                max={2100}
                value={cmpYearB}
                onChange={(e) => setCmpYearB(e.target.value)}
                className="w-24 rounded-lg border border-slate-300 px-2.5 py-1 font-mono-nums text-xs"
              />
            </div>
          )}

          {compareMode === 'ranges' && (
            <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3 text-xs">
              <span className="font-semibold text-slate-700">ຊ່ວງ A:</span>
              <input
                type="date"
                value={cmpRangeAStart}
                onChange={(e) => setCmpRangeAStart(e.target.value)}
                className="rounded-lg border border-slate-300 px-2 py-1 font-mono-nums text-xs"
              />
              <span className="text-slate-400">–</span>
              <input
                type="date"
                value={cmpRangeAEnd}
                onChange={(e) => setCmpRangeAEnd(e.target.value)}
                className="rounded-lg border border-slate-300 px-2 py-1 font-mono-nums text-xs"
              />
              <span className="ml-2 font-semibold text-slate-700">ຊ່ວງ B:</span>
              <input
                type="date"
                value={cmpRangeBStart}
                onChange={(e) => setCmpRangeBStart(e.target.value)}
                className="rounded-lg border border-slate-300 px-2 py-1 font-mono-nums text-xs"
              />
              <span className="text-slate-400">–</span>
              <input
                type="date"
                value={cmpRangeBEnd}
                onChange={(e) => setCmpRangeBEnd(e.target.value)}
                className="rounded-lg border border-slate-300 px-2 py-1 font-mono-nums text-xs"
              />
            </div>
          )}
        </div>
      )}

      {/* Analytical Breakdown Panels (Weekly / Rolling Days / Multi-Month / Comparisons) */}
      {ledgerTab === 'sales' && periodMode === 'week' && weekViewMode === 'monthly_weeks' && weeklyMonthAnalysis && (
        <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                ວິເຄາະລາຍອາທິດ — ເດືອນ {weeklyMonthAnalysis.monthKey}
              </h2>
              <p className="text-xs text-slate-500">
                {weeklyMonthAnalysis.bestWeek
                  ? `ຂາຍໄດ້ຫຼາຍສຸດ: ${weeklyMonthAnalysis.bestWeek.label} (${formatLak(weeklyMonthAnalysis.bestWeek.paidCollectedLak)})`
                  : 'ຍັງບໍ່ມີຍອດຂາຍໃນເດືອນນີ້'}
                {weeklyMonthAnalysis.lowestWeek &&
                weeklyMonthAnalysis.lowestWeek.weekIndex !== weeklyMonthAnalysis.bestWeek?.weekIndex
                  ? ` · ໜ້ອຍສຸດ: ${weeklyMonthAnalysis.lowestWeek.label} (${formatLak(weeklyMonthAnalysis.lowestWeek.paidCollectedLak)})`
                  : ''}
              </p>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50/60 text-slate-500">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">ອາທິດ / ຊ່ວງວັນທີ</th>
                  <th className="px-3 py-2.5 font-semibold text-right">ບິນ</th>
                  <th className="px-3 py-2.5 font-semibold text-right">ເງິນສົດ</th>
                  <th className="px-3 py-2.5 font-semibold text-right">ໂອນ</th>
                  <th className="px-3 py-2.5 font-semibold text-right">ຕິດໜີ້</th>
                  <th className="px-3 py-2.5 font-semibold text-right">ລວມເກັບໄດ້</th>
                  <th className="px-3 py-2.5 font-semibold">ວັນຂາຍດີ / ບໍ່ໄດ້ຂາຍ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {weeklyMonthAnalysis.weeks.map((w) => {
                  const maxVal = Math.max(
                    1,
                    ...weeklyMonthAnalysis.weeks.map((x) => x.paidCollectedLak)
                  );
                  const pct = Math.round((w.paidCollectedLak / maxVal) * 100);
                  const isBest = weeklyMonthAnalysis.bestWeek?.weekIndex === w.weekIndex;
                  const isLow =
                    weeklyMonthAnalysis.lowestWeek?.weekIndex === w.weekIndex &&
                    !isBest &&
                    w.paidCollectedLak > 0;
                  return (
                    <tr
                      key={w.weekIndex}
                      className={isBest ? 'bg-emerald-50/50' : isLow ? 'bg-amber-50/40' : ''}
                    >
                      <td className="px-4 py-2.5">
                        <div className="flex items-center gap-2 font-medium text-slate-900">
                          <span>{w.label}</span>
                          {isBest && (
                            <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800">
                              ຫຼາຍສຸດ
                            </span>
                          )}
                          {isLow && (
                            <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                              ໜ້ອຍສຸດ
                            </span>
                          )}
                        </div>
                        <div className="mt-1 h-1.5 w-36 overflow-hidden rounded-full bg-slate-100">
                          <div
                            className={`h-full rounded-full ${isBest ? 'bg-emerald-600' : 'bg-slate-400'}`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono-nums text-slate-700">
                        {w.receiptCount}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono-nums text-slate-700">
                        {formatLak(w.cashLak)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono-nums text-emerald-700">
                        {formatLak(w.transferLak)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono-nums text-amber-700">
                        {formatLak(w.debtIssuedLak)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono-nums font-bold text-slate-900">
                        {formatLak(w.paidCollectedLak)}
                      </td>
                      <td className="px-3 py-2.5 text-[11px] text-slate-600">
                        {w.bestDay ? (
                          <div>
                            ດີສຸດ: <span className="font-mono-nums font-semibold text-emerald-700">{w.bestDay.label}</span> ({formatLak(w.bestDay.totalLak)})
                          </div>
                        ) : (
                          <div className="text-slate-400">ບໍ່ມີຍອດຂາຍ</div>
                        )}
                        {w.zeroSalesDays.length > 0 && (
                          <div className="text-slate-400">
                            ບໍ່ໄດ້ຂາຍ {w.zeroSalesDays.length} ວັນ
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {ledgerTab === 'sales' && rollingRangeAnalysis && (
        <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                ວິເຄາະລາຍວັນ ({rollingRangeAnalysis.startDate} ຫາ {rollingRangeAnalysis.endDate})
              </h2>
              <div className="mt-1 flex flex-wrap gap-3 text-xs">
                <span className="text-emerald-700 font-medium">
                  ດີສຸດ:{' '}
                  {rollingRangeAnalysis.bestDay
                    ? `${rollingRangeAnalysis.bestDay.date} (${formatLak(rollingRangeAnalysis.bestDay.totalLak)})`
                    : '—'}
                </span>
                <span className="text-amber-700 font-medium">
                  ໜ້ອຍສຸດ:{' '}
                  {rollingRangeAnalysis.lowestSalesDay
                    ? `${rollingRangeAnalysis.lowestSalesDay.date} (${formatLak(rollingRangeAnalysis.lowestSalesDay.totalLak)})`
                    : '—'}
                </span>
                <span className="text-slate-500">
                  ບໍ່ໄດ້ຂາຍ: {rollingRangeAnalysis.zeroSalesDays.length} ວັນ
                </span>
              </div>
            </div>
          </div>
          {rollingRangeAnalysis.byDay.length <= 45 ? (
            <div className="max-h-72 overflow-auto">
              <table className="w-full min-w-[600px] text-left text-xs">
                <thead className="sticky top-0 border-b border-slate-200 bg-slate-50 text-slate-500">
                  <tr>
                    <th className="px-4 py-2 font-semibold">ວັນທີ</th>
                    <th className="px-3 py-2 font-semibold text-right">ບິນ</th>
                    <th className="px-3 py-2 font-semibold text-right">ເງິນສົດ</th>
                    <th className="px-3 py-2 font-semibold text-right">ໂອນ</th>
                    <th className="px-3 py-2 font-semibold text-right">ຕິດໜີ້</th>
                    <th className="px-3 py-2 font-semibold text-right">ລວມເກັບໄດ້</th>
                    <th className="px-3 py-2 font-semibold">ສະຖານະ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rollingRangeAnalysis.byDay.map((d) => {
                    const isBest = rollingRangeAnalysis.bestDay?.date === d.date && d.totalLak > 0;
                    const isLow =
                      rollingRangeAnalysis.lowestSalesDay?.date === d.date &&
                      !isBest &&
                      d.totalLak > 0;
                    const isZero = d.totalLak === 0 && d.debtIssuedLak === 0;
                    return (
                      <tr
                        key={d.date}
                        className={isBest ? 'bg-emerald-50/50' : isZero ? 'bg-slate-50/50 text-slate-400' : ''}
                      >
                        <td className="px-4 py-1.5 font-mono-nums font-medium">{d.date}</td>
                        <td className="px-3 py-1.5 text-right font-mono-nums">{d.receiptCount}</td>
                        <td className="px-3 py-1.5 text-right font-mono-nums">{formatLak(d.cashLak)}</td>
                        <td className="px-3 py-1.5 text-right font-mono-nums text-emerald-700">{formatLak(d.transferLak)}</td>
                        <td className="px-3 py-1.5 text-right font-mono-nums text-amber-700">{formatLak(d.debtIssuedLak)}</td>
                        <td className="px-3 py-1.5 text-right font-mono-nums font-semibold">{formatLak(d.totalLak)}</td>
                        <td className="px-3 py-1.5">
                          {isBest ? (
                            <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800">
                              ຂາຍດີສຸດ
                            </span>
                          ) : isLow ? (
                            <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                              ໜ້ອຍສຸດ
                            </span>
                          ) : isZero ? (
                            <span className="text-[11px] text-slate-400">ບໍ່ໄດ້ຂາຍ</span>
                          ) : (
                            <span className="text-[11px] text-slate-500">ປົກກະຕິ</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            rollingRangeAnalysis.zeroSalesDays.length > 0 && (
              <div className="px-4 py-2.5 text-xs text-slate-500">
                ຊ່ວງຍາວ {rollingRangeAnalysis.byDay.length} ວັນ — ສະຫຼຸບລາຍເດືອນດ້ານລຸ່ມ (ບໍ່ໄດ້ຂາຍ {rollingRangeAnalysis.zeroSalesDays.length} ວັນ).
              </div>
            )
          )}
        </div>
      )}

      {ledgerTab === 'sales' && monthlyRangeBreakdown && (
        <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                ສະຫຼຸບແຍກເດືອນ: {activeMonthRange?.label} — ປີ {monthlyRangeBreakdown.year}
              </h2>
              <p className="text-xs text-slate-500">
                {monthlyRangeBreakdown.bestMonth
                  ? `ເດືອນຂາຍດີສຸດ: ${monthlyRangeBreakdown.bestMonth.label} (${formatLak(monthlyRangeBreakdown.bestMonth.paidCollectedLak)})`
                  : 'ຍັງບໍ່ມີຍອດຂາຍໃນຊ່ວງນີ້'}
                {monthlyRangeBreakdown.lowestMonth &&
                monthlyRangeBreakdown.lowestMonth.month !== monthlyRangeBreakdown.bestMonth?.month
                  ? ` · ໜ້ອຍສຸດ: ${monthlyRangeBreakdown.lowestMonth.label} (${formatLak(monthlyRangeBreakdown.lowestMonth.paidCollectedLak)})`
                  : ''}
              </p>
            </div>
            <div className="font-mono-nums text-xs font-bold text-slate-900">
              ລວມທັງຊ່ວງ: {formatLak(monthlyRangeBreakdown.totals.paidCollectedLak)}
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[600px] text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50/60 text-slate-500">
                <tr>
                  <th className="px-4 py-2 font-semibold">ເດືອນ</th>
                  <th className="px-3 py-2 font-semibold text-right">ບິນ</th>
                  <th className="px-3 py-2 font-semibold text-right">ເງິນສົດ</th>
                  <th className="px-3 py-2 font-semibold text-right">ໂອນ</th>
                  <th className="px-3 py-2 font-semibold text-right">ຕິດໜີ້</th>
                  <th className="px-3 py-2 font-semibold text-right">ສ່ວນຫຼຸດ</th>
                  <th className="px-3 py-2 font-semibold text-right">ລວມເກັບໄດ້</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {monthlyRangeBreakdown.months.map((m) => {
                  const maxVal = Math.max(
                    1,
                    ...monthlyRangeBreakdown.months.map((x) => x.paidCollectedLak)
                  );
                  const pct = Math.round((m.paidCollectedLak / maxVal) * 100);
                  const isBest =
                    monthlyRangeBreakdown.bestMonth?.month === m.month && m.paidCollectedLak > 0;
                  return (
                    <tr key={m.monthKey} className={isBest ? 'bg-emerald-50/50' : ''}>
                      <td className="px-4 py-2">
                        <div className="flex items-center gap-2 font-medium text-slate-900">
                          <span>{m.label}</span>
                          {isBest && (
                            <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800">
                              ສູງສຸດ
                            </span>
                          )}
                        </div>
                        <div className="mt-1 h-1.5 w-32 overflow-hidden rounded-full bg-slate-100">
                          <div
                            className={`h-full rounded-full ${isBest ? 'bg-emerald-600' : 'bg-slate-400'}`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </td>
                      <td className="px-3 py-2 text-right font-mono-nums">{m.receiptCount}</td>
                      <td className="px-3 py-2 text-right font-mono-nums">{formatLak(m.cashLak)}</td>
                      <td className="px-3 py-2 text-right font-mono-nums text-emerald-700">{formatLak(m.transferLak)}</td>
                      <td className="px-3 py-2 text-right font-mono-nums text-amber-700">{formatLak(m.debtIssuedLak)}</td>
                      <td className="px-3 py-2 text-right font-mono-nums text-rose-600">{formatLak(m.discountLak)}</td>
                      <td className="px-3 py-2 text-right font-mono-nums font-bold text-slate-900">
                        {formatLak(m.paidCollectedLak)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {ledgerTab === 'sales' && comparisonResult && (
        <div className="rounded-xl border border-indigo-200 bg-indigo-50/30 overflow-hidden">
          <div className="border-b border-indigo-100 bg-indigo-50/70 px-4 py-2.5">
            <h2 className="text-sm font-semibold text-indigo-950">
              ຜົນປຽບທຽບ ({compareMode === 'months' ? 'ລາຍເດືອນ' : compareMode === 'years' ? 'ລາຍປີ' : 'ຊ່ວງວັນທີ'})
            </h2>
          </div>
          <div className="overflow-x-auto bg-white">
            <table className="w-full min-w-[600px] text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50/60 text-slate-500">
                <tr>
                  <th className="px-4 py-2 font-semibold">ຊ່ວງເວລາ</th>
                  <th className="px-3 py-2 font-semibold text-right">ບິນ</th>
                  <th className="px-3 py-2 font-semibold text-right">ເງິນສົດ</th>
                  <th className="px-3 py-2 font-semibold text-right">ໂອນ</th>
                  <th className="px-3 py-2 font-semibold text-right">ຕິດໜີ້</th>
                  <th className="px-3 py-2 font-semibold text-right">ລວມເກັບໄດ້</th>
                  <th className="px-3 py-2 font-semibold text-right">ປຽບທຽບກັບກ່ອນໜ້າ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {comparisonResult.entries.map((entry, idx) => {
                  const isHigh =
                    comparisonResult.highest?.label === entry.label && entry.paidCollectedLak > 0;
                  return (
                    <tr key={`${entry.label}-${idx}`} className={isHigh ? 'bg-emerald-50/50' : ''}>
                      <td className="px-4 py-2.5 font-medium text-slate-900">
                        <div className="flex items-center gap-2">
                          <span>{entry.label}</span>
                          {isHigh && (
                            <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800">
                              ສູງສຸດ
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono-nums">{entry.receiptCount}</td>
                      <td className="px-3 py-2.5 text-right font-mono-nums">{formatLak(entry.cashLak)}</td>
                      <td className="px-3 py-2.5 text-right font-mono-nums text-emerald-700">{formatLak(entry.transferLak)}</td>
                      <td className="px-3 py-2.5 text-right font-mono-nums text-amber-700">{formatLak(entry.debtIssuedLak)}</td>
                      <td className="px-3 py-2.5 text-right font-mono-nums font-bold text-slate-900">
                        {formatLak(entry.paidCollectedLak)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono-nums">
                        {entry.diffFromPrevLak === null ? (
                          <span className="text-slate-400">ຖານທຽບ</span>
                        ) : (
                          <span
                            className={`font-semibold ${
                              entry.diffFromPrevLak > 0
                                ? 'text-emerald-700'
                                : entry.diffFromPrevLak < 0
                                  ? 'text-rose-700'
                                  : 'text-slate-500'
                            }`}
                          >
                            {entry.diffFromPrevLak > 0 ? '+' : ''}
                            {formatLak(entry.diffFromPrevLak)}
                            {entry.diffFromPrevPct !== null
                              ? ` (${entry.diffFromPrevPct > 0 ? '+' : ''}${entry.diffFromPrevPct}%)`
                              : ''}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* CREDIT / DEBT LEDGER TAB */}
      {ledgerTab === 'debts' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="rounded-xl border border-red-950/60 bg-gradient-to-br from-amber-800 via-orange-600 to-red-700 p-4 text-white shadow-md">
              <div className="text-xs font-semibold text-amber-100">ຍອດຕິດໜີ້ຄ້າງຈ່າຍ (ທັງໝົດ)</div>
              <div className="mt-1 font-mono-nums text-2xl font-bold text-white">
                {formatLak(totalUnpaidAmount)}
              </div>
              <div className="mt-1 text-xs text-amber-50/90 font-mono-nums">
                {unpaidDebts.length} ບິນຄ້າງ
                {periodMode !== 'all'
                  ? ` · ໃນ ${periodLabel}: ${periodUnpaidDebts.length} ບິນ (${formatLak(periodUnpaidAmount)})`
                  : ''}
              </div>
            </div>
            <div className="rounded-xl border border-emerald-950/60 bg-gradient-to-br from-emerald-900 via-emerald-700 to-green-700 p-4 text-white shadow-md">
              <div className="text-xs font-semibold text-emerald-100">
                ຈ່າຍໜີ້ຄືນແລ້ວ ({periodLabel})
              </div>
              <div className="mt-1 font-mono-nums text-2xl font-bold text-white">
                {formatLak(periodPaidDebtAmount)}
              </div>
              <div className="mt-1 text-xs text-emerald-50/90 font-mono-nums">
                {periodPaidDebts.length} ບິນ · ລວມທັງໝົດ {formatLak(totalPaidDebtAmount)}
              </div>
            </div>
            <div className="rounded-xl border border-slate-950/60 bg-gradient-to-br from-slate-900 via-stone-800 to-amber-900 p-4 text-white shadow-md flex flex-col justify-center">
              <label className="block text-xs font-semibold text-amber-100 mb-1.5">
                ຄົ້ນຫາລູກຄ້າຕິດໜີ້
              </label>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                <input
                  type="text"
                  value={debtQuery}
                  onChange={(e) => setDebtQuery(e.target.value)}
                  placeholder="ຊື່ລູກຄ້າ, ເບີໂທ, ເລກບິນ..."
                  className="w-full rounded-lg border border-white/40 bg-white/95 py-1.5 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-amber-300 focus:outline-none"
                />
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white">
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5">
              <h2 className="text-sm font-semibold text-slate-900">
                ລາຍການຄ້າງຊຳລະ (ກົດຮັບເງິນເມື່ອລູກຄ້າມາຈ່າຍຄືນ)
              </h2>
              <span className="font-mono-nums text-xs text-slate-500">
                {filteredUnpaidDebts.length} ລາຍການ
              </span>
            </div>

            {filteredUnpaidDebts.length === 0 ? (
              <div className="py-12 text-center">
                <UserCheck className="mx-auto h-10 w-10 text-slate-300" />
                <p className="mt-2 text-sm text-slate-500">
                  ບໍ່ມີບິນຕິດໜີ້ຄ້າງຊຳລະໃນລະບົບ
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-100 text-xs font-medium text-slate-500">
                      <th className="px-4 py-3 whitespace-nowrap">ລູກຄ້າ / ໂຕະ</th>
                      <th className="px-4 py-3 whitespace-nowrap">ຊື່ລາຍການ</th>
                      <th className="px-4 py-3 whitespace-nowrap">ມື້ຕິດໜີ້</th>
                      <th className="px-4 py-3 text-right whitespace-nowrap">ຍອດຕ້ອງຈ່າຍ</th>
                      <th className="px-4 py-3 text-right whitespace-nowrap">ຈັດການ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredUnpaidDebts.map((debt) => (
                      <tr key={debt.id} className="hover:bg-slate-50/70 align-middle">
                        <td className="px-4 py-3.5">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                            <span className="font-bold text-slate-900">{debt.customerName}</span>
                            {debt.customerPhone && (
                              <span className="font-mono-nums text-xs text-slate-500">
                                ({debt.customerPhone})
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
                            <span className="font-mono-nums font-medium text-amber-800">
                              {debt.debtNumber}
                            </span>
                            <span>{debt.tableLabel}</span>
                            {debt.note && <span>ໝາຍເຫດ: {debt.note}</span>}
                          </div>
                        </td>
                        <td className="px-4 py-3.5 text-xs text-slate-700 max-w-xs">
                          {debt.items
                            .map(
                              (it) =>
                                `${getLocalizedOrderItemName(it, menu, menuDisplayLanguage)} x${it.quantity}`
                            )
                            .join(', ')}
                        </td>
                        <td className="px-4 py-3.5 text-xs text-slate-600 whitespace-nowrap">
                          <div className="font-mono-nums">
                            {new Date(debt.createdAt).toLocaleString('lo-LA')}
                          </div>
                          {debt.dueDate && (
                            <span
                              className={`mt-1 inline-block rounded-md px-1.5 py-0.5 font-mono-nums text-[11px] font-semibold ${
                                debt.dueDate < new Date().toISOString().slice(0, 10)
                                  ? 'bg-rose-50 text-rose-700'
                                  : 'bg-amber-50 text-amber-800'
                              }`}
                            >
                              ກຳນົດຈ່າຍ: {debt.dueDate}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3.5 text-right font-mono-nums text-base font-bold text-amber-800 whitespace-nowrap">
                          {formatLak(debt.totalAmount)}
                        </td>
                        <td className="px-4 py-3.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              disabled={payingDebtId === debt.id}
                              onClick={() => handleSettle(debt.id, 'CASH')}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
                            >
                              <Banknote className="h-3.5 w-3.5 text-emerald-600" />
                              ຈ່າຍເງິນສົດ
                            </button>
                            <button
                              type="button"
                              disabled={payingDebtId === debt.id}
                              onClick={() => handleSettle(debt.id, 'TRANSFER', 'BCEL')}
                              className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                            >
                              <CreditCard className="h-3.5 w-3.5" />
                              ໂອນ BCEL
                            </button>
                            <button
                              type="button"
                              disabled={payingDebtId === debt.id}
                              onClick={() => handleSettle(debt.id, 'TRANSFER', 'LDB')}
                              className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                            >
                              ໂອນ LDB
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {periodPaidDebts.length > 0 && (
            <div className="rounded-xl border border-slate-200 bg-white">
              <div className="border-b border-slate-100 px-5 py-3">
                <h3 className="text-sm font-semibold text-slate-900">
                  ປະຫວັດການຊຳລະໜີ້ແລ້ວ ({periodLabel})
                </h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-100 text-xs font-medium text-slate-500">
                      <th className="px-4 py-3 whitespace-nowrap">ລູກຄ້າ / ເລກບິນ</th>
                      <th className="px-4 py-3 whitespace-nowrap">ມື້ຕິດໜີ້</th>
                      <th className="px-4 py-3 whitespace-nowrap">ມື້ມາຈ່າຍ</th>
                      <th className="px-4 py-3 whitespace-nowrap">ຊ່ອງທາງຊຳລະ</th>
                      <th className="px-4 py-3 text-right whitespace-nowrap">ຈຳນວນເງິນ</th>
                      <th className="px-4 py-3 text-right whitespace-nowrap">ເບິ່ງບິນ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {periodPaidDebts.slice(0, 50).map((debt) => {
                      const linkedReceipt = receipts.find(
                        (r) =>
                          (r.linkedDebtId && r.linkedDebtId === debt.id) ||
                          (debt.receiptNumber && r.receiptNumber === debt.receiptNumber)
                      );
                      const fallbackReceipt: SalesReceipt = {
                        id: `debt-receipt-${debt.id}`,
                        receiptNumber: debt.receiptNumber || debt.debtNumber,
                        tableId: debt.tableId,
                        tableLabel: debt.tableLabel,
                        customerName: debt.customerName,
                        note:
                          debt.note ||
                          `ຕິດໜີ້ວັນທີ ${new Date(debt.createdAt).toLocaleString('lo-LA')}`,
                        items: debt.items,
                        totalAmount: debt.totalAmount,
                        paymentMethod: debt.paymentMethod || 'CASH',
                        bank: debt.bank,
                        referenceId: debt.referenceId,
                        paidAt: debt.paidAt || debt.createdAt,
                        receiptKind: 'DEBT_PAYMENT',
                        linkedDebtId: debt.id,
                      };
                      const receiptToOpen = linkedReceipt || fallbackReceipt;
                      const paymentLabel =
                        debt.paymentMethod === 'CASH'
                          ? 'ເງິນສົດ'
                          : `ໂອນ ${debt.bank || 'QR'}`;
                      return (
                        <tr key={debt.id} className="hover:bg-slate-50/70 align-middle">
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-2 font-medium text-slate-900">
                              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                              <span>{debt.customerName}</span>
                            </div>
                            <div className="mt-0.5 pl-6 font-mono-nums text-xs text-slate-500">
                              {debt.debtNumber}
                              {debt.receiptNumber ? ` → ${debt.receiptNumber}` : ''}
                            </div>
                          </td>
                          <td className="px-4 py-3 font-mono-nums text-xs text-slate-600 whitespace-nowrap">
                            {new Date(debt.createdAt).toLocaleString('lo-LA')}
                          </td>
                          <td className="px-4 py-3 font-mono-nums text-xs font-medium text-emerald-700 whitespace-nowrap">
                            {debt.paidAt ? new Date(debt.paidAt).toLocaleString('lo-LA') : '-'}
                          </td>
                          <td className="px-4 py-3 text-xs text-slate-700 whitespace-nowrap">
                            {paymentLabel}
                          </td>
                          <td className="px-4 py-3 text-right font-mono-nums font-bold text-emerald-700 whitespace-nowrap">
                            {formatLak(debt.totalAmount)}
                          </td>
                          <td className="px-4 py-3 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => setSlipModal(receiptToOpen)}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                            >
                              ເບິ່ງບິນ
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {ledgerTab === 'sales' && (
        <>

      {/* Dynamic Report Summary Strip — changes according to active payment tab */}
      {filterMethod === 'ALL' && (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
          <div className="rounded-xl border border-slate-950/60 bg-gradient-to-br from-slate-900 via-slate-800 to-slate-700 p-4 text-white shadow-md">
            <div className="text-xs font-semibold text-slate-200">
              ຍອດຮັບເງິນແລ້ວ ({periodLabel})
            </div>
            <div className="mt-1 font-mono-nums text-2xl font-bold text-white">
              {formatLak(summary.total)}
            </div>
            <div className="mt-1 text-xs text-slate-200/90 font-mono-nums">
              {summary.count} ບິນ · {summary.totalItemsQty} ລາຍການ
            </div>
          </div>
          <button
            type="button"
            onClick={() => setFilterMethod('CASH')}
            className="rounded-xl border border-emerald-950/60 bg-gradient-to-br from-emerald-800 via-emerald-700 to-teal-700 p-4 text-left text-white shadow-md transition-all hover:brightness-110"
          >
            <div className="text-xs font-semibold text-emerald-100">ຮັບເງິນສົດ</div>
            <div className="mt-1 font-mono-nums text-2xl font-bold text-white">
              {formatLak(summary.cash)}
            </div>
            <div className="mt-1 text-xs text-emerald-50/90 font-mono-nums">
              {summary.cashCount} ບິນສົດ
              {summary.splitCount > 0 ? ` + ຈາກແຍກຈ່າຍ` : ''}
            </div>
          </button>
          <button
            type="button"
            onClick={() => setFilterMethod('TRANSFER')}
            className="rounded-xl border border-blue-950/60 bg-gradient-to-br from-blue-900 via-blue-700 to-indigo-700 p-4 text-left text-white shadow-md transition-all hover:brightness-110"
          >
            <div className="text-xs font-semibold text-blue-100">ຮັບໂອນທະນາຄານ</div>
            <div className="mt-1 font-mono-nums text-2xl font-bold text-white">
              {formatLak(summary.transfer)}
            </div>
            <div className="mt-1 flex flex-wrap gap-1.5 text-[11px] font-mono-nums text-blue-50/90">
              <span>BCEL: {formatLak(summary.byBank.BCEL)}</span>
              <span>·</span>
              <span>LDB: {formatLak(summary.byBank.LDB)}</span>
              {summary.byBank.JDB > 0 && (
                <>
                  <span>·</span>
                  <span>JDB: {formatLak(summary.byBank.JDB)}</span>
                </>
              )}
            </div>
          </button>
          <div className="rounded-xl border border-rose-950/60 bg-gradient-to-br from-rose-900 via-rose-700 to-pink-700 p-4 text-white shadow-md">
            <div className="text-xs font-semibold text-rose-100">ສ່ວນຫຼຸດລວມ (ເສຍໃຫ້ລູກຄ້າ)</div>
            <div className="mt-1 font-mono-nums text-2xl font-bold text-white">
              {formatLak(summary.totalDiscount)}
            </div>
            <div className="mt-1 text-xs text-rose-50/90 font-mono-nums">
              {summary.discountedBillsCount} ບິນທີ່ມີສ່ວນຫຼຸດ
            </div>
          </div>
          <button
            type="button"
            onClick={() => onChangeLedgerTab('debts')}
            className="rounded-xl border border-red-950/60 bg-gradient-to-br from-amber-700 via-orange-600 to-red-700 p-4 text-left text-white shadow-md transition-all hover:brightness-110"
          >
            <div className="text-xs font-semibold text-amber-100">ຕິດໜີ້ຄ້າງຊຳລະ</div>
            <div className="mt-1 font-mono-nums text-2xl font-bold text-white">
              {formatLak(totalUnpaidAmount)}
            </div>
            <div className="mt-1 text-xs font-medium text-amber-50/95 font-mono-nums">
              {unpaidDebts.length} ບິນຄ້າງ · ກົດເພື່ອຮັບຈ່າຍໜີ້ →
            </div>
          </button>
        </div>
      )}

      {filterMethod === 'CASH' && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="rounded-xl border border-emerald-950/60 bg-gradient-to-br from-emerald-900 via-emerald-700 to-teal-600 p-4 text-white shadow-md">
            <div className="text-xs font-semibold text-emerald-100">
              ຍອດຮັບເງິນສົດ ({periodLabel})
            </div>
            <div className="mt-1 font-mono-nums text-2xl font-bold text-white">
              {formatLak(methodBreakdown.cashTotal)}
            </div>
            <div className="mt-1 text-xs text-emerald-50/90 font-mono-nums">
              {methodBreakdown.cashOnlyCount} ບິນສົດ
              {methodBreakdown.splitWithCashCount > 0
                ? ` · ${methodBreakdown.splitWithCashCount} ບິນແຍກຈ່າຍ`
                : ''}
            </div>
          </div>
          <div className="rounded-xl border border-teal-950/60 bg-gradient-to-br from-teal-900 via-teal-700 to-cyan-700 p-4 text-white shadow-md">
            <div className="text-xs font-semibold text-teal-100">ແຍກທີ່ມາເງິນສົດ</div>
            <div className="mt-2 space-y-1 text-xs font-mono-nums text-teal-50">
              <div className="flex items-center justify-between">
                <span>ຈ່າຍເງິນສົດເຕັມບິນ</span>
                <span className="font-bold text-white">
                  {formatLak(methodBreakdown.cashOnlyAmount)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span>ສ່ວນເງິນສົດຈາກແຍກຈ່າຍ</span>
                <span className="font-bold text-amber-200">
                  {formatLak(methodBreakdown.cashFromSplitAmount)}
                </span>
              </div>
              {methodBreakdown.cashFromDebtAmount > 0 && (
                <div className="flex items-center justify-between">
                  <span>ລວມຮັບຊຳລະໜີ້ເປັນສົດ</span>
                  <span className="font-bold text-yellow-200">
                    {formatLak(methodBreakdown.cashFromDebtAmount)}
                  </span>
                </div>
              )}
            </div>
          </div>
          <div className="rounded-xl border border-slate-950/60 bg-gradient-to-br from-slate-800 via-emerald-900 to-teal-900 p-4 text-white shadow-md flex flex-col justify-center">
            <label className="block text-xs font-semibold text-emerald-100 mb-1.5">
              ຄົ້ນຫາບິນເງິນສົດ
            </label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="ເລກບິນ, ໂຕະ, ຊື່ລູກຄ້າ, ເມນູ..."
                className="w-full rounded-lg border border-white/40 bg-white/95 py-1.5 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-300 focus:outline-none"
              />
            </div>
          </div>
        </div>
      )}

      {filterMethod === 'TRANSFER' && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="rounded-xl border border-blue-950/60 bg-gradient-to-br from-blue-950 via-blue-800 to-indigo-700 p-4 text-white shadow-md">
            <div className="text-xs font-semibold text-blue-100">
              ຍອດຮັບໂອນທະນາຄານ ({periodLabel})
            </div>
            <div className="mt-1 font-mono-nums text-2xl font-bold text-white">
              {formatLak(methodBreakdown.transferTotal)}
            </div>
            <div className="mt-1 text-xs text-blue-50/90 font-mono-nums">
              {methodBreakdown.transferOnlyCount} ບິນໂອນ
              {methodBreakdown.splitWithTransferCount > 0
                ? ` · ${methodBreakdown.splitWithTransferCount} ບິນແຍກຈ່າຍ`
                : ''}
            </div>
          </div>
          <div className="rounded-xl border border-sky-950/60 bg-gradient-to-br from-sky-900 via-blue-700 to-cyan-700 p-4 text-white shadow-md">
            <div className="text-xs font-semibold text-sky-100">ແຍກຍອດໂອນຕາມທະນາຄານ</div>
            <div className="mt-2 space-y-1 text-xs font-mono-nums text-sky-50">
              <div className="flex items-center justify-between">
                <span>BCEL</span>
                <span className="font-bold text-white">
                  {formatLak(methodBreakdown.byBank.BCEL)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span>LDB</span>
                <span className="font-bold text-white">
                  {formatLak(methodBreakdown.byBank.LDB)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span>JDB</span>
                <span className="font-bold text-white">
                  {formatLak(methodBreakdown.byBank.JDB)}
                </span>
              </div>
              {methodBreakdown.byBank.OTHER > 0 && (
                <div className="flex items-center justify-between">
                  <span>ອື່ນໆ</span>
                  <span className="font-bold text-sky-100">
                    {formatLak(methodBreakdown.byBank.OTHER)}
                  </span>
                </div>
              )}
            </div>
          </div>
          <div className="rounded-xl border border-slate-950/60 bg-gradient-to-br from-slate-900 via-indigo-900 to-blue-900 p-4 text-white shadow-md flex flex-col justify-center">
            <label className="block text-xs font-semibold text-blue-100 mb-1.5">
              ຄົ້ນຫາບິນໂອນທະນາຄານ
            </label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="ເລກບິນ, ທະນາຄານ, ເລກອ້າງອີງ..."
                className="w-full rounded-lg border border-white/40 bg-white/95 py-1.5 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-300 focus:outline-none"
              />
            </div>
          </div>
        </div>
      )}

      {filterMethod === 'SPLIT' && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="rounded-xl border border-violet-950/60 bg-gradient-to-br from-violet-950 via-purple-800 to-fuchsia-700 p-4 text-white shadow-md">
            <div className="text-xs font-semibold text-purple-100">
              ຍອດລວມບິນແຍກຈ່າຍ ({periodLabel})
            </div>
            <div className="mt-1 font-mono-nums text-2xl font-bold text-white">
              {formatLak(methodBreakdown.splitBillTotal)}
            </div>
            <div className="mt-1 text-xs text-purple-50/90 font-mono-nums">
              {summary.splitCount} ບິນແຍກຈ່າຍ
            </div>
          </div>
          <div className="rounded-xl border border-indigo-950/60 bg-gradient-to-br from-indigo-900 via-violet-700 to-purple-700 p-4 text-white shadow-md">
            <div className="text-xs font-semibold text-indigo-100">ແຍກຍອດຕາມຊ່ອງທາງ</div>
            <div className="mt-2 space-y-1 text-xs font-mono-nums text-indigo-50">
              <div className="flex items-center justify-between">
                <span>ເງິນສົດ</span>
                <span className="font-bold text-emerald-200">
                  {formatLak(methodBreakdown.splitCashTotal)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span>ໂອນທະນາຄານ</span>
                <span className="font-bold text-sky-200">
                  {formatLak(methodBreakdown.splitTransferTotal)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span>ຕິດໜີ້</span>
                <span className="font-bold text-amber-200">
                  {formatLak(methodBreakdown.splitDebtTotal)}
                </span>
              </div>
            </div>
          </div>
          <div className="rounded-xl border border-slate-950/60 bg-gradient-to-br from-slate-900 via-purple-900 to-fuchsia-900 p-4 text-white shadow-md flex flex-col justify-center">
            <label className="block text-xs font-semibold text-purple-100 mb-1.5">
              ຄົ້ນຫາບິນແຍກຈ່າຍ
            </label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="ເລກບິນ, ໂຕະ, ຊື່ລູກຄ້າ..."
                className="w-full rounded-lg border border-white/40 bg-white/95 py-1.5 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-purple-300 focus:outline-none"
              />
            </div>
          </div>
        </div>
      )}

      {/* Itemized Dish Summary Breakdown — ALWAYS shown for today, past days, monthly, yearly & all-time */}
      <div className="rounded-xl border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
          <h2 className="text-sm font-semibold text-slate-900">
            ສະຫຼຸບຍອດຂາຍແຍກຕາມຊະນິດ
            {filterMethod !== 'ALL' ? ` · ${methodTitleLabel}` : ''} ({periodLabel}) — ຈັກຖ້ວຍ / ຈັກປ໋ອງ / ລວມເປັນເງິນ
          </h2>
          <span className="font-mono-nums text-xs text-slate-500">
            {dishSummary.length} ຊະນິດ
          </span>
        </div>

        {dishSummary.length === 0 ? (
          <div className="py-8 text-center text-sm text-slate-400">
            ຍັງບໍ່ມີລາຍການຂາຍ{filterMethod !== 'ALL' ? ` (${methodTitleLabel})` : ''}ໃນຊ່ວງເວລາທີ່ເລືອກ ({periodLabel})
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-xs font-medium text-slate-500">
                  <th className="px-4 py-2.5">ຊື່ລາຍການ</th>
                  <th className="px-4 py-2.5 text-right whitespace-nowrap">ຈຳນວນທີ່ຂາຍ</th>
                  <th className="px-4 py-2.5 whitespace-nowrap">ຊື່ໂຕະ/ຈຳນວນ</th>
                  <th className="px-4 py-2.5 text-right whitespace-nowrap">ລາຄາຕໍ່ໜ່ວຍ</th>
                  <th className="px-4 py-2.5 text-right whitespace-nowrap">ລວມເປັນເງິນ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {dishSummary.map((row, idx) => (
                  <tr key={idx} className="hover:bg-slate-50/70">
                    <td className="px-4 py-2.5 font-medium text-slate-900">{row.name}</td>
                    <td className="px-4 py-2.5 text-right font-mono-nums font-semibold text-emerald-700 whitespace-nowrap">
                      {row.quantity}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-slate-700">
                      <div className="flex flex-wrap gap-x-3 gap-y-0.5 font-mono-nums">
                        {row.tableBreakdown.map((entry) => (
                          <span key={entry} className="whitespace-nowrap">
                            {entry}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono-nums text-slate-600 whitespace-nowrap">
                      {formatLak(row.unitPrice)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono-nums font-bold text-slate-900 whitespace-nowrap">
                      {formatLak(row.totalAmount)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t border-slate-200 bg-slate-50/70 font-bold text-slate-900">
                  <td className="px-4 py-2.5">ລວມທັງໝົດ</td>
                  <td className="px-4 py-2.5 text-right font-mono-nums">
                    {dishTotals.quantity}
                  </td>
                  <td className="px-4 py-2.5" />
                  <td className="px-4 py-2.5" />
                  <td className="px-4 py-2.5 text-right font-mono-nums text-emerald-700">
                    {formatLak(dishTotals.amount)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>

      {/* Individual Receipts List */}
      <div className="rounded-xl border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-4">
          <div className="text-sm font-semibold text-slate-900">
            ລາຍການບິນ{filterMethod !== 'ALL' ? ` · ${methodTitleLabel}` : ''} ({filtered.length})
          </div>

          {filterMethod === 'ALL' && (
            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="ຄົ້ນຫາເລກບິນ, ໂຕະ, ເມນູ..."
                className="w-full rounded-lg border border-slate-200 py-1.5 pl-9 pr-3 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
              />
            </div>
          )}
        </div>

        {filtered.length === 0 ? (
          <div className="py-12 text-center">
            <Receipt className="mx-auto h-10 w-10 text-slate-300" />
            <p className="mt-2 text-sm text-slate-500">
              ຍັງບໍ່ມີປະຫວັດບິນ{filterMethod !== 'ALL' ? ` (${methodTitleLabel})` : ''}ໃນຊ່ວງເວລານີ້ ({periodLabel})
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-xs font-medium text-slate-500">
                  <th className="px-4 py-3">ເລກບິນ</th>
                  <th className="px-4 py-3">ເວລາ</th>
                  <th className="px-4 py-3">ໂຕະ / ຊື່ລູກຄ້າ</th>
                  <th className="px-4 py-3">ລາຍການ</th>
                  <th className="px-4 py-3">ຊຳລະຜ່ານ</th>
                  <th className="px-4 py-3 text-right">ຍອດລວມ</th>
                  <th className="px-4 py-3 text-right">ສະລິບ / ບິນ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((r) => {
                  const cashPart = getReceiptCashPortion(r);
                  const transferPart = getReceiptTransferPortion(r);
                  const showCashOnly = filterMethod === 'CASH';
                  const showTransferOnly = filterMethod === 'TRANSFER';
                  const displayedAmount = showCashOnly
                    ? cashPart
                    : showTransferOnly
                      ? transferPart
                      : r.totalAmount;

                  return (
                    <tr key={r.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3 font-mono-nums font-medium text-slate-900 whitespace-nowrap">
                        {r.receiptNumber}
                      </td>
                      <td className="px-4 py-3 font-mono-nums text-xs text-slate-500 whitespace-nowrap">
                        {new Date(r.paidAt).toLocaleString('lo-LA')}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="font-medium text-slate-800">{r.tableLabel}</div>
                        {r.customerName && !r.tableLabel.includes(r.customerName) && (
                          <div className="text-xs font-medium text-emerald-700">
                            ຊື່: {r.customerName}
                          </div>
                        )}
                        {r.note && (
                          <div className="text-[11px] text-slate-500">ໝາຍເຫດ: {r.note}</div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-slate-600 max-w-xs truncate">
                        {r.items
                          .map(
                            (it) =>
                              `${getLocalizedOrderItemName(it, menu, menuDisplayLanguage)} x${it.quantity}`
                          )
                          .join(', ')}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {showCashOnly ? (
                          <div className="space-y-0.5 text-xs">
                            <div className="font-semibold text-slate-800">
                              ເງິນສົດ {r.paymentMethod === 'SPLIT' ? '(ຈາກແຍກຈ່າຍ)' : ''}
                            </div>
                            {r.paymentMethod === 'SPLIT' && (
                              <div className="font-mono-nums text-[11px] text-slate-500">
                                ບິນລວມ {formatLak(r.totalAmount)}
                              </div>
                            )}
                          </div>
                        ) : showTransferOnly ? (
                          <div className="space-y-0.5 text-xs">
                            <div className="font-semibold text-emerald-700">
                              ໂອນ {r.bank || 'QR'}{' '}
                              {r.paymentMethod === 'SPLIT' ? '(ຈາກແຍກຈ່າຍ)' : ''}
                            </div>
                            {r.paymentMethod === 'SPLIT' ? (
                              <div className="font-mono-nums text-[11px] text-slate-500">
                                ບິນລວມ {formatLak(r.totalAmount)}
                              </div>
                            ) : r.referenceId ? (
                              <div className="font-mono-nums text-[11px] text-slate-500">
                                {r.referenceId}
                              </div>
                            ) : null}
                          </div>
                        ) : r.paymentMethod === 'CASH' ? (
                          <span className="text-slate-700">ເງິນສົດ</span>
                        ) : r.paymentMethod === 'TRANSFER' ? (
                          <span className="font-medium text-emerald-700">
                            ໂອນ {r.bank || 'QR'}
                            {r.referenceId ? ` · ${r.referenceId}` : ''}
                          </span>
                        ) : (
                          <div className="space-y-0.5 text-xs">
                            <div className="font-semibold text-indigo-700">ແຍກຈ່າຍ (Split)</div>
                            <div className="font-mono-nums text-[11px] text-slate-600">
                              {(r.cashAmount || 0) > 0 ? `ສົດ ${formatLak(r.cashAmount || 0)} ` : ''}
                              {(r.transferAmount || 0) > 0
                                ? `· ໂອນ ${r.bank || 'QR'} ${formatLak(r.transferAmount || 0)} `
                                : ''}
                              {(r.debtAmount || 0) > 0
                                ? `· ຕິດໜີ້ ${formatLak(r.debtAmount || 0)}`
                                : ''}
                            </div>
                          </div>
                        )}
                        {r.receiptKind === 'SPONSOR_PAYMENT' && (
                          <div className="text-[11px] font-medium text-sky-700">ຈ່າຍຊ່ວຍບາງສ່ວນ</div>
                        )}
                        {r.receiptKind === 'DEBT_PAYMENT' && (() => {
                          const linkedDebt = debts.find(
                            (d) =>
                              (r.linkedDebtId && d.id === r.linkedDebtId) ||
                              (d.receiptNumber && d.receiptNumber === r.receiptNumber)
                          );
                          return (
                            <div className="space-y-0.5 text-[11px] font-medium text-amber-700">
                              <div>ຮັບຊຳລະໜີ້</div>
                              {linkedDebt && (
                                <div className="text-slate-500 font-normal">
                                  ຕິດໜີ້: {new Date(linkedDebt.createdAt).toLocaleDateString('lo-LA')} → ຈ່າຍ: {new Date(r.paidAt).toLocaleDateString('lo-LA')}
                                </div>
                              )}
                            </div>
                          );
                        })()}
                        {r.receiptKind === 'MANUAL' && (
                          <div className="text-[11px] font-medium text-slate-500">ລົງບັນຊີໂດຍກົງ</div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right font-mono-nums font-bold text-slate-900 whitespace-nowrap">
                        <div className={showTransferOnly ? 'text-emerald-700' : ''}>
                          {formatLak(displayedAmount)}
                        </div>
                        {(r.discountAmount || 0) > 0 && (
                          <div className="text-[11px] font-normal text-rose-700">
                            ຫຼຸດ -{formatLak(r.discountAmount || 0)}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setSlipModal(r)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          {r.slipImageDataUrl && <ImageIcon className="h-3.5 w-3.5 text-emerald-600" />}
                          ເບິ່ງບິນ
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
        </>
      )}

      {/* Receipt + Slip Modal (Draggable) */}
      {slipModal && (
        <DraggableModal
          title={slipModal.tableLabel}
          subtitle={`${slipModal.receiptNumber} · ${new Date(slipModal.paidAt).toLocaleString('lo-LA')}`}
          onClose={() => setSlipModal(null)}
          maxWidthClass="max-w-md"
        >
          <div className="space-y-4">
            {(slipModal.customerName || slipModal.note || slipModal.receiptKind === 'DEBT_PAYMENT') && (
              <div className="space-y-0.5 text-xs">
                {slipModal.customerName && (
                  <div className="font-semibold text-emerald-700">
                    ຊື່ລູກຄ້າ: {slipModal.customerName}
                  </div>
                )}
                {slipModal.receiptKind === 'DEBT_PAYMENT' && (() => {
                  const linkedDebt = debts.find(
                    (d) =>
                      (slipModal.linkedDebtId && d.id === slipModal.linkedDebtId) ||
                      (d.receiptNumber && d.receiptNumber === slipModal.receiptNumber)
                  );
                  if (!linkedDebt) return null;
                  return (
                    <div className="space-y-0.5 rounded-lg bg-amber-50/70 px-2.5 py-1.5 text-amber-900">
                      <div>
                        ມື້ຕິດໜີ້: {new Date(linkedDebt.createdAt).toLocaleString('lo-LA')} ({linkedDebt.debtNumber})
                      </div>
                      <div className="text-emerald-800 font-medium">
                        ມື້ມາຈ່າຍ: {new Date(slipModal.paidAt).toLocaleString('lo-LA')}
                      </div>
                    </div>
                  );
                })()}
                {slipModal.note && (
                  <div className="text-slate-500">ໝາຍເຫດ: {slipModal.note}</div>
                )}
              </div>
            )}

            <div className="space-y-2.5">
              {(() => {
                const grouped = groupBillItemsByOrigin(slipModal.items);
                return grouped.groups.map((grp) => (
                  <div
                    key={grp.key}
                    className={
                      grouped.hasGrouping
                        ? 'rounded-lg border border-slate-200/80 bg-slate-50/40 px-2.5 py-1.5'
                        : ''
                    }
                  >
                    {grouped.hasGrouping && (
                      <div className="flex items-center justify-between border-b border-slate-200/70 pb-1 mb-1 text-[11px] font-bold text-slate-700">
                        <span>{grp.label}</span>
                        <span className="font-mono-nums">{formatLak(grp.subtotal)}</span>
                      </div>
                    )}
                    <div className="divide-y divide-slate-100">
                      {grp.items.map((item) => (
                        <div key={item.id} className="flex items-start justify-between gap-2 py-2 text-sm">
                          <div className="min-w-0">
                            <div className="text-slate-800">
                              {getLocalizedOrderItemName(item, menu, menuDisplayLanguage)} x{item.quantity}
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
                          <span className="font-mono-nums font-medium text-slate-900 whitespace-nowrap shrink-0">
                            {formatLak(item.unitPrice * item.quantity)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                ));
              })()}
            </div>

            <div className="mt-3 space-y-2 border-t border-slate-200 pt-3 text-sm">
              {((slipModal.discountAmount || 0) > 0 || (slipModal.prepaidAmount || 0) > 0) && (
                <div className="space-y-1 border-b border-slate-100 pb-2 text-xs font-mono-nums">
                  <div className="flex justify-between text-slate-500">
                    <span>ລວມກ່ອນຫຼຸດ</span>
                    <span>{formatLak(slipModal.subtotalAmount || slipModal.totalAmount)}</span>
                  </div>
                  {(slipModal.discountAmount || 0) > 0 && (
                    <div className="flex justify-between text-amber-700">
                      <span>ສ່ວນຫຼຸດ</span>
                      <span>-{formatLak(slipModal.discountAmount || 0)}</span>
                    </div>
                  )}
                  {(slipModal.prepaidAmount || 0) > 0 && (
                    <div className="space-y-0.5 text-sky-700">
                      <div className="flex justify-between font-semibold">
                        <span>ຈ່າຍຊ່ວຍແລ້ວ</span>
                        <span>-{formatLak(slipModal.prepaidAmount || 0)}</span>
                      </div>
                      {(slipModal.prepaidNotes || []).map((n, idx) => (
                        <div key={idx} className="font-sans text-[10px] text-sky-800">
                          • {n}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <div className="flex items-center justify-between">
                <span className="font-medium text-slate-600">
                  ຊຳລະດ້ວຍ:{' '}
                  {slipModal.paymentMethod === 'CASH'
                    ? 'ເງິນສົດ'
                    : slipModal.paymentMethod === 'TRANSFER'
                      ? `ໂອນ ${slipModal.bank || 'QR'}`
                      : 'ແຍກຈ່າຍ'}
                </span>
                <span className="font-mono-nums text-xl font-bold text-emerald-700">
                  {formatLak(slipModal.totalAmount)}
                </span>
              </div>

              {slipModal.paymentMethod === 'SPLIT' && (
                <div className="rounded-lg bg-slate-50 p-2.5 text-xs font-mono-nums space-y-1">
                  <div className="flex justify-between">
                    <span className="text-slate-600">ເງິນສົດ:</span>
                    <span className="font-semibold text-slate-900">
                      {formatLak(slipModal.cashAmount || 0)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">ໂອນ ({slipModal.bank || 'QR'}):</span>
                    <span className="font-semibold text-emerald-700">
                      {formatLak(slipModal.transferAmount || 0)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">ຕິດໜີ້:</span>
                    <span className="font-semibold text-amber-800">
                      {formatLak(slipModal.debtAmount || 0)}
                    </span>
                  </div>
                </div>
              )}
            </div>

            {slipModal.slipImageDataUrl && (
              <div className="mt-4 border-t border-slate-100 pt-4">
                <div className="mb-2 text-xs font-semibold text-slate-600">
                  ຮູບສະລິບທະນາຄານ ({slipModal.referenceId})
                </div>
                <img
                  src={slipModal.slipImageDataUrl}
                  alt="Bank slip"
                  referrerPolicy="no-referrer"
                  className="max-h-80 w-full rounded-lg border border-slate-200 object-contain"
                />
              </div>
            )}
          </div>
        </DraggableModal>
      )}

      {/* Direct Manual Payment / Receipt Recording Modal (Draggable) */}
      {manualModalOpen && (
        <DraggableModal
          title="ລົງບັນຊີຮັບເງິນ (ເງິນສົດ / ເງິນໂອນ)"
          subtitle="ບັນທຶກຊື່ລູກຄ້າ & ຍອດເງິນລົງໃນປະຫວັດສະຫຼຸບບັນຊີ"
          onClose={() => setManualModalOpen(false)}
          maxWidthClass="max-w-md"
        >
          <form onSubmit={handleSubmitManualReceipt} className="space-y-4">

            <div>
              <label className="block text-xs font-medium text-slate-700">
                ຊື່ລູກຄ້າ / ຜູ້ຈ່າຍເງິນ *
              </label>
              <input
                type="text"
                autoFocus
                required
                value={manualCustomerName}
                onChange={(e) => setManualCustomerName(e.target.value)}
                placeholder="ເຊັ່ນ: ທ້າວສົມພອນ, ນາງແກ້ວ..."
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  ຈຳນວນເງິນ (ກີບ) *
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  required
                  value={manualAmount}
                  onChange={(e) => setManualAmount(formatNumberWithCommas(e.target.value))}
                  placeholder="50,000"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono-nums text-sm text-slate-900"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">ວິທີຮັບເງິນ</label>
                <select
                  value={manualMethod === 'CASH' ? 'CASH' : `TRANSFER_${manualBank}`}
                  onChange={(e) => {
                    const v = e.target.value;
                    if (v === 'CASH') {
                      setManualMethod('CASH');
                    } else {
                      setManualMethod('TRANSFER');
                      setManualBank(v.replace('TRANSFER_', '') as BankCode);
                    }
                  }}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                >
                  <option value="CASH">ເງິນສົດ</option>
                  <option value="TRANSFER_BCEL">ເງິນໂອນ BCEL</option>
                  <option value="TRANSFER_LDB">ເງິນໂອນ LDB</option>
                  <option value="TRANSFER_JDB">ເງິນໂອນ JDB</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">
                ລາຍການ / ລາຍລະອຽດ
              </label>
              <input
                type="text"
                value={manualDescription}
                onChange={(e) => setManualDescription(e.target.value)}
                placeholder="ເຊັ່ນ: ຄ່າອາຫານຊຸດພິເສດ, ຈ່າຍເພີ່ມ..."
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">ໝາຍເຫດ (ຖ້າມີ)</label>
              <input
                type="text"
                value={manualNote}
                onChange={(e) => setManualNote(e.target.value)}
                placeholder="ໝາຍເຫດເພີ່ມເຕີມ..."
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setManualModalOpen(false)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
              >
                ຍົກເລີກ
              </button>
              <button
                type="submit"
                disabled={savingManual}
                className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {savingManual ? 'ກຳລັງບັນທຶກ...' : 'ບັນທຶກຮັບເງິນ'}
              </button>
            </div>
          </form>
        </DraggableModal>
      )}

      {pendingDebtSettle && (
        <ConfirmPaymentModal
          open={Boolean(pendingDebtSettle)}
          title={
            pendingDebtSettle.method === 'CASH'
              ? 'ຢືນຢັນຮັບຊຳລະໜີ້ (ເງິນສົດ)'
              : `ຢືນຢັນຮັບຊຳລະໜີ້ (ໂອນ ${pendingDebtSettle.bank || 'QR'})`
          }
          subtitle={`${pendingDebtSettle.debt.customerName} · ${pendingDebtSettle.debt.debtNumber}`}
          amount={pendingDebtSettle.debt.totalAmount}
          amountLabel="ຍອດຊຳລະໜີ້"
          tone={pendingDebtSettle.method === 'CASH' ? 'emerald' : 'slate'}
          busy={payingDebtId === pendingDebtSettle.debt.id}
          details={[
            { label: 'ລູກຄ້າ', value: pendingDebtSettle.debt.customerName },
            {
              label: 'ມື້ຕິດໜີ້',
              value: new Date(pendingDebtSettle.debt.createdAt).toLocaleString('lo-LA'),
            },
            {
              label: 'ຊ່ອງທາງຮັບເງິນ',
              value:
                pendingDebtSettle.method === 'CASH'
                  ? 'ເງິນສົດ'
                  : `ໂອນ ${pendingDebtSettle.bank || 'QR'}`,
            },
          ]}
          question={
            pendingDebtSettle.method === 'CASH'
              ? 'ໄດ້ຮັບເງິນສົດຄ່າຊຳລະໜີ້ຄົບລະບໍເຈົ້າ? ແນ່ໃຈທີ່ຈະບັນທຶກບິນເຂົ້າລະບົບບໍ?'
              : 'ເຫັນລາຍການໂອນເງິນຊຳລະໜີ້ເຂົ້າຄົບລະບໍເຈົ້າ? ແນ່ໃຈທີ່ຈະບັນທຶກບິນເຂົ້າລະບົບບໍ?'
          }
          confirmLabel="ຢືນຢັນບັນທຶກບິນ"
          onCancel={() => setPendingDebtSettle(null)}
          onConfirm={() => {
            void executeConfirmedSettle();
          }}
        />
      )}

      {confirmManualOpen && (
        <ConfirmPaymentModal
          open={confirmManualOpen}
          title={
            manualMethod === 'CASH'
              ? 'ຢືນຢັນລົງບັນຊີຮັບເງິນສົດ'
              : `ຢືນຢັນລົງບັນຊີຮັບໂອນ (${manualBank})`
          }
          amount={parseNumberInput(manualAmount)}
          tone="emerald"
          busy={savingManual}
          details={[
            ...(manualCustomerName.trim()
              ? [{ label: 'ຊື່ລູກຄ້າ', value: manualCustomerName.trim() }]
              : []),
            {
              label: 'ຊ່ອງທາງ',
              value: manualMethod === 'CASH' ? 'ເງິນສົດ' : `ໂອນ ${manualBank}`,
            },
            ...(manualDescription.trim()
              ? [{ label: 'ລາຍການ', value: manualDescription.trim() }]
              : []),
            ...(manualNote.trim() ? [{ label: 'ໝາຍເຫດ', value: manualNote.trim() }] : []),
          ]}
          question={
            manualMethod === 'CASH'
              ? 'ໄດ້ຮັບເງິນສົດຄົບລະບໍເຈົ້າ? ແນ່ໃຈທີ່ຈະບັນທຶກບິນເຂົ້າລະບົບບໍ?'
              : 'ເຫັນລາຍການໂອນເຂົ້າຄົບລະບໍເຈົ້າ? ແນ່ໃຈທີ່ຈະບັນທຶກບິນເຂົ້າລະບົບບໍ?'
          }
          confirmLabel="ຢືນຢັນບັນທຶກບິນ"
          onCancel={() => setConfirmManualOpen(false)}
          onConfirm={() => {
            void executeConfirmedManualReceipt();
          }}
        />
      )}
    </div>
  );
};
