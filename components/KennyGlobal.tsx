// components/KennyGlobal.tsx — wrap Kenny in AgentProvider
'use client'

import React, { PropsWithChildren } from 'react'
import AgentProvider from '@/components/AgentProvider'
import KennyBubble from '@/components/KennyBubble'
import AppKennyEventBridge from '@/components/AppKennyEventBridge'
// fix: use shared UiBridge installer from Kenny tools
import { UiBridgeInstaller } from '@/lib/kenny/tools/uiBridge'

export default function KennyGlobal({ children }: PropsWithChildren) {
  return (
    <AgentProvider>
      {/* Globale Event-Bridges */}
      <AppKennyEventBridge />
      <UiBridgeInstaller />

      {/* Kenny-UI */}
      <KennyBubble />

      {/* Child-Content (AppShell, Pages etc.) */}
      {children}
    </AgentProvider>
  )
}
