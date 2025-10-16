import { getForecastForSku } from '@/features/forecast/logic';
import { simulateOosRisk, getOrdersDueToday } from '@/features/eoq/logic';

export async function getForecastSeriesForSku(sku: string, days: number) {
  return getForecastForSku(sku, days);
}

export async function computeOOSRiskForSku(params: { sku: string; days: number; runs: number; lostSales?: boolean }) {
  const { sku, days, runs } = params;
  const lostSales = params.lostSales ?? true;
  const result = simulateOosRisk({ sku, horizonDays: days, runs, lostSales });
  if (result) return result;
  return {
    sku,
    runs,
    horizon_days: days,
    service_level: 0,
    avg_daily_demand: 0,
    fill_rate_mean: 0,
    capital_mean: 0,
    stockout_probability: 0,
    safety_stock_used: 0,
    reorder_point_used: 0,
    lost_sales: lostSales,
    order_quantity_used: 0,
  };
}

export async function listOrdersDueToday(): Promise<Array<Record<string, any>>> {
  return getOrdersDueToday() as Array<Record<string, any>>;
}
