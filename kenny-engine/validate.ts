import type { ParameterChange, Insight, SimInput } from './types';

export function isISO(s: any) {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(s);
}

export function validateParamChange(x: any): x is ParameterChange {
  return !!x && typeof x.page === 'string' && typeof x.param === 'string' && 'newValue' in x && isISO(x.timestamp);
}

export function validateInsight(x: any): x is Insight {
  return !!x && typeof x.summary === 'string' && typeof x.tag === 'string' && isISO(x.timestamp);
}

export function normalizeSimInput(body: any): SimInput | null {
  if (!body) return null;
  const raw = String(body.kind || '').toLowerCase().replace(/-/g, '_').trim();

  if (raw === 'capital_at_risk' || raw === 'optimize_capital' || raw === 'capital_risk') {
    const topN = Number(body.topN ?? 10) || 10;
    return { kind: 'capital_at_risk', topN };
  }
  if (raw === 'optimize_sku' || raw === 'optimize_item') {
    const sku = String(body.sku || body.item || '').trim();
    if (!sku) return null;
    return { kind: 'optimize_sku', sku };
  }
  if (raw === 'abc_overview' || raw === 'abc') {
    return { kind: 'abc_overview' };
  }
  if (raw === 'coverage_window' || raw === 'coverage') {
    const days = Number(body.days ?? 30) || 30;
    const sku = String(body.sku || '').trim();
    if (!sku) return null;
    return { kind: 'coverage_window', days, sku };
  }
  if (raw === 'oos_risk' || raw === 'oosrisk') {
    const days = Number(body.days ?? 30) || 30;
    const sku = String(body.sku || '').trim();
    if (!sku) return null;
    const runs = Number(body.runs ?? 500) || 500;
    return { kind: 'oos_risk', days, sku, runs };
  }
  if (raw === 'orders_due_today' || raw === 'orders_today') {
    return { kind: 'orders_due_today' };
  }
  if (raw) return body as SimInput;
  return null;
}
