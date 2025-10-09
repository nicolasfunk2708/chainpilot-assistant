// fix: use TypeScript-compatible header comments
// ==============================
// File: lib/kenny/tools/dataCatalog.ts
// ==============================
import type { KennyContext, KennyResult } from "../types";

const SAFE_KEYS = [
  "cp.rows",
  "cp.mapping",
  "cp.analysis.ready",
  "cp.abc.thresholds",
  "cp.forecast.config",
  "cp.forecast.future",
  "cp.eoq.config",
  "cp.eoq.results",
];

function safeReadLS(key: string) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export const dataCatalog = {
  name: "dataCatalog",
  description: "Read-only snapshot of important ChainPilot storage keys.",
  async run(_ctx: KennyContext): Promise<KennyResult> { // fix: context unused but kept for API compatibility
    const snapshot: Record<string, any> = {};
    for (const k of SAFE_KEYS) snapshot[k] = safeReadLS(k);
    return { ok: true, message: "snapshot", data: snapshot };
  },
};
