import type { SimInput } from "@/kenny-engine/types";

export function toSimInputFromText(text: string): SimInput | null {
  const t = (text || "").trim().toLowerCase();

  let m = t.match(/^optimi[sz]e (sku|bestand) ([a-z0-9\-\._]+)/i);
  if (m) return { kind: "optimize_sku", sku: m[2] };

  if (t.startsWith("optimize capital") || t.includes("kapital optimieren")) {
    return { kind: "capital_at_risk", topN: 10 };
  }

  m = t.match(/capital at risk.*?top\s+(\d+)/i);
  if (m) return { kind: "capital_at_risk", topN: Number(m[1]) || 5 };

  if (t.includes("abc overview") || t.includes("abc-verteilung")) {
    return { kind: "abc_overview" };
  }

  if (t.includes("orders due today") || t.includes("heute fällige bestellungen")) {
    return null;
  }

  m = t.match(/coverage\s+(\d+)\s+days.*?(sku|artikel)\s+([a-z0-9\-\._]+)/i);
  if (m) return { kind: "coverage_window", days: Number(m[1]), sku: m[3] };

  m = t.match(/oos\s+risk.*?(sku|artikel)\s+([a-z0-9\-\._]+).*?(\d+)\s+days/i);
  if (m) return { kind: "oos_risk", sku: m[2], days: Number(m[3]) };

  return null;
}
