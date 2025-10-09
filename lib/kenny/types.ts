// fix: normalize header comment for TypeScript tooling
// ==============================
// File: lib/kenny/types.ts
// ==============================
export type KennyMode = "advisor" | "pilot";

export type KennyGoal = {
  id: string;
  title: string;
  description?: string;
  createdAt: number;
};

export type KennyPlanStep = {
  id: string;
  label: string;
  tool?: string;
  params?: Record<string, any>;
};

export type KennyResult = {
  ok: boolean;
  message: string;
  data?: any;
  metrics?: Record<string, number>;
  downloads?: { label: string; href: string; mime?: string }[];
};

export type KennyContext = {
  mode: KennyMode;
  flags: {
    demo: boolean;
    verbose: boolean;
  };
  // Non-invasive: read-only snapshot from localStorage
  // (we never mutate existing cp.* keys unless explicitly asked)
  storage: Partial<Record<string, any>>;
  // lightweight event dispatcher (respects existing cp:* events)
  emit: (name: string, detail?: any) => void;
};

export type KennyToolCall = {
  tool: string;
  params?: Record<string, any>;
};

export interface KennyTool {
  name: string;
  description: string;
  run(ctx: KennyContext, params?: Record<string, any>): Promise<KennyResult>;
}

export type KennyThought = {
  plan: KennyPlanStep[];
  notes?: string;
};
