type ForecastExportRow = {
  date: string
  actual?: number | null
  forecast?: number | null
  bandLow?: number | null
  bandHigh?: number | null
}

type ForecastExportMeta = {
  supplier?: string | null
  serviceLevel?: number | null
  topN?: number | null
  coverageDays?: number | null
  timestamp?: number
}

type ForecastExportOptions = {
  rows: ForecastExportRow[]
  metadata: ForecastExportMeta
}

const CSV_SEPARATOR = ','

function formatValue(val: unknown): string {
  if (val == null) return ''
  if (typeof val === 'number') return Number.isFinite(val) ? String(val) : ''
  const str = String(val)
  if (str.includes('"') || str.includes(CSV_SEPARATOR) || /[\r\n]/.test(str)) {
    return '"' + str.replace(/"/g, '""') + '"'
  }
  return str
}

function formatTimestamp(ts?: number): string {
  if (!ts) return ''
  try {
    const d = new Date(ts)
    if (Number.isNaN(d.getTime())) return ''
    const pad = (n: number) => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
  } catch {
    return ''
  }
}

export function buildForecastCsv(options: ForecastExportOptions): string {
  const { rows, metadata } = options
  const metaEntries: [string, string][] = [
    ['supplier', metadata.supplier ?? ''],
    ['serviceLevel', metadata.serviceLevel != null ? String(metadata.serviceLevel) : ''],
    ['topN', metadata.topN != null ? String(metadata.topN) : ''],
    ['coverageDays', metadata.coverageDays != null ? String(metadata.coverageDays) : ''],
    ['timestamp', formatTimestamp(metadata.timestamp)],
  ]

  const metaLines = metaEntries.map(([k, v]) => `# ${k},${formatValue(v)}`)
  const header = ['date', 'actual', 'forecast', 'bandLow', 'bandHigh'].join(CSV_SEPARATOR)

  const dataLines = rows.map((row) => {
    const values = [
      formatValue(row.date),
      formatValue(row.actual),
      formatValue(row.forecast),
      formatValue(row.bandLow),
      formatValue(row.bandHigh),
    ]
    return values.join(CSV_SEPARATOR)
  })

  return [...metaLines, header, ...dataLines].join('\n')
}

export function exportForecastCsv(options: ForecastExportOptions) {
  const csv = buildForecastCsv(options)
  if (typeof window === 'undefined') return
  try {
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
    const stamp = options.metadata.timestamp ? new Date(options.metadata.timestamp) : new Date()
    const pad = (n: number) => String(n).padStart(2, '0')
    const filename = `forecast_export_${stamp.getFullYear()}-${pad(stamp.getMonth() + 1)}-${pad(stamp.getDate())}_${pad(stamp.getHours())}-${pad(stamp.getMinutes())}.csv`
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = filename
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    URL.revokeObjectURL(url)
  } catch (error) {
    console.warn('[exportForecastCsv] Failed to export CSV:', error)
  }
}

export type { ForecastExportRow, ForecastExportMeta, ForecastExportOptions }
