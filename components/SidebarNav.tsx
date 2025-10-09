// =============================================
// components/SidebarNav.tsx (einheitliche Sidebar mit Icons + Labels)
// =============================================
'use client'

import React from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import Image from 'next/image'

type Item = { href: string; label: string; Icon: (p: React.SVGProps<SVGSVGElement>) => React.ReactElement } // fix: avoid JSX namespace usage for TS 5 compatibility

// Lokale, einfache weiße SVG-Icons
const HomeIcon = (p: React.SVGProps<SVGSVGElement>) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5" {...p}>
    <path d="M3 11l9-8 9 8" /><path d="M5 10v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V10" />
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

const items: Item[] = [
  { href: '/', label: 'Start', Icon: HomeIcon },
  { href: '/upload', label: 'Datei-Upload', Icon: UploadIcon },
  { href: '/abc', label: 'Stock-ABC & Coverage', Icon: PieIcon },
  { href: '/eoq', label: 'EOQ & Reorder', Icon: ReorderIcon },
  { href: '/service', label: 'Service & NWC', Icon: CoinsIcon },
  { href: '/forecast', label: 'Forecasting', Icon: ActivityIcon },
  { href: '/what-if', label: 'What-If Studio', Icon: CompassIcon },
]

export default function SidebarNav() {
  const pathname = usePathname()
  return (
    <nav className="space-y-1">
      {/* Logo + Wortmarke oben links, minimal größer */}
      <div className="mb-10 flex items-center px-1">
        <Image src="/logo.svg" alt="ChainPilot" width={72} height={48} priority />
        <span className="ml-4 text-[25px] font-semibold tracking-tight text-white">ChainPilot</span>
      </div>

{items.map(({ href, label, Icon }) => {
  const active = pathname === href
  return (
    <Link
      key={href}
      href={href}
      className={`flex w-full items-center gap-3 rounded-xl px-3 py-2 text-sm transition-colors cursor-pointer ${
        active ? 'bg-white/5 text-white' : 'text-white/80 hover:text-white hover:bg-white/5'
      }`}
    >
      <Icon className="h-5 w-5 shrink-0 pointer-events-none" />
      <span className="truncate">{label}</span>
    </Link>
  )
})}

    </nav>
  )
}
