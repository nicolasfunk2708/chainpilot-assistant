// fix: normalize header comment for TypeScript parsing
// ==============================
// File: lib/kenny/tools/forecast.ts
// (Stub: reads existing forecast artifacts; does *not* change methods)
// ==============================
import type { KennyContext, KennyResult } from "../types";

export const forecastTool = {
  name: "forecast",
  description: "Read existing forecast outputs (fan charts, future points) from localStorage.",
  async run(_ctx: KennyContext, _params: Record<string, any> = {}): Promise<KennyResult> { // fix: unused parameters retained for signature
    const future = tryRead("cp.forecast.future");
    const config = tryRead("cp.forecast.config");
    return { ok: true, message: "forecast:read", data: { config, future } };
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
