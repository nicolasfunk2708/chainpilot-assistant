'use client'

import { expandTerms } from '@/lib/agent/synonyms'
import type { IntentName } from '@/lib/agent/system-prompts'

export type ParsedIntent = {
  intent: IntentName
  language: 'de' | 'en'
  confidence: number
  entities: {
    serviceLevel?: number | null
    coverageDays?: number | null
    leadTimeBumpDays?: number | null
    demandBumpPct?: number | null
    horizonDays?: number | null
    supplierIds?: string[]
    skuIds?: string[]
    worldKinds?: string[]
  }
  answer?: string
}

const FALLBACK_INTENT: ParsedIntent = {
  intent: 'analyze',
  language: 'de',
  confidence: 0.2,
  entities: {},
}

const SL_REGEX = /(\d{2,3})\s*%/
const COVERAGE_REGEX = /(\d+)\s*(tage|days?)/
const SKU_REGEX = /sku\s*[:#]?\s*([a-z0-9._-]+)/gi
const SUPPLIER_REGEX = /(supplier|lieferant)\s*[:#]?\s*([a-z0-9._-]+)/gi

function parseFallback(prompt: string): ParsedIntent {
  const terms = expandTerms(prompt)
  let intent: IntentName = 'analyze'
  if (terms.has('forecast')) intent = 'forecast_all'
  else if (terms.has('simulate')) intent = 'simulate'
  else if (terms.has('optimize_capital') || terms.has('policy')) intent = 'optimize_capital'
  else if (terms.has('coverage') || terms.has('policy')) intent = 'recommend_policy'
  else if (prompt.toLowerCase().includes('order')) intent = 'generate_orders'

  const serviceLevel = (() => {
    const match = prompt.match(SL_REGEX)
    if (!match) return null
    const value = Number(match[1])
    if (!Number.isFinite(value)) return null
    const normalized = value > 1 ? value / 100 : value
    return Math.max(0.5, Math.min(0.999, normalized))
  })()

  const coverage = (() => {
    const match = prompt.match(COVERAGE_REGEX)
    if (!match) return null
    const value = Number(match[1])
    if (!Number.isFinite(value)) return null
    return Math.max(1, Math.min(180, value))
  })()

  const supplierIds: string[] = []
  for (const match of prompt.matchAll(SUPPLIER_REGEX)) {
    const id = match[2]?.trim()
    if (id) supplierIds.push(id)
  }
  const skuIds: string[] = []
  for (const match of prompt.matchAll(SKU_REGEX)) {
    const id = match[1]?.trim()
    if (id) skuIds.push(id)
  }

  return {
    ...FALLBACK_INTENT,
    intent,
    confidence: 0.4,
    entities: {
      serviceLevel,
      coverageDays: coverage,
      supplierIds,
      skuIds,
      worldKinds: Array.from(terms).filter((term) =>
        ['holiday', 'promo', 'port', 'weather', 'strike'].includes(term),
      ),
    },
  }
}

export async function detectIntent(prompt: string): Promise<ParsedIntent> {
  try {
    const res = await fetch('/api/agent/nlp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt }),
    })
    if (!res.ok) throw new Error(`NLP API error ${res.status}`)
    const json = await res.json()
    if (!json || typeof json !== 'object') throw new Error('Invalid NLP response')
    return {
      intent: json.intent ?? 'analyze',
      language: json.language === 'en' ? 'en' : 'de',
      confidence: Number(json.confidence) || 0.5,
      entities: json.entities ?? {},
      answer: json.answer,
    }
  } catch (error) {
    console.warn('[agent][nlp] falling back to regex:', error)
    return parseFallback(prompt)
  }
}
