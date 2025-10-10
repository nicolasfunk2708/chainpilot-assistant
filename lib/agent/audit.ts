'use client'

type AuditRecord = {
  ts: string
  intent: string
  entities: Record<string, any>
  outcomeId: string
  durationMs: number
}

const STORAGE_KEY = 'cp.agent.audit'
const MAX_RECORDS = 200

function readRecords(): AuditRecord[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed)) return parsed.slice(-MAX_RECORDS)
  } catch {
    /* ignore */
  }
  return []
}

function writeRecords(records: AuditRecord[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(records.slice(-MAX_RECORDS)))
  } catch {
    /* ignore */
  }
}

/** Append-only JSONL style audit log (persisted in localStorage). */
export function appendAudit(entry: Omit<AuditRecord, 'ts'>) {
  const records = readRecords()
  records.push({ ...entry, ts: new Date().toISOString() })
  writeRecords(records)
}

export function listAudit(): AuditRecord[] {
  return readRecords()
}
