// ===============================================
// File: components/ChainPilotAssistant.tsx (FULL)
// ===============================================
'use client';

import React, { useMemo, useRef, useState, useEffect, useCallback } from 'react'; // fix: include useCallback for stable handlers
import { motion, AnimatePresence } from 'framer-motion';
import { VizPanelProvider, useVizPanel } from '@/components/agent/VizPanelContext';
import VizPanel from '@/components/agent/VizPanel';
import type { VizSpec } from '@/kenny-engine/types';
import { openPage, setFilter as cmdSetFilter, selectSKU as cmdSelectSKU, download as cmdDownload } from '@/lib/agent/commands';
import { toSimInputFromText } from '@/lib/agent/intent';

// ===== Types =====
type ToolCall = { id: string; type: 'function'; function: { name: string; arguments: string } };
type ChatMessage = {
  role: 'user' | 'assistant' | 'tool' | 'system';
  content: string;
  name?: string;
  tool_call_id?: string;
  tool_calls?: ToolCall[]; // for assistant messages
};

type SkuRow = {
  sku: string;
  supplier?: string;
  stock: number;
  price: number;
  add: number;
  value: number;
  cov: number;
  acv: number;
  class_: 'A' | 'B' | 'C';
  eoq?: number; ss?: number; rop?: number; orderNow?: boolean; orderQty?: number;
};

type KnowledgePack = {
  meta: { createdAt: string; abcA?: number; abcB?: number; pageContext?: string };
  kpis?: { skus: number; totalValue: number; medianCov: number; counts: { A: number; B: number; C: number } };
  thresholds?: { low?: { A: number; B: number; C: number }; excess?: { A: number; B: number; C: number } };
  topByACV?: Array<{ sku: string; acv: number; cov: number; class_: 'A' | 'B' | 'C'; supplier?: string }>;
  alerts?: { low?: Array<{ sku: string; cov: number; value: number }>; excess?: Array<{ sku: string; cov: number; value: number }> };
  suppliers?: Array<{ supplier: string; value: number; skus: number; A: number; B: number; C: number; low: number; excess: number }>;
};

type UICommand =
  | { type: 'openPage'; page: 'upload' | 'forecast' | 'abc' | 'eoq' }
  | { type: 'setFilter'; page: 'upload' | 'forecast' | 'abc' | 'eoq'; filter: Record<string, any> }
  | { type: 'selectSKU'; sku: string; page?: 'upload' | 'forecast' | 'abc' | 'eoq' }
  | { type: 'showViz'; spec: VizSpec }
  | { type: 'download'; filename: string; mime: string; data: string };

type AgentPayload = {
  message?: string;
  commands?: UICommand[];
  result?: {
    viz?: VizSpec;
    table?: { columns: string[]; rows: any[] };
    kpis?: Record<string, number | string>;
    download?: { filename: string; mime: string; data: string };
  };
  insights?: Array<{ summary: string; tag: string; timestamp: string }>;
};

type AgentResponse = AgentPayload & {
  message: { role: 'assistant'; content: string; tool_calls?: ToolCall[] };
};

declare global {
  interface Window {
    ChainPilotBridge?: {
      getSnapshot: () => any;
      actions?: {
        setFilter: (f: { sku?: string; abc?: ('A' | 'B' | 'C')[]; covMin?: number; covMax?: number; topN?: number; orderNow?: boolean | 'all' }) => void;
        undo?: () => void;
        redo?: () => void;
      };
      // neu:
      open?: () => void;
      say?: (text: string) => void;
      ask?: (text: string) => void;
    };
  }
}

// ===== Tools (OpenAI function-calling schema) =====
const tools = [
  { type: 'function', function: { name: 'getSku', description: 'Hole Detaildaten zu einer SKU', parameters: { type: 'object', properties: { sku: { type: 'string' } }, required: ['sku'] } } },
  { type: 'function', function: { name: 'listTop', description: 'Top-N Items nach Kennzahl', parameters: { type: 'object', properties: { metric: { type: 'string', enum: ['acv','value','covLow','covHigh'] }, n: { type: 'integer', minimum: 1, maximum: 100 } }, required: ['metric','n'] } } },
  { type: 'function', function: { name: 'searchSku', description: 'Fuzzy-Suche über SKUs', parameters: { type: 'object', properties: { query: { type: 'string' }, n: { type: 'integer', minimum: 1, maximum: 100 } }, required: ['query'] } } },
  { type: 'function', function: { name: 'getSupplier', description: 'Aggregierte Kennzahlen für einen Lieferanten', parameters: { type: 'object', properties: { name: { type: 'string' }, n: { type: 'integer', minimum: 1, maximum: 100 } }, required: ['name'] } } },
  { type: 'function', function: { name: 'setFilter', description: 'Steuert die UI-Filter (SKU/ABC/Coverage/TopN/Order?)', parameters: { type: 'object', properties: { sku: { type: 'string' }, abc: { type: 'array', items: { type: 'string', enum: ['A','B','C'] } }, covMin: { type: 'number' }, covMax: { type: 'number' }, topN: { type: 'integer', minimum: 1, maximum: 100 }, orderNow: { anyOf: [ { type: 'boolean' }, { enum: ['all'] } ] } } } } },
  { type: 'function', function: { name: 'undo', description: 'Macht den letzten UI-Filter rückgängig', parameters: { type: 'object', properties: {} } } },
  { type: 'function', function: { name: 'redo', description: 'Wiederholt den zuletzt rückgängig gemachten UI-Filter', parameters: { type: 'object', properties: {} } } },
] as const;

// ===== History repair: drop dangling tool_calls and unrelated tool messages =====
function repairHistory(history: ChatMessage[]): ChatMessage[] {
  const idToAssistantIndex = new Map<string, number>();
  const assistantToIds = new Map<number, Set<string>>();

  history.forEach((m, idx) => {
    if (m.role === 'assistant' && m.tool_calls && m.tool_calls.length) {
      const ids = new Set<string>();
      for (const tc of m.tool_calls) {
        if (tc && tc.id) {
          ids.add(tc.id);
          idToAssistantIndex.set(tc.id, idx);
        }
      }
      if (ids.size) assistantToIds.set(idx, ids);
    }
  });

  const responded = new Map<number, Set<string>>();
  history.forEach((m) => {
    if (m.role === 'tool' && m.tool_call_id && idToAssistantIndex.has(m.tool_call_id)) {
      const aIdx = idToAssistantIndex.get(m.tool_call_id)!;
      const set = responded.get(aIdx) ?? new Set<string>();
      set.add(m.tool_call_id);
      responded.set(aIdx, set);
    }
  });

  const validAssistants = new Set<number>();
  assistantToIds.forEach((ids, idx) => {
    const got = responded.get(idx) ?? new Set<string>();
    let all = true;
    ids.forEach((id) => { if (!got.has(id)) all = false; });
    if (all) validAssistants.add(idx);
  });

  const out: ChatMessage[] = [];
  history.forEach((m, idx) => {
    if (m.role === 'assistant' && m.tool_calls && m.tool_calls.length) {
      if (validAssistants.has(idx)) {
        out.push({
          role: 'assistant',
          content: m.content || '',
          tool_calls: m.tool_calls.map((tc) => ({ id: tc.id, type: 'function', function: { name: tc.function.name, arguments: tc.function.arguments } })) as any,
        });
      }
    } else if (m.role === 'tool') {
      const aIdx = m.tool_call_id ? idToAssistantIndex.get(m.tool_call_id) : undefined;
      if (aIdx !== undefined && validAssistants.has(aIdx)) {
        out.push({ role: 'tool', tool_call_id: m.tool_call_id, content: m.content } as any);
      }
    } else {
      out.push({ role: m.role, content: m.content } as any);
    }
  });

  return out;
}

// ===== Component =====
function ChainPilotAssistantInner({ context }: { context?: string }) {
  const { setSpec } = useVizPanel();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([
    { role: 'assistant', content: 'Hi! Ich kenne deine Analyse. Frag mich etwas — z. B. „Welche 5 SKUs binden das meiste Kapital?“' },
  ]);
  const [text, setText] = useState('Erkläre mir die ABC-Verteilung und zeige Low-Coverage > 21 Tage.');
  const inputRef = useRef<HTMLInputElement | null>(null);
  const messagesRef = useRef<HTMLDivElement | null>(null);

  // session memory in localStorage (repair on load)
  useEffect(() => {
    try {
      const s = localStorage.getItem('cp.assistant.history');
      if (s) {
        const raw = JSON.parse(s) as ChatMessage[];
        if (Array.isArray(raw) && raw.length) setMessages(repairHistory(raw));
      }
    } catch {}
  }, []);
  useEffect(() => {
    try { localStorage.setItem('cp.assistant.history', JSON.stringify(messages.filter(m=>m.role!=='tool'))); } catch {}
  }, [messages]);

  // auto scroll to bottom
  useEffect(() => { const el = messagesRef.current; if (el) el.scrollTop = el.scrollHeight; }, [messages]);

  // read snapshot when drawer opens or data likely changed
  const snapshot = useMemo(() => {
    void open; void messages.length; // fix: acknowledge dependencies for lint
    try { return window.ChainPilotBridge?.getSnapshot?.() ?? null; } catch { return null; }
  }, [open, messages.length]);

  // -------- Tool handlers (run on client against Bridge snapshot) --------
  const toolHandler = async (name: string, args: any) => {
    const snap = window.ChainPilotBridge?.getSnapshot?.();
    if (!snap) return { error: 'no-snapshot' };

    if (name === 'getSku') {
      const r = (snap.mappedRows as SkuRow[]).find((x: SkuRow) => x.sku === args.sku);
      return r || { error: 'not-found' };
    }
    if (name === 'listTop') {
      const rows: SkuRow[] = snap.mappedRows || [];
      let list = [...rows];
      if (args.metric === 'acv') list.sort((a, b) => b.acv - a.acv);
      if (args.metric === 'value') list.sort((a, b) => b.value - a.value);
      if (args.metric === 'covLow') list = rows.filter((r) => Number.isFinite(r.cov)).sort((a, b) => a.cov - b.cov);
      if (args.metric === 'covHigh') list = rows.filter((r) => Number.isFinite(r.cov)).sort((a, b) => b.cov - a.cov);
      return list.slice(0, Math.min(100, args.n || 10)).map(({ sku, acv, value, cov, class_ }) => ({ sku, acv, value, cov, class_ }));
    }
    if (name === 'searchSku') {
      const q = String(args.query || '').toLowerCase();
      const rows: SkuRow[] = snap.mappedRows || [];
      return rows.filter((r) => r.sku.toLowerCase().includes(q)).slice(0, Math.min(100, args.n || 10)).map(({ sku, acv, cov, class_, value }) => ({ sku, acv, cov, class_, value }));
    }
    if (name === 'getSupplier') {
      const target = String(args.name || '');
      const aggs = (snap.supplierAgg || []) as KnowledgePack['suppliers'];
      const agg = aggs?.find((g) => g.supplier === target);
      const rows: SkuRow[] = (snap.mappedRows || []).filter((r: SkuRow) => (r.supplier || '—') === target);
      const top = rows.sort((a, b) => b.value - a.value).slice(0, Math.min(100, args.n || 10)).map(({ sku, value, cov, acv, class_ }) => ({ sku, value, cov, acv, class_ }));
      return { agg, top };
    }
    if (name === 'setFilter') { window.ChainPilotBridge?.actions?.setFilter?.(args); return { ok: true }; }
    if (name === 'undo')      { window.ChainPilotBridge?.actions?.undo?.();     return { ok: true }; }
    if (name === 'redo')      { window.ChainPilotBridge?.actions?.redo?.();     return { ok: true }; }
    return { error: 'unknown-tool' };
  };

  const applyAgentPayload = useCallback(
    (payload?: AgentPayload | null) => {
      if (!payload) return;
      if (payload.result?.viz) {
        setSpec(payload.result.viz);
      }
      if (payload.result?.download) {
        const dl = payload.result.download;
        cmdDownload(dl.filename, dl.mime, dl.data);
      }
      if (Array.isArray(payload.commands)) {
        for (const command of payload.commands) {
          switch (command.type) {
            case 'showViz':
              setSpec(command.spec);
              break;
            case 'openPage':
              openPage(command.page);
              break;
            case 'setFilter':
              cmdSetFilter(command.page, command.filter || {});
              break;
            case 'selectSKU':
              cmdSelectSKU(command.page ?? 'eoq', command.sku);
              break;
            case 'download':
              cmdDownload(command.filename, command.mime, command.data);
              break;
            default:
              break;
          }
        }
      }
    },
    [setSpec]
  );

  const handleUserMessage = useCallback(
    async (text: string): Promise<string | null> => {
      const simInput = toSimInputFromText(text);

      if (!simInput && /orders due today|heute fällige bestellungen/i.test(text)) {
        const resp = await fetch('/api/kenny/export/orders', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ todayOnly: true }),
        });
        const { ok, result, error } = await resp.json();
        if (!ok) {
          throw new Error(error || 'Export fehlgeschlagen');
        }
        applyAgentPayload({ result });
        return result?.title || 'CSV-Export gestartet.';
      }

      if (!simInput) {
        return null;
      }

      const resp = await fetch('/api/kenny/simulate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(simInput),
      });
      const { ok, result, error } = await resp.json();
      if (!ok) {
        throw new Error(error || 'Simulation fehlgeschlagen');
      }
      applyAgentPayload({ result });
      return result?.title || 'Simulation abgeschlossen.';
    },
    [applyAgentPayload]
  );

  // -------- API loop (client orchestrates tool calls) --------
  const callAssistant = async (history: ChatMessage[]): Promise<AgentResponse> => {
    const knowledgePack = buildKnowledgePack();
    const clean = repairHistory(history);
    const payload = { messages: clean as any, tools, knowledgePack, pageContext: context };
    const res = await fetch('/api/assistant', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    let data: any = null;
    try { data = await res.json(); } catch {}
    if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
    const safeMessage = data?.message ?? { role: 'assistant', content: '' };
    return { ...data, message: safeMessage } as AgentResponse; // { message, ... }
  };

  const buildKnowledgePack = (): KnowledgePack => {
    const now = new Date().toISOString();
    if (!snapshot) return { meta: { createdAt: now, pageContext: context } } as KnowledgePack;
    const { mappedRows, kpis, lowCoverage, excessCoverage, supplierAgg, abcA, abcB, abcLow, abcExcess } = snapshot;
    const topByACV = [...(mappedRows ?? [])]
      .sort((a: SkuRow, b: SkuRow) => b.acv - a.acv)
      .slice(0, 200)
      .map((r: SkuRow) => ({ sku: r.sku, acv: r.acv, cov: r.cov, class_: r.class_, supplier: r.supplier }));
    return {
      meta: { createdAt: now, abcA, abcB, pageContext: context },
      kpis,
      thresholds: { low: abcLow, excess: abcExcess },
      topByACV,
      alerts: {
        low:    (lowCoverage    ?? []).slice(0, 200).map((r: SkuRow) => ({ sku: r.sku, cov: r.cov, value: r.value })),
        excess: (excessCoverage ?? []).slice(0, 200).map((r: SkuRow) => ({ sku: r.sku, cov: r.cov, value: r.value })),
      },
      suppliers: (supplierAgg ?? []).slice(0, 200),
    } as KnowledgePack;
  };

  // typewriter effect
  const typeOut = (full: string) => new Promise<void>((resolve) => {
    const step = Math.max(1, Math.floor(full.length / 80));
    let i = 0;
    const id = setInterval(() => {
      i = Math.min(i + step, full.length);
      setMessages((m) => {
        const copy = [...m];
        const last = copy[copy.length - 1];
        if (last && last.role === 'assistant') last.content = full.slice(0, i);
        return copy;
      });
      if (i >= full.length) { clearInterval(id); resolve(); }
    }, 16);
  });

  const onSend = useCallback(async () => { // fix: stabilize handler for hook dependencies
    const content = text.trim();
    if (!content || busy) return;
    setText('');
    setErrMsg(null);
    setBusy(true);

    let hist: ChatMessage[] = [...messages, { role: 'user', content }];
    setMessages(hist);

    try {
      const handledResponse = await handleUserMessage(content);
      if (handledResponse) {
        const finalMessage: ChatMessage = { role: 'assistant', content: handledResponse };
        hist = [...hist, finalMessage];
        setMessages(hist);
        return;
      }
      while (true) {
        const response = await callAssistant(hist);
        applyAgentPayload(response);
        const message = response.message || { role: 'assistant', content: '', tool_calls: [] };
        if (message.tool_calls && message.tool_calls.length) {
          const plainAssistant: ChatMessage = {
            role: 'assistant',
            content: message.content || '',
            tool_calls: (message.tool_calls || []).map((tc: any) => ({
              id: tc.id,
              type: 'function',
              function: { name: tc.function.name, arguments: tc.function.arguments },
            })) as any,
          };
          const toolMsgs: ChatMessage[] = [];
          for (const tc of message.tool_calls) {
            const args = safeParseJSON(tc.function.arguments);
            const result = await toolHandler(tc.function.name, args);
            toolMsgs.push({ role: 'tool', tool_call_id: tc.id, content: JSON.stringify(result) });
          }
          hist = [...hist, plainAssistant as any, ...toolMsgs];
          setMessages(hist);
          continue;
        } else {
          const finalMsg = { role: 'assistant', content: '' } as ChatMessage;
          hist = [...hist, finalMsg];
          setMessages(hist);
          await typeOut(message.content || '');
          break;
        }
      }
    } catch (_err: any) { // fix: align unused error variable with lint rule
      const msg = _err?.message || 'Unbekannter Fehler';
      setErrMsg(msg);
      setMessages((m) => [...m, { role: 'assistant', content: 'Fehler: ' + msg }]);
    } finally {
      setBusy(false);
      setTimeout(() => inputRef.current?.focus(), 0);
    }
  }, [text, busy, messages, handleUserMessage, callAssistant, toolHandler, typeOut, applyAgentPayload]);

  const quick = [
    'Welche 10 SKUs binden das meiste Kapital?',
    'Zeig mir Low Coverage unter 21 Tagen und filtere die Tabelle.',
    'Erkläre mir die ABC-Verteilung in einem Satz.',
    'Welche Lieferanten haben die meisten Low-Coverage-Artikel?',
  ];

  const reset = () => {
    const init: ChatMessage[] = [
      { role: 'assistant', content: 'Hi! Ich kenne deine Analyse. Frag mich etwas — z. B. „Welche 5 SKUs binden das meiste gebundene Kapital?“' },
    ];
    setMessages(init);
    try { localStorage.setItem('cp.assistant.history', JSON.stringify(init)); } catch {}
  };

  // --------- NEU: Bridge-Methoden open / say / ask ---------
  useEffect(() => {
    const prev = (window as any).ChainPilotBridge ?? {};

    (window as any).ChainPilotBridge = {
      ...prev,                 // getSnapshot & actions aus ChainPilotV1 beibehalten
      open: () => setOpen(true),

      // nur Assistant-Bubble anzeigen (keine LLM-Runde)
      say: (t: string) => {
        if (!t) return;
        setOpen(true);
        setMessages((m) => [...m, { role: 'assistant', content: t }]);
      },

      // optional: programmatisch eine User-Frage senden
      ask: (t: string) => {
        if (!t?.trim()) return;
        setOpen(true);
        setText(t);
        setTimeout(() => { onSend(); }, 0);
      },
    };

    return () => { (window as any).ChainPilotBridge = prev; };
  }, [onSend]);

  return (
    <>
      <motion.button
        onClick={() => setOpen((v) => !v)}
        whileHover={{ scale: 1.04 }}
        whileTap={{ scale: 0.98 }}
        className="fixed bottom-6 right-6 z-50 rounded-full px-5 py-3 shadow-xl hover:shadow-2xl bg-gradient-to-r from-purple-400 to-violet-600 text-white font-semibold"
      >
        {open ? 'Assistant schließen' : 'Assistant öffnen'}
      </motion.button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 20 }}
            transition={{ type: 'spring', stiffness: 260, damping: 22 }}
            className="fixed bottom-24 right-6 z-50 w-[420px] max-h-[75vh] backdrop-blur-md bg-[#0e0f15]/70 border border-[#2a2d3f] rounded-2xl shadow-2xl flex flex-col"
          >
            <div className="px-4 py-3 border-b border-[#1f2130] flex items-center justify-between">
              <div className="font-semibold">ChainPilot Assistant</div>
              <div className="text-xs opacity-70 flex items-center gap-2">
                <span>OpenAI via /api/assistant</span>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#11131d] border border-[#2a2d3f]">
                  <motion.span className="w-2 h-2 rounded-full bg-green-400" animate={{ scale: [1, 1.2, 1] }} transition={{ repeat: Infinity, duration: 1.2 }} />
                  <span className="text-[10px] text-green-300">{snapshot ? 'verbunden' : 'keine Bridge'}</span>
                </span>
              </div>
            </div>

            <div className="px-3 py-2 flex items-center gap-2 border-b border-[#1f2130] bg-[#0b0c15]/60">
              <button onClick={reset} className="text-xs px-2 py-1 rounded border border-[#2a2d3f]">Chat zurücksetzen</button>
              {errMsg && <div className="text-[12px] text-red-300">{errMsg}</div>}
            </div>

            <div ref={messagesRef} className="flex-1 overflow-auto px-3 py-2 space-y-2">
              {messages.filter((m) => m.role !== 'tool').map((m, i) => (
                <div key={i} className={`text-sm leading-relaxed ${m.role === 'user' ? 'text-white' : 'text-gray-200'}`}>
                  <MessageBubble role={m.role} content={m.content} />
                </div>
              ))}
              {busy && (
                <div className="text-sm text-gray-300">
                  <div className="px-3 py-2 rounded-xl inline-block max-w-[90%] bg-gradient-to-b from-purple-500/20 to-violet-700/10 border border-[#3a2d6d]">
                    <span className="inline-flex gap-1 items-center">
                      <motion.span className="w-2 h-2 rounded-full bg-gray-300" animate={{ opacity: [0.2, 1, 0.2] }} transition={{ repeat: Infinity, duration: 1.2, ease: 'easeInOut' }} />
                      <motion.span className="w-2 h-2 rounded-full bg-gray-300" animate={{ opacity: [0.2, 1, 0.2] }} transition={{ repeat: Infinity, duration: 1.2, ease: 'easeInOut', delay: 0.2 }} />
                      <motion.span className="w-2 h-2 rounded-full bg-gray-300" animate={{ opacity: [0.2, 1, 0.2] }} transition={{ repeat: Infinity, duration: 1.2, ease: 'easeInOut', delay: 0.4 }} />
                    </span>
                  </div>
                </div>
              )}
            </div>

            <div className="px-3 pb-2 flex flex-wrap gap-2">
              {quick.map((q) => (
                <button key={q} onClick={() => setText(q)} className="text-xs px-2 py-1 rounded border border-[#2a2d3f] bg-[#0e0f15]/60 hover:border-purple-500 hover:shadow-[0_0_0_1px_rgba(168,85,247,0.25)] transition">
                  {q}
                </button>
              ))}
            </div>

            <div className="p-3 border-t border-[#1f2130] flex items-center gap-2 bg-[#0b0c15]/60 backdrop-blur">
              <input
                ref={inputRef}
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => (e.key === 'Enter' ? onSend() : undefined)}
                placeholder="Frag mich etwas…"
                className="flex-1 bg-[#0b0c15] border border-[#1f2130] rounded px-3 py-2 text-sm"
              />
              <motion.button whileHover={{ scale: 1.03 }} whileTap={{ scale: 0.98 }} onClick={onSend} disabled={busy} className="px-3 py-2 rounded bg-gradient-to-r from-purple-400 to-violet-600 text-white text-sm font-semibold disabled:opacity-50">
                {busy ? '…' : 'Senden'}
              </motion.button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}

// ===== Helpers =====
function safeParseJSON(s: string) { try { return JSON.parse(s); } catch { return {}; } }

function MessageBubble({ role, content }: { role: 'user'|'assistant'|'system'|'tool'; content: string }) {
  const isUser = role === 'user';
  const hasCode = /```[\s\S]*?```/.test(content);
  if (!hasCode) {
    return (
      <div className={`px-3 py-2 rounded-xl inline-block max-w-[90%] shadow-sm ${isUser ? 'bg-[#1a1c28] border border-[#2a2d3f]' : 'bg-gradient-to-b from-purple-500/30 to-violet-700/20 border border-[#3a2d6d]'} }`}>
        {content}
      </div>
    );
  }
  const parts: Array<{ type: 'text'|'code'; value: string; lang?: string }> = [];
  const re = /```(\w+)?\n([\s\S]*?)```/g;
  let lastIndex = 0; let m: RegExpExecArray | null;
  while ((m = re.exec(content))) {
    if (m.index > lastIndex) parts.push({ type: 'text', value: content.slice(lastIndex, m.index) });
    parts.push({ type: 'code', value: m[2], lang: m[1] });
    lastIndex = re.lastIndex;
  }
  if (lastIndex < content.length) parts.push({ type: 'text', value: content.slice(lastIndex) });

  return (
    <div className={`px-0 py-0 inline-block max-w-[90%] ${isUser ? '' : ''}`}>
      {parts.map((p, i) => p.type === 'text' ? (
        <div key={i} className={`px-3 py-2 rounded-xl shadow-sm ${isUser ? 'bg-[#1a1c28] border border-[#2a2d3f]' : 'bg-gradient-to-b from-purple-500/30 to-violet-700/20 border border-[#3a2d6d]'} mb-1`}>{p.value}</div>
      ) : (
        <div key={i} className="relative mb-2">
          <pre className="text-xs overflow-auto max-h-64 bg-[#0f1020] border border-[#2a2d3f] rounded-xl p-3"><code>{p.value}</code></pre>
          <button
            onClick={() => navigator.clipboard.writeText(p.value)}
            className="absolute top-2 right-2 text-[11px] px-2 py-1 rounded border border-[#2a2d3f] bg-[#0b0c15]/80 hover:border-purple-500"
          >Copy</button>
        </div>
      ))}
    </div>
  );
}

export default function ChainPilotAssistant(props: { context?: string }) {
  return (
    <VizPanelProvider>
      <div className="w-full h-full grid grid-cols-1 md:grid-cols-[1fr_minmax(360px,520px)] bg-transparent">
        <section className="min-h-0">
          <ChainPilotAssistantInner {...props} />
        </section>
        <VizPanel />
      </div>
    </VizPanelProvider>
  );
}
