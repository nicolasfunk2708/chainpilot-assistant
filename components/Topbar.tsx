// =============================================
// components/Topbar.tsx (Topbar bleibt leer – Logo wandert in Sidebar)
// =============================================

/**
 * Global Topbar – rechte Button-Gruppe
 * - Rechts ausgerichtet am Displayrand
 * - Zwei lila Buttons: Sign Up, Login
 * - Ein blauer Button: Reset Dataset
 * - Keine weiteren Änderungen/Abhängigkeiten
 */

'use client'

import React from 'react'
import Link from 'next/link'
import RefreshDataButton from '@/components/RefreshDataButton'

/**
 * Global Topbar – Style-Harmonie
 * Vereinheitlichte Buttons (Shadow + Focus-Ring + Maße)
 */
export default function Topbar() {
  const btnBase = 'inline-flex items-center gap-2 px-5 py-2.5 rounded-full text-sm font-semibold text-white shadow focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-offset-transparent'
  const btnPurple = 'bg-[#824DFF] hover:bg-[#6f3dff] focus:ring-[#824DFF]/40'

  return (
    <div className="h-[100px] w-full relative flex items-center">
      {/* Rechte, fixe Button-Gruppe */}
      <div className="absolute right-6 top-1/2 -translate-y-1/2 flex items-center gap-3">
        {/* Upload Data */}
        <Link href="/upload" aria-label="Upload Data" className={`${btnBase} ${btnPurple}`}>
          Upload Data
        </Link>

        {/* Connect ERP */}
        <Link href="/connect" aria-label="Connect ERP or Shopify" className={`${btnBase} ${btnPurple}`}>
          Connect ERP/Shopify
        </Link>

        {/* Reset Dataset (blau) – eigener Component, gleicher Shadow/Ring via Komponente */}
        <RefreshDataButton />
      </div>
    </div>
  )
}
