"use client";
import React, { createContext, useContext } from "react";

type AgentMessage = { role: "user" | "assistant"; content: string };
type AgentContext = {
  send: (msg: string) => Promise<void>;
  busy: boolean;
  messages: AgentMessage[];
};

const Ctx = createContext<AgentContext>({
  send: async () => {},
  busy: false,
  messages: [],
});

export function NoopAgentProvider({ children }: { children: React.ReactNode }) {
  return <Ctx.Provider value={useContext(Ctx)}>{children}</Ctx.Provider>;
}

export function useAgent() {
  return useContext(Ctx);
}
