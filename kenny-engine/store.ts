import 'server-only';
import fs from 'fs';
import path from 'path';
import {
  ViewKey,
  ParameterChange,
  Insight,
  RunSnapshot,
} from './types';

type ViewsShape = Record<ViewKey, any[]>;

type ParamsShape = {
  history: ParameterChange[];
};

type MemoryShape = {
  insights: Insight[];
};

type RunsShape = {
  runs: RunSnapshot[];
};

const DIR =
  process.env.KENNY_STORE_DIR && process.env.KENNY_STORE_DIR.trim().length
    ? process.env.KENNY_STORE_DIR.trim()
    : '/tmp';
const FILE_VIEWS = path.join(DIR, 'kenny-store.json');
const FILE_PARAMS = path.join(DIR, 'kenny-params.json');
const FILE_MEMORY = path.join(DIR, 'kenny-memory.json');
const FILE_RUNS = path.join(DIR, 'kenny-runs.json');

const defaultViews: ViewsShape = {
  upload: [],
  forecast: [],
  abc: [],
  coverage: [],
  eoq: [],
};
const defaultParams: ParamsShape = { history: [] };
const defaultMemory: MemoryShape = { insights: [] };
const defaultRuns: RunsShape = { runs: [] };

function ensureFiles() {
  try {
    if (!fs.existsSync(DIR)) fs.mkdirSync(DIR, { recursive: true });
  } catch {}
  if (!fs.existsSync(FILE_VIEWS)) fs.writeFileSync(FILE_VIEWS, JSON.stringify(defaultViews), 'utf-8');
  if (!fs.existsSync(FILE_PARAMS)) fs.writeFileSync(FILE_PARAMS, JSON.stringify(defaultParams), 'utf-8');
  if (!fs.existsSync(FILE_MEMORY)) fs.writeFileSync(FILE_MEMORY, JSON.stringify(defaultMemory), 'utf-8');
  if (!fs.existsSync(FILE_RUNS)) fs.writeFileSync(FILE_RUNS, JSON.stringify(defaultRuns), 'utf-8');
}

function readJSON<T>(file: string, fallback: T): T {
  try {
    const raw = fs.readFileSync(file, 'utf-8');
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJSON<T>(file: string, data: T) {
  fs.writeFileSync(file, JSON.stringify(data), 'utf-8');
}

ensureFiles();

// ---------- Views ----------
export function upsertView<T>(key: ViewKey, rows: T[]): { ok: true; saved: number } {
  const views = readJSON<ViewsShape>(FILE_VIEWS, defaultViews);
  views[key] = Array.isArray(rows) ? rows : [];
  writeJSON(FILE_VIEWS, views);
  return { ok: true, saved: views[key].length };
}

export function readView<T = any>(key: ViewKey, filters?: Record<string, any>): T[] {
  const views = readJSON<ViewsShape>(FILE_VIEWS, defaultViews);
  const data: any[] = views[key] ?? [];
  if (!filters || typeof filters !== 'object') return data as T[];

  const match = (row: any, f: Record<string, any>) => {
    for (const k of Object.keys(f)) {
      const cond = f[k];
      const val = row?.[k];
      if (cond && typeof cond === 'object') {
        if ('gte' in cond && !(val >= cond.gte)) return false;
        if ('lte' in cond && !(val <= cond.lte)) return false;
        if ('in' in cond && Array.isArray(cond.in) && !cond.in.includes(val)) return false;
        if ('eq' in cond && val !== cond.eq) return false;
      } else if (val !== cond) {
        return false;
      }
    }
    return true;
  };

  return data.filter((r) => match(r, filters)) as T[];
}

// ---------- Parameters ----------
export function logParameterChange(change: ParameterChange): void {
  const params = readJSON<ParamsShape>(FILE_PARAMS, defaultParams);
  params.history.push(change);
  writeJSON(FILE_PARAMS, params);
}

export function getParameterHistory(page?: string): ParameterChange[] {
  const params = readJSON<ParamsShape>(FILE_PARAMS, defaultParams);
  if (!page) return params.history;
  return params.history.filter((h) => h.page === page);
}

/** Liefert den letzten bekannten Zustand je Parametername (pageübergreifend) */
export function getCurrentParameters(): Record<string, any> {
  const params = readJSON<ParamsShape>(FILE_PARAMS, defaultParams);
  const latest = new Map<string, ParameterChange>();
  for (const p of params.history) {
    const key = `${p.param}`;
    const prev = latest.get(key);
    if (!prev || new Date(prev.timestamp) < new Date(p.timestamp)) {
      latest.set(key, p);
    }
  }
  const out: Record<string, any> = {};
  latest.forEach((v, k) => {
    out[k] = v.newValue;
  });
  return out;
}

// ---------- Agentic Memory ----------
export function addInsight(i: Insight): void {
  const mem = readJSON<MemoryShape>(FILE_MEMORY, defaultMemory);
  mem.insights.push(i);
  writeJSON(FILE_MEMORY, mem);
}

export function listInsights(filter?: { sku?: string; tag?: string; since?: string }): Insight[] {
  const mem = readJSON<MemoryShape>(FILE_MEMORY, defaultMemory);
  let arr = mem.insights.slice();
  if (filter?.sku) arr = arr.filter((x) => x.sku === filter.sku);
  if (filter?.tag) arr = arr.filter((x) => x.tag === filter.tag);
  if (filter?.since) {
    const t = new Date(filter.since).getTime();
    arr = arr.filter((x) => new Date(x.timestamp).getTime() >= t);
  }
  return arr;
}

// ---------- Run Snapshots ----------
export function addRunSnapshot(s: RunSnapshot): void {
  const runs = readJSON<RunsShape>(FILE_RUNS, defaultRuns);
  runs.runs.push(s);
  writeJSON(FILE_RUNS, runs);
}

export function listRunSnapshots(filter?: { kind?: string; sku?: string; since?: string }): RunSnapshot[] {
  const runs = readJSON<RunsShape>(FILE_RUNS, defaultRuns);
  let arr = runs.runs.slice();
  if (filter?.kind) arr = arr.filter((x) => x.kind === filter.kind);
  if (filter?.sku) arr = arr.filter((x) => x.sku === filter.sku);
  if (filter?.since) {
    const t = new Date(filter.since).getTime();
    arr = arr.filter((x) => new Date(x.timestamp).getTime() >= t);
  }
  return arr;
}
