'use client'

import React, { useEffect, useState } from 'react'
import Link from 'next/link'

// Minimaler, eigenständiger Kenny-Bubble –
// ersetzt 1:1 die bestehende Datei (Optik unverändert annehmen, Fokus: Event-Logik)
// Hört auf: cp:analysis:ready (ABC), cp:forecast:ready (Forecasting),
//           cp:kenny:notify und kenny:show (freie Payload)

export type KennyDetail = {
  kind?: 'abc' | 'forecast'
  rows?: number
  points?: number
  granularity?: 'daily' | 'weekly' | 'monthly' | 'unknown'
  message?: string
  cta?: { label: string; href: string }
  later?: { label: string }
}

export default function KennyBubble() {
  const [open, setOpen] = useState(false)
  const [detail, setDetail] = useState<KennyDetail | null>(null)

  const show = (d: KennyDetail) => {
    setDetail(d)
    setOpen(true)
  }

  useEffect(() => {
    const onABC = (e: Event) => {
      const rows = (e as CustomEvent).detail?.rows ?? undefined
      const d: KennyDetail = {
        kind: 'abc',
        rows,
        message: `Alles klar! Deine Analyse ist fertig. ${
          typeof rows === 'number' ? rows.toLocaleString('de-DE') : '–'
        } Zeilen wurden verarbeitet. Öffne die ABC‑Analyse über die Sidebar – oder klick hier unten.`,
        cta: { label: 'ABC jetzt öffnen', href: '/abc' },
        later: { label: 'Später' },
      }
      show(d)
    }

    const onFC = (e: Event) => {
      const rows = (e as CustomEvent).detail?.rows ?? undefined
      const ts = (e as CustomEvent).detail?.ts ?? undefined
      const d: KennyDetail = {
        kind: 'forecast',
        rows,
        points: ts,
        message: `Alles klar! Deine Forecasting‑Daten sind bereit. ${
          typeof ts === 'number' ? ts.toLocaleString('de-DE') : '–'
        } Zeitpunkte wurden verarbeitet. Öffne die Forecasting‑Ansicht über die Sidebar – oder klick hier unten.`,
        cta: { label: 'Forecasting öffnen', href: '/forecast' },
        later: { label: 'Später' },
      }
      show(d)
    }

    const onNotify = (e: Event) => {
      const d = (e as CustomEvent).detail as KennyDetail
      if (!d) return
      // Falls keine CTA gesetzt, je nach kind vorbelegen
      if (!d.cta) {
        d.cta = d.kind === 'forecast'
          ? { label: 'Forecasting öffnen', href: '/forecast' }
          : { label: 'ABC jetzt öffnen', href: '/abc' }
      }
      if (!d.later) d.later = { label: 'Später' }
      show(d)
    }

    window.addEventListener('cp:analysis:ready', onABC as any)
    window.addEventListener('cp:forecast:ready', onFC as any)
    window.addEventListener('cp:kenny:notify', onNotify as any)
    window.addEventListener('kenny:show', onNotify as any)

    return () => {
      window.removeEventListener('cp:analysis:ready', onABC as any)
      window.removeEventListener('cp:forecast:ready', onFC as any)
      window.removeEventListener('cp:kenny:notify', onNotify as any)
      window.removeEventListener('kenny:show', onNotify as any)
    }
  }, [])

  if (!open || !detail) return null

  return (
    <div className="fixed bottom-8 right-8 z-50">
      <div className="rounded-3xl bg-[#1b1b1f] text-white/90 shadow-2xl ring-1 ring-white/10 p-5 w-[380px]">
        <div className="flex items-start gap-3">
          <div className="h-10 w-10 rounded-full bg-gradient-to-br from-[#8b5cf6] to-[#6d28d9] flex items-center justify-center text-xl">🤖</div>
          <div className="flex-1">
            <div className="font-semibold text-lg">Kenny</div>
            <p className="mt-1 text-[15px] leading-6 whitespace-pre-wrap">{detail.message}</p>
            <div className="mt-4 flex items-center gap-3">
              {detail.cta && (
                <Link
                  href={detail.cta.href}
                  className="px-4 py-2 rounded-2xl bg-gradient-to-r from-[#824DFF] to-[#AA7BFF] text-white font-semibold"
                  onClick={() => setOpen(false)}
                >
                  {detail.cta.label}
                </Link>
              )}
              <button
                type="button"
                className="px-4 py-2 rounded-2xl bg-white/10 text-white/80 ring-1 ring-white/10"
                onClick={() => setOpen(false)}
              >
                {detail.later?.label ?? 'Später'}
              </button>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close"
            className="text-white/60 hover:text-white"
            onClick={() => setOpen(false)}
          >
            ×
          </button>
        </div>
      </div>
    </div>
  )
}

// Support both import styles: default and named
export { KennyBubble }

