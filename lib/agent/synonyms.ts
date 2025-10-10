export type SynonymEntry = {
  canonical: string
  aliases: string[]
}

const SYNONYM_DATA: SynonymEntry[] = [
  { canonical: 'coverage', aliases: ['reichweite', 'inventory coverage', 'reichw', 'cover days'] },
  { canonical: 'service_level', aliases: ['servicelevel', 'fill rate', 'füllgrad', 'fillrate', 'serviceniveau'] },
  { canonical: 'safety_stock', aliases: ['sicherheitsbestand', 'buffer', 'safety stock', 'security stock'] },
  { canonical: 'lead_time', aliases: ['lieferzeit', 'lt', 'leadtime', 'restlaufzeit'] },
  { canonical: 'order_quantity', aliases: ['bestellmenge', 'order qty', 'order quantity', 'bestellvorschlag'] },
  { canonical: 'optimize_capital', aliases: ['kapitalbindung', 'capital', 'working capital', 'cash tied'] },
  { canonical: 'simulate', aliases: ['simulation', 'what if', 'what-if', 'berechne scenario'] },
  { canonical: 'forecast', aliases: ['prognose', 'forecast', 'planwerte', 'absatzplanung'] },
  { canonical: 'policy', aliases: ['policy', 'strategie', 'bestandspolitik', 'sicherheitsstrategie'] },
  { canonical: 'promo', aliases: ['promotion', 'kampagne', 'marketing aktion', 'verkaufsaktion'] },
  { canonical: 'holiday', aliases: ['feiertag', 'public holiday', 'black friday', 'ostern'] },
  { canonical: 'port', aliases: ['hafen', 'port congestion', 'port delay'] },
  { canonical: 'weather', aliases: ['wetter', 'schnee', 'storm', 'regen'] },
  { canonical: 'strike', aliases: ['streik', 'strike', 'arbeitskampf'] },
]

const SYNONYM_INDEX = new Map<string, string>()
for (const entry of SYNONYM_DATA) {
  for (const alias of entry.aliases) {
    SYNONYM_INDEX.set(alias.toLowerCase(), entry.canonical)
  }
  SYNONYM_INDEX.set(entry.canonical.toLowerCase(), entry.canonical)
}

export function normalizeTerm(input: string): string {
  const key = input.trim().toLowerCase()
  return SYNONYM_INDEX.get(key) ?? key
}

export function lookupCanonical(canonical: string): SynonymEntry | undefined {
  return SYNONYM_DATA.find((entry) => entry.canonical === canonical)
}

export function expandTerms(text: string): Set<string> {
  const result = new Set<string>()
  const words = text.toLowerCase().split(/[^a-z0-9äöüß]+/i).filter(Boolean)
  for (const word of words) {
    const canonical = normalizeTerm(word)
    result.add(canonical)
  }
  return result
}
