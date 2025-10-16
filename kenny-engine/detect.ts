const todayISO = () => new Date().toISOString().slice(0, 10);

export function isTruthy(v: any) {
  if (v === true || v === 1) return true;
  if (typeof v === 'string') {
    const s = v.toLowerCase().trim();
    return s === 'true' || s === 'yes' || s === 'y' || s === '1';
  }
  return false;
}

export function isDateToday(v: any): boolean {
  if (!v) return false;
  const s = String(v).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && s === todayISO();
}

export function hasDueFlag(row: Record<string, any>): boolean {
  const keys = Object.keys(row);
  const flagRe = /(due|reorder|should.*order|order.*due|place.*order|purchase|po)/i;
  for (const k of keys) {
    if (flagRe.test(k) && isTruthy(row[k])) return true;
  }
  return false;
}

export function extractOrderQty(row: Record<string, any>): number {
  const keys = Object.keys(row);
  const qtyRe = /(qty|quantity)/i;
  const ctxRe = /(order|recomm|due|today|po|purchase)/i;
  let best = 0;
  for (const k of keys) {
    if (qtyRe.test(k) && ctxRe.test(k)) {
      const v = Number(row[k]);
      if (!Number.isNaN(v) && v > 0 && v > best) best = v;
    }
  }
  if (best === 0) {
    const known = ['order_qty_today', 'recommended_order_qty', 'order_qty', 'qty_due'];
    for (const k of known) {
      const v = Number(row[k] ?? 0);
      if (!Number.isNaN(v) && v > best) best = v;
    }
  }
  return best;
}

export function hasDueDateToday(row: Record<string, any>): boolean {
  const keys = Object.keys(row);
  const dateRe = /(date|day)/i;
  const ctxRe = /(due|order|po|purchase|next)/i;
  for (const k of keys) {
    if (dateRe.test(k) && ctxRe.test(k) && isDateToday(row[k])) return true;
  }
  const known = ['next_order_date', 'due_date', 'order_date', 'next_due_date'];
  return known.some((k) => isDateToday(row[k]));
}

export function isDueToday(row: Record<string, any>): boolean {
  return hasDueFlag(row) || extractOrderQty(row) > 0 || hasDueDateToday(row);
}
