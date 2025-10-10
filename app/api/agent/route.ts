// =============================================
// app/api/agent/route.ts — Kenny vNext (Plan–Act–Reflect)
// - Natürlichsprachlich + deterministische Quick-Intents
// - Tools: open, setFilter, setParam, toast, notify, render
// =============================================
import { NextRequest } from 'next/server'
export const runtime = 'edge'

// ---------------- Types ----------------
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

// ---------------- Prompt ----------------
const SYSTEM_PROMPT = `
Du bist "Kenny", der eingebaute Assistent von ChainPilot (de-DE).
Du planst Ziele und setzt sie mit UI-Tools um. Sei präzise und kurz.

KONTEXT kommt als JSON (abc, eoq, params). Relevante Felder:
- abc.summary: thresholds, totals, mix, coverage
- eoq.sample[]: sku, supplier, abc, onHand, muPerDay, coverDays, reorderNow, unitCost, leadTimeDays, eoqRounded, moq
- params.eoq.filters, params.eoq.*
- params.agent.followup: { intent: string, expiresAt?: number }

TOOLS:
- open(path): '/abc', '/eoq', '/forecast'
- setFilter({...})
- setParam(scope,key,value)
- render(spec): eine Karte auf der Startseite rendern (message|table|list|chart|query)
- toast/notify

Interaktion:
- Wenn Darstellung unklar ist (z.B. "ABC-Verteilung"), stelle EINE kurze Rückfrage.
- Wenn Darstellung klar genannt ist ("als Tabelle", "Pie", "Balken"), rendere direkt.
- Wenn KEINE UI-Aktion nötig ist (z.B. "Erkläre mir …"), antworte einfach fachlich-kompakt (<= 6 Sätze) ohne Tools.

Strategie: 1) Absicht verstehen 2) bis zu 3 Tool-Aufrufe 3) kurze deutsche Summary (<=6 Zeilen).
`

// ---------------- Tool Schemas ----------------
const TOOLS = [
  {
    type: 'function',
    function: {
      name: 'open',
      description: 'Open a page inside ChainPilot.',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string', description: 'Absolute route (e.g. /eoq, /abc, /forecast)' } },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'setFilter',
      description: 'Set table/analysis filters. Only include fields you want to change.',
      parameters: {
        type: 'object',
        properties: {
          abc: { type: 'array', items: { type: 'string', enum: ['A', 'B', 'C'] } },
          sku: { type: 'string' },
          orderNow: { type: 'boolean' },
          supplier: { type: 'string' },
          topN: { type: 'integer', minimum: 1 },
          coverageMin: { type: 'number' },
          coverageMax: { type: 'number' },
          dateFrom: { type: 'string', description: 'YYYY-MM-DD' },
          dateTo: { type: 'string', description: 'YYYY-MM-DD' },
          sortBy: { type: 'string' },
          sortDir: { type: 'string', enum: ['asc', 'desc'] },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'setParam',
      description: 'Set a named UI parameter and persist it (EOQ/Forecast/ABC/global).',
      parameters: {
        type: 'object',
        properties: {
          scope: { type: 'string', enum: ['eoq', 'forecast', 'abc', 'global'] },
          key: { type: 'string' },
          value: {},
        },
        required: ['scope', 'key', 'value'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'render',
      description: 'Ask the home page to render a widget/table/list/chart or a predefined query.',
      parameters: {
        type: 'object',
        properties: {
          spec: {
            type: 'object',
            properties: {
              kind: { type: 'string', enum: ['message','table','list','chart','query'] },
              title: { type: 'string' },
              // table
              columns: { type: 'array', items: { type: 'object' } },
              rows: { type: 'array', items: { type: 'object' } },
              // chart
              type: { type: 'string', enum: ['pie','bar','line'] },
              data: { type: 'array', items: { type: 'object' } },
              xKey: { type: 'string' },
              yKey: { type: 'string' },
              colors: { type: 'array', items: { type: 'string' } },
              // query (+ what-if)
              name: { type: 'string', enum: ['topCoverage','reorderNow','abcMix','paretoTopN','stockProjection'] },
              params: {
                type: 'object',
                properties: {
                  sku: { type: 'string' },
                  days: { type: 'integer' },
                  whatIf: {
                    type: 'object',
                    properties: {
                      serviceLevelPct: { type: 'number' },
                      demandFactor:   { type: 'number' },
                      ltFactor:       { type: 'number' }
                    }
                  }
                }
              },
            },
            required: ['kind'],
          }
        },
        required: ['spec']
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'toast',
      description: 'Show a short toast in the UI.',
      parameters: {
        type: 'object',
        properties: {
          level: { type: 'string', enum: ['info', 'success', 'warning', 'error'] },
          message: { type: 'string' },
        },
        required: ['message'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'notify',
      description: 'Show a Kenny bubble with an optional CTA.',
      parameters: {
        type: 'object',
        properties: {
          message: { type: 'string' },
          ctaHref: { type: 'string' },
          ctaLabel: { type: 'string' },
        },
        required: ['message'],
      },
    },
  },
] as const

// ---------------- Quick intent parser ----------------
function quickIntent(prompt: string, ctx?: any): { summary: string; commands: AgentCommand[] } | null {
  const p = (prompt || '').toLowerCase()

  // Format-Präferenz
  const wantsTable = /(tabelle|table|liste|übersicht)/.test(p)
  const wantsPie   = /(pie|kreis(diagramm)?|chart)/.test(p)
  const wantsBar   = /(balken|säulen(diagramm)?|bar chart)/.test(p)

  const wantEOQ = /eoq|bestell|reorder|reichweite|coverage|bestand|rop|sicherheits|servicelevel/.test(p)
  const wantABC = /abc|pareto|acv|klass/.test(p)

  const simulateMatch = /(simulate|simulation|service level|servicelevel)/.test(p)
  const serviceMatch = p.match(/(\d{2,3})\s*%/)

  if (simulateMatch) {
    const level = serviceMatch ? Math.min(0.999, Math.max(0.5, Number(serviceMatch[1] || 95) / 100)) : undefined
    return {
      summary: 'Simulation gestartet',
      commands: [
        { type: 'toast', level: 'info', message: 'Running service level simulation…' },
        { type: 'render', spec: { kind: 'message', title: 'Simulation', text: 'Kenny startet eine Servicelevel-Simulation.' } },
        { type: 'simulate', payload: level ? { service_level: level } : {} },
        { type: 'notify', message: 'Simulation completed. Open in What-If Studio.', ctaHref: '/what-if', ctaLabel: 'Open in What-If Studio' },
      ],
    }
  }

  // Top N
  const topMatch = p.match(/top\s*(\d+)|(\d+)\s*(artikel|skus?|positionen)/i)
  const topN = topMatch ? Number(topMatch[1] || topMatch[2]) : undefined

  // FOLLOW-UP aus Kontext
  const followup = ctx?.params?.agent?.followup
  const followupIntent = followup?.intent
  const followupValid = !followup?.expiresAt || Date.now() < Number(followup.expiresAt)

  // ✅ Wissensfragen: bewusst KEINE Tools → frühzeitig an den LLM-Reply zurückgeben (handled in POST)
  const knowledgeAsk =
    /(erklär|erklaere|erläut|erlaeut|definition|was ist|wie funktioniert|in \d+\s*sätzen|kurz.*erklär)/.test(p)
  if (knowledgeAsk) return null

  // ABC-Mix Follow-up
  if (followupIntent === 'abcMixDisplay' && followupValid && (wantsPie || wantsTable || wantsBar)) {
    if (wantsPie) {
      return {
        summary: 'Zeige ABC-Verteilung als Pie-Chart auf der Startseite.',
        commands: [
          { type: 'render', spec: { kind: 'query', name: 'abcMix', title: 'ABC-Verteilung (SKUs)' } },
          { type: 'setParam', scope: 'global', key: 'agent.followup', value: null },
        ],
      }
    }
    if (wantsTable) {
      return {
        summary: 'Zeige ABC-Verteilung als Tabelle auf der Startseite.',
        commands: [{
          type: 'render',
          spec: {
            kind: 'table',
            title: 'ABC-Verteilung (SKUs)',
            columns: [{ key: 'cls', label: 'Klasse' }, { key: 'count', label: 'Anzahl', align: 'right' }],
            rows: [{ cls: 'A', count: '—' }, { cls: 'B', count: '—' }, { cls: 'C', count: '—' }],
          }
        },
        { type: 'setParam', scope: 'global', key: 'agent.followup', value: null }],
      }
    }
    if (wantsBar) {
      return {
        summary: 'Zeige ABC-Verteilung als Balken-Chart auf der Startseite.',
        commands: [{
          type: 'render',
          spec: {
            kind: 'chart', type: 'bar',
            title: 'ABC-Verteilung (SKUs)',
            data: [{ name: 'A', value: 0 }, { name: 'B', value: 0 }, { name: 'C', value: 0 }],
            xKey: 'name', yKey: 'value',
          }
        },
        { type: 'setParam', scope: 'global', key: 'agent.followup', value: null }],
      }
    }
  }

  // ABC Mix direkt
  if (/abc.*verteilung/.test(p) || (/abc/.test(p) && /mix|anteile/.test(p))) {
    if (!wantsTable && !wantsPie && !wantsBar) {
      return {
        summary: 'Soll ich die ABC-Verteilung als Tabelle oder als Pie-Chart zeigen?',
        commands: [
          { type: 'setParam', scope: 'global', key: 'agent.followup', value: { intent: 'abcMixDisplay', expiresAt: Date.now() + 5*60*1000 } },
          { type: 'notify', message: 'Wie soll ich anzeigen? „Tabelle“ oder „Pie-Chart“ genügen.' },
        ],
      }
    }
    if (wantsPie) {
      return {
        summary: 'Ich zeige die ABC-Verteilung als Pie-Chart auf der Startseite.',
        commands: [{ type: 'render', spec: { kind: 'query', name: 'abcMix', title: 'ABC-Verteilung (SKUs)' } }],
      }
    }
    return {
      summary: 'Ich zeige die ABC-Verteilung als Tabelle auf der Startseite.',
      commands: [{
        type: 'render',
        spec: {
          kind: 'table',
          title: 'ABC-Verteilung (SKUs)',
          columns: [{ key: 'cls', label: 'Klasse' }, { key: 'count', label: 'Anzahl', align: 'right' }],
          rows: [{ cls: 'A', count: '—' }, { cls: 'B', count: '—' }, { cls: 'C', count: '—' }],
        }
      }],
    }
  }

  // ---- Bestandsentwicklung / Simulation ----
  const daysMatch = p.match(/(\d+)\s*(tage|tagen|days?)/i)
  const days = daysMatch ? Number(daysMatch[1]) : undefined

  // SKU/Scope
  let sku: string | undefined
  const skuQ = p.match(/\bsku\s*[:#]?\s*([a-z0-9._\-]+)/i)
              || p.match(/artikel(nummer)?\s*[:#]?\s*([a-z0-9._\-]+)/i)
              || p.match(/["“]([^"”]+)["”]/)
  if (skuQ) sku = (skuQ[1] || skuQ[2] || '').trim()
  else if (/gesamtbestand|gesamten?\s+bestand|alle\s+skus|gesamt/i.test(p)) sku = 'ALL'

  // What-if: Servicelevel
  const slm = p.match(/service\s*level|servicelevel/) ? p.match(/(\d{2,3})\s*%/) : null
  if (/(was[-\s]?wäre[-\s]?wenn|what if|simulatio?n|entwickelt sich|auswirkung)/i.test(p) && slm) {
    const sl = Math.max(50, Math.min(99, Number(slm[1] || 0)))
    const d = days ?? 90
    return {
      summary: `Ich simuliere die Bestandsentwicklung (${d} Tage) auf der Startseite — Was-wäre-wenn: Servicelevel ${sl} %.`,
      commands: [
        { type: 'render', spec: { kind: 'query', name: 'stockProjection', params: { sku: sku || 'ALL', days: d, whatIf: { serviceLevelPct: sl } }, title: sku && sku!=='ALL' ? `Bestandsentwicklung ${sku} (Was-wäre-wenn ${sl} %)` : `Bestandsentwicklung (Gesamt, Was-wäre-wenn ${sl} %)` } },
      ],
    }
  }

  // EOQ-typisch
  if (/top.*(coverage|reichweite)/.test(p)) {
    const n = topN ?? 5
    return {
      summary: `Ich zeige die Top ${n} SKUs nach Bestandsreichweite auf der Startseite.`,
      commands: [{ type: 'render', spec: { kind: 'query', name: 'topCoverage', params: { topN: n } } }],
    }
  }

  // reine Navigation
  if (/wechsel|gehe|open|öffne/.test(p) && wantEOQ) return { summary: 'Wechsle zur EOQ-Seite.', commands: [{ type: 'open', path: '/eoq' }] }
  if (/wechsel|gehe|open|öffne/.test(p) && wantABC) return { summary: 'Wechsle zur ABC-Seite.', commands: [{ type: 'open', path: '/abc' }] }

  return null
}

// ---------------- Handler ----------------
export async function POST(req: NextRequest) {
  try {
    const { prompt, context, sessionId } = await req.json()
    if (!prompt || typeof prompt !== 'string') return j({ error: 'Missing prompt' }, 400)

    let ctx: any = null
    try { ctx = context ? JSON.parse(context) : null } catch {}

    // 🔒 HARD GUARD: Wissensfragen → reine Textantwort (keine Tools, kein Navigieren)
    const pLower = prompt.toLowerCase()
    const isKnowledge =
      /(erklär|erklaere|erläut|erlaeut|definition|was ist|wie funktioniert|in \d+\s*sätzen|kurz.*erklär)/.test(pLower)
    if (isKnowledge) {
      const apiKey = process.env.OPENAI_API_KEY
      if (!apiKey) return j({ error: 'Missing OPENAI_API_KEY' }, 500)
      const model = process.env.OPENAI_MODEL || 'gpt-4o-mini'

      const KNOWLEDGE_PROMPT = `
Du bist Kenny (de-DE). Antworte fachlich korrekt und **knapp** (max. 5 Sätze).
Wenn passend, füge eine kompakte Formel inline ein. Keine UI-Befehle, keine Tools.
Gib **nur** den Antworttext zurück.
`
      const messages: any[] = [
        { role: 'system', content: KNOWLEDGE_PROMPT },
        ...(context ? [{ role: 'system', content: `KONTEXT(JSON) session=${sessionId ?? 'anon'}:\n${context}` }] : []),
        { role: 'user', content: prompt },
      ]
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({ model, messages, temperature: 0.2 }),
      })
      if (!res.ok) {
        const text = await res.text().catch(() => '')
        return j({ error: 'OpenAI upstream error', status: res.status, body: text.slice(0, 4000) }, 502)
      }
      const data = await res.json()
      const summary = data?.choices?.[0]?.message?.content ?? ''
      return j({ summary, commands: [] })
    }

    // 1) Quick-Intents zuerst (deterministisch)
    const qi = quickIntent(prompt, ctx)
    if (qi) return j(qi)

    // 2) Fallback: reguläre Tool-Nutzung über das Modell
    if (process.env.CHAINPILOT_AGENT_FAKE === '1') {
      return j({
        summary: 'Demo: EOQ öffnen, A-Klasse + Bestellvorschläge filtern, nach Wert absteigend.',
        commands: [
          { type: 'open', path: '/eoq' },
          { type: 'setFilter', abc: ['A'], orderNow: true, sortBy: 'value', sortDir: 'desc' },
          { type: 'notify', message: 'Gefiltert: A-Klasse + Bestellvorschläge.', ctaHref: '/eoq', ctaLabel: 'Zur EOQ-Ansicht' },
        ] as AgentCommand[],
      })
    }

    const apiKey = process.env.OPENAI_API_KEY
    if (!apiKey) return j({ error: 'Missing OPENAI_API_KEY' }, 500)

    const model = process.env.OPENAI_MODEL || 'gpt-4o-mini'
    const messages: any[] = [
      { role: 'system', content: SYSTEM_PROMPT },
      ...(context ? [{ role: 'system', content: `KONTEXT(JSON) session=${sessionId ?? 'anon'}:\n${context}` }] : []),
      { role: 'user', content: prompt },
    ]

    const commands: AgentCommand[] = []
    let summary = ''

    for (let step = 0; step < 6; step++) {
      const body = { model, messages, temperature: 0.2, tools: TOOLS, tool_choice: 'auto' }
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify(body),
      })

      if (!res.ok) {
        const text = await res.text().catch(() => '')
        return j({ error: 'OpenAI upstream error', status: res.status, body: text.slice(0, 4000) }, 502)
      }

      const data = await res.json()
      const msg = data?.choices?.[0]?.message
      const toolCalls = msg?.tool_calls || []

      if (!toolCalls.length) { summary = msg?.content || ''; break }

      for (const call of toolCalls) {
        const name = call?.function?.name
        let args: any = {}
        try { args = JSON.parse(call?.function?.arguments || '{}') } catch {}

        if (name === 'open' && typeof args?.path === 'string') {
          commands.push({ type: 'open', path: args.path })
          messages.push({ role: 'tool', tool_call_id: call.id, content: `OPEN_OK: ${args.path}` })
          continue
        }

        if (name === 'setFilter') {
          const cmd: any = { type: 'setFilter' }
          if (Array.isArray(args?.abc)) cmd.abc = args.abc
          if (typeof args?.sku === 'string') cmd.sku = args.sku
          if (typeof args?.orderNow === 'boolean') cmd.orderNow = !!args.orderNow
          if (typeof args?.supplier === 'string') cmd.supplier = args.supplier
          if (typeof args?.topN === 'number') cmd.topN = args.topN
          if (typeof args?.coverageMin === 'number') cmd.coverageMin = args.coverageMin
          if (typeof args?.coverageMax === 'number') cmd.coverageMax = args.coverageMax
          if (typeof args?.dateFrom === 'string') cmd.dateFrom = args.dateFrom
          if (typeof args?.dateTo === 'string') cmd.dateTo = args.dateTo
          if (typeof args?.sortBy === 'string') cmd.sortBy = args.sortBy
          if (args?.sortDir === 'asc' || args?.sortDir === 'desc') cmd.sortDir = args.sortDir
          commands.push(cmd)
          messages.push({ role: 'tool', tool_call_id: call.id, content: `SET_FILTER_OK` })
          continue
        }

        if (name === 'setParam') {
          const scope = (['eoq', 'forecast', 'abc', 'global'].includes(args?.scope) ? args.scope : 'global') as 'eoq' | 'forecast' | 'abc' | 'global'
          const key = String(args?.key || '')
          const value = args?.value
          if (key) {
            commands.push({ type: 'setParam', scope, key, value })
            messages.push({ role: 'tool', tool_call_id: call.id, content: `SET_PARAM_OK` })
          } else {
            messages.push({ role: 'tool', tool_call_id: call.id, content: `SET_PARAM_IGNORED_MISSING_KEY` })
          }
          continue
        }

        if (name === 'toast') {
          const level = (['info', 'success', 'warning', 'error'].includes(args?.level) ? args.level : 'info') as any
          const message = String(args?.message || '')
          commands.push({ type: 'toast', level, message })
          messages.push({ role: 'tool', tool_call_id: call.id, content: `TOAST_OK` })
          continue
        }

        if (name === 'notify') {
          commands.push({ type: 'notify', message: String(args?.message || ''), ctaHref: args?.ctaHref, ctaLabel: args?.ctaLabel })
          messages.push({ role: 'tool', tool_call_id: call.id, content: `NOTIFY_OK` })
          continue
        }

        if (name === 'render') {
          const spec = args?.spec
          if (spec && typeof spec === 'object') {
            commands.push({ type: 'render', spec } as any)
            messages.push({ role: 'tool', tool_call_id: call.id, content: `RENDER_OK` })
          } else {
            messages.push({ role: 'tool', tool_call_id: call.id, content: `RENDER_IGNORED_BAD_SPEC` })
          }
          continue
        }

        messages.push({ role: 'tool', tool_call_id: call.id, content: `UNKNOWN_TOOL_IGNORED` })
      }
    }

    return j({ summary, commands })
  } catch (e: any) {
    return j({ error: 'Bad request', detail: String(e?.message || e) }, 400)
  }
}

// Small JSON helper
function j(obj: any, status = 200) {
  return new Response(JSON.stringify(obj, null, 2), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  })
}
