# Kenny v2 – Engine, Datenfluss & Nutzung

## Zielbild
Kenny nutzt **ausschließlich** bestehende Berechnungen (Forecast, ABC & Coverage, EOQ/ROP/Sim). Alle Page-Ergebnisse werden serverseitig gespiegelt und als einheitliche Datengrundlage für Simulationen/Antworten/Visualisierungen verwendet. **Keine neuen Methoden/KPIs**.

## Architektur (Kurz)
- **Mirror-Hooks (Client)** spiegeln nach jedem Upload/Neuberechnung:
  - `upload`, `forecast`, `abc`, `coverage`, `eoq` → `POST /api/kenny/ingest`
  - Parameter-Änderungen → `POST /api/kenny/track`
- **Engine (Server)**: `/kenny-engine/*`
  - Store (`/tmp/*.json`): Views, Parameterverlauf, Insights, Runs
  - API-Orchestrator: `readDataset`, `simulate`, `exportOrders`, `planSkuOptimization`, `explain`
- **Agent Workspace**
  - Chat-Hülle interpretiert Antworten + **UICommands** (Variant A: openPage, setFilter, selectSKU, showViz, download)
  - **VizPanel** rechts rendert `VizSpec` (bar/line/pie/list/table)

## Endpunkte
- `POST /api/kenny/ingest` → `{ key: 'upload'|'forecast'|'abc'|'coverage'|'eoq', rows: any[] }`
- `POST /api/kenny/track` → `ParameterChange`
- `GET  /api/kenny/dataset?view=<key>&filters=<json>`
- `POST /api/kenny/simulate` → `SimInput`:
  - `abc_overview`
  - `capital_at_risk` (`optimize_capital` kompatibel)
  - `coverage_window { sku, days }`
  - `oos_risk { sku, days, runs? }` (Lost-Sales standard ON, echte Logik über Adapter)
  - `orders_due_today`
  - `optimize_sku { sku }` (agentische Empfehlung, **nur Ableitungen**)
- `POST /api/kenny/export/orders` → `{ todayOnly: boolean }` → CSV in `result.download`
- Debug:
  - `GET /api/kenny/status`
  - `GET /api/kenny/debug/dump?view=upload|forecast|abc|coverage|eoq|params|insights|runs`

## Datenverträge
Siehe `kenny-engine/types.ts` (ViewKey, UploadItem, ForecastPoint, ABCRow, CoverageRow, EOQRow, ParameterChange, VizSpec, SimResult, Insight, RunSnapshot, SimInput).

## STRIKTE WIEDERVERWENDUNG
- Adapter in `kenny-engine/adapters.ts` rufen die **existierenden** Page-Funktionen (Forecast-Zugriff, OOS/MC, Due Orders) auf. Bis die Imports 1:1 verdrahtet sind, liefern Fallbacks gespiegelt/neutralisierte Werte (keine neue Logik).

## Speicher
- Default: `/tmp/*` (Serverless-ephemeral). Persistenz ist nicht garantiert – **okay** für Rechen-/Sim-Ergebnisse. Bei Bedarf ENV `KENNY_STORE_DIR` nachrüsten (Backlog).

## Konfiguration (ENV)
- `KENNY_STORE_DIR` – Pfad für Kenny-Store (Default: `/tmp`)
- `KENNY_API_TOKEN` – Shared secret für PROD-API-Aufrufe (Header `x-chainpilot-auth`).
- `KENNY_AUTH_DISABLED=1` – Nur im Notfall setzen, deaktiviert Auth in PROD.

## Visualisierung
- `VizSpec`: `bar|line|pie|list|table`
- `VizPanel` rendert inline SVG, keine neuen Libs.

## Parameter-Tracking & Agentic Memory
- **Jede** UI-Änderung wird geloggt (`/api/kenny/track`).
- Insights + RunSnapshots ermöglichen Begründungen & Reproduzierbarkeit.

## Akzeptanzkriterien (MVP)
1) Spiegelung der 5 Views funktionsfähig.
2) Q&A/Sim nutzen ausschließlich gespiegelte Daten.
3) Exporte (todayOnly) liefern CSV + Tabelle.
4) UICommands steuern Seiten deterministisch (keine Click-Emulation).
5) Monte-Carlo default `runs=500`, Lost-Sales = ON (Adapter).
