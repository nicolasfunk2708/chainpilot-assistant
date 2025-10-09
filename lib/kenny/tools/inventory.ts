# ==============================
# File: lib/kenny/tools/inventory.ts
# (Stub: reads EOQ/ROP suggestions if present; NO new math)
# ==============================
import type { KennyContext, KennyResult } from "../types";

export const inventoryTool = {
  name: "inventory",
  description: "Read existing EOQ/ROP and order suggestions from localStorage if present.",
  async run(ctx: KennyContext): Promise<KennyResult> {
    const eoq = tryRead("cp.eoq.results") || tryRead("cp.orders.proposals");
    return { ok: true, message: "inventory:read", data: { eoq } };
  },
};

function tryRead(key: string) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}