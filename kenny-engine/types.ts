export type ViewKey = 'upload' | 'forecast' | 'abc' | 'coverage' | 'eoq';

/** Upload-Grunddaten (aus vorhandenen Upload-Seiten gespiegelt) */
export type UploadItem = {
  sku: string;
  supplier?: string;
  unit_cost?: number;     // € pro Einheit
  moq?: number;           // Mindestbestellmenge
  leadtime_days?: number; // LT je SKU (Tage)
  stock_qty?: number;     // aktueller Bestand (optional)
};

/** Forecast-Timeseries (bereits berechnet, hier nur gespiegelt) */
export type ForecastPoint = {
  sku: string;
  date: string;   // ISO yyyy-mm-dd
  demand: number;
};

/** ABC & Coverage (bereits berechnet, hier nur gespiegelt) */
export type ABCRow = {
  sku: string;
  supplier?: string;
  abc: 'A' | 'B' | 'C';
  coverage_days?: number; // aktuell berechnet
  stock_value?: number;   // Bestand * unit_cost
};

export type CoverageRow = {
  sku: string;
  coverage_days: number;
};

/** EOQ/ROP/SS (bereits berechnet, hier nur gespiegelt) */
export type EOQRow = {
  sku: string;
  supplier?: string;
  unit_cost: number;
  annual_demand: number;
  order_cost: number;
  holding_rate: number; // per year (e.g., 0.25)
  leadtime_days: number;
  eoq?: number;
  safety_stock?: number;
  rop?: number;
  service_level?: number;
};

/** UI-Parameter-Änderung */
export type ParameterChange = {
  page: string;      // eoq, forecast, abc, upload, ...
  param: string;     // z.B. serviceLevel, orderCost, thresholdA, forecastMethod
  oldValue: any;
  newValue: any;
  timestamp: string; // ISO timestamp
};

/** Visualisierungs-Spec für den Workspace */
export type VizSpec =
  | { type: 'bar' | 'line'; x: string; y: string; series?: string; data: any[] }
  | { type: 'pie'; category: string; value: string; data: any[] }
  | { type: 'list'; items: Array<string> }
  | { type: 'table'; columns: string[]; rows: any[] };

/** Standard-Resultat eines Engine-Aufrufs */
export type SimResult = {
  title: string; // z.B. "Heute fällige Bestellungen" / "OOS-Risiko 30 Tage"
  kpis?: Record<string, number | string>;
  table?: { columns: string[]; rows: any[] };
  viz?: VizSpec;
  download?: { filename: string; mime: string; data: string }; // Base64 oder CSV-String
};

/** Agentic Memory: aus Chat/Simulation entstandene Erkenntnis */
export type Insight = {
  sku?: string;
  tag: string;        // z.B. 'optimization', 'parameter-change', 'risk'
  summary: string;    // kurze Begründung/Erkenntnis
  details?: any;      // optional: strukturierte Zusatzinfos (before/after etc.)
  timestamp: string;  // ISO timestamp
};

/** Reproduzierbarkeit: Snapshot eines Runs/Exports/Simulation */
export type RunSnapshot = {
  kind: string;       // z.B. 'export_orders', 'simulate_oos', 'optimize_sku'
  inputHash: string;  // Hash/ID der Inputparameter (außen berechnet)
  outputHash: string; // Hash/ID des Outputs (außen berechnet)
  timestamp: string;  // ISO timestamp
  sku?: string;       // optionaler Kontext
};

// --- Simulation / Planning Inputs (Routing-only; no new algorithms here) ---
export type SimInput =
  | { kind: 'coverage_window'; sku: string; days: number }
  | { kind: 'oos_risk'; sku: string; days: number; runs?: number } // MC default runs=500 later
  | { kind: 'orders_due_today' }
  | { kind: 'capital_at_risk'; topN?: number }
  | { kind: 'abc_overview' }
  | { kind: 'optimize_sku'; sku: string }; // planning helper, uses existing data only
