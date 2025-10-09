// components/KennyGlobal.tsx — wrap Kenny in AgentProvider
'use client'

import React, { PropsWithChildren } from 'react'
import AgentProvider from '@/components/AgentProvider'
import KennyBubble from '@/components/KennyBubble'
import AppKennyEventBridge from '@/components/AppKennyEventBridge'
import uiBridgeInstaller from '@/components/uiBridge'

export default function KennyGlobal({ children }: PropsWithChildren) {
  return (
    <AgentProvider>
      {/* Globale Event-Bridges */}
      <AppKennyEventBridge />
      <uiBridgeInstaller />

      {/* Kenny-UI */}
      <KennyBubble />

      {/* Child-Content (AppShell, Pages etc.) */}
      {children}
    </AgentProvider>
  )
}

