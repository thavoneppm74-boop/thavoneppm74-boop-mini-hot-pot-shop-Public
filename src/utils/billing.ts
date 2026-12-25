import type { BankCode, OrderItem, SalesReceipt, TableBill } from '../types/pos';

export interface BillSummary {
  subtotal: number;
  percentDiscountValue: number;
  percentDiscountAmount: number;
  kipDiscountAmount: number;
  discountAmount: number;
  afterDiscount: number;
  prepaidAmount: number;
  netDue: number;
}

export function computeDiscountFromSpec(
  subtotal: number,
  discountType?: 'AMOUNT' | 'PERCENT',
  discountValue?: number
): number {
  const safeSub = Math.max(0, Math.round(subtotal || 0));
  const rawVal = Math.max(0, Number(discountValue || 0));
  if (safeSub === 0 || rawVal <= 0) return 0;
  if (discountType === 'PERCENT') {
    const pct = Math.min(100, rawVal);
    return Math.round((safeSub * pct) / 100);
  }
  return Math.min(safeSub, Math.round(rawVal));
}

export function computeBillSummary(
  table: Pick<
    TableBill,
    'items' | 'discountType' | 'discountValue' | 'discountAmount' | 'extraDiscountAmount' | 'prepaidAmount'
  >
): BillSummary {
  const subtotal = (table.items || []).reduce((sum, it) => sum + it.unitPrice * it.quantity, 0);
  const percentDiscountValue =
    table.discountType === 'PERCENT' && table.discountValue !== undefined && table.discountValue > 0
      ? Math.min(100, Math.max(0, Number(table.discountValue)))
      : 0;
  const percentDiscountAmount =
    percentDiscountValue > 0
      ? computeDiscountFromSpec(subtotal, 'PERCENT', percentDiscountValue)
      : 0;
  let kipDiscountAmount = 0;
  if (table.discountType === 'AMOUNT' && table.discountValue !== undefined && table.discountValue > 0) {
    kipDiscountAmount = Math.max(0, Math.round(table.discountValue));
  } else if (table.extraDiscountAmount !== undefined && table.extraDiscountAmount > 0) {
    kipDiscountAmount = Math.max(0, Math.round(table.extraDiscountAmount));
  } else if (
    percentDiscountValue === 0 &&
    (table.discountValue === undefined || table.discountValue <= 0) &&
    (table.discountAmount || 0) > 0
  ) {
    kipDiscountAmount = Math.max(0, Math.round(table.discountAmount || 0));
  }
  const discountAmount = Math.min(subtotal, percentDiscountAmount + kipDiscountAmount);
  const afterDiscount = Math.max(0, subtotal - discountAmount);
  const prepaidAmount = Math.max(0, Math.round(table.prepaidAmount || 0));
  const netDue = Math.max(0, afterDiscount - prepaidAmount);
  return {
    subtotal,
    percentDiscountValue,
    percentDiscountAmount,
    kipDiscountAmount,
    discountAmount,
    afterDiscount,
    prepaidAmount,
    netDue,
  };
}

export function getReceiptCashPortion(r: SalesReceipt): number {
  if (r.paymentMethod === 'CASH') return r.totalAmount;
  if (r.paymentMethod === 'SPLIT') return Math.max(0, Math.round(r.cashAmount || 0));
  return 0;
}

export function getReceiptTransferPortion(r: SalesReceipt): number {
  if (r.paymentMethod === 'TRANSFER') return r.totalAmount;
  if (r.paymentMethod === 'SPLIT') return Math.max(0, Math.round(r.transferAmount || 0));
  return 0;
}

export function getReceiptDebtPortion(r: SalesReceipt): number {
  if (r.paymentMethod === 'SPLIT') return Math.max(0, Math.round(r.debtAmount || 0));
  return 0;
}

export function summarizeReceipts(receipts: SalesReceipt[]) {
  let paidRevenue = 0;
  let cash = 0;
  let transfer = 0;
  let splitDebtIssued = 0;
  let totalDiscount = 0;
  let cashCount = 0;
  let transferCount = 0;
  let splitCount = 0;
  const byBank: Record<BankCode, number> = { BCEL: 0, LDB: 0, JDB: 0, OTHER: 0 };

  for (const r of receipts) {
    const c = getReceiptCashPortion(r);
    const t = getReceiptTransferPortion(r);
    const d = getReceiptDebtPortion(r);
    cash += c;
    transfer += t;
    splitDebtIssued += d;
    paidRevenue += c + t;
    totalDiscount += Math.max(0, Math.round(r.discountAmount || 0));

    if (r.paymentMethod === 'CASH') cashCount += 1;
    else if (r.paymentMethod === 'TRANSFER') transferCount += 1;
    else splitCount += 1;

    if (t > 0) {
      const b = r.bank || 'OTHER';
      byBank[b] = (byBank[b] || 0) + t;
    }
  }

  return {
    paidRevenue,
    cash,
    transfer,
    splitDebtIssued,
    totalDiscount,
    cashCount,
    transferCount,
    splitCount,
    count: receipts.length,
    byBank,
  };
}

export function computeItemsSubtotal(items: OrderItem[]): number {
  return items.reduce((s, it) => s + it.unitPrice * it.quantity, 0);
}

export type BillItemGroupKind = 'origin' | 'order_for' | 'sponsor' | 'after_merge' | 'note' | 'regular';

export interface BillItemGroup {
  key: string;
  label: string;
  kind: BillItemGroupKind;
  subtotal: number;
  items: OrderItem[];
}

export function getItemNoteBadgeClass(note?: string): string {
  if (!note) return 'text-slate-500';
  if (/ຈ່າຍຊ່ວຍ/.test(note)) return 'bg-sky-50 text-sky-800 border border-sky-200';
  if (/ສັ່ງໃຫ້|ໃຫ້\s*ໂຕະ/.test(note)) return 'bg-violet-50 text-violet-800 border border-violet-200';
  if (/ກ່ອນໂຮມ|ຍ້າຍມາຈາກ|ໂຮມມາຈາກ/.test(note)) {
    return 'bg-emerald-50 text-emerald-800 border border-emerald-200';
  }
  return 'bg-amber-50 text-amber-800 border border-amber-200';
}

export function classifyBillItemOrigin(note?: string): {
  key: string;
  label: string;
  kind: BillItemGroupKind;
} {
  const clean = (note || '').trim();
  if (!clean) {
    return { key: 'regular', label: 'ລາຍການໃໝ່ (ຫຼັງໂຮມໂຕະ)', kind: 'regular' };
  }
  if (/ຈ່າຍຊ່ວຍ/.test(clean)) {
    return { key: 'sponsor', label: 'ຈ່າຍຊ່ວຍໂຕະອື່ນ', kind: 'sponsor' };
  }
  if (/ສັ່ງໃຫ້|ໃຫ້\s*ໂຕະ/.test(clean)) {
    return { key: 'order_for', label: 'ສັ່ງໃຫ້ໂຕະອື່ນ', kind: 'order_for' };
  }
  const preMergeMatch = clean.match(/(ກ່ອນໂຮມ\s*·\s*[^\(\)]+|ຍ້າຍມາຈາກ\s*[^\(\)]+|ໂຮມມາຈາກ\s*[^\(\)]+)/);
  if (preMergeMatch) {
    const label = preMergeMatch[1].trim();
    return { key: `origin:${label}`, label, kind: 'origin' };
  }
  return { key: 'note', label: 'ລາຍການມີໝາຍເຫດ', kind: 'note' };
}

/**
 * Groups bill items by origin/purpose ONLY when a bill contains tagged items
 * (merged tables, order-for-another-table, or sponsor lines).
 * Normal single-table bills return `hasGrouping: false` with a single flat group.
 */
export function groupBillItemsByOrigin(items: OrderItem[]): {
  hasGrouping: boolean;
  groups: BillItemGroup[];
} {
  if (!items || items.length === 0) {
    return { hasGrouping: false, groups: [] };
  }
  const hasSpecial = items.some((it) => {
    const kind = classifyBillItemOrigin(it.note).kind;
    return kind === 'origin' || kind === 'order_for' || kind === 'sponsor';
  });
  if (!hasSpecial) {
    return {
      hasGrouping: false,
      groups: [
        {
          key: 'all',
          label: '',
          kind: 'regular',
          subtotal: computeItemsSubtotal(items),
          items,
        },
      ],
    };
  }

  const orderMap = new Map<string, BillItemGroup>();
  for (const it of items) {
    const cls = classifyBillItemOrigin(it.note);
    const groupKey = cls.kind === 'regular' ? 'after_merge' : cls.key;
    const groupLabel = cls.kind === 'regular' ? 'ລາຍການໃໝ່ (ຫຼັງໂຮມໂຕະ)' : cls.label;
    const groupKind = cls.kind === 'regular' ? 'after_merge' : cls.kind;
    const existing = orderMap.get(groupKey);
    if (existing) {
      existing.items.push(it);
      existing.subtotal += it.unitPrice * it.quantity;
    } else {
      orderMap.set(groupKey, {
        key: groupKey,
        label: groupLabel,
        kind: groupKind,
        subtotal: it.unitPrice * it.quantity,
        items: [it],
      });
    }
  }

  const rank: Record<BillItemGroupKind, number> = {
    origin: 1,
    after_merge: 2,
    order_for: 3,
    sponsor: 4,
    note: 5,
    regular: 6,
  };
  const groups = Array.from(orderMap.values()).sort((a, b) => rank[a.kind] - rank[b.kind]);
  return { hasGrouping: true, groups };
}

