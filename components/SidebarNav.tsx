// =============================================
// components/SidebarNav.tsx (einheitliche Sidebar mit Icons + Labels)
// =============================================
'use client'

import React, { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import Image from 'next/image'

type Item = { href: string; label: string; Icon: (p: React.SVGProps<SVGSVGElement>) => React.ReactElement } // fix: avoid JSX namespace usage for TS 5 compatibility

const TOGGLE_KEY = 'cp.workspace.tools'

// Lokale, einfache weiße SVG-Icons
const AgentIcon = (p: React.SVGProps<SVGSVGElement>) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5" {...p}>
    <path d="M12 12a5 5 0 1 0-5-5" />
    <path d="M7 7v3a2 2 0 0 0 2 2h3" />
    <path d="M3 21v-2a4 4 0 0 1 4-4h3" />
    <path d="M16 22h2a3 3 0 0 0 3-3v-2" />
    <path d="M16 2h2a3 3 0 0 1 3 3v2" />
    <path d="M9 18l3 3 3-3" />
  </svg>
)
const UploadIcon = (p: React.SVGProps<SVGSVGElement>) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5" {...p}>
    <path d="M12 16V3" /><path d="M7 8l5-5 5 5" /><path d="M20 21H4" />
  </svg>
)
const PieIcon = (p: React.SVGProps<SVGSVGElement>) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5" {...p}>
    <path d="M21.21 15.89A10 10 0 1 1 8 2.83" /><path d="M22 12A10 10 0 0 0 12 2v10z" />
  </svg>
)
const ReorderIcon = (p: React.SVGProps<SVGSVGElement>) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5" {...p}>
    <path d="M3 7h13" /><path d="M3 12h18" /><path d="M3 17h8" />
  </svg>
)
const CoinsIcon = (p: React.SVGProps<SVGSVGElement>) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5" {...p}>
    <ellipse cx="12" cy="5" rx="9" ry="3" /><path d="M3 5v6c0 1.7 4 3 9 3s9-1.3 9-3V5" /><path d="M3 11v6c0 1.7 4 3 9 3s9-1.3 9-3v-6" />
  </svg>
)
const ActivityIcon = (p: React.SVGProps<SVGSVGElement>) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5" {...p}>
    <path d="M22 12H18l-3 7-4-14-3 7H2" />
  </svg>
)
const CompassIcon = (p: React.SVGProps<SVGSVGElement>) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5" {...p}>
    <circle cx="12" cy="12" r="10" />
    <polygon points="12 6 16 12 12 18 8 12" />
  </svg>
)

const primaryItems: Item[] = [
  { href: '/workspace', label: 'Workspace (Agent)', Icon: AgentIcon },
  { href: '/upload', label: 'Datei-Upload', Icon: UploadIcon },
]

const toolItems: Item[] = [
  { href: '/forecast', label: 'Forecasting', Icon: ActivityIcon },
  { href: '/abc', label: 'Stock-ABC & Coverage', Icon: PieIcon },
  { href: '/eoq', label: 'EOQ & Reorder', Icon: ReorderIcon },
  { href: '/what-if', label: 'What-If Studio', Icon: CompassIcon },
  { href: '/service', label: 'Service & NWC', Icon: CoinsIcon },
]

export default function SidebarNav() {
  const pathname = usePathname()
  const [showTools, setShowTools] = useState(false)

  useEffect(() => {
    try {
      const stored = localStorage.getItem(TOGGLE_KEY)
      setShowTools(stored === '1')
    } catch {
      setShowTools(false)
    }
  }, [])

  const toggleTools = useCallback(() => {
    setShowTools((prev) => {
      const next = !prev
      try {
        localStorage.setItem(TOGGLE_KEY, next ? '1' : '0')
      } catch {
        /* ignore */
      }
      return next
    })
  }, [])

  const renderItem = (item: Item) => {
    const active = pathname === item.href
    return (
      <Link
        key={item.href}
        href={item.href}
        className={`flex w-full items-center gap-3 rounded-xl px-3 py-2 text-sm transition-colors cursor-pointer ${
          active ? 'bg-white/5 text-white' : 'text-white/80 hover:text-white hover:bg-white/5'
        }`}
      >
        <item.Icon className="h-5 w-5 shrink-0 pointer-events-none" />
        <span className="truncate">{item.label}</span>
      </Link>
    )
  }

  return (
    <nav className="space-y-1">
      {/* Logo + Wortmarke oben links, minimal größer */}
      <div className="mb-10 flex items-center px-1">
        <Image src="/logo.svg" alt="ChainPilot" width={72} height={48} priority />
        <span className="ml-4 text-[25px] font-semibold tracking-tight text-white">ChainPilot</span>
      </div>

      {primaryItems.map(renderItem)}

      <div className="mt-6 px-3">
        <button
          type="button"
          onClick={toggleTools}
          className="flex w-full items-center justify-between rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs font-semibold uppercase tracking-wide text-white/60 hover:text-white"
        >
          <span>Tools (optional)</span>
          <span className={`transition-transform ${showTools ? 'rotate-90 text-white' : 'text-white/50'}`}>›</span>
        </button>
      </div>

      {showTools ? (
        <div className="space-y-1 pt-2">
          {toolItems.map(renderItem)}
        </div>
      ) : null}

    </nav>
  )
}
