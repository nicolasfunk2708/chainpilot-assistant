// fix: replace invalid header with valid TypeScript comment for linting
// ==============================
// File: lib/kenny/tools/uiBridge.ts
// ==============================
// components/uiBridge.ts — vNext Bridge (cp.* API + Kenny Events)
// - Exposes window.cp with: open, setFilter, setParam, toast, notify
// - Forwards calls to the existing Kenny event pipeline (cp:kenny:*)
// - Keeps backward-compat aliases for older events
//
// Usage: place <UiBridgeInstaller /> once in your top-level layout or KennyGlobal.
// Then you (or the agent) can call from console:
//   cp.open('/eoq')
//   cp.setFilter({ abc:['A'], orderNow:true })
//   cp.setParam({ scope:'eoq', key:'adminCost', value:120 })
//   cp.setParam({ scope:'eoq', key:'serviceLevelPct', value:96 })
//
'use client'

import * as React from 'react'
import type { KennyContext, KennyResult, KennyTool } from '../types'

export type FilterArgs = {
  abc?: string[]
  sku?: string
  supplier?: string
  topN?: number
  coverageMin?: number
  coverageMax?: number
  orderNow?: boolean
  sortBy?: string
  sortDir?: 'asc' | 'desc'
}

export type SetParamArgs = {
  scope: 'eoq' | 'forecast' | 'abc' | 'app' | string
  key: string
  value: any
}

declare global {
  interface Window { cp?: any; __cpBridgeInstalled?: boolean }
}

export function installUiBridge() {
  if (typeof window === 'undefined') return
  if ((window as any).__cpBridgeInstalled) return
  ;(window as any).__cpBridgeInstalled = true

  const api = {
    open(path: string) {
      if (typeof path !== 'string' || !path.startsWith('/')) return
      window.dispatchEvent(new CustomEvent('cp:kenny:open', { detail: { open: path } }))
    },

    setFilter(f: FilterArgs) {
      const payload: FilterArgs = { ...f }
      window.dispatchEvent(new CustomEvent('cp:kenny:setFilter', { detail: payload }))
    },

    setParam(args: SetParamArgs) {
      if (!args || typeof args !== 'object') return
      window.dispatchEvent(new CustomEvent('cp:kenny:setParam', { detail: args }))
    },

    toast(level: 'info'|'success'|'warning'|'error', message: string) {
      window.dispatchEvent(new CustomEvent('cp:kenny:toast', { detail: { level, message } }))
    },

    notify(message: string, cta?: { href: string; label?: string }) {
      window.dispatchEvent(new CustomEvent('cp:kenny:notify', { detail: { message, cta } }))
    },
  }

  ;(window as any).cp = api

  // ---- Back-compat legacy aliases (optional) ----
  window.addEventListener('kenny:open', (e: any) => {
    const d = e?.detail
    const p = typeof d === 'string' ? d : d?.open || d?.path
    if (p) api.open(String(p))
  })
  window.addEventListener('kenny:setFilter', (e: any) => api.setFilter(e?.detail || {}))
}

// fix: export bridge installer with consistent named export
export const UiBridgeInstaller: React.FC = () => {
  React.useEffect(() => { installUiBridge() }, [])
  return null
}

export default UiBridgeInstaller

// fix: expose KennyTool wrapper so planner can dispatch UI intents
export const uiBridgeTool: KennyTool = {
  name: 'uiBridge',
  description: 'Forward UI intents (open, toast, notify, setFilter, setParam) to the existing ChainPilot bridge.',
  async run(_ctx: KennyContext, params: Record<string, unknown> = {}): Promise<KennyResult> {
    if (typeof window === 'undefined') {
      return { ok: false, message: 'uiBridge unavailable on server' }
    }

    const detail = params as Record<string, unknown>
    if (detail.open && typeof detail.open === 'string') {
      window.dispatchEvent(new CustomEvent('cp:kenny:open', { detail: { open: detail.open } }))
    }

    if (detail.setFilter && typeof detail.setFilter === 'object') {
      window.dispatchEvent(new CustomEvent('cp:kenny:setFilter', { detail: detail.setFilter }))
    }

    if (detail.setParam && typeof detail.setParam === 'object') {
      window.dispatchEvent(new CustomEvent('cp:kenny:setParam', { detail: detail.setParam }))
    }

    if (detail.toast && typeof detail.toast === 'object') {
      window.dispatchEvent(new CustomEvent('cp:kenny:toast', { detail: detail.toast }))
    }

    if (detail.notify && typeof detail.notify === 'object') {
      window.dispatchEvent(new CustomEvent('cp:kenny:notify', { detail: detail.notify }))
    }

    return { ok: true, message: 'uiBridge:dispatched', data: detail }
  },
}
