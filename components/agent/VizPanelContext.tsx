"use client";
import React, { createContext, useContext, useState } from "react";
import type { VizSpec } from "@/kenny-engine/types";

type Ctx = {
  spec: VizSpec | null;
  setSpec: (s: VizSpec | null) => void;
};

const VizCtx = createContext<Ctx | null>(null);

export function VizPanelProvider({ children }: { children: React.ReactNode }) {
  const [spec, setSpec] = useState<VizSpec | null>(null);
  return <VizCtx.Provider value={{ spec, setSpec }}>{children}</VizCtx.Provider>;
}

export function useVizPanel() {
  const ctx = useContext(VizCtx);
  if (!ctx) throw new Error("useVizPanel must be used within VizPanelProvider");
  return ctx;
}
