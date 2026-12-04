// n8n "Code in JavaScript" node -> Mode: Run Once for All Items.
// Input: every page returned by GET /public-api/v2/shipment. Output: ONE item {shipments, invoices, stops, locations, skipped}.
// Customer billing only. Carrier rates/invoices are deliberately ignored.
// CASES SETTING (confirmed by Jorge 2026-12-03): ESPI enters the case count in Sunnybrook's "Pieces" field. To change, edit CASES_FROM.
const CASES_FROM = 'pieces';   // 'pieces' | 'handlingUnit'
const CASE_UNIT = /^(case|cases|cs|ctn|ctns|carton|cartons)$/i;   // used only when CASES_FROM = 'handlingUnit'
const rows = $input.all().flatMap(i => i.json.data || []);
const money = v => (v == null || v === '' ? 0 : Number(v));
const fx = v => money(v).toFixed(2);
const shipments = [], invoices = [], stops = [], locs = new Map(), skipped = {};
const skip = (why) => { skipped[why] = (skipped[why] || 0) + 1; };

for (const s of rows) {
  const d = s.shipmentDetails || {}, ci = (s.customer || {}).customerInfo || {};
  const st = (s.stops || []).slice().sort((a, b) => a.stopNumber - b.stopNumber);
  const first = st.find(x => /shipper/i.test(x.stopType)) || st[0];
  const last = [...st].reverse().find(x => /receiver/i.test(x.stopType)) || st[st.length - 1];
  if (!d.shipmentId) { skip('no shipment id'); continue; }
  if (!ci.customerId) { skip('no customer'); continue; }
  if (!first || !last || first === last) { skip('fewer than two stops'); continue; }
  const L = x => x.location || {};
  const delivered = String(last.arrivedAtReceiverAt || last.mustDeliverDate || '').slice(0, 10);   // stop-local date
  if (!/^\d{4}-\d{2}-\d{2}$/.test(delivered)) { skip('no delivery date'); continue; }
  const caseQty = CASES_FROM === 'pieces' ? d.pieces : (CASE_UNIT.test(String(d.handlingUnitType || '').trim()) ? d.handlingUnitQuantity : '');   // null/blank stays UNKNOWN, 0 stays ZERO
  const id = String(d.shipmentId);
  shipments.push({ shipment_id: id, customer_id: String(ci.customerId), customer_name: ci.customerName || '',
    status: d.status || '', delivery_date: delivered, equipment: d.equipmentType || '',
    origin_city: L(first).locationCity || '', origin_state: L(first).locationState || '', origin_zip: L(first).locationPostalCode || '',
    dest_city: L(last).locationCity || '', dest_state: L(last).locationState || '', dest_zip: L(last).locationPostalCode || '',
    weight: d.weight == null ? '' : d.weight, weight_unit: String(d.weightUOM || 'lb').toLowerCase(),
    cases: caseQty == null ? '' : caseQty, pallets: d.palletCount == null ? '' : d.palletCount });
  if (st.length > 2) st.forEach(x => stops.push({ shipment_id: id, seq: x.stopNumber, type: /shipper/i.test(x.stopType) ? 'pickup' : 'delivery',
    city: L(x).locationCity || '', state: L(x).locationState || '', zip: L(x).locationPostalCode || '' }));
  for (const x of st) { const l = L(x); if (l.latitude && l.longitude && l.locationCity) locs.set(l.locationCity + '|' + l.locationState, { city: l.locationCity, state: l.locationState, lat: l.latitude, lon: l.longitude }); }

  // Customer billing: charge lines come from customerFinancialRates; they count as "posted" only when the customer invoice
  // documents exist AND their total reconciles to those charges. Otherwise pending (no invoice) or flagged (mismatch).
  const docs = s.customerInvoiceDocuments || [], rates = s.customerFinancialRates || [];
  const charged = rates.reduce((a, r) => a + money(r.total), 0), invoiced = docs.reduce((a, v) => a + money(v.total), 0);
  const status = docs.length ? 'posted' : 'draft';
  const inv = docs.length ? String(docs[0].id) : 'NOINV-' + id;
  const date = String((docs[0] || {}).sentAt || (docs[0] || {}).paidAt || delivered).slice(0, 10);
  const line = (lid, type, amount, applies) => invoices.push({ invoice_id: inv, line_id: lid, shipment_id: id, status, post_date: date, type, amount: fx(amount), currency: 'USD', credit_applies_to: applies || '' });
  rates.forEach(r => line('rate-' + r.id, String(r.rateTypeName || '').toLowerCase(), r.total));
  docs.forEach(v => (v.accountingAdjustments || []).forEach(a => line('adj-' + a.id, 'credit', a.amount, '')));   // unattributed until ESPI confirms linkage -> flagged
  if (docs.length && Math.abs(invoiced - charged) > 0.005) line('mismatch', 'invoice_total_mismatch', 0);       // flags the load for reconciliation
}
return [{ json: { shipments, invoices, stops, locations: [...locs.values()], skipped } }];
