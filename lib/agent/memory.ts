'use client'

export type AgentPreferences = {
  language: 'de' | 'en'
  defaultServiceLevel?: number
  preferredPolicy?: 'coverage' | 'leadtime_factor' | 'fixed'
  defaultCoverageDays?: number
}

const STORAGE_KEY = 'cp.agent.memory'

function readMemory(): AgentPreferences {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) return JSON.parse(raw) as AgentPreferences
  } catch {
    /* ignore */
  }
  return { language: 'de' }
}

function writeMemory(memory: AgentPreferences) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(memory))
  } catch {
    /* ignore */
  }
}

export function loadPreferences(): AgentPreferences {
  return readMemory()
}

export function updatePreferences(update: Partial<AgentPreferences>) {
  const current = readMemory()
  const next: AgentPreferences = { ...current, ...update }
  writeMemory(next)
}
