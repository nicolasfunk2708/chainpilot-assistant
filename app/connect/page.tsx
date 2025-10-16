'use client'

import Link from 'next/link'

export default function ConnectPage() {
  return (
    <div className="text-white">
      <header className="mb-8">
        <h1 className="text-3xl font-semibold tracking-tight">Connect ERP / Shopify</h1>
        <p className="text-white/60">
          Verbinde ChainPilot mit deinem ERP oder Shop-System. Konnektoren sind in Arbeit – starte vorerst mit dem Datei-Upload.
        </p>
      </header>

      <div className="rounded-3xl border border-white/10 bg-white/5 p-10 ring-1 ring-white/10">
        <p className="text-white/70">
          Der ChainPilot Agent kann Bestände und Forecasts direkt aus deinem ERP übernehmen, sobald er wieder aktiv ist. Wir unterstützen zeitnah gängige Systeme
          (SAP, Microsoft Dynamics, Shopify, plentymarkets). Melde dich bei uns, wenn du einen Connector priorisieren möchtest.
        </p>

        <div className="mt-6 flex flex-wrap gap-4 text-sm">
          <span className="rounded-full border border-white/20 px-4 py-2 text-white/70">SAP S/4HANA</span>
          <span className="rounded-full border border-white/20 px-4 py-2 text-white/70">Microsoft Dynamics 365</span>
          <span className="rounded-full border border-white/20 px-4 py-2 text-white/70">Shopify</span>
          <span className="rounded-full border border-white/20 px-4 py-2 text-white/70">plentymarkets</span>
        </div>

        <div className="mt-10 flex items-center gap-4">
          <Link
            href="/upload"
            className="rounded-full bg-[#824DFF] px-5 py-2.5 text-sm font-semibold text-white shadow hover:bg-[#6f3dff]"
          >
            Datei-Upload nutzen
          </Link>
          <a
            href="mailto:support@chainpilot.ai"
            className="rounded-full border border-white/20 px-5 py-2.5 text-sm text-white/80 hover:text-white hover:bg-white/10"
          >
            Connector anfragen
          </a>
        </div>
      </div>
    </div>
  )
}
