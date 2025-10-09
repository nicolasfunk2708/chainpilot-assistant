// fix: replace invalid header comment for compatibility with TypeScript
// ==============================
// File: lib/kenny/agent.ts
// ==============================
import type { KennyContext, KennyTool, KennyThought, KennyResult, KennyToolCall } from "./types";
import { KENNY_SYSTEM_PROMPT } from "./prompts/system";
import { uiBridgeTool } from "./tools/uiBridge";
import { dataCatalog } from "./tools/dataCatalog";
import { forecastTool } from "./tools/forecast";
import { inventoryTool } from "./tools/inventory";
import { simulateTool } from "./tools/simulate";
import { exportTool } from "./tools/export";
import { explainTool } from "./tools/explain";
import { memoryTool } from "./tools/memory";

// fix: ensure TOOLKIT only contains valid KennyTool implementations
const TOOLKIT: Record<string, KennyTool> = Object.fromEntries([
  uiBridgeTool,
  dataCatalog,
  forecastTool,
  inventoryTool,
  simulateTool,
  exportTool,
  explainTool,
  memoryTool,
].map(t => [t.name, t]));

export class KennyAgent {
  ctx: KennyContext;
  constructor(ctx?: Partial<KennyContext>) {
    this.ctx = {
      mode: (ctx?.mode ?? "advisor"),
      flags: { demo: !!ctx?.flags?.demo, verbose: !!ctx?.flags?.verbose },
      storage: ctx?.storage ?? {},
      emit: ctx?.emit ?? ((name, detail) => window.dispatchEvent(new CustomEvent(name, { detail }))),
    };
  }

  system() { return KENNY_SYSTEM_PROMPT; }

  async plan(intent: string): Promise<KennyThought> {
    // Very simple planner: choose tools by keywords (non-invasive)
    const steps = [] as any[];
    const lower = intent.toLowerCase();
    if (/(abc|risk|klasse|coverage)/.test(lower)) steps.push({ id: "dc", label: "Daten prüfen", tool: "dataCatalog" });
    if (/(forecast|prognose|fan|p50|p90)/.test(lower)) steps.push({ id: "fc", label: "Forecast lesen", tool: "forecast" });
    if (/(eoq|rop|order|bestell)/.test(lower)) steps.push({ id: "inv", label: "Bestellvorschläge lesen", tool: "inventory" });
    if (/(sim|szenario|what-if|risiko)/.test(lower)) steps.push({ id: "sim", label: "Simulation anstoßen", tool: "simulate", params: { horizon: 60 } });
    steps.push({ id: "ux", label: "Ergebnis visualisieren", tool: "uiBridge", params: { toast: { type: "info", text: "Kenny hat Ergebnisse vorbereitet." } } });
    return { plan: steps };
  }

  async act(calls: KennyToolCall[]): Promise<KennyResult[]> {
    const results: KennyResult[] = [];
    for (const call of calls) {
      const tool = TOOLKIT[call.tool];
      if (!tool) {
        results.push({ ok: false, message: `Tool not found: ${call.tool}` });
        continue;
      }
      const res = await tool.run(this.ctx, call.params);
      results.push(res);
    }
    return results;
  }

  async reflect(results: KennyResult[]): Promise<KennyResult> {
    // Summarize non-invasively
    const ok = results.every(r => r.ok);
    const info = results.map(r => r.message).join(" | ");
    return { ok, message: `Kenny reflect: ${info}` };
  }

  async handleIntent(intent: string): Promise<{ thought: KennyThought; results: KennyResult[]; final: KennyResult }>{
    const thought = await this.plan(intent);
    const results = await this.act(thought.plan.map(s => ({ tool: s.tool!, params: s.params })));
    const final = await this.reflect(results);
    return { thought, results, final };
  }
}
