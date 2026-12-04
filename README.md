# ESPI Freight — Sunnybrook lane analytics + PowerPoint export

Read-only analytics workspace: customer cost per shipped case by lane (reefer / dry van first), a lane map, shipment drill-down,
and a **Download PowerPoint** button that uses the same filters and the same calculation as the dashboard.

**Status: runnable with fictional sample data. The live Sunnybrook adapter is a skeleton** until ESPI confirms routes and fields (see "Needs confirming").

## Run it
```bash
npm install            # pptxgenjs, sharp, jszip (Node 18+)
npm test               # 13 tests incl. the $1.35 acceptance example
npm start              # http://localhost:3000   (PORT in .env.example)
npm run sample-deck    # writes samples/ESPI_Sample_GoldenValley_Oct-Nov2026.pptx
```
Credentials: copy `.env.example` to `.env`. The token is read server-side only and is never sent to the browser, exports or logs.

## How it is built
| File | Role |
|---|---|
| `src/report.js` | The single reporting service: CSV import + validation, normalization, billing, weighted metrics, lanes. Money is integer cents. |
| `src/deckmodel.js` | Customer-safe model used by BOTH the deck preview and the PPTX, so exports reconcile to the dashboard. |
| `src/deck.js` | PptxGenJS writer: summary, lane map (native lines/labels over an embedded basemap), lane table (paginated), methodology. |
| `src/server.js`, `public/index.html` | Dependency-free HTTP server and one-screen dashboard. |
| `src/sunnybrook.js`, `config/mapping.json` | Read-only (GET) adapter skeleton and the field/status/charge-type mapping (all values are assumptions to confirm). |
| `data/*.csv` | Fictional fixtures: 2 customers, reverse lane, multi-stop, missing/zero cases, duplicate and split invoices, credit, canceled, EUR, unknown charge type, unmatched city. |

## Hosting (Render) and automatic refresh (n8n)
See `docs/DEPLOY_RENDER_N8N.md`. n8n pulls from Sunnybrook on a schedule and POSTs to `/api/ingest/{shipments|invoices|stops}` with a bearer key; the app saves data on a persistent disk, shows last refresh, and sits behind a password.

## Calculation (deterministic, no AI)
`Customer cost per case = sum(eligible net customer charges) / sum(shipped cases of the same eligible shipments)`
* Eligible = delivered, posted USD billing with no reconciliation flag, and a known **positive** case count. Cases are never estimated from pallets or weight.
* All-in = linehaul + fuel + accessorial − credits attributed to those charges; sales tax excluded. **Linehaul only** toggle applies only linehaul credits.
* Flagged for reconciliation (excluded, shown internally): unknown charge types, unattributed or positive-signed credits, non-USD lines.
* Deliverable-but-unbilled loads are "pending billing": shown internally, excluded from customer KPIs. Canceled/void are ignored. Draft invoice lines are ignored.
* Lanes are directional city→city by equipment. Multi-stop loads = one lane (first pickup → final delivery), billed and counted once.
* Sums show `*` when some shipments lack that quantity. A zero denominator shows **Unavailable**.
* Dates: delivery date, America/Los_Angeles; the snapshot timestamp is on every export.

## Needs confirming with Sunnybrook / ESPI (nothing below is verified)
1. Shipment + history routes, date-filter params, ordering, page numbering/termination; the HTTP 201-with-error-body behavior (the adapter validates payloads).
2. Exact field paths for shipment, stops, weight/unit, **explicit case count** (pieces may not be cases), pallets → fill `sunnybrookFieldPaths` in `config/mapping.json`.
3. Real status values, equipment names, charge types and credit linkage → `statusMap`, `equipmentMap`, `chargeTypeMap`. Unmapped values appear in the dashboard's *Data mapping & quality* panel.
4. Whether invoices, posted credits and charge lines are available by API for a customer; otherwise import an invoice-detail export keyed by shipment ID (CSV import is built).
5. Custom link / embedded-app support in Sunnybrook (optional; not built).
6. ESPI brand colors/logo: the deck uses an assumed navy/orange palette and no logo.

## Known limitations of this first build
* Scheduling lives in n8n. Persistence is a JSON file on the host disk and access is one shared password; move to Postgres and per-user roles if the team or volume grows.
* Location lookup is a six-city sample (`data/locations.csv`). Load a full city/ZIP gazetteer with storage terms that fit your use (POST kind `locations`); unmatched cities are listed and their lanes omitted from the map.
* Basemap is Natural Earth state boundaries (public domain, bundled in `assets/`). Stop street addresses are never exported.

## Live pilot checklist
Import or sync one customer + one period → compare lane totals to Sunnybrook's billing report → spot-check several load documents → record reconciled totals and any discrepancies **before** sending a deck externally.
