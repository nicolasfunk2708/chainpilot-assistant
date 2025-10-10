'use client'

import { useEffect, useState } from 'react'
import { getOptions } from '@/lib/data/selectors'

type SupplierOption = { id: string; name: string; skuCount: number }
type SkuOption = { id: string; name: string; supplierId?: string }

type UseSimulationOptionsResult = {
  suppliers: SupplierOption[]
  skus: SkuOption[]
  groupedSkus: Record<string, SkuOption[]>
}

export function useSimulationOptions(): UseSimulationOptionsResult {
  const [state, setState] = useState<UseSimulationOptionsResult>({ suppliers: [], skus: [], groupedSkus: {} })

  useEffect(() => {
    try {
      const { suppliers, skus } = getOptions()
      const grouped: Record<string, SkuOption[]> = {}
      for (const sku of skus) {
        const supplier = sku.supplierId || '—'
        if (!grouped[supplier]) grouped[supplier] = []
        grouped[supplier].push(sku)
      }
      setState({ suppliers, skus, groupedSkus: grouped })
    } catch (error) {
      console.warn('[useSimulationOptions] failed to load options:', error)
    }
  }, [])

  return state
}
