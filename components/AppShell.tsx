// =============================================
// components/AppShell.tsx (Black & White Reset – stabiler Baseline-Frame)
// =============================================
'use client'

import React from 'react'
import Topbar from '@/components/Topbar'
import SidebarNav from '@/components/SidebarNav'
import KennyGlobal from '@/components/KennyGlobal'
import AppKennyEventBridge from '@/components/AppKennyEventBridge' // ✅ Bridge-Import

export default function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-dvh bg-black text-white isolate">
      <aside className="fixed left-0 top-10 h-dvh w-72 z-[1000] pointer-events-auto">
        <SidebarNav />
      </aside>

      {/* Topbar (konstante Höhe, volle Breite) */}
      <header className="fixed left-72 right-0 top-0 z-40 h-[100px] bg-black">
        <Topbar />
      </header>

      {/* Content */}
      <main className="pt-[100px] pl-72">
        <section className="mx-auto max-w-screen-xl px-6 py-8">
          {children}
        </section>
      </main>

      {/* Globaler Kenny */}
      <KennyGlobal />

      {/* 🔇 Unsichtbare Kenny-Event-Bridge (nur wenn Flag aktiv) */}
      {process.env.NEXT_PUBLIC_KENNY === '1' && <AppKennyEventBridge />}
    </div>
  )
}
