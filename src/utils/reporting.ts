import type { CreditDebtRecord, SalesReceipt } from '../types/pos';
import {
  getReceiptCashPortion,
  getReceiptDebtPortion,
  getReceiptTransferPortion,
} from './billing.ts';

export interface TopDishItem {
  name: string;
  qty: number;
  revenueLak: number;
}

export interface DaySalesBucket {
  date: string; // YYYY-MM-DD
  label: string; // DD/MM
  receiptCount: number;
  cashLak: number;
  transferLak: number;
  debtIssuedLak: number;
  debtCollectedLak: number;
  discountLak: number;
  totalLak: number; // cash + transfer
}

export interface PeriodSalesStats {
  label: string;
  startDate: string;
  endDate: string;
  receiptCount: number;
  cashLak: number;
  transferLak: number;
  paidCollectedLak: number;
  debtIssuedLak: number;
  debtCollectedLak: number;
  discountLak: number;
  topItems: TopDishItem[];
}

export interface WeeklySalesBucket extends PeriodSalesStats {
  weekIndex: number; // 1-based
  bestDay: DaySalesBucket | null;
  worstSalesDay: DaySalesBucket | null;
  zeroSalesDays: string[];
}

export interface MonthlySalesBucket extends PeriodSalesStats {
  year: number;
  month: number; // 1-12
  monthKey: string; // YYYY-MM
}

export interface ComparisonEntry extends PeriodSalesStats {
  diffFromPrevLak: number | null;
  diffFromPrevPct: number | null;
}

export function formatLocalDateKey(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function makeDateKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function parseDateKey(dateStr: string): Date | null {
  const m = String(dateStr || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (Number.isNaN(d.getTime())) return null;
  return d;
}

export function addDaysToKey(dateStr: string, deltaDays: number): string {
  const d = parseDateKey(dateStr) || new Date();
  d.setDate(d.getDate() + deltaDays);
  return makeDateKey(d);
}

export function getMonthLastDay(year: number, month1To12: number): number {
  return new Date(year, month1To12, 0).getDate();
}

export function formatShortDayLabel(dateStr: string): string {
  const parts = dateStr.split('-');
  if (parts.length !== 3) return dateStr;
  return `${parts[2]}/${parts[1]}`;
}

export function isDateInRange(dateKey: string, startDate: string, endDate: string): boolean {
  if (!dateKey) return false;
  const a = startDate <= endDate ? startDate : endDate;
  const b = startDate <= endDate ? endDate : startDate;
  return dateKey >= a && dateKey <= b;
}

export function computeSalesStatsForRange(
  receipts: SalesReceipt[],
  debts: CreditDebtRecord[],
  startDate: string,
  endDate: string,
  label?: string
): PeriodSalesStats & {
  byDay: DaySalesBucket[];
  bestDay: DaySalesBucket | null;
  lowestSalesDay: DaySalesBucket | null;
  zeroSalesDays: string[];
} {
  const normStart = startDate <= endDate ? startDate : endDate;
  const normEnd = startDate <= endDate ? endDate : startDate;

  let cashLak = 0;
  let transferLak = 0;
  let splitDebtLak = 0;
  let discountLak = 0;
  let receiptCount = 0;
  const itemMap = new Map<string, TopDishItem>();
  const dayMap = new Map<string, DaySalesBucket>();

  // Populate every day in the range (capped at 400 days so multi-year queries stay fast)
  const startDt = parseDateKey(normStart);
  const endDt = parseDateKey(normEnd);
  if (startDt && endDt) {
    const spanDays = Math.round((endDt.getTime() - startDt.getTime()) / 86400000);
    if (spanDays >= 0 && spanDays <= 400) {
      const cur = new Date(startDt);
      for (let i = 0; i <= spanDays; i++) {
        const k = makeDateKey(cur);
        dayMap.set(k, {
          date: k,
          label: formatShortDayLabel(k),
          receiptCount: 0,
          cashLak: 0,
          transferLak: 0,
          debtIssuedLak: 0,
          debtCollectedLak: 0,
          discountLak: 0,
          totalLak: 0,
        });
        cur.setDate(cur.getDate() + 1);
      }
    }
  }

  for (const r of receipts) {
    const dk = formatLocalDateKey(r.paidAt);
    if (!isDateInRange(dk, normStart, normEnd)) continue;
    const c = getReceiptCashPortion(r);
    const t = getReceiptTransferPortion(r);
    const sd = getReceiptDebtPortion(r);
    const disc = Math.max(0, Number(r.discountAmount) || 0);
    cashLak += c;
    transferLak += t;
    splitDebtLak += sd;
    discountLak += disc;
    receiptCount += 1;

    let bucket = dayMap.get(dk);
    if (!bucket) {
      bucket = {
        date: dk,
        label: formatShortDayLabel(dk),
        receiptCount: 0,
        cashLak: 0,
        transferLak: 0,
        debtIssuedLak: 0,
        debtCollectedLak: 0,
        discountLak: 0,
        totalLak: 0,
      };
      dayMap.set(dk, bucket);
    }
    bucket.receiptCount += 1;
    bucket.cashLak += c;
    bucket.transferLak += t;
    bucket.debtIssuedLak += sd;
    bucket.discountLak += disc;
    bucket.totalLak += c + t;

    if (r.receiptKind !== 'DEBT_PAYMENT' && r.receiptKind !== 'SPONSOR_PAYMENT') {
      for (const it of r.items || []) {
        if (it.menuItemId === 'split-debt-balance' || it.menuItemId === 'sponsor-partial') continue;
        const curItem = itemMap.get(it.name) || { name: it.name, qty: 0, revenueLak: 0 };
        curItem.qty += it.quantity;
        curItem.revenueLak += it.unitPrice * it.quantity;
        itemMap.set(it.name, curItem);
      }
    }
  }

  let newFullDebtLak = 0;
  let debtCollectedLak = 0;
  for (const d of debts) {
    const createdKey = formatLocalDateKey(d.createdAt);
    if (isDateInRange(createdKey, normStart, normEnd)) {
      const isSplit = d.items.some((i) => i.menuItemId === 'split-debt-balance');
      if (!isSplit) {
        newFullDebtLak += d.totalAmount;
        const b = dayMap.get(createdKey);
        if (b) b.debtIssuedLak += d.totalAmount;
      }
    }
    if (d.status === 'paid') {
      const paidKey = formatLocalDateKey(d.paidAt || d.createdAt);
      if (isDateInRange(paidKey, normStart, normEnd)) {
        debtCollectedLak += d.totalAmount;
        const b = dayMap.get(paidKey);
        if (b) b.debtCollectedLak += d.totalAmount;
      }
    }
  }

  const byDay = Array.from(dayMap.values()).sort((a, b) => a.date.localeCompare(b.date));
  const sellingDays = byDay.filter((b) => b.totalLak > 0 || b.debtIssuedLak > 0);
  const bestDay =
    sellingDays.length > 0
      ? sellingDays.reduce((best, cur) => (cur.totalLak > best.totalLak ? cur : best))
      : null;
  const lowestSalesDay =
    sellingDays.length > 0
      ? sellingDays.reduce((low, cur) => (cur.totalLak < low.totalLak ? cur : low))
      : null;
  const zeroSalesDays = byDay
    .filter((b) => b.totalLak === 0 && b.debtIssuedLak === 0)
    .map((b) => b.date);

  return {
    label: label || `${normStart} ຫາ ${normEnd}`,
    startDate: normStart,
    endDate: normEnd,
    receiptCount,
    cashLak,
    transferLak,
    paidCollectedLak: cashLak + transferLak,
    debtIssuedLak: splitDebtLak + newFullDebtLak,
    debtCollectedLak,
    discountLak,
    topItems: Array.from(itemMap.values())
      .sort((a, b) => b.qty - a.qty || b.revenueLak - a.revenueLak)
      .slice(0, 10),
    byDay,
    bestDay,
    lowestSalesDay,
    zeroSalesDays,
  };
}

export function computeWeeklyBreakdownForMonth(
  receipts: SalesReceipt[],
  debts: CreditDebtRecord[],
  year: number,
  month1To12: number
): {
  year: number;
  month: number;
  monthKey: string;
  weeks: WeeklySalesBucket[];
  bestWeek: WeeklySalesBucket | null;
  lowestWeek: WeeklySalesBucket | null;
  totals: PeriodSalesStats;
} {
  const mm = String(month1To12).padStart(2, '0');
  const monthKey = `${year}-${mm}`;
  const lastDay = getMonthLastDay(year, month1To12);
  const ranges: Array<{ weekIndex: number; start: number; end: number }> = [
    { weekIndex: 1, start: 1, end: Math.min(7, lastDay) },
    { weekIndex: 2, start: 8, end: Math.min(14, lastDay) },
    { weekIndex: 3, start: 15, end: Math.min(21, lastDay) },
    { weekIndex: 4, start: 22, end: Math.min(28, lastDay) },
  ];
  if (lastDay >= 29) {
    ranges.push({ weekIndex: 5, start: 29, end: lastDay });
  }

  const weeks: WeeklySalesBucket[] = ranges.map((rg) => {
    const s = `${year}-${mm}-${String(rg.start).padStart(2, '0')}`;
    const e = `${year}-${mm}-${String(rg.end).padStart(2, '0')}`;
    const stats = computeSalesStatsForRange(
      receipts,
      debts,
      s,
      e,
      `ອາທິດທີ ${rg.weekIndex} (${rg.start}-${rg.end}/${month1To12})`
    );
    return {
      ...stats,
      weekIndex: rg.weekIndex,
      bestDay: stats.bestDay,
      worstSalesDay: stats.lowestSalesDay,
      zeroSalesDays: stats.zeroSalesDays,
    };
  });

  const nonZeroWeeks = weeks.filter((w) => w.paidCollectedLak > 0 || w.debtIssuedLak > 0);
  const bestWeek =
    nonZeroWeeks.length > 0
      ? nonZeroWeeks.reduce((b, c) => (c.paidCollectedLak > b.paidCollectedLak ? c : b))
      : null;
  const lowestWeek =
    nonZeroWeeks.length > 0
      ? nonZeroWeeks.reduce((l, c) => (c.paidCollectedLak < l.paidCollectedLak ? c : l))
      : null;

  const totals = computeSalesStatsForRange(
    receipts,
    debts,
    `${year}-${mm}-01`,
    `${year}-${mm}-${String(lastDay).padStart(2, '0')}`,
    `ເດືອນ ${monthKey}`
  );

  return { year, month: month1To12, monthKey, weeks, bestWeek, lowestWeek, totals };
}

export function computeMonthlyBreakdownForRange(
  receipts: SalesReceipt[],
  debts: CreditDebtRecord[],
  year: number,
  startMonth: number,
  endMonth: number
): {
  year: number;
  startMonth: number;
  endMonth: number;
  months: MonthlySalesBucket[];
  bestMonth: MonthlySalesBucket | null;
  lowestMonth: MonthlySalesBucket | null;
  totals: PeriodSalesStats;
} {
  const mA = Math.max(1, Math.min(12, Math.min(startMonth, endMonth)));
  const mB = Math.max(1, Math.min(12, Math.max(startMonth, endMonth)));
  const months: MonthlySalesBucket[] = [];

  for (let m = mA; m <= mB; m++) {
    const mm = String(m).padStart(2, '0');
    const lastDay = getMonthLastDay(year, m);
    const startDate = `${year}-${mm}-01`;
    const endDate = `${year}-${mm}-${String(lastDay).padStart(2, '0')}`;
    const stats = computeSalesStatsForRange(
      receipts,
      debts,
      startDate,
      endDate,
      `ເດືອນ ${m}/${year}`
    );
    months.push({
      ...stats,
      year,
      month: m,
      monthKey: `${year}-${mm}`,
    });
  }

  const active = months.filter((m) => m.paidCollectedLak > 0 || m.debtIssuedLak > 0);
  const bestMonth =
    active.length > 0
      ? active.reduce((b, c) => (c.paidCollectedLak > b.paidCollectedLak ? c : b))
      : null;
  const lowestMonth =
    active.length > 0
      ? active.reduce((l, c) => (c.paidCollectedLak < l.paidCollectedLak ? c : l))
      : null;

  const totals = computeSalesStatsForRange(
    receipts,
    debts,
    `${year}-${String(mA).padStart(2, '0')}-01`,
    `${year}-${String(mB).padStart(2, '0')}-${String(getMonthLastDay(year, mB)).padStart(2, '0')}`,
    `ເດືອນ ${mA}-${mB}/${year}`
  );

  return { year, startMonth: mA, endMonth: mB, months, bestMonth, lowestMonth, totals };
}

export function computePeriodComparisons(
  receipts: SalesReceipt[],
  debts: CreditDebtRecord[],
  periods: Array<{ label: string; startDate: string; endDate: string }>
): {
  entries: ComparisonEntry[];
  highest: ComparisonEntry | null;
  lowest: ComparisonEntry | null;
} {
  const entries: ComparisonEntry[] = [];
  for (let i = 0; i < periods.length; i++) {
    const p = periods[i];
    const stats = computeSalesStatsForRange(receipts, debts, p.startDate, p.endDate, p.label);
    const prev = i > 0 ? entries[i - 1] : null;
    const diffLak = prev ? stats.paidCollectedLak - prev.paidCollectedLak : null;
    const diffPct =
      prev && prev.paidCollectedLak > 0
        ? Math.round(((stats.paidCollectedLak - prev.paidCollectedLak) / prev.paidCollectedLak) * 1000) / 10
        : null;
    entries.push({
      ...stats,
      diffFromPrevLak: diffLak,
      diffFromPrevPct: diffPct,
    });
  }

  const highest =
    entries.length > 0
      ? entries.reduce((b, c) => (c.paidCollectedLak > b.paidCollectedLak ? c : b))
      : null;
  const lowest =
    entries.length > 0
      ? entries.reduce((l, c) => (c.paidCollectedLak < l.paidCollectedLak ? c : l))
      : null;

  return { entries, highest, lowest };
}

export function getMonthRangeDates(year: number, month1To12: number): {
  startDate: string;
  endDate: string;
} {
  const m = Math.max(1, Math.min(12, month1To12));
  const mm = String(m).padStart(2, '0');
  const lastDay = getMonthLastDay(year, m);
  return {
    startDate: `${year}-${mm}-01`,
    endDate: `${year}-${mm}-${String(lastDay).padStart(2, '0')}`,
  };
}

export function getYearRangeDates(year: number): {
  startDate: string;
  endDate: string;
} {
  return {
    startDate: `${year}-01-01`,
    endDate: `${year}-12-31`,
  };
}
