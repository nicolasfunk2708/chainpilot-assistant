'use client'

import React from 'react'
import { NoopAgentProvider } from '@/components/agents/NoopAgentProvider'

export default function ClientProviders({ children }: { children: React.ReactNode }) {
  return (
    <NoopAgentProvider>
      {children}
    </NoopAgentProvider>
  )
}
