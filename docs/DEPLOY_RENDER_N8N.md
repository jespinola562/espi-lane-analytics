# Deploy on Render + feed it from n8n

## A. Put the app on Render (about 15 minutes)
1. Put this folder in a **private** GitHub repo (do not commit `.env` or `var/`).
2. Render dashboard → **New → Blueprint** → pick the repo. It reads `render.yaml` (Docker, health check `/healthz`, 1 GB persistent disk at `/data`).
   The disk requires a paid instance (Starter, about $7/month).
3. When prompted, set two secrets (long random strings):
   * `APP_PASSWORD` – 12+ chars. Everyone who opens the dashboard types this (any username).
   * `INGEST_KEY` – 24+ chars. Only n8n uses this, to push data in.
4. Open `https://<your-service>.onrender.com` → enter the password. It starts **empty** (no fictional data) until n8n pushes records.

The app refuses to start in production without both secrets. Your Sunnybrook token never goes to Render; it stays in n8n.

## B. n8n workflow (schedule → Sunnybrook → push)
1. **Schedule Trigger** – nightly (or hourly).
2. **HTTP Request (GET)** – your existing Sunnybrook shipment/history node, paged. Keep the token in n8n credentials.
3. **Code / Edit Fields node** – reshape each shipment into one flat record with these columns
   (`config/mapping.json` → `required` is the source of truth; dates `YYYY-MM-DD`):
   `shipment_id, customer_id, customer_name, status, delivery_date, equipment, origin_city, origin_state, origin_zip, dest_city, dest_state, dest_zip, weight, weight_unit, cases, pallets`
4. **HTTP Request (POST)** → `https://<service>.onrender.com/api/ingest/shipments`
   * Header `Authorization: Bearer <INGEST_KEY>`, Content-Type `application/json`
   * Body `{ "records": [ ...all shipment records... ] }`  (send in batches of a few thousand)
5. Repeat for invoice lines → `/api/ingest/invoices` (`invoice_id, line_id, shipment_id, status, post_date, type, amount, currency, credit_applies_to`)
   and, for multi-stop loads, `/api/ingest/stops` (`shipment_id, seq, type, city, state, zip`).
6. Re-running is safe: records are keyed by shipment ID / invoice+line ID, so repeats update instead of duplicating.
   The response lists any rejected rows; the dashboard header shows the time of the last push and the rejected count.

Alert on a non-200 response in n8n (an Error Trigger or an IF on status code) so a failed night does not go unnoticed.

## C. Before trusting it
Run one customer and one period, then reconcile lane totals against Sunnybrook's billing report and a few load documents.
Until `cases` is mapped from an explicit case-count field (not pieces), cost per case will correctly show Unavailable.

## D. Known limits of this hosted version
* One shared password, not per-user roles. Good for a small team; add real accounts before outside users.
* Data is a single JSON file on the persistent disk (fine for tens of thousands of shipments). Move to Postgres if volume grows.
* Back up by downloading `/data/store.json` or re-pushing from n8n (which is the source of truth).

---
## E. Verified n8n workflow for ESPI (use this instead of the generic step B)
Verified on 2026-12-03 against a real `/public-api/v2/shipment` response (829 shipments in the tenant).

1. **Schedule Trigger** (nightly) -> 2. **HTTP Request** GET `https://espifreightcorp.sunnybrooktms.com/public-api/v2/shipment`
   * Header Auth credential (`Authorization: Bearer <token>`), query `perPage` = `100`, `page` = `1`.
   * Options -> Pagination: *Update a Parameter in Each Request*; Type *Query*; Name `page`; Value `{{ $pageCount + 1 }}`;
     Complete When *Other*; expression `{{ $response.body.data.length < 100 }}`.
   * First run = full backfill (about 9 pages). Nightly runs: add query `updatedAt_gte` = `{{ $now.minus({days: 2}).toFormat('yyyy-MM-dd') }}`
     (re-sending is safe because records are keyed by ID).
3. **Code in JavaScript**, mode *Run Once for All Items*: paste `n8n/transform.js`.
4. Three **HTTP Request POST** nodes to `https://<service>.onrender.com/api/ingest/{locations|shipments|invoices}`
   * Header `Authorization: Bearer <INGEST_KEY>`; body (JSON): `{{ JSON.stringify({ records: $json.shipments }) }}`
     (use `$json.invoices`; for locations send CSV or records with columns city,state,lat,lon via `$json.locations`).
   * Send `locations` first, then `shipments`, then `invoices`.

What the real data showed (and how it is handled):
* Status `completed` = delivered. Equipment `VAN` and `VAN-LIFTGATE` both group as dry van (change in `config/mapping.json` to split them). Other statuses/equipment names will appear in the Data mapping panel.
* Customer billing comes from `customerFinancialRates` (e.g. `LINE HAUL`) and counts as posted only when `customerInvoiceDocuments` exist and reconcile to those charges; otherwise pending or flagged.
* Stops carry latitude/longitude, so no separate geocoder is needed.
* **Cases = the Pieces field** (confirmed by ESPI). Blank Pieces stays unknown and 0 stays zero; both are excluded from cost per case and counted as excluded.
* Data-quality flag: one sample load has 1,000 pallets on 500 lb. Check pallet entry.
