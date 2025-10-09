# ==============================
# File: lib/kenny/tools/uiBridge.ts
# ==============================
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

export default function UiBridgeInstaller() {
  React.useEffect(() => { installUiBridge() }, [])
  return null
}
