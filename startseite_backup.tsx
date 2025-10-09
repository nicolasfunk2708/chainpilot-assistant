// =============================================
// app/page.tsx (Start)
// =============================================
import ChatHero from '@/components/ChatHero'

export default function Page() {
  return (
    <>
      {/* Slogan unterhalb der (unsichtbaren) Topbar, zentriert über volle Breite */}
      <div className="fixed inset-x-0 top-[100px] flex justify-center px-6">
        <h1 className="text-center text-4xl md:text-5xl lg:text-5xl font-semibold tracking-tight leading-tight bg-gradient-to-r from-white via-white/90 to-[#8B5CF6] bg-clip-text text-transparent">
          See more. Stock smarter.
        </h1>
      </div>

      {/* Chat-Fenster: groß, zentriert unter dem Slogan – volle Screenbreite wie der Slogan */}
      <div className="fixed inset-x-0 top-[190px] flex justify-center px-6">
        <ChatHero />
      </div>

      {/* Spacer, damit der View angenehm scrollt, falls nötig */}
      <section className="h-[40vh]" />
    </>
  )
}


// ================================
// components/KennyBubble.tsx
// ================================
'use client'

import React, { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'

export function KennyBubble() {
  const [open, setOpen] = useState(false)
  const [rowsCount, setRowsCount] = useState<number | null>(null)
  const router = useRouter()

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem('cp.analysis.ready')
      if (raw) { const v = JSON.parse(raw); if (v && typeof v === 'object') { setRowsCount(Number(v.rows) || null); setOpen(true) } }
    } catch {}

    const onReady = (e: Event) => { const ce = e as CustomEvent; const n = ce?.detail?.rows; if (typeof n === 'number') setRowsCount(n); setOpen(true) }
    const onCleared = () => { setOpen(false); setRowsCount(null) }
    window.addEventListener('cp:analysis:ready', onReady as EventListener)
    window.addEventListener('cp:analysis:cleared', onCleared as EventListener)
    return () => {
      window.removeEventListener('cp:analysis:ready', onReady as EventListener)
      window.removeEventListener('cp:analysis:cleared', onCleared as EventListener)
    }
  }, [])

  const goABC = () => { setOpen(false); router.push('/abc') }

  if (!open) {
    return (
      <button
        aria-label="Kenny öffnen"
        onClick={() => setOpen(true)}
        className="fixed bottom-5 right-5 z-20 h-12 w-12 rounded-full bg-gradient-to-br from-[#824DFF] to-[#AA7BFF] shadow-[0_12px_30px_-10px_rgba(130,77,255,0.8)] flex items-center justify-center text-white"
        title="Kenny"
      >
        <span className="text-lg">💬</span>
      </button>
    )
  }

  return (
    <div className="fixed bottom-5 right-5 z-20 max-w-sm w-[92vw] sm:w-[380px] rounded-3xl border border-white/10 bg-white/10 backdrop-blur-xl shadow-2xl p-4 text-white ring-1 ring-white/15">
      <div className="flex items-start gap-3">
        <div className="h-9 w-9 rounded-full bg-gradient-to-br from-[#824DFF] to-[#AA7BFF] flex items-center justify-center">🤖</div>
        <div className="flex-1">
          <div className="font-semibold">Kenny</div>
          <div className="text-sm text-white/90 mt-1">
            Alles klar! Deine Analyse ist fertig. {rowsCount ? `${rowsCount} Zeilen wurden verarbeitet.` : ''}
            Öffne die <span className="font-semibold">ABC‑Analyse</span> über die Sidebar – oder klick hier unten.
          </div>
          <div className="flex gap-2 mt-3">
            <button onClick={goABC} className="px-3 py-2 rounded-xl bg-gradient-to-r from-[#824DFF] to-[#AA7BFF] text-sm font-semibold">ABC jetzt öffnen</button>
            <button onClick={() => setOpen(false)} className="px-3 py-2 rounded-xl bg-white/10 ring-1 ring-white/15 text-sm">Später</button>
          </div>
        </div>
        <button onClick={() => setOpen(false)} className="text-white/60 hover:text-white">✕</button>
      </div>
    </div>
  )
}