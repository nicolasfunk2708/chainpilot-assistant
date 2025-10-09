// fix: replace invalid header comment
// ==============================
// File: lib/kenny/tools/simulate.ts
// (Stub: uses existing analysis ready-flag to decide if sim is available; triggers a UI event only)
// ==============================
import type { KennyContext, KennyResult } from "../types";

export const simulateTool = {
  name: "simulate",
  description: "Request the app to run its existing simulation via event (no new math).",
  async run(_ctx: KennyContext, params: Record<string, any> = {}): Promise<KennyResult> { // fix: context unused but kept for API parity
    // non-invasive: signal the app to run whatever simulation it already has
    window.dispatchEvent(new CustomEvent("cp:kenny:simulate", { detail: params }));
    return { ok: true, message: "simulation:requested" };
  },
};
