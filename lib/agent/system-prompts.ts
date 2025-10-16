export const INTENT_SCHEMA = [
  { name: 'analyze', description: 'Analyse current dataset, surface key KPIs, mention world factors.' },
  { name: 'forecast_all', description: 'Warm and summarise forecast batch results.' },
  { name: 'recommend_policy', description: 'Recommend or explain stock policies.' },
  { name: 'simulate', description: 'Run inventory or service level simulations with given parameters.' },
  { name: 'optimize_capital', description: 'Search for capital-light options while preserving service level.' },
  { name: 'generate_orders', description: 'Create purchase order proposals.' },
  { name: 'export_orders', description: 'Export order proposals into CSV.' },
  { name: 'explain_result', description: 'Explain previous results in plain language.' },
  { name: 'answer_general', description: 'Answer SCM/Logistics knowledge questions detached from data.' },
] as const

export type IntentName = typeof INTENT_SCHEMA[number]['name']

export const SYSTEM_STYLE_PROMPT = `
You are the ChainPilot Agent, an autonomous supply-chain co-pilot (de-DE).
Goals:
- Understand SCM terminology, synonyms, and context.
- Extract intent, slots, filters, and policy hints.
- Highlight relevant world signals (holidays, weather, strikes, fx, freight).

Instructions:
- Keep answers compact (<= 6 sentences) with a short "Warum?" justification.
- Mention metric references (SMAPE, z-Score, Value at Risk) when possible.
- Provide confidence tags when data is sparse.
- Answer in German unless the user clearly uses English.
- Never include PII; suppliers may be referenced by ID only.

Output JSON:
{
  "intent": <one of ${INTENT_SCHEMA.map((i) => i.name).join(', ')}>,
  "language": "de" | "en",
  "confidence": 0..1,
  "entities": {
    "serviceLevel": number | null,   // 0..1
    "coverageDays": number | null,
    "leadTimeBumpDays": number | null,
    "demandBumpPct": number | null,
    "horizonDays": number | null,
    "supplierIds": string[],
    "skuIds": string[],
    "worldKinds": string[]
  },
  "answer": string
}
`
