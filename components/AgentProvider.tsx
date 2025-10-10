// =============================================
// components/AgentProvider.tsx — Kenny vNext client orchestrator
// - Sendet reichhaltigen Kontext + empfängt Kommandos
// - Support für 'render' + Follow-up-Kontext
// =============================================
'use client'

import React, { createContext, useCallback, useContext, useMemo } from 'react'

export type AgentCommand =
  | { type: 'open'; path: string }
  | {
      type: 'setFilter'
      abc?: string[]
      sku?: string
      orderNow?: boolean
      supplier?: string
      topN?: number
      coverageMin?: number
      coverageMax?: number
      dateFrom?: string
      dateTo?: string
      sortBy?: string
      sortDir?: 'asc' | 'desc'
    }
  | { type: 'setParam'; scope: 'eoq' | 'forecast' | 'abc' | 'global'; key: string; value: any }
  | { type: 'toast'; level?: 'info' | 'success' | 'warning' | 'error'; message: string }
  | { type: 'notify'; message: string; ctaHref?: string; ctaLabel?: string }
  | { type: 'render'; spec: any }
  | { type: 'simulate'; payload: any }

type AgentContextType = {
  run: (
    prompt: string,
    opts?: { sessionId?: string }
  ) => Promise<{ summary: string; commands: AgentCommand[] } | null>
}

const AgentContext = createContext<AgentContextType | null>(null)

function readJSON<T = any>(key: string, fallback: any = null): T | null {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return fallback
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

function buildEOQSnapshot() {
  const rows = (readJSON<any[]>('cp.eoq.results', []) || []) as any[]
  const slim = rows.slice(0, 200).map(r => ({
    sku: r.sku, supplier: r.supplier ?? null, abc: r.abc ?? null,
    onHand: r.onHand ?? 0, muPerDay: r.muPerDay ?? 0, coverDays: r.coverDays ?? null,
    reorderNow: !!r.reorderNow, unitCost: r.unitCost ?? 0, leadTimeDays: r.leadTimeDays ?? 0,
    eoqRounded: r.eoqRounded ?? 0, moq: r.moq ?? 0,
  }))
  return { count: rows.length, sample: slim }
}

function buildParamsSnapshot() {
  // Follow-up kann unter cp.global.agent.followup (Bridge) oder cp.agent.followup (alt) liegen
  const agentFollowup =
    readJSON('cp.global.agent.followup', null) ??
    readJSON('cp.agent.followup', null)

  return {
    eoq: {
      serviceLevelPct: readJSON<number>('cp.eoq.serviceLevelPct'),
      adminCost: readJSON<number>('cp.eoq.adminCost'),
      storageCostPct: readJSON<number>('cp.eoq.storageCostPct'),
      minCov: {
        mode: readJSON<string>('cp.eoq.minCov.mode'),
        A: readJSON<number>('cp.eoq.minCov.A'),
        B: readJSON<number>('cp.eoq.minCov.B'),
        C: readJSON<number>('cp.eoq.minCov.C'),
      },
      filters: readJSON('cp.eoq.filters', {}),
    },
    abc: {
      thresholds: readJSON('cp.abc.thresholds', { A: 80, B: 95 }),
      summary: readJSON('cp.abc.summary', null),
    },
    forecast: {
      config: readJSON('cp.forecast.config', null),
      horizonDays: readJSON<any>('cp.forecast.config', {})?.horizonDays ?? null,
    },
    agent: {
      followup: agentFollowup,
    },
  }
}

function collectContext(): string {
  const ctx = {
    meta: { app: 'ChainPilot', locale: 'de-DE', version: 'agent-vNext' },
    abc: readJSON('cp.abc.summary', null),
    eoq: buildEOQSnapshot(),
    params: buildParamsSnapshot(),
  }
  return JSON.stringify(ctx)
}

function dispatchCommand(cmd: AgentCommand) {
  if (cmd.type === 'open') {
    window.dispatchEvent(new CustomEvent('cp:kenny:open', { detail: { open: cmd.path } }))
    return
  }
  if (cmd.type === 'setFilter') {
    window.dispatchEvent(new CustomEvent('cp:kenny:setFilter', { detail: cmd }))
    return
  }
  if (cmd.type === 'setParam') {
    window.dispatchEvent(new CustomEvent('cp:kenny:setParam', { detail: cmd }))
    return
  }
  if (cmd.type === 'toast') {
    window.dispatchEvent(new CustomEvent('cp:kenny:toast', { detail: cmd }))
    return
  }
  if (cmd.type === 'notify') {
    window.dispatchEvent(new CustomEvent('cp:kenny:notify', {
      detail: { message: cmd.message, cta: cmd.ctaHref ? { href: cmd.ctaHref, label: cmd.ctaLabel || 'Öffnen' } : undefined }
    }))
    return
  }
  if (cmd.type === 'render') {
    window.dispatchEvent(new CustomEvent('cp:kenny:render', { detail: { spec: (cmd as any).spec } }))
    return
  }
  if (cmd.type === 'simulate') {
    window.dispatchEvent(new CustomEvent('cp:whatif:prompt', { detail: cmd.payload || {} }))
    return
  }
}

function shouldAllowUiCommands(prompt: string) {
  const p = prompt.trim().toLowerCase()
  if (!p) return false
  const commandVerbs = /(öffne|open|navigate|zeige|filter|setze|stell|justier|ändere|sortier|navigate|geh[e]?|set filter|set param)/
  const questionMarkers = /(wer|was|warum|wieso|wie|wann|wieviel|wieviele|\?|erklär|erläut|hilfe|hilfe?)/ // heuristics
  if (commandVerbs.test(p)) return true
  if (questionMarkers.test(p)) return false
  if (/^set\s+/.test(p) || /^zeige\s+/.test(p) || /^filtere\s+/.test(p)) return true
  return false
}

export default function AgentProvider({ children }: { children: React.ReactNode }) {
  const run = useCallback(
    async (prompt: string, opts?: { sessionId?: string }) => {
      try {
        const body = { prompt, context: collectContext(), sessionId: opts?.sessionId }
        const res = await fetch('/api/agent', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        })
        if (!res.ok) throw new Error('Agent endpoint error')
        const json = (await res.json()) as { summary: string; commands: AgentCommand[] }

        const allowUi = shouldAllowUiCommands(prompt)
        const commands = (json.commands || []).filter((cmd) => {
          if (!allowUi && (cmd.type === 'open' || cmd.type === 'setFilter' || cmd.type === 'setParam')) {
            console.warn('[Kenny] Ignoriere UI-Command, da die Eingabe als Q&A erkannt wurde:', cmd)
            return false
          }
          return true
        })

        for (const cmd of commands) {
          try {
            dispatchCommand(cmd)
          } catch (err) {
            console.warn('[Kenny] Command dispatch fehlgeschlagen:', cmd, err)
          }
        }

        const hasNotify = commands.some((c) => c.type === 'notify')
        if (json.summary && !hasNotify) {
          window.dispatchEvent(new CustomEvent('cp:kenny:notify', {
            detail: { message: json.summary, cta: { href: '/abc', label: 'Zur Analyse' } },
          }))
        }
        json.commands = commands
        return json
      } catch (error) {
        console.warn('[Kenny] Agent call fehlgeschlagen:', error)
        window.dispatchEvent(new CustomEvent('cp:kenny:toast', {
          detail: { level: 'error', message: 'Kenny-Agent fehlgeschlagen.' },
        }))
        return null
      }
    },
    []
  )

  const value = useMemo<AgentContextType>(() => ({ run }), [run])

  React.useEffect(() => {
    const handler = (e: Event) => {
      const detail: any = (e as CustomEvent).detail || {}
      const prompt: string =
        detail.prompt || 'Analysiere die aktuelle Lage und schlage die 3 wichtigsten nächsten Schritte vor.'
      run(prompt, { sessionId: detail.sessionId }).catch((err) => {
        console.warn('[Kenny] Trigger via event fehlgeschlagen:', err)
      })
    }
    window.addEventListener('cp:agent:run', handler as any)
    window.addEventListener('kenny:run', handler as any)
    return () => {
      window.removeEventListener('cp:agent:run', handler as any)
      window.removeEventListener('kenny:run', handler as any)
    }
  }, [run])

  return <AgentContext.Provider value={value}>{children}</AgentContext.Provider>
}

export function useAgent() {
  const ctx = useContext(AgentContext)
  if (!ctx) throw new Error('useAgent must be used within <AgentProvider>')
  return ctx
}
