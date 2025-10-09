// fix: replace hash header with TypeScript comment for lint compliance
// ==============================
// File: lib/kenny/tools/explain.ts
// (Formats existing data into explainable cards; purely presentational)
// ==============================
import type { KennyContext, KennyResult } from "../types";

export const explainTool = {
  name: "explain",
  description: "Produce explainable summaries based on existing app data (read-only).",
  async run(ctx: KennyContext, params: Record<string, any> = {}): Promise<KennyResult> {
    const { topic, metrics } = params;
    // fix: invoke helper directly to avoid runtime TypeError
    const text = buildExplanation(topic, metrics);
    return { ok: true, message: "explain:ready", data: { text } };
  },
};

function buildExplanation(topic?: string, metrics?: Record<string, number>): string {
  // Keep neutral, audit-friendly tone; numbers come from app.
  const parts: string[] = [];
  if (topic) parts.push(`Thema: ${topic}`);
  if (metrics) {
    const lines = Object.entries(metrics).map(([k, v]) => `• ${k}: ${typeof v === "number" ? v.toFixed(2) : v}`);
    parts.push("Kennzahlen:\n" + lines.join("\n"));
  }
  parts.push("Begründung: Basierend auf den vorhandenen Forecast-/Policy-Daten wurde diese Empfehlung abgeleitet. Keine neuen Berechnungen durchgeführt.");
  return parts.join("\n\n");
}
