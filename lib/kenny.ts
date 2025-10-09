// =============================================
// lib/kenny.ts – Tiny Event API for global Kenny
// =============================================
'use client'

import type { KennyDetail } from '@/components/KennyBubble' // fix: align helper with exported KennyDetail type

export function kennyShow(detail: KennyDetail = {}) {
  try { window.dispatchEvent(new CustomEvent('kenny:show', { detail })) } catch {}
}
export function kennyHide() {
  try { window.dispatchEvent(new CustomEvent('kenny:hide')) } catch {}
}
export function kennySet(detail: KennyDetail = {}) {
  try { window.dispatchEvent(new CustomEvent('kenny:set', { detail })) } catch {}
}
