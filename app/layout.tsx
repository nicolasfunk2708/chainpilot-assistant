// =============================================
// app/layout.tsx – Root Layout
// - AppShell global
// - AgentProvider global (API-Orchestrierung)
// - AgentBridge global (Events -> Router/LS)
// - KennyConsole global (UI)
// =============================================
import type { Metadata } from 'next'
import './globals.css'
import AppShell from '@/components/AppShell'

// Client-Komponenten:
import AgentProvider from '@/components/AgentProvider'
import AgentBridge from '@/components/AgentBridge'
import KennyConsole from '@/components/KennyConsole'

export const metadata: Metadata = {
  title: 'ChainPilot',
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="de">
      <body className="bg-black text-white">
        <AgentProvider>
          <AppShell>{children}</AppShell>
          {/* Global: verbindet Kenny-Kommandos mit Navigation & State */}
          <AgentBridge />
          {/* Global: sichtbare Konsole */}
          <KennyConsole />
        </AgentProvider>
      </body>
    </html>
  )
}
