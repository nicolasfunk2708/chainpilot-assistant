export type ViewKey = 'upload' | 'forecast' | 'abc' | 'coverage' | 'eoq';

const isoNow = () => new Date().toISOString();

export async function mirrorIngest(view: ViewKey, rows: any[]) {
  try {
    const r = await fetch('/api/kenny/ingest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: view, rows }),
    });
    if (!r.ok) console.warn('[kenny/mirror] ingest non-200', view, r.status);
  } catch (e) {
    console.warn('[kenny/mirror] ingest failed', view, e);
  }
}

export async function trackParam(page: string, param: string, oldValue: any, newValue: any) {
  try {
    const r = await fetch('/api/kenny/track', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ page, param, oldValue, newValue, timestamp: isoNow() }),
    });
    if (!r.ok) console.warn('[kenny/mirror] track non-200', page, param, r.status);
  } catch (e) {
    console.warn('[kenny/mirror] track failed', page, param, e);
  }
}

/** Optional: leichtes Debounce bei schnellen Slider-Änderungen */
let _t: any = null;
export function trackParamDebounced(page: string, param: string, oldValue: any, newValue: any, ms = 250) {
  if (_t) clearTimeout(_t);
  _t = setTimeout(() => trackParam(page, param, oldValue, newValue), ms);
}
