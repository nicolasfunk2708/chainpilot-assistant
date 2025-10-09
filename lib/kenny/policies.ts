// fix: convert header to TypeScript comment to satisfy lint rules
// ==============================
// File: lib/kenny/policies.ts
// ==============================
import type { KennyContext, KennyResult } from "./types";

export const KennyPolicies = {
  confirmRequired(action: string, summary?: string) {
    // All potentially state-changing actions require explicit confirmation via UI.
    // We signal through a custom event that existing Assistant UI can render.
    const detail = { action, summary };
    window.dispatchEvent(new CustomEvent("cp:kenny:confirm", { detail }));
  },
  ensureReadOnly(_ctx: KennyContext): KennyResult | null { // fix: parameter unused but kept for signature
    // Guardrail: never mutate core cp.* keys here.
    // If a tool tries to write, it must go through a dedicated, confirmed path in UI.
    return null;
  },
};
