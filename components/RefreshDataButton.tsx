// ================================
// components/RefreshDataButton.tsx – Harmonized Styles v2
// ================================
'use client'

import React from 'react'
import { useRouter, usePathname } from 'next/navigation'

function clearAllChainPilot() {
  try {
    const ls = window.localStorage
    const rm = (k: string) => { try { ls.removeItem(k) } catch {} }
    const keys = new Set<string>()
    // bekannte Keys
    ;['cp.rows','chainpilot.dataset','chainpilot:rows','uploadRows','cp.mapping','chainpilot.mapping','mapping','cp.analysis.ready','cp.abc.thresholds'].forEach(k => keys.add(k))
    // alle cp.* und chainpilot* löschen
    try {
      for (let i = 0; i < ls.length; i++) { const k = ls.key(i); if (!k) continue; if (k.startsWith('cp.') || k.startsWith('chainpilot')) keys.add(k) }
    } catch {}
    keys.forEach(rm)

    // (Optional) sessionStorage ebenfalls säubern
    try {
      const ss = window.sessionStorage
      const del: string[] = []
      for (let i = 0; i < ss.length; i++) { const k = ss.key(i); if (!k) continue; if (k.startsWith('cp.') || k.startsWith('chainpilot')) del.push(k) }
      del.forEach(k => { try { ss.removeItem(k) } catch {} })
    } catch {}

    // Events an App schicken
    try { window.dispatchEvent(new CustomEvent('cp:analysis:cleared', { detail: { reason: 'hard_reset' } })) } catch {}
    try { window.dispatchEvent(new CustomEvent('cp:upload:cleared', { detail: { reason: 'hard_reset' } })) } catch {}
    try { window.dispatchEvent(new CustomEvent('cp:hard-reset')) } catch {}

    // Broadcast an andere Tabs
    try { const bc = new BroadcastChannel('chainpilot'); bc.postMessage({ type: 'hard-reset' }); bc.close() } catch {}
  } catch {}
}

export default function RefreshDataButton() {
  const router = useRouter()
  const pathname = usePathname()

  const handleClick = () => {
    const ok = window.confirm('Alle Analyse‑Daten zurücksetzen und leeren?')
    if (!ok) return
    clearAllChainPilot()
    // Zur Upload-Seite führen
    try {
      if (pathname !== '/upload') router.push('/upload')
      // kleinen Timeout, damit Listeners reagieren können, dann refresh
      setTimeout(() => router.refresh(), 50)
    } catch {}
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      aria-label="Reset Dataset"
      title="Alle Daten zurücksetzen"
      className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full text-sm font-semibold bg-[#2EA8FF] text-white shadow hover:bg-[#1f98f0] focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-offset-transparent focus:ring-[#2EA8FF]/40"
    >
      <span aria-hidden>↻</span>
      <span>Reset Dataset</span>
    </button>
  )
}

// ================================
// ⬇️ Einbau in die Topbar (Beispiel)
// ================================
// In app/layout.tsx (oder deiner Topbar-Komponente):
// import RefreshDataButton from '@/components/RefreshDataButton'
// ...
// <header className="sticky top-0 z-50 backdrop-blur bg-black/30 border-b border-white/10">
//   <div className="mx-auto max-w-7xl px-4 h-14 flex items-center gap-3">
//     <div className="text-white font-semibold">ChainPilot</div>
//     <div className="ml-auto">
//       <RefreshDataButton />
//     </div>
//   </div>
// </header>
