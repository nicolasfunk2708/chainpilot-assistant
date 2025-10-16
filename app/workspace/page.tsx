'use client'

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { runAgentTask, type AgentPrompt, type AgentResponse } from '@/lib/agent/core'
import { hasDataset } from '@/lib/data/manager'
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, Tooltip, CartesianGrid, Legend } from 'recharts'

type ChatMessage = {
  id: string
  role: 'user' | 'agent'
  text: string
}

type PendingAction = NonNullable<AgentResponse['actions']>[number]
type Visual = NonNullable<AgentResponse['visuals']>[number]

const TOGGLE_KEY = 'cp.workspace.tools'

type WorldSignal = {
  id: string
  kind: string
  region?: string
  supplierId?: string
  skuId?: string
  from: string
  to?: string
  magnitude?: number
  notes?: string
  source: string
}

type WorldEffects = {
  demandAdjPct: number
  leadTimeAdjDays: number
  holdingCostAdjPct: number
  riskScoreDelta: number
  notes: string[]
}

const WORLD_KIND_PRESETS: Record<string, string> = {
  holiday: 'Holiday',
  promo: 'Promo',
  port: 'Port',
  weather: 'Wetter',
  strike: 'Streik',
}

const TOOLS = [
  { href: '/forecast', label: 'Forecasting' },
  { href: '/abc', label: 'Stock-ABC & Coverage' },
  { href: '/eoq', label: 'EOQ & Reorder' },
]

function uuid() {
  return Math.random().toString(36).slice(2)
}

function VisualRenderer({ visual }: { visual: Visual }) {
  if (visual.kind === 'kpi') {
    const items = visual.payload?.items ?? []
    const chips = visual.payload?.chips ?? []
    return (
      <div className="rounded-3xl border border-white/10 bg-white/5 p-5 ring-1 ring-white/10">
        <div className="text-sm font-semibold text-white/70 mb-4">Key Metrics</div>
        <div className="grid grid-cols-2 gap-3">
          {items.map((item: any) => (
            <div key={item.label} className="rounded-2xl bg-white/5 px-3 py-4 ring-1 ring-white/10">
              <div className="text-xs uppercase tracking-wide text-white/50">{item.label}</div>
              <div className="mt-1 text-lg font-semibold text-white">{item.value}</div>
            </div>
          ))}
        </div>
        {chips.length ? (
          <div className="mt-4 flex flex-wrap gap-2">
            {chips.map((chip: any, idx: number) => (
              <span
                key={`${chip.label}-${idx}`}
                className="rounded-full border border-white/15 bg-white/5 px-3 py-1 text-xs text-white/70"
              >
                {chip.label}
              </span>
            ))}
          </div>
        ) : null}
      </div>
    )
  }

  if (visual.kind === 'table') {
    const columns = visual.payload?.columns ?? []
    const rows = visual.payload?.rows ?? []
    return (
      <div className="rounded-3xl border border-white/10 bg-white/5 ring-1 ring-white/10">
        {visual.payload?.title && (
          <div className="px-5 pt-4 text-sm font-semibold text-white/80">{visual.payload.title}</div>
        )}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[360px] text-sm text-white/80">
            <thead>
              <tr className="text-xs uppercase tracking-wide text-white/40">
                {columns.map((col: any) => (
                  <th key={col.key} className="px-5 py-3 text-left font-medium">
                    {col.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row: any, idx: number) => (
                <tr key={idx} className="border-t border-white/10">
                  {columns.map((col: any) => (
                    <td key={col.key} className="px-5 py-3">
                      {row[col.key] ?? '—'}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    )
  }

  if (visual.kind === 'chart') {
    const payload = visual.payload ?? {}
    const data = payload.data ?? []
    const xKey = payload.xKey ?? 'serviceLevel'
    const yKey = payload.yKey ?? 'inventoryValue'
    const secondaryKey = payload.secondaryKey
    const title = payload.title ?? 'Chart'
    return (
      <div className="rounded-3xl border border-white/10 bg-white/5 p-5 ring-1 ring-white/10">
        <div className="mb-4 text-sm font-semibold text-white/80">{title}</div>
        <div className="h-64">
          <ChartCard data={data} xKey={xKey} yKey={yKey} secondaryKey={secondaryKey} />
        </div>
      </div>
    )
  }

  return null
}

function ChartCard({ data, xKey, yKey, secondaryKey }: { data: any[]; xKey: string; yKey: string; secondaryKey?: string }) {
  if (!data.length) {
    return <div className="flex h-full items-center justify-center text-sm text-white/50">Keine Daten</div>
  }
  return (
    <ResponsiveContainer width="100%" height="100%">
      <LineChart data={data}>
        <CartesianGrid stroke="rgba(255,255,255,0.1)" strokeDasharray="3 3" />
        <XAxis dataKey={xKey} stroke="#A1A1AA" />
        <YAxis stroke="#A1A1AA" />
        <Tooltip
          contentStyle={{ background: '#0f0f15', borderRadius: '12px', border: '1px solid rgba(255,255,255,0.08)', color: 'white' }}
        />
        <Legend />
        <Line type="monotone" dataKey={yKey} stroke="#8B5CF6" strokeWidth={2} dot={false} />
        {secondaryKey ? <Line type="monotone" dataKey={secondaryKey} stroke="#38BDF8" strokeWidth={2} dot={false} /> : null}
      </LineChart>
    </ResponsiveContainer>
  )
}

export default function WorkspacePage() {
  const [datasetReady, setDatasetReady] = useState<boolean | null>(null)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [actions, setActions] = useState<PendingAction[]>([])
  const [visuals, setVisuals] = useState<Visual[]>([])
  const [followUps, setFollowUps] = useState<string[]>([])
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [showTools, setShowTools] = useState(false)
  const [worldSignals, setWorldSignals] = useState<WorldSignal[]>([])
  const [worldEffects, setWorldEffects] = useState<WorldEffects | null>(null)
  const [worldVisible, setWorldVisible] = useState(true)
  const [worldKinds, setWorldKinds] = useState<Record<string, boolean>>(() => {
    const entries: Record<string, boolean> = {}
    Object.keys(WORLD_KIND_PRESETS).forEach((kind) => { entries[kind] = true })
    return entries
  })
  const messagesEndRef = useRef<HTMLDivElement | null>(null)

  const scrollToBottom = useCallback(() => {
    if (!messagesEndRef.current) return
    messagesEndRef.current.scrollIntoView({ behavior: 'smooth' })
  }, [])

  const appendAgentMessage = useCallback((text: string) => {
    setMessages((prev) => [...prev, { id: uuid(), role: 'agent', text }])
    setTimeout(() => scrollToBottom(), 100)
  }, [scrollToBottom])

  const runAgent = useCallback(
    async (prompt: AgentPrompt, options: { silent?: boolean } = {}) => {
      setBusy(true)
      setError(null)
      try {
        if (!options.silent) {
          setMessages((prev) => [...prev, { id: uuid(), role: 'user', text: prompt.text }])
        }
        const response = await runAgentTask(prompt)
        appendAgentMessage(response.summary)
        setActions(response.actions ?? [])
        setVisuals(response.visuals ?? [])
        setFollowUps(response.followUps ?? [])
      } catch (err: any) {
        const message = err instanceof Error ? err.message : 'Agent task failed'
        setError(message)
        appendAgentMessage('Ups, das hat nicht geklappt. Bitte versuch es erneut.')
      } finally {
        setBusy(false)
      }
    },
    [appendAgentMessage],
  )

  useEffect(() => {
    if (typeof window === 'undefined') return
    try {
      const stored = localStorage.getItem(TOGGLE_KEY)
      setShowTools(stored === '1')
    } catch {
      setShowTools(false)
    }
  }, [])

  useEffect(() => {
    if (typeof window === 'undefined') return
    let ready = false
    try {
      ready = hasDataset()
    } catch {
      ready = false
    }
    setDatasetReady(ready)
    if (ready) {
      runAgent({ text: 'analyze' }, { silent: true }).catch((error) => {
      console.warn('[workspace] initial analyze failed:', error)
      })
    }
  }, [runAgent])

  useEffect(() => {
    if (!datasetReady) {
      setWorldSignals([])
      setWorldEffects(null)
      return
    }
    let cancelled = false
    fetch('/api/world')
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`World API ${res.status}`))))
      .then((json) => {
        if (cancelled) return
        setWorldSignals(Array.isArray(json?.signals) ? json.signals : [])
        setWorldEffects(json?.effects ?? null)
      })
      .catch((error) => {
        console.warn('[workspace] world signals failed:', error)
        if (!cancelled) {
          setWorldSignals([])
          setWorldEffects(null)
        }
      })
    return () => {
      cancelled = true
    }
  }, [datasetReady])

  useEffect(() => {
    scrollToBottom()
  }, [messages, scrollToBottom])

  const toggleTools = useCallback(() => {
    setShowTools((prev) => {
      const next = !prev
      try {
        localStorage.setItem(TOGGLE_KEY, next ? '1' : '0')
      } catch {
        /* ignore */
      }
      return next
    })
  }, [])

  const handleSubmit = useCallback(
    async (event: React.FormEvent) => {
      event.preventDefault()
      if (!input.trim() || busy) return
      const prompt: AgentPrompt = { text: input.trim() }
      setInput('')
      await runAgent(prompt)
    },
    [input, busy, runAgent],
  )

  const handleFollowUp = useCallback(
    async (text: string) => {
      setInput('')
      await runAgent({ text })
    },
    [runAgent],
  )

  const handleAction = useCallback(
    async (action: PendingAction) => {
      if (action.href) {
        window.location.href = action.href
        return
      }
      if (action.run) {
        await runAgent(action.run)
      }
    },
    [runAgent],
  )

  const memoizedVisuals = useMemo(() => visuals.map((visual) => <VisualRenderer key={visual.id} visual={visual} />), [visuals])
  const filteredWorldSignals = useMemo(() => {
    return worldSignals.filter((signal) => worldKinds[signal.kind] !== false)
  }, [worldSignals, worldKinds])
  const worldSummary = useMemo(() => {
    if (!worldEffects) return null
    const items = [] as string[]
    if (worldEffects.demandAdjPct) items.push(`Nachfrage ${(worldEffects.demandAdjPct * 100).toFixed(1)} %`)
    if (worldEffects.leadTimeAdjDays) items.push(`Lead Time ${worldEffects.leadTimeAdjDays.toFixed(1)} d`)
    if (worldEffects.holdingCostAdjPct) items.push(`Holding ${(worldEffects.holdingCostAdjPct * 100).toFixed(1)} %`)
    if (worldEffects.riskScoreDelta) items.push(`Risk Δ ${worldEffects.riskScoreDelta.toFixed(2)}`)
    return items.join(' · ')
  }, [worldEffects])

  const toggleWorldKind = useCallback((kind: string) => {
    setWorldKinds((prev) => ({ ...prev, [kind]: !prev[kind] }))
  }, [])

  if (datasetReady === false) {
    return (
      <div className="text-white">
        <header className="mb-8 flex flex-col gap-2">
          <h1 className="text-3xl font-semibold tracking-tight">Workspace</h1>
          <p className="text-white/60">Verbinde deine Daten, damit der Agent startklar ist, sobald er wieder aktiv ist.</p>
        </header>
        <div className="rounded-3xl border border-white/10 bg-gradient-to-br from-white/5 to-white/[0.02] p-10 text-center">
          <h2 className="text-2xl font-semibold text-white mb-2">Noch keine Daten geladen</h2>
          <p className="text-white/60 mb-6">
            Lade deine Excel/CSV-Datei hoch oder aktiviere einen Connector, um vorbereitet zu sein, wenn der Agent wieder Forecasts und Bestellvorschläge liefert.
          </p>
          <div className="flex justify-center gap-4">
            <Link
              href="/upload"
              className="rounded-full bg-[#824DFF] px-5 py-2.5 text-sm font-semibold text-white shadow hover:bg-[#6f3dff]"
            >
              Datei-Upload öffnen
            </Link>
            <Link
              href="/connect"
              className="rounded-full border border-white/20 px-5 py-2.5 text-sm font-semibold text-white/80 hover:text-white"
            >
              Connector aktivieren
            </Link>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="text-white">
      <header className="mb-8 flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-3xl font-semibold tracking-tight">Workspace</h1>
            <p className="text-white/60">Chat links · Insights rechts. Der ChainPilot Agent analysiert und steuert deine Supply Chain (aktuell deaktiviert).</p>
          </div>
          <button
            type="button"
            onClick={toggleTools}
            className={`inline-flex items-center gap-2 rounded-full border border-white/15 px-4 py-2 text-sm transition ${
              showTools ? 'bg-white/10 text-white' : 'text-white/70 hover:text-white hover:bg-white/5'
            }`}
          >
            <span className="h-2 w-2 rounded-full bg-[#8B5CF6] shadow-[0_0_0_3px_rgba(139,92,246,0.25)]" />
            Show underlying tools
            <span className={`inline-flex h-5 w-10 items-center rounded-full bg-white/10 p-0.5 ${showTools ? 'justify-end' : 'justify-start'}`}>
              <span className={`h-4 w-4 rounded-full bg-white transition ${showTools ? 'translate-x-0' : ''}`} />
            </span>
          </button>
        </div>
      </header>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        <section className="xl:col-span-7 2xl:col-span-8">
          <div className="flex flex-col rounded-3xl border border-white/10 bg-white/5 p-6 ring-1 ring-white/10 min-h-[540px]">
            <div className="mb-4 flex items-center justify-between text-xs uppercase tracking-wide text-white/40">
              <span>Conversational Agent</span>
              {busy ? <span className="animate-pulse text-white/60">Denke …</span> : null}
            </div>
            <div className="flex-1 space-y-4 overflow-y-auto pr-2" style={{ maxHeight: '420px' }}>
              {messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`rounded-2xl px-4 py-3 shadow ${
                    msg.role === 'user' ? 'self-end bg-[#8B5CF6]/30 text-white' : 'bg-black/40 text-white/90 backdrop-blur'
                  }`}
                >
                  <div className="text-xs uppercase tracking-wide text-white/40">
                    {msg.role === 'user' ? 'You' : 'Agent'}
                  </div>
                  <div className="mt-1 whitespace-pre-line text-sm leading-relaxed">{msg.text}</div>
                </div>
              ))}
              <div ref={messagesEndRef} />
            </div>

            {error ? (
              <div className="mt-4 rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-200">
                {error}
              </div>
            ) : null}

            {followUps.length ? (
              <div className="mt-4 flex flex-wrap gap-2">
                {followUps.map((follow) => (
                  <button
                    key={follow}
                    type="button"
                    onClick={() => handleFollowUp(follow)}
                    className="rounded-full border border-white/15 px-3 py-1 text-xs text-white/80 hover:bg-white/10"
                  >
                    {follow}
                  </button>
                ))}
              </div>
            ) : null}

            <form onSubmit={handleSubmit} className="mt-6 flex items-center gap-3">
              <input
                type="text"
                value={input}
                onChange={(event) => setInput(event.target.value)}
                placeholder="Der Agent ist aktuell deaktiviert. Bald kannst du hier wieder Fragen stellen…"
                className="flex-1 rounded-2xl border border-white/10 bg-black/60 px-4 py-3 text-sm text-white placeholder:text-white/40 focus:border-[#8B5CF6] focus:outline-none focus:ring-2 focus:ring-[#8B5CF6]/40"
                disabled={busy}
              />
              <button
                type="submit"
                disabled={busy || !input.trim()}
                className="inline-flex items-center gap-2 rounded-full bg-[#824DFF] px-4 py-2 text-sm font-semibold text-white shadow disabled:opacity-50"
              >
                <span>Senden</span>
                <span aria-hidden>↵</span>
              </button>
            </form>
          </div>

          {actions.length ? (
            <div className="mt-6 rounded-3xl border border-white/10 bg-white/5 p-5 ring-1 ring-white/10">
              <div className="mb-3 text-xs uppercase tracking-wide text-white/40">Aktionen</div>
              <div className="flex flex-wrap gap-3">
                {actions.map((action, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => handleAction(action)}
                    className="rounded-full border border-white/20 px-4 py-2 text-sm text-white/80 hover:bg-white/10"
                  >
                    {action.label}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </section>

        <aside className="xl:col-span-5 2xl:col-span-4 space-y-6">
          {datasetReady && worldSignals.length ? (
            <div className="rounded-3xl border border-white/10 bg-white/5 p-5 ring-1 ring-white/10">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-xs uppercase tracking-wide text-white/40">World Signals</div>
                  <div className="text-sm font-semibold text-white/80">Exogene Einflüsse</div>
                </div>
                <button
                  type="button"
                  onClick={() => setWorldVisible((prev) => !prev)}
                  className="rounded-full border border-white/15 px-3 py-1 text-xs text-white/70 hover:text-white"
                >
                  {worldVisible ? 'Hide' : 'Show'}
                </button>
              </div>
              {worldSummary ? (
                <div className="mt-2 text-xs text-white/60">{worldSummary}</div>
              ) : null}
              <div className="mt-4 flex flex-wrap gap-2">
                {Object.entries(WORLD_KIND_PRESETS).map(([kind, label]) => {
                  const active = worldKinds[kind] !== false
                  return (
                    <button
                      key={kind}
                      type="button"
                      onClick={() => toggleWorldKind(kind)}
                      className={`rounded-full border px-3 py-1 text-xs ${active ? 'border-[#8B5CF6]/60 bg-[#8B5CF6]/20 text-white' : 'border-white/15 text-white/50 hover:text-white/80'}`}
                    >
                      {label}
                    </button>
                  )
                })}
              </div>
              {worldVisible ? (
                <div className="mt-4 space-y-3 text-sm text-white/80">
                  {filteredWorldSignals.length ? (
                    filteredWorldSignals
                      .slice()
                      .sort((a, b) => a.from.localeCompare(b.from))
                      .map((signal) => (
                        <div key={signal.id} className="rounded-2xl border border-white/10 bg-black/30 p-3">
                          <div className="flex items-center justify-between text-xs uppercase tracking-wide text-white/50">
                            <span>{signal.kind}</span>
                            <span>{signal.from}{signal.to ? ` → ${signal.to}` : ''}</span>
                          </div>
                          <div className="mt-1 text-sm font-semibold text-white">
                            {signal.notes || 'Signal'}
                          </div>
                          <div className="mt-1 text-xs text-white/50">
                            {signal.source}
                            {signal.region ? ` · ${signal.region}` : ''}
                            {signal.supplierId ? ` · Supplier ${signal.supplierId}` : ''}
                          </div>
                        </div>
                      ))
                  ) : (
                    <div className="rounded-2xl border border-dashed border-white/10 bg-black/20 p-4 text-xs text-white/50">
                      Keine aktiven Signale.
                    </div>
                  )}
                </div>
              ) : null}
            </div>
          ) : null}

          {showTools ? (
            <div className="rounded-3xl border border-white/10 bg-white/5 p-5 ring-1 ring-white/10">
              <div className="mb-3 text-xs uppercase tracking-wide text-white/40">Tools (optional)</div>
              <div className="space-y-2 text-sm text-white/80">
                {TOOLS.map((tool) => (
                  <Link
                    key={tool.href}
                    href={tool.href}
                    className="flex items-center justify-between rounded-2xl border border-white/10 px-4 py-3 hover:bg-white/10"
                  >
                    <span>{tool.label}</span>
                    <span aria-hidden className="text-white/40">
                      →
                    </span>
                  </Link>
                ))}
              </div>
            </div>
          ) : null}

          <div className="space-y-6">
            {memoizedVisuals.length ? memoizedVisuals : (
              <div className="rounded-3xl border border-white/10 bg-white/5 p-6 text-sm text-white/60">
                Kennzahlen und Charts erscheinen hier, sobald der Agent wieder Insights liefern kann.
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  )
}
