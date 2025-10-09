// =============================================
// lib/kenny.ts – Tiny Event API for global Kenny
// =============================================
'use client'

import type { KennyShowDetail } from '@/components/KennyBubble'

export function kennyShow(detail: KennyShowDetail = {}) {
  try { window.dispatchEvent(new CustomEvent('kenny:show', { detail })) } catch {}
}
export function kennyHide() {
  try { window.dispatchEvent(new CustomEvent('kenny:hide')) } catch {}
}
export function kennySet(detail: KennyShowDetail = {}) {
  try { window.dispatchEvent(new CustomEvent('kenny:set', { detail })) } catch {}
}