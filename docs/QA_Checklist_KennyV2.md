# QA-Checkliste – Kenny v2

## Vorbereitung
- `npm run dev`
- Pages öffnen: **Upload**, **Forecast**, **ABC**, **EOQ** (damit die Mirror-Hooks Daten füllen)
- `/api/kenny/status` prüfen → counts > 0 für relevante Views

## Smoke
- `POST /api/kenny/simulate { kind: "abc_overview" }` → Pie im VizPanel
- `POST /api/kenny/simulate { kind: "capital_at_risk", topN: 5 }` → Bar (Top-Stock-Value SKUs)
- `POST /api/kenny/simulate { kind: "coverage_window", sku: "<sku>", days: 30 }` → Line (Fcst)
- `POST /api/kenny/simulate { kind: "oos_risk", sku: "<sku>", days: 30 }` → Tabelle (Adapter-KPIs)
- `POST /api/kenny/simulate { kind: "orders_due_today" }` → Tabelle ≈ Page
- `POST /api/kenny/export/orders { todayOnly:true }` → CSV-Download

## Parameter-Tracking
- Slider/Inputs/Methoden ändern auf Forecast/ABC/EOQ → `POST /api/kenny/track` sichtbar (Network)
- `/api/kenny/debug/dump?view=params` → Entries vorhanden

## Agentic Memory
- `optimize sku <sku>` → Insight geloggt: `/api/kenny/debug/dump?view=insights` (tag: optimization)
- `/api/kenny/status` → runs/insights inkrementiert

## Parität (Spot)
- Forecast-Serie in Page vs. `coverage_window` (erste 5 Punkte)
- Due-Today-Liste in Page vs. `orders_due_today`
- OOS/MC KPIs vs. Page (wenn Adapter an echte Funktion gebunden)

## Fehlerrobustheit
- Falsche Inputs → JSON `{ ok:false, error: ... }` (keine „Unexpected token 'I'…“)
- Routen laufen mit `runtime='nodejs'` (fs verfügbar)

## Abnahme (Go)
- Alle oben „grün“
- Keine globalen Layout-Änderungen, keine neuen KPIs/Methoden
