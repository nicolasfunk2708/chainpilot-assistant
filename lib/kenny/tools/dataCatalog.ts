# ==============================
# File: lib/kenny/tools/dataCatalog.ts
# ==============================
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
  async run(ctx: KennyContext): Promise<KennyResult> {
    const snapshot: Record<string, any> = {};
    for (const k of SAFE_KEYS) snapshot[k] = safeReadLS(k);
    return { ok: true, message: "snapshot", data: snapshot };
  },
};