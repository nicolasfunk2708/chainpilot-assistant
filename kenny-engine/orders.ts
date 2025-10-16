export function toISODate(d: Date) {
  return d.toISOString().slice(0, 10);
}

export function isTodayISO(isoLike?: string | null) {
  if (!isoLike) return false;
  const s = String(isoLike).slice(0, 10);
  return s === toISODate(new Date());
}

export function guessDueToday(row: Record<string, any>): boolean {
  const boolFlags = ['due', 'due_today', 'order_due', 'should_order'];
  for (const k of boolFlags) {
    if (row[k] === true) return true;
  }
  const qtyFields = ['order_qty_today', 'qty_due', 'recommended_order_qty', 'order_qty'];
  for (const k of qtyFields) {
    const v = Number(row[k] ?? 0);
    if (!Number.isNaN(v) && v > 0) return true;
  }
  const dateFields = ['next_order_date', 'due_date', 'order_date', 'next_due_date'];
  for (const k of dateFields) {
    if (isTodayISO(row[k])) return true;
  }
  return false;
}

export function extractQty(row: Record<string, any>): number {
  const candidates = ['order_qty_today', 'recommended_order_qty', 'order_qty', 'qty_due'];
  for (const k of candidates) {
    const v = Number(row[k] ?? 0);
    if (!Number.isNaN(v) && v > 0) return v;
  }
  return 0;
}

export function extractSupplier(row: Record<string, any>): string {
  return String(row.supplier ?? row.vendor ?? row.supplier_name ?? '');
}

export function extractServiceLevel(row: Record<string, any>, fallback: number | undefined): number | undefined {
  const v = row.service_level ?? row.serviceLevel ?? fallback;
  return typeof v === 'number' ? v : undefined;
}

export function toCSV(rows: Array<Record<string, any>>, headers: string[]): string {
  const esc = (v: any) => {
    const s = v == null ? '' : String(v);
    if (s.includes('"') || s.includes(',') || s.includes('\n')) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };
  const lines = [headers.join(',')];
  for (const r of rows) {
    lines.push(headers.map(h => esc(r[h])).join(','));
  }
  return lines.join('\n');
}

export function buildOrderRow(row: Record<string, any>, todayISO: string, todayOnly: boolean) {
  const qty = extractQty(row);
  const supplier = extractSupplier(row);
  const serviceLevel = extractServiceLevel(row, undefined);
  const policy = row.policy ?? 'EOQ/ROP';
  const reason = row.reason ?? (todayOnly ? 'due_today' : (qty > 0 ? 'recommended_qty' : 'due_flag'));
  const date = row.next_order_date || row.due_date || row.order_date || row.next_due_date || todayISO;
  return {
    date: String(date).slice(0, 10),
    sku: row.sku,
    supplier,
    qty,
    unit_cost: row.unit_cost ?? row.unitCost ?? '',
    order_cost: row.order_cost ?? row.orderCost ?? '',
    policy,
    reason,
    service_level: serviceLevel ?? '',
  };
}

export function filterDueOrders(rows: Array<Record<string, any>>, todayOnly: boolean) {
  const today = toISODate(new Date());
  const filtered = rows.filter((r) => {
    if (todayOnly) return guessDueToday(r);
    const qty = extractQty(r);
    return qty > 0 || guessDueToday(r);
  });
  return filtered;
}
