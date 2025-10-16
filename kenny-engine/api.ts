// kenny-engine/api.ts
import 'server-only';
import {
  SimInput,
  SimResult,
  ViewKey,
  Insight,
} from './types';
import {
  readView,
  getCurrentParameters,
  addInsight,
  addRunSnapshot,
} from './store';
import { getForecastSeriesForSku, computeOOSRiskForSku, listOrdersDueToday } from './adapters';
import { toISODate, filterDueOrders, buildOrderRow, toCSV } from './orders';
import { isDueToday, extractOrderQty } from './detect';

function avgDailyDemandForSKU(sku: string, forecastRows: Array<{ sku: string; date: string; demand: number }>, windowDays = 30): number {
  const rows = forecastRows.filter(r => r.sku === sku).slice(0, windowDays);
  if (rows.length === 0) return 0;
  const sum = rows.reduce((acc, r) => acc + Number(r.demand ?? 0), 0);
  return sum / rows.length;
}

function toDays(units: number, daily: number): number {
  if (!daily || daily <= 0) return 0;
  return units / daily;
}

function toUnits(days: number, daily: number): number {
  if (!daily || daily <= 0) return 0;
  return days * daily;
}

function pickCoverageForSKU(sku: string, coverageRows: Array<{ sku: string; coverage_days: number }>): number | undefined {
  const r = coverageRows.find(row => row.sku === sku);
  return r?.coverage_days;
}

function pickEOQForSKU(sku: string, eoqRows: Array<Record<string, any>>): Record<string, any> | undefined {
  return eoqRows.find(row => row.sku === sku);
}

function pickUploadForSKU(sku: string, uploadRows: Array<Record<string, any>>): Record<string, any> | undefined {
  return uploadRows.find(row => row.sku === sku);
}

/**
 * NOTE:
 * - No new algorithms here.
 * - This file wires inputs/outputs and provides safe placeholders.
 * - Later steps will replace placeholders with calls to existing pure functions (reused from pages).
 */

export async function readDataset(view: ViewKey, filters?: Record<string, any>): Promise<any[]> {
  return readView(view, filters);
}

export async function simulate(input: SimInput): Promise<SimResult> {
  switch (input.kind) {
    case 'abc_overview': {
      const rows = readView('abc') as any[];
      const counts = { A: 0, B: 0, C: 0 };
      for (const r of rows) {
        if (r?.abc === 'A') counts.A++;
        else if (r?.abc === 'B') counts.B++;
        else if (r?.abc === 'C') counts.C++;
      }
      return {
        title: 'ABC Overview',
        kpis: { A: counts.A, B: counts.B, C: counts.C },
        viz: {
          type: 'pie',
          category: 'class',
          value: 'count',
          data: [
            { class: 'A', count: counts.A },
            { class: 'B', count: counts.B },
            { class: 'C', count: counts.C },
          ],
        },
      };
    }

    case 'capital_at_risk': {
      const topN = input.topN ?? 5;
      const rows = (readView('abc') as any[])
        .map((r) => ({ sku: r.sku, stock_value: r.stock_value ?? 0 }))
        .sort((a, b) => (b.stock_value - a.stock_value))
        .slice(0, topN);

      return {
        title: `Capital at Risk (Top ${topN})`,
        table: { columns: ['sku', 'stock_value'], rows },
        viz: {
          type: 'bar',
          x: 'sku',
          y: 'stock_value',
          data: rows,
        },
      };
    }

    case 'coverage_window': {
      const data = await getForecastSeriesForSku(input.sku, input.days);
      return {
        title: `Coverage Window for ${input.sku} / ${input.days} days`,
        viz: { type: 'line', x: 'date', y: 'demand', data },
      };
    }

    case 'oos_risk': {
      const runs = input.runs ?? 500;
      const result = await computeOOSRiskForSku({ sku: input.sku, days: input.days, runs, lostSales: true });
      return {
        title: `OOS Risk for ${input.sku} / ${input.days} days`,
        kpis: { runs, lost_sales: 'true' },
        table: { columns: Object.keys(result), rows: [result] },
      };
    }

    case 'orders_due_today': {
      const rows = await listOrdersDueToday();
      const columns = rows.length ? Object.keys(rows[0]) : ['sku', 'supplier', 'qty'];
      return {
        title: 'Orders due today',
        table: { columns, rows },
      };
    }

    case 'optimize_sku': {
      return planSkuOptimization(input.sku);
    }

    default:
      return {
        title: 'Unsupported simulation kind',
        kpis: { error: 'Unsupported kind' },
      };
  }
}

export async function exportOrders(todayOnly: boolean): Promise<SimResult> {
  const eoqRows = readView<any>('eoq') || [];
  const filtered = eoqRows.filter((r) => (todayOnly ? isDueToday(r) : (extractOrderQty(r) > 0 || isDueToday(r))));
  const today = toISODate(new Date());
  const out = filtered.map((r) => buildOrderRow(r, today, todayOnly));

  const header = ['date', 'sku', 'supplier', 'qty', 'unit_cost', 'order_cost', 'policy', 'reason', 'service_level'];
  const csv = toCSV(out, header);
  const b64 = Buffer.from(csv, 'utf-8').toString('base64');

  const ih = JSON.stringify({ todayOnly, n: eoqRows.length });
  const oh = JSON.stringify({ rows: out.length });
  const hash = (s: string) => {
    let h = 0;
    for (let i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0;
    return String(h);
  };
  addRunSnapshot({
    kind: 'export_orders',
    inputHash: hash(ih),
    outputHash: hash(oh),
    timestamp: new Date().toISOString(),
  });

  return {
    title: todayOnly ? 'Orders due today' : 'Orders (recommended)',
    kpis: { count: out.length },
    table: { columns: header, rows: out },
    download: {
      filename: todayOnly ? 'orders_due_today.csv' : 'orders_recommended.csv',
      mime: 'text/csv',
      data: b64,
    },
  };
}

export async function explain(context: { sku?: string; question: string }): Promise<string> {
  return `Kenny (placeholder) read your question: "${context.question}"` + (context.sku ? ` for SKU ${context.sku}` : '');
}

export async function planSkuOptimization(sku: string): Promise<SimResult> {
  const nowISO = new Date().toISOString();
  const params = getCurrentParameters();

  const forecast = readView<any>('forecast') ?? [];
  const eoq = readView<any>('eoq') ?? [];
  const coverage = readView<any>('coverage') ?? [];
  const upload = readView<any>('upload') ?? [];
  const abc = readView<any>('abc') ?? [];

  const eoqRow = pickEOQForSKU(sku, eoq);
  const uploadRow = pickUploadForSKU(sku, upload);
  const abcRow = abc.find((row: any) => row.sku === sku);

  const unitCost = Number(eoqRow?.unit_cost ?? eoqRow?.unitCost ?? uploadRow?.unit_cost ?? uploadRow?.unitCost ?? 0);
  const moqCurrent = Number(uploadRow?.moq ?? eoqRow?.moq ?? NaN);
  const ltDays = Number(eoqRow?.leadtime_days ?? uploadRow?.leadtime_days ?? uploadRow?.lead_time ?? NaN);
  const ssUnits = Number(eoqRow?.safety_stock ?? eoqRow?.safetyStock ?? 0);
  const ropUnits = Number(eoqRow?.rop ?? eoqRow?.reorderPoint ?? 0);
  const serviceLevelCurrent = Number(eoqRow?.service_level ?? eoqRow?.serviceLevel ?? params.serviceLevel ?? params.service_level ?? NaN);

  const daily = avgDailyDemandForSKU(sku, forecast, 30);
  const ssDays = toDays(ssUnits, daily);
  const coverageNow = pickCoverageForSKU(sku, coverage);

  const coverageTargetDays = Number(params.coverageTargetDays ?? params.coverage_target_days ?? NaN);
  const minServiceLevel = Number(params.minServiceLevel ?? params.min_service_level ?? serviceLevelCurrent ?? NaN);

  let suggestedDeltaDays = 0;
  if (!Number.isNaN(coverageTargetDays) && coverageNow != null && coverageNow > coverageTargetDays) {
    suggestedDeltaDays = Math.min(2, coverageNow - coverageTargetDays);
  } else if (coverageNow != null && !Number.isNaN(ltDays) && coverageNow > ltDays) {
    suggestedDeltaDays = Math.min(2, coverageNow - ltDays);
  } else {
    suggestedDeltaDays = 2;
  }
  if (suggestedDeltaDays < 0) suggestedDeltaDays = 0;

  const unitsReduction = toUnits(suggestedDeltaDays, daily);
  const ssUnitsAfter = Math.max(0, Math.round(ssUnits - unitsReduction));
  const ssDaysAfter = toDays(ssUnitsAfter, daily);

  let moqSuggestion: number | undefined;
  if (!Number.isNaN(moqCurrent) && !Number.isNaN(ltDays) && daily > 0) {
    const ltConsumption = daily * ltDays;
    if (moqCurrent > ltConsumption) {
      moqSuggestion = Math.max(1, Math.round(ltConsumption));
    }
  }

  const deltaUnits = ssUnitsAfter - ssUnits;
  const capitalImpact = deltaUnits * unitCost;

  const insight: Insight = {
    sku,
    tag: 'optimization',
    summary: `Optimierung ${sku}: Sicherheitsbestand um ${suggestedDeltaDays} Tage (${Math.abs(Math.round(unitsReduction))} Units) reduzieren${moqSuggestion ? `, MOQ ≈ ${moqSuggestion}` : ''}.`,
    details: {
      ss_units_before: ssUnits,
      ss_days_before: Number.isFinite(ssDays) ? Math.round(ssDays * 10) / 10 : null,
      ss_units_after: ssUnitsAfter,
      ss_days_after: Number.isFinite(ssDaysAfter) ? Math.round(ssDaysAfter * 10) / 10 : null,
      unit_cost: unitCost,
      capital_impact: Math.round(capitalImpact),
      moq_current: Number.isNaN(moqCurrent) ? null : moqCurrent,
      moq_suggested: moqSuggestion ?? null,
      leadtime_days: Number.isNaN(ltDays) ? null : ltDays,
      avg_daily_demand: Math.round(daily * 100) / 100,
      coverage_now: coverageNow ?? null,
      min_service_level: Number.isNaN(minServiceLevel) ? null : minServiceLevel,
      rop_units: ropUnits || null,
      abc_class: abcRow?.abc ?? abcRow?.cls ?? null,
    },
    timestamp: nowISO,
  };
  addInsight(insight);

  const hash = (s: string) => {
    let h = 0;
    for (let i = 0; i < s.length; i++) {
      h = ((h << 5) - h + s.charCodeAt(i)) | 0;
    }
    return String(h);
  };
  addRunSnapshot({
    kind: 'optimize_sku',
    inputHash: hash(JSON.stringify({ sku, paramsSnapshot: params })),
    outputHash: hash(JSON.stringify({ ssUnitsAfter, moqSuggestion, capitalImpact })),
    timestamp: nowISO,
    sku,
  });

  const table = {
    columns: ['metric', 'before', 'after', 'unit'],
    rows: [
      { metric: 'safety_stock', before: ssUnits, after: ssUnitsAfter, unit: 'units' },
      {
        metric: 'safety_stock_days',
        before: Number.isFinite(ssDays) ? Math.round(ssDays * 10) / 10 : null,
        after: Number.isFinite(ssDaysAfter) ? Math.round(ssDaysAfter * 10) / 10 : null,
        unit: 'days',
      },
      { metric: 'capital_impact', before: 0, after: Math.round(capitalImpact), unit: '€ (negativ = frei)' },
      ...(moqSuggestion != null
        ? [{ metric: 'moq', before: Number.isNaN(moqCurrent) ? null : moqCurrent, after: moqSuggestion, unit: 'units' }]
        : []),
    ],
  };

  const viz = {
    type: 'bar' as const,
    x: 'label',
    y: 'value',
    data: [
      { label: 'SS before (u)', value: ssUnits },
      { label: 'SS after (u)', value: ssUnitsAfter },
    ],
  };

  return {
    title: `Optimierung – ${sku}`,
    kpis: {
      ss_units_before: ssUnits,
      ss_units_after: ssUnitsAfter,
      capital_impact: Math.round(capitalImpact),
      ...(moqSuggestion != null ? { moq_suggested: moqSuggestion } : {}),
    },
    table,
    viz,
  };
}
