// =============================================
// components/AgentBridge.tsx — Kenny → UI Bridge (robust navigation)
// =============================================
'use client'

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'

function normalizePath(p?: string) {
  if (!p) return '/'
  try {
    // Erlaubt auch 'eoq' oder 'abc'
    const s = p.trim()
    if (s.startsWith('http://') || s.startsWith('https://')) return s
    return s.startsWith('/') ? s : '/' + s
  } catch {
    return '/'
  }
}

function mergeFilters(prev: any, patch: any) {
  const next = { ...(prev || {}) }
  if (Array.isArray(patch.abc)) next.abc = patch.abc
  if (typeof patch.sku === 'string') next.sku = patch.sku
  if (typeof patch.orderNow === 'boolean') next.orderNow = !!patch.orderNow
  if (typeof patch.supplier === 'string') next.supplier = patch.supplier
  if (typeof patch.topN === 'number') next.topN = patch.topN
  if (typeof patch.coverageMin === 'number') next.coverageMin = patch.coverageMin
  if (typeof patch.coverageMax === 'number') next.coverageMax = patch.coverageMax
  if (typeof patch.dateFrom === 'string') next.dateFrom = patch.dateFrom
  if (typeof patch.dateTo === 'string') next.dateTo = patch.dateTo
  if (typeof patch.sortBy === 'string') next.sortBy = patch.sortBy
  if (patch.sortDir === 'asc' || patch.sortDir === 'desc') next.sortDir = patch.sortDir
  return next
}

export default function AgentBridge() {
  const router = useRouter()

  useEffect(() => {
    // --- open(path) -> Router push + Fallback location.assign
    const onOpen = (e: Event) => {
      const d: any = (e as CustomEvent).detail || {}
      const raw = typeof d.open === 'string' ? d.open : d.path
      const target = normalizePath(raw)
      if (!target) return

      // Externe Ziele sofort hart navigieren
      if (/^https?:\/\//i.test(target)) {
        try { window.location.assign(target) } catch { window.location.href = target }
        return
      }

      try {
        // Soft-Navigation (kann im Event-Kontext in Dev-Mode manchmal ausfallen)
        router.push(target)
      } catch {
        // ignore, Fallback unten
      }

      // Fallback: wenn nach kurzer Zeit noch die alte Route aktiv ist, hart navigieren
      setTimeout(() => {
        const nowPath = window.location.pathname
        const wantPath = new URL(target, window.location.origin).pathname
        if (nowPath !== wantPath) {
          try {
            window.location.assign(target) // garantiert Seitenwechsel
          } catch {
            window.location.href = target
          }
        }
      }, 50)
    }

    // --- setFilter(...) -> LS + Event
    const onSetFilter = (e: Event) => {
      const patch: any = (e as CustomEvent).detail || {}
      try {
        const prev = JSON.parse(localStorage.getItem('cp.eoq.filters') || '{}')
        const next = mergeFilters(prev, patch)
        localStorage.setItem('cp.eoq.filters', JSON.stringify(next))
        window.dispatchEvent(new CustomEvent('cp:filters:changed', { detail: next }))
      } catch {}
    }

    // --- setParam(scope,key,value) -> LS + Events
    const onSetParam = (e: Event) => {
      const d: any = (e as CustomEvent).detail || {}
      const scope: string = d.scope
      const key: string = d.key
      const value = d.value
      if (!key) return

      try {
        const storageKey = scope ? `cp.${scope}.${key}` : key
        localStorage.setItem(storageKey, JSON.stringify(value))
        if (scope === 'eoq') window.dispatchEvent(new Event('cp:eoq:param:changed'))
        if (scope === 'abc') window.dispatchEvent(new Event('cp:abc:param:changed'))
        if (scope === 'forecast') window.dispatchEvent(new Event('cp:forecast:param:changed'))
      } catch {}
    }

    window.addEventListener('cp:kenny:open', onOpen as any)
    window.addEventListener('cp:kenny:setFilter', onSetFilter as any)
    window.addEventListener('cp:kenny:setParam', onSetParam as any)
    return () => {
      window.removeEventListener('cp:kenny:open', onOpen as any)
      window.removeEventListener('cp:kenny:setFilter', onSetFilter as any)
      window.removeEventListener('cp:kenny:setParam', onSetParam as any)
    }
  }, [router])

  return null
}
