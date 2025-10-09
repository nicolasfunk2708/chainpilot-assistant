// components/AppKennyEventBridge.tsx — volle UI-Bridge für Kenny (vNext)
'use client'

import * as React from 'react'
import { useRouter } from 'next/navigation'

// ---- Command Types (keine Breaking Changes)
type SetFilterCmd = {
  type: 'setFilter'
  // core
  abc?: string[]
  sku?: string
  orderNow?: boolean
  // extended
  supplier?: string
  topN?: number
  coverageMin?: number
  coverageMax?: number
  dateFrom?: string
  dateTo?: string
  sortBy?: string
  sortDir?: 'asc' | 'desc'
}

type SetParamCmd = {
  type: 'setParam'
  scope: 'eoq' | 'forecast' | 'abc' | 'global'
  key: string
  value: any
}

export default function AppKennyEventBridge() {
  const router = useRouter()

  React.useEffect(() => {
    // --- helpers
    const writeLS = (key: string, val: any) => {
      try { localStorage.setItem(key, JSON.stringify(val)) } catch {}
    }
    const safeParse = (s: string | null) => { try { return s ? JSON.parse(s) : null } catch { return null } }

    // --- OPEN: simple router push
    const onOpen = (e: Event) => {
      const path = (e as CustomEvent).detail?.open as string | undefined
      if (typeof path === 'string' && path.startsWith('/')) {
        router.push(path)
        // mini delay to ensure client components mount before refresh-demanding listeners
        setTimeout(() => router.refresh(), 50)
      }
    }

    // --- SET FILTER: write LS + legacy bridge + event + optional refresh
    const onSetFilter = (e: Event) => {
      const detail = (e as CustomEvent).detail as SetFilterCmd
      try {
        const eoqKey = 'cp.eoq.filters'
        const genericKey = 'cp.bridge.setFilter'
        const current = safeParse(localStorage.getItem(eoqKey)) || {}
        const next = {
          ...current,
          ...(detail.abc ? { abc: detail.abc } : {}),
          ...(detail.sku ? { sku: String(detail.sku) } : {}),
          ...(typeof detail.orderNow === 'boolean' ? { orderNow: !!detail.orderNow } : {}),
          ...(detail.supplier ? { supplier: String(detail.supplier) } : {}),
          ...(typeof detail.topN === 'number' ? { topN: detail.topN } : {}),
          ...(typeof detail.coverageMin === 'number' ? { coverageMin: detail.coverageMin } : {}),
          ...(typeof detail.coverageMax === 'number' ? { coverageMax: detail.coverageMax } : {}),
          ...(detail.dateFrom ? { dateFrom: String(detail.dateFrom) } : {}),
          ...(detail.dateTo ? { dateTo: String(detail.dateTo) } : {}),
          ...(detail.sortBy ? { sortBy: String(detail.sortBy) } : {}),
          ...(detail.sortDir ? { sortDir: detail.sortDir } : {}),
        }
        writeLS(eoqKey, next)
        writeLS(genericKey, { ts: Date.now(), ...next })

        // Legacy bridge aus früheren Iterationen
        const w = window as any
        if (w.cp && typeof w.cp.setFilter === 'function') {
          try { w.cp.setFilter(next) } catch {}
        }

        // App-weites Event, damit Seiten reagieren können
        window.dispatchEvent(new CustomEvent('cp:filters:changed', { detail: next }))

        // Manche Seiten lesen LS nur beim Mount -> kurzer refresh
        setTimeout(() => router.refresh(), 50)
      } catch (err) {
        console.warn('[KennyBridge] setFilter failed:', err)
      }
    }

    // --- SET PARAM: persist scoped setting + scope-event (+ EOQ-Kompat Layer)
    const onSetParam = (e: Event) => {
      const { scope, key, value } = (e as CustomEvent).detail as SetParamCmd
      if (!key) return
      try {
        // 1) Bucket bestimmen (Konfig-Objekte)
        const bucket = scope === 'forecast' ? 'cp.forecast.config'
                     : scope === 'abc'      ? 'cp.abc.thresholds'
                     : scope === 'eoq'      ? 'cp.eoq.config'
                     : 'cp.global'
        const cur = safeParse(localStorage.getItem(bucket)) || {}
        const next = { ...cur, [key]: value }
        writeLS(bucket, next)

        // 2) EOQ-Kompat: zusätzlich direkte Keys setzen, die die Seite sicher liest
        if (scope === 'eoq') {
          if (key === 'adminCost') {
            writeLS('cp.eoq.adminCost', Number(value))
          }
          if (key === 'serviceLevelPct') {
            // Seite erwartet Prozentwert (z. B. 96)
            writeLS('cp.eoq.serviceLevelPct', Number(value))
          }
          if (key === 'storageCostPct') {
            writeLS('cp.eoq.storageCostPct', Number(value))
          }
          // weitere EOQ-Keys können hier ergänzt werden (minCovA/B/C etc.)
        }

        // 3) Legacy-API (falls vorhanden)
        const w = window as any
        if (w.cp && typeof w.cp.setParam === 'function') {
          try { w.cp.setParam({ scope, key, value }) } catch {}
        }

        // 4) Scope-Events + gezieltes EOQ-Param-Event
        const evt = scope === 'forecast' ? 'cp:forecast:config:changed'
                  : scope === 'abc'      ? 'cp:abc:config:changed'
                  : scope === 'eoq'      ? 'cp:eoq:config:changed'
                  : 'cp:global:changed'
        window.dispatchEvent(new CustomEvent(evt, { detail: { key, value, all: next } }))
        if (scope === 'eoq') {
          window.dispatchEvent(new CustomEvent('cp:eoq:param:changed', { detail: { key, value } }))
        }

        // 5) sicherheitshalber refresh
        setTimeout(() => router.refresh(), 50)
      } catch (err) {
        console.warn('[KennyBridge] setParam failed:', err)
      }
    }

    // --- TOAST / NOTIFY: einfach an UI-Channel weiterreichen
    const onToast = (e: Event) => {
      window.dispatchEvent(new CustomEvent('cp:ui:toast', { detail: (e as CustomEvent).detail }))
    }
    const onNotify = (e: Event) => {
      window.dispatchEvent(new CustomEvent('cp:ui:notify', { detail: (e as CustomEvent).detail }))
    }

    window.addEventListener('cp:kenny:open', onOpen as any)
    window.addEventListener('cp:kenny:setFilter', onSetFilter as any)
    window.addEventListener('cp:kenny:setParam', onSetParam as any)
    window.addEventListener('cp:kenny:toast', onToast as any)
    window.addEventListener('cp:kenny:notify', onNotify as any)

    return () => {
      window.removeEventListener('cp:kenny:open', onOpen as any)
      window.removeEventListener('cp:kenny:setFilter', onSetFilter as any)
      window.removeEventListener('cp:kenny:setParam', onSetParam as any)
      window.removeEventListener('cp:kenny:toast', onToast as any)
      window.removeEventListener('cp:kenny:notify', onNotify as any)
    }
  }, [router])

  return null
}
