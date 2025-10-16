// =============================================
// app/layout.tsx – Root Layout
// - AppShell global
// =============================================
import type { Metadata } from 'next'
import './globals.css'
import AppShell from '@/components/AppShell'

import { NoopAgentProvider } from '@/components/agents/NoopAgentProvider'

export const metadata: Metadata = {
  title: 'ChainPilot',
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="de">
      <body className="bg-black text-white">
        <NoopAgentProvider>
          <AppShell>{children}</AppShell>
        </NoopAgentProvider>
      </body>
    </html>
  )
}
