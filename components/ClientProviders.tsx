'use client'

import React from 'react'
import AgentProvider from '@/components/AgentProvider'
import dynamic from 'next/dynamic'

// Kenny nur im Browser mounten (nutzt window/localStorage/Events)
const KennyConsole = dynamic(() => import('@/components/KennyConsole'), { ssr: false })

export default function ClientProviders({ children }: { children: React.ReactNode }) {
  return (
    <AgentProvider>
      {children}
      {/* globaler Chat/Launcher */}
      <KennyConsole />
    </AgentProvider>
  )
}
