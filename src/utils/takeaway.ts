export function isTakeawayTableId(tableId: string): boolean {
  return tableId === 'TAKEAWAY' || /^TAKEAWAY-\d+$/i.test(tableId);
}

export function getTakeawayQueueNumber(tableId: string): number {
  if (tableId === 'TAKEAWAY') return 1;
  const match = tableId.match(/^TAKEAWAY-(\d+)$/i);
  if (match) return Math.max(1, Number(match[1]));
  return 0;
}

export function formatTakeawayDisplayLabel(
  tableId: string,
  fallbackLabel: string,
  totalTakeawayQueues: number
): string {
  if (!isTakeawayTableId(tableId)) return fallbackLabel;
  const q = getTakeawayQueueNumber(tableId);
  if (totalTakeawayQueues <= 1 && q === 1) return 'ຊື້ກັບບ້ານ';
  return `ກັບບ້ານ ${q}`;
}

export function sortTablesTakeawayFirst<T extends { tableId: string }>(tables: T[]): T[] {
  return [...tables].sort((a, b) => {
    const aIsTa = isTakeawayTableId(a.tableId);
    const bIsTa = isTakeawayTableId(b.tableId);
    if (aIsTa && bIsTa) {
      return getTakeawayQueueNumber(a.tableId) - getTakeawayQueueNumber(b.tableId);
    }
    if (aIsTa) return -1;
    if (bIsTa) return 1;
    return 0;
  });
}
