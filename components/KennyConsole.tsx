'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { buildWhatIfUrl, getActiveSimulationFilters } from '@/lib/utils/filters';

type Msg = { id: string; role: 'user' | 'kenny'; text: string; ts: number };

const readJSON = <T,>(key: string, fallback: T): T => {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
};
const writeJSON = (key: string, val: any) => {
  try { localStorage.setItem(key, JSON.stringify(val)); } catch {}
};
const dispatch = (name: string, detail?: any) => {
  try { window.dispatchEvent(new CustomEvent(name, { detail })); } catch {}
};

export default function KennyConsole() {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [abcSummary, setAbcSummary] = useState<any>(() => readJSON('cp.abc.summary', null));
  const listRef = useRef<HTMLDivElement | null>(null);

  // Pull ABC summary live
  useEffect(() => {
    const pull = () => setAbcSummary(readJSON('cp.abc.summary', null));
    pull();
    const onSum = () => pull();
    // fix: capture storage listener for proper cleanup
    const onStorage = (e: StorageEvent) => { if (e.key === 'cp.abc.summary') pull(); };
    window.addEventListener('cp:abc:summary', onSum as EventListener);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('cp:abc:summary', onSum as EventListener);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  useEffect(() => {
    if (!listRef.current) return;
    listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [msgs, open]);

  // --- intent helpers (mini NLU by regex) -------------------------
  function normalizeNumber(s?: string) {
    if (!s) return NaN;
    // accept "97", "97.5", "97,5", "€120", "25%"
    const cleaned = s.replace(/[^\d,\.]/g, '').replace(',', '.');
    return Number(cleaned);
  }

  function reply(text: string) {
    setMsgs((m) => [...m, { id: crypto.randomUUID(), role: 'kenny', text, ts: Date.now() }]);
  }
  function logUser(text: string) {
    setMsgs((m) => [...m, { id: crypto.randomUUID(), role: 'user', text, ts: Date.now() }]);
  }

  // Apply EOQ params and notify listeners
  function setServiceLevel(pct: number) {
    const v = Math.max(80, Math.min(99.5, pct));
    writeJSON('cp.eoq.serviceLevelPct', v);
    dispatch('cp:eoq:param:changed');
    reply(`Servicelevel auf ${v.toFixed(1)}% gesetzt.`);
  }
  function setAdminCost(eur: number) {
    const v = Math.max(0, eur);
    writeJSON('cp.eoq.adminCost', v);
    dispatch('cp:eoq:param:changed');
    reply(`Admin Cost per Order auf €${v.toFixed(0)} gesetzt.`);
  }
  function setStorageCost(pct: number) {
    const v = Math.max(0, Math.min(100, pct));
    writeJSON('cp.eoq.storageCostPct', v);
    dispatch('cp:eoq:param:changed');
    reply(`Storage Cost auf ${v.toFixed(1)}% gesetzt.`);
  }
  function setMinCoverage(mode: 'coverage' | 'ltfactor', A?: number, B?: number, C?: number) {
    writeJSON('cp.eoq.minCov.mode', mode);
    if (Number.isFinite(A)) writeJSON('cp.eoq.minCov.A', Number(A));
    if (Number.isFinite(B)) writeJSON('cp.eoq.minCov.B', Number(B));
    if (Number.isFinite(C)) writeJSON('cp.eoq.minCov.C', Number(C));
    dispatch('cp:eoq:param:changed');
    const fmt = (x?: number) => (Number.isFinite(x!) ? String(x) : '—');
    reply(
      `Mindest-Coverage (${mode === 'coverage' ? 'Tage' : '× LT'}) gesetzt · A:${fmt(A)} B:${fmt(B)} C:${fmt(C)}.`
    );
  }
  async function startSimulation(forcedServiceLevel?: number) {
    reply('Starte Servicelevel-Simulation…');
    try {
      const filters = getActiveSimulationFilters()
      const baseServicePct = readJSON<number>('cp.eoq.serviceLevelPct', 95)
      const payload: Record<string, any> = {
        serviceLevel: forcedServiceLevel ?? (baseServicePct / 100),
      }
      if (filters) payload.filters = filters
      const res = await fetch('/api/simulation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const json = await res.json()
      if (!json.ok) throw new Error(json.error || 'Simulation failed')
      const baseline = json.baseline ?? json.kpis ?? json.result
      if (!baseline) throw new Error('Simulation response missing baseline')
      const fillRate = Number(baseline.fillRate ?? 0)
      const fillPct = fillRate > 1 ? fillRate : fillRate * 100
      const summaryParts = [
        `Fill Rate ${fillPct.toFixed(1)} %`,
        `Backorders ${Number(baseline.expectedBackorders ?? 0).toFixed(1)}`,
        `Safety Stock ${Number(baseline.safetyStock ?? 0).toFixed(1)}`,
        `ROP ${Number(baseline.reorderPoint ?? 0).toFixed(1)}`,
      ]
      const metaFiltersRaw = json.meta?.filtersUsed
      const metaFilters = metaFiltersRaw && !(metaFiltersRaw as any).all
        ? {
            supplierIds: Array.isArray(metaFiltersRaw.supplierIds) ? metaFiltersRaw.supplierIds : undefined,
            skuIds: Array.isArray(metaFiltersRaw.skuIds) ? metaFiltersRaw.skuIds : undefined,
          }
        : undefined
      const activeFilters = filters ?? metaFilters
      const filterInfo = (() => {
        if (!activeFilters) return ''
        const bits: string[] = []
        if (activeFilters.supplierIds?.length) bits.push(`Sup=${activeFilters.supplierIds.join(',')}`)
        if (activeFilters.skuIds?.length) bits.push(`SKU=${activeFilters.skuIds.join(',')}`)
        return bits.length ? `Filter: ${bits.join(' · ')}` : ''
      })()
      const inputLevel = json.inputs?.serviceLevel ?? payload.serviceLevel
      const link = buildWhatIfUrl(activeFilters ?? undefined, { serviceLevel: inputLevel })
      const message = ['Simulation fertig', summaryParts.join(' · '), filterInfo, `Open in What-If Studio: ${link}`]
        .filter(Boolean)
        .join(' · ')
      reply(message)
      const detail = { ...json, filtersUsed: activeFilters ?? { all: true } }
      window.dispatchEvent(new CustomEvent('cp:simulation:result', { detail }))
    } catch (error: any) {
      reply(`Simulation fehlgeschlagen: ${error?.message || 'Unbekannter Fehler'}`)
    }
  }

  type Filters = {
    supplier?: string;
    abc?: string[]; // we support single currently
    sku?: string;
    orderNow?: boolean;
  };
  function setFilters(f: Filters) {
    // Persist optional bridge state (not required, but handy)
    writeJSON('cp.eoq.filters', f);
    dispatch('cp:filters:changed', f);
    const bits = [
      f.supplier ? `Supplier=${f.supplier}` : null,
      f.abc?.length ? `ABC=${f.abc.join(',')}` : null,
      f.sku ? `SKU=${f.sku}` : null,
      f.orderNow ? `Nur „Jetzt bestellen“` : null,
    ].filter(Boolean);
    reply(`Filter aktualisiert${bits.length ? ' · ' + bits.join(' · ') : ''}.`);
  }

  // --- NL command parser ------------------------------------------
  function handleCommand(raw: string) {
    const text = raw.trim();
    if (!text) return;

    // Normalization helpers
    const t = text.toLowerCase();

    // QUICK: navigation hints (optional)
    if (/\beoq\b/.test(t)) {
      dispatch('cp:navigate', { page: 'eoq' }); // deine Shell kann darauf reagieren
      reply('Wechsle (Signal) zur EOQ-Seite.');
    }
    if (/\babc\b/.test(t) && /seite|page|öffne|zeige/.test(t)) {
      dispatch('cp:navigate', { page: 'abc' });
      reply('Wechsle (Signal) zur ABC-Seite.');
    }

    // Service level
    let m = t.match(/service(level)?[^0-9]*([0-9]+([,.][0-9])?)/);
    if (m) {
      const v = normalizeNumber(m[2]);
      if (Number.isFinite(v)) {
        setServiceLevel(v);
        startSimulation(v / 100);
      }
      return;
    }

    // Admin cost
    m = t.match(/(admin|bestell|order).*?(cost|kosten)[^0-9]*([0-9]+([,.][0-9]+)?)/);
    if (m) {
      const v = normalizeNumber(m[3]);
      if (Number.isFinite(v)) setAdminCost(v);
      return;
    }

    // Storage cost %
    m = t.match(/(storage|lager).*?(cost|kosten).*(%|prozent)?[^0-9]*([0-9]+([,.][0-9]+)?)/);
    if (m) {
      const v = normalizeNumber(m[4]);
      if (Number.isFinite(v)) setStorageCost(v);
      return;
    }

    // Mindest-Coverage mode
    if (/lead.?time.*faktor|lt.?faktor/.test(t)) {
      setMinCoverage('ltfactor');
      return;
    }
    if (/cover(age)?.*tage|tage.*cover(age)?/.test(t)) {
      setMinCoverage('coverage');
      return;
    }

    // Mindest-Coverage Werte
    // Beispiele: "min coverage A 10 B 7 C 3", "A=1.5x LT, B=1x LT, C=0.5x LT"
    if (/min.*cover|mindest.*cover|safety.*policy/.test(t)) {
      const mode = /x\s*lt|lt.*faktor/.test(t) ? 'ltfactor' : 'coverage';
      const a = t.match(/a[^0-9]*([0-9]+([,.][0-9]+)?)/);
      const b = t.match(/b[^0-9]*([0-9]+([,.][0-9]+)?)/);
      const c = t.match(/c[^0-9]*([0-9]+([,.][0-9]+)?)/);
      setMinCoverage(
        mode,
        a ? normalizeNumber(a[1]) : undefined,
        b ? normalizeNumber(b[1]) : undefined,
        c ? normalizeNumber(c[1]) : undefined
      );
      return;
    }

    // Filter: ABC
    m = t.match(/\bclass|abc\b.*?(a|b|c)\b/);
    if (m) {
      setFilters({ abc: [m[1].toUpperCase()] });
      return;
    }

    // Filter: Supplier … (nimmt das Wort nach "supplier" / "lieferant")
    m = t.match(/(supplier|lieferant)\s*[:= ]\s*([^\s,;]+)/);
    if (m) {
      setFilters({ supplier: m[2] });
      return;
    }

    // Filter: SKU … (nimmt das Wort nach "sku")
    m = t.match(/\bsku\s*[:= ]\s*([^\s,;]+)/);
    if (m) {
      setFilters({ sku: m[1] });
      return;
    }

    // Nur „Jetzt bestellen“
    if (/jetzt\s*bestellen|order\s*now/.test(t)) {
      setFilters({ orderNow: true });
      return;
    }
    if (/alle\s*anzeigen|reset\s*filter|filter\s*zurück/.test(t)) {
      setFilters({ orderNow: false, abc: [], supplier: '', sku: '' } as any);
      return;
    }

    // Simulation starten
    if (/simulation.*start|start.*simulation|recalc|neu berechnen/.test(t)) {
      startSimulation();
      return;
    }

    if (t.startsWith('simulate')) {
      const match = t.match(/(\d{2,3})\s*%/)
      if (match) {
        const lvl = Math.min(99.9, Math.max(50, Number(match[1]))) / 100
        startSimulation(lvl)
      } else {
        startSimulation();
      }
      return;
    }

    if (/servicelevel.*what[-\s]*if|what[-\s]*if.*service|what[-\s]*if.*simulation/.test(t)) {
      try {
        const matchPercent = t.match(/(\d{2,3})\s*%/)
        if (matchPercent) {
          const lvl = Math.min(99.9, Math.max(50, Number(matchPercent[1]))) / 100
          startSimulation(lvl)
        } else {
          startSimulation()
        }
        window.dispatchEvent(new CustomEvent('cp:whatif:prompt', { detail: { prompt: text } }));
        reply('Starte What-If Simulation…');
      } catch {
        reply('Konnte das What-If Studio nicht öffnen.');
      }
      return;
    }

    // Fallback
    reply('Ich habe den Befehl nicht eindeutig erkannt. Beispiele: "Servicelevel 97%", "Admin Cost 120", "Storage Cost 25%", "Min Coverage A 15 B 10 C 5", "ABC A", "Supplier ACME", "SKU 4711", "Nur jetzt bestellen", "Simulation starten".');
  }

  function onSubmit(e?: React.FormEvent) {
    e?.preventDefault();
    const raw = input.trim();
    if (!raw) return;
    logUser(raw);
    setInput('');
    handleCommand(raw);
  }

  // Quick chips
  const quicks = [
    { label: 'ABC A', run: () => setFilters({ abc: ['A'] }) },
    { label: 'Nur jetzt bestellen', run: () => setFilters({ orderNow: true }) },
    { label: 'Servicelevel 97%', run: () => setServiceLevel(97) },
    { label: 'Storage 25%', run: () => setStorageCost(25) },
    { label: 'Sim starten', run: () => startSimulation() },
  ];

  const kpis = useMemo(() => {
    if (!abcSummary) return null;
    const total = abcSummary?.totals?.skus ?? null;
    const acv = abcSummary?.totals?.acv ?? null;
    const mix = abcSummary?.mix ?? null;
    return { total, acv, mix };
  }, [abcSummary]);

  return (
    <>
      {/* Floating toggle */}
      <button
        onClick={() => setOpen((v) => !v)}
        className="fixed bottom-5 right-5 z-50 rounded-full px-4 py-2 bg-gradient-to-r from-[#824DFF] to-[#AA7BFF] text-white shadow-[0_10px_30px_-10px_rgba(130,77,255,0.7)]"
        title="Kenny öffnen"
      >
        Kenny
      </button>

      {/* Panel */}
      {open && (
        <div className="fixed bottom-20 right-5 z-50 w-[360px] max-h-[70vh] rounded-2xl border border-white/10 bg-[#0b0b10] text-white shadow-2xl ring-1 ring-white/10 overflow-hidden">
          {/* Header */}
          <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between">
            <div className="font-semibold">Kenny Console</div>
            <button onClick={() => setOpen(false)} className="text-white/60 hover:text-white">✕</button>
          </div>

          {/* ABC snapshot */}
          <div className="px-4 py-3 border-b border-white/10 text-xs text-white/70">
            <div className="mb-1">ABC Snapshot</div>
            {kpis ? (
              <div className="flex items-center gap-3 text-white/80">
                <span>SKUs: {kpis.total?.toLocaleString('de-DE')}</span>
                <span>ACV ges.: {Number(kpis.acv||0).toLocaleString('de-DE',{style:'currency',currency:'EUR',maximumFractionDigits:0})}</span>
                {kpis.mix && (
                  <span>A/B/C: {kpis.mix.A}/{kpis.mix.B}/{kpis.mix.C}</span>
                )}
              </div>
            ) : (
              <div className="text-white/50">Noch keine ABC-Daten gespeichert.</div>
            )}
          </div>

          {/* Quick actions */}
          <div className="px-3 py-2 flex flex-wrap gap-2 border-b border-white/10">
            {quicks.map((q) => (
              <button key={q.label} onClick={q.run}
                className="rounded-full px-2.5 py-1 text-xs bg-white/10 text-white/80 hover:bg-white/15">
                {q.label}
              </button>
            ))}
          </div>

          {/* Messages */}
          <div ref={listRef} className="px-3 py-3 space-y-2 overflow-auto" style={{ maxHeight: '38vh' }}>
            {msgs.map(m => (
              <div key={m.id}
                   className={`text-sm leading-5 ${m.role==='user' ? 'text-white' : 'text-white/80'}`}>
                <span className={`inline-block px-2 py-1 rounded-xl ${m.role==='user' ? 'bg-white/10' : 'bg-white/5'}`}>
                  {m.text}
                </span>
              </div>
            ))}
            {msgs.length === 0 && (
              <div className="text-xs text-white/50">
                Beispiele: „Servicelevel 97%“, „Admin Cost 120“, „Storage Cost 25%“, „Min Coverage A 15 B 10 C 5“, „ABC A“, „Supplier ACME“, „SKU 4711“, „Nur jetzt bestellen“, „Simulation starten“.
              </div>
            )}
          </div>

          {/* Input */}
          <form onSubmit={onSubmit} className="p-3 border-t border-white/10 flex items-center gap-2">
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Schreib Kenny einen Befehl…"
              className="flex-1 rounded-xl bg-white/10 text-white px-3 py-2 text-sm ring-1 ring-white/15 focus:outline-none focus:ring-2 focus:ring-[#824DFF]"
            />
            <button
              type="submit"
              className="rounded-xl px-3 py-2 text-sm font-semibold bg-gradient-to-r from-[#824DFF] to-[#AA7BFF]">
              Senden
            </button>
          </form>
        </div>
      )}
    </>
  );
}
