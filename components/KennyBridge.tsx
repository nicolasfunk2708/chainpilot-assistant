'use client'
// fix: mark KennyBridge as client component and replace invalid header
// =============================================================
// MINIMAL WIRING (Assistant) – nicht invasiv
// =============================================================
// File: components/KennyBridge.tsx
// (Kleine Hilfskomponente, die in den bestehenden Assistant eingebunden wird)
import React from "react";
import { KennyAgent } from "@/lib/kenny/agent";
import type { KennyMode } from "@/lib/kenny/types";

export type KennyBridgeProps = {
  enabled?: boolean;
  mode?: KennyMode;
  onOutput?: (payload: { thought: any; results: any; final: any }) => void;
};

export default function KennyBridge({ enabled = true, mode = "advisor", onOutput }: KennyBridgeProps) {
  const agentRef = React.useRef<KennyAgent | null>(null);
  React.useEffect(() => {
    if (!enabled) return;
    agentRef.current = new KennyAgent({ mode });
  }, [enabled, mode]);

  React.useEffect(() => {
    if (!enabled) return;
    const handler = async (e: any) => {
      const intent = e?.detail?.intent as string;
      if (!intent || !agentRef.current) return;
      const out = await agentRef.current.handleIntent(intent);
      onOutput?.(out);
      window.dispatchEvent(new CustomEvent("cp:kenny:output", { detail: out }));
    };
    window.addEventListener("cp:kenny:intent", handler as any);
    return () => window.removeEventListener("cp:kenny:intent", handler as any);
  }, [enabled, onOutput]); // fix: track onOutput dependency for effect

  return null; // UI-neutral
}
