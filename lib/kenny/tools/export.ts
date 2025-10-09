// fix: convert header to valid comment
// ==============================
// File: lib/kenny/tools/export.ts
// ==============================
import type { KennyContext, KennyResult } from "../types";

export const exportTool = {
  name: "export",
  description: "Trigger existing CSV/XLSX export flows via events.",
  async run(_ctx: KennyContext, params: Record<string, any> = {}): Promise<KennyResult> { // fix: context unused
    window.dispatchEvent(new CustomEvent("cp:kenny:export", { detail: params }));
    return { ok: true, message: "export:requested" };
  },
};
