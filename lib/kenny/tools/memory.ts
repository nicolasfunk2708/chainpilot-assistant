// fix: convert header comment to valid syntax
// ==============================
// File: lib/kenny/tools/memory.ts
// ==============================
import type { KennyContext, KennyResult } from "../types";

const MEM_KEY = "cp.kenny.mem";

function readMem() {
  try { return JSON.parse(localStorage.getItem(MEM_KEY) || "{}"); } catch { return {}; }
}
function writeMem(obj: any) {
  try { localStorage.setItem(MEM_KEY, JSON.stringify(obj)); } catch {}
}

export const memoryTool = {
  name: "memory",
  description: "Lightweight notes for Kenny (non-destructive, separate namespace).",
  async run(_ctx: KennyContext, params: Record<string, any> = {}): Promise<KennyResult> { // fix: context unused in memory tool
    const { op = "get", key, value } = params;
    const mem = readMem();
    if (op === "set" && key) { mem[key] = value; writeMem(mem); }
    if (op === "clear") { writeMem({}); }
    return { ok: true, message: "memory:" + op, data: mem };
  },
};
