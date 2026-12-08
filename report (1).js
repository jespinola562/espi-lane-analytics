'use strict';
// Single reporting service: the dashboard, the deck preview and the PPTX all consume buildReport().
const fs = require('fs'), path = require('path');
const { parseCsv } = require('./csv');
const MAP = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config', 'mapping.json'), 'utf8'));

const up = s => String(s || '').trim().toUpperCase().replace(/\s+/g, ' ');
const locKey = (c, s) => up(c) + '|' + up(s);

// Money is integer cents. Returns {v} or {v:null, bad:true}
function cents(s) {
  if (s === '' || s == null) return { v: null };
  const t = String(s).replace(/[$,\s]/g, '');
  if (!/^-?\d+(\.\d{1,2})?$/.test(t)) return { v: null, bad: true };
  const neg = t[0] === '-'; const [i, d = ''] = t.replace('-', '').split('.');
  return { v: (Number(i) * 100 + Number((d + '00').slice(0, 2))) * (neg ? -1 : 1) };
}
// Quantity states keep zero, missing and invalid distinguishable
function qty(s) {
  if (s === '' || s == null) return { state: 'unknown', v: null };
  const n = Number(String(s).replace(/,/g, ''));
  if (!Number.isFinite(n) || n < 0) return { state: 'invalid', v: null };
  return n === 0 ? { state: 'zero', v: 0 } : { state: 'known', v: n };
}
function canon(city, state) {
  const a = MAP.cityAliases[locKey(city, state)];
  if (a) { const [c, s] = a.split('|'); return { city: c, state: s }; }
  return { city: String(city).trim(), state: up(state) };
}

function emptyStore(source = '') {
  return { source, loadedAt: null, shipments: new Map(), stops: new Map(), lines: new Map(), locations: new Map(),
    dupLines: 0, unmapped: { statuses: new Set(), equipment: new Set(), chargeTypes: new Set(), creditTargets: new Set() } };
}
const missingCols = (h, req) => req.filter(c => !h.includes(c));

function importLocations(store, text) {
  const { records } = parseCsv(text);
  for (const r of records) store.locations.set(locKey(r.city, r.state), { lat: Number(r.lat), lon: Number(r.lon) });
}

function importShipments(store, text) {
  const { headers, records } = parseCsv(text);
  const res = { kind: 'shipments', imported: 0, rejected: [], missingColumns: missingCols(headers, MAP.required.shipments) };
  if (res.missingColumns.length) return res;
  records.forEach((r, i) => {
    const why = [], wu = (r.weight_unit || '').toLowerCase();
    if (!r.shipment_id) why.push('missing shipment_id');
    if (!r.customer_id) why.push('missing customer_id');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(r.delivery_date)) why.push('delivery_date must be YYYY-MM-DD');
    if (!r.origin_city || !r.dest_city) why.push('missing origin/destination');
    if (r.weight !== '' && !(wu in MAP.weightToLbs)) why.push('unknown weight_unit "' + r.weight_unit + '"');
    if (why.length) { res.rejected.push({ row: i + 2, id: r.shipment_id, reason: why.join('; ') }); return; }
    const status = MAP.statusMap[r.status.toLowerCase()] ?? null; if (status == null) store.unmapped.statuses.add(r.status);
    let equipment = MAP.equipmentMap[r.equipment.toLowerCase()]; if (!equipment) { store.unmapped.equipment.add(r.equipment); equipment = r.equipment || 'unknown'; }
    const w = qty(r.weight); const lbs = w.v == null ? w : { ...w, v: w.v * MAP.weightToLbs[wu] };
    store.shipments.set(r.shipment_id, { id: r.shipment_id, customerId: r.customer_id, customerName: r.customer_name, statusRaw: r.status, status,
      date: r.delivery_date, equipment, o: { ...canon(r.origin_city, r.origin_state), zip: r.origin_zip || '' }, d: { ...canon(r.dest_city, r.dest_state), zip: r.dest_zip || '' },
      lbs, cases: qty(r.cases), pallets: ((q) => q.v > (MAP.maxPalletsPerLoad || 1e9) ? { state: 'invalid', v: null, raw: q.v } : q)(qty(r.pallets)) });   // implausible pallet counts are treated as invalid, not summed
    res.imported++;
  });
  store.loadedAt = new Date(); return res;
}

function importStops(store, text) {
  const { headers, records } = parseCsv(text);
  const res = { kind: 'stops', imported: 0, rejected: [], missingColumns: missingCols(headers, MAP.required.stops) };
  if (res.missingColumns.length) return res;
  const by = new Map();
  records.forEach((r, i) => {
    if (!r.shipment_id || !Number.isInteger(Number(r.seq)) || !['pickup', 'delivery'].includes(r.type)) { res.rejected.push({ row: i + 2, id: r.shipment_id, reason: 'bad shipment_id/seq/type' }); return; }
    if (!by.has(r.shipment_id)) by.set(r.shipment_id, new Map());
    by.get(r.shipment_id).set(Number(r.seq), { seq: Number(r.seq), type: r.type, ...canon(r.city, r.state), zip: r.zip || '' }); res.imported++;
  });
  for (const [id, m] of by) store.stops.set(id, [...m.values()].sort((a, b) => a.seq - b.seq));
  return res;
}

function importInvoices(store, text) {
  const { headers, records } = parseCsv(text);
  const res = { kind: 'invoices', imported: 0, duplicates: 0, rejected: [], missingColumns: missingCols(headers, MAP.required.invoices) };
  if (res.missingColumns.length) return res;
  records.forEach((r, i) => {
    const amt = cents(r.amount), why = [];
    if (!r.invoice_id || !r.line_id) why.push('missing invoice_id/line_id');
    if (!r.shipment_id) why.push('missing shipment_id');
    if (amt.bad) why.push('amount not a decimal');
    if (why.length) { res.rejected.push({ row: i + 2, id: r.invoice_id + '/' + r.line_id, reason: why.join('; ') }); return; }
    const tl = r.type.toLowerCase(); const cat = MAP.chargeTypeMap[tl] ?? 'unknown'; if (cat === 'unknown') store.unmapped.chargeTypes.add(r.type);
    let applies = r.credit_applies_to ? MAP.creditAppliesToMap[r.credit_applies_to.toLowerCase()] ?? null : null;
    if (r.credit_applies_to && !applies) store.unmapped.creditTargets.add(r.credit_applies_to);
    const line = { key: r.invoice_id + '|' + r.line_id, invoiceId: r.invoice_id, shipmentId: r.shipment_id, status: r.status.toLowerCase(), postDate: r.post_date,
      typeRaw: r.type, cat, amount: amt.v, currency: (r.currency || 'USD').toUpperCase(), applies };
    const old = store.lines.get(line.key);
    if (old && old.amount === line.amount && old.status === line.status && old.cat === line.cat) { res.duplicates++; store.dupLines++; return; }
    store.lines.set(line.key, line); res.imported++;   // same key, changed content = update (rerunnable)
  });
  return res;
}

function bill(lines, basis) {
  let net = 0, tax = 0, posted = 0; const flags = new Set();
  for (const l of lines) {
    if (!MAP.postedStatuses.includes(l.status)) continue;
    posted++;
    if (l.currency !== 'USD') { flags.add('non-USD currency'); continue; }
    if (l.amount == null) { flags.add('missing amount'); continue; }
    if (l.cat === 'linehaul') net += l.amount;
    else if (l.cat === 'fuel' || l.cat === 'accessorial') { if (basis === 'allin') net += l.amount; }
    else if (l.cat === 'tax') tax += l.amount;
    else if (l.cat === 'credit') {
      if (!l.applies) flags.add('unattributed credit');
      else if (l.amount > 0) flags.add('credit has positive sign');
      else if (basis === 'allin' || l.applies === 'linehaul') net += l.amount;
    } else flags.add('unknown charge type: ' + l.typeRaw);
  }
  const f = [...flags];
  return { state: posted === 0 ? 'pending' : f.length ? 'flagged' : 'billed', net, tax, flags: f };
}

const q0 = () => ({ sum: 0, known: 0, missing: 0, zero: 0, invalid: 0 });
function qadd(a, x) { if (x.state === 'unknown') a.missing++; else if (x.state === 'invalid') a.invalid++; else { a.sum += x.v; a.known++; if (x.state === 'zero') a.zero++; } }

// Weighted metrics over billed shipments. Each ratio uses its own matching eligible population.
function metrics(recs) {
  const m = { shipments: recs.length, billedCents: 0, eligibleCents: 0, eligibleCases: 0, eligibleShipments: 0,
    cases: q0(), pallets: q0(), lbs: q0(), pc: { c: 0, n: 0 }, lc: { c: 0, n: 0 } };
  for (const r of recs) {
    m.billedCents += r.billing.net; qadd(m.cases, r.cases); qadd(m.pallets, r.pallets); qadd(m.lbs, r.lbs);
    if (r.eligible) { m.eligibleCents += r.billing.net; m.eligibleCases += r.cases.v; m.eligibleShipments++; }
    if (r.pallets.state === 'known') { m.pc.c += r.billing.net; m.pc.n += r.pallets.v; }
    if (r.lbs.state === 'known') { m.lc.c += r.billing.net; m.lc.n += r.lbs.v; }
  }
  m.excludedCents = m.billedCents - m.eligibleCents;
  m.cpc = m.eligibleCases > 0 ? m.eligibleCents / m.eligibleCases / 100 : null;     // dollars per case; rounded only for display
  m.perPallet = m.pc.n > 0 ? m.pc.c / m.pc.n / 100 : null;
  m.perLb = m.lc.n > 0 ? m.lc.c / m.lc.n / 100 : null;
  return m;
}

function lane(store, sh) {
  const st = store.stops.get(sh.id);
  if (st && st.length >= 2) {
    const first = st.find(s => s.type === 'pickup') || st[0];
    const last = [...st].reverse().find(s => s.type === 'delivery') || st[st.length - 1];
    return { o: first, d: last, multi: st.length > 2, stops: st };
  }
  return { o: sh.o, d: sh.d, multi: false, stops: null };
}
const tcase = c => { c = String(c || '').trim(); return (c === c.toUpperCase() || c === c.toLowerCase()) ? c.toLowerCase().replace(/\b[a-z]/g, x => x.toUpperCase()).replace(/\bMc([a-z])/g, (m, x) => 'Mc' + x.toUpperCase()) : c; };
const label = p => `${tcase(p.city)}, ${p.state}`;

function buildReport(store, f = {}) {
  const basis = f.basis === 'linehaul' ? 'linehaul' : 'allin';
  const byShip = new Map();
  for (const l of store.lines.values()) { if (!byShip.has(l.shipmentId)) byShip.set(l.shipmentId, []); byShip.get(l.shipmentId).push(l); }
  const recs = [], excluded = { canceled: 0, open: 0, unmappedStatus: 0 };
  for (const sh of store.shipments.values()) {
    if (f.customerId && sh.customerId !== f.customerId) continue;
    if (f.from && sh.date < f.from) continue;
    if (f.to && sh.date > f.to) continue;
    if (f.equipment && f.equipment !== 'all' && sh.equipment !== f.equipment) continue;
    const L = lane(store, sh), ol = label(L.o), dl = label(L.d);
    if (f.origin && ol !== f.origin) continue;
    if (f.dest && dl !== f.dest) continue;
    if (sh.status === 'canceled') { excluded.canceled++; continue; }
    if (sh.status == null) { excluded.unmappedStatus++; continue; }
    if (sh.status !== 'delivered') { excluded.open++; continue; }
    const billing = bill(byShip.get(sh.id) || [], basis);
    let reason = null;
    if (billing.state === 'pending') reason = 'pending billing';
    else if (billing.state === 'flagged') reason = 'billing needs reconciliation: ' + billing.flags.join(', ');
    else if (sh.cases.state === 'unknown') reason = 'case count unknown';
    else if (sh.cases.state === 'invalid') reason = 'case count invalid';
    else if (sh.cases.state === 'zero') reason = 'case count is zero';
    recs.push({ id: sh.id, date: sh.date, customerId: sh.customerId, customerName: sh.customerName, equipment: sh.equipment,
      origin: ol, dest: dl, originZip: L.o.zip, destZip: L.d.zip, multi: L.multi, stops: L.stops,
      lbs: sh.lbs, cases: sh.cases, pallets: sh.pallets, billing, eligible: !reason, reason, taxCents: billing.tax });
  }
  const lanes = new Map();
  for (const r of recs) {
    const key = `${r.equipment}|${up(r.origin)}>${up(r.dest)}`;
    if (!lanes.has(key)) lanes.set(key, { key, equipment: r.equipment, origin: r.origin, dest: r.dest, recs: [] });
    lanes.get(key).recs.push(r);
  }
  const unmatched = new Map();
  const loc = lbl => { const [c, s] = lbl.split(', '); return store.locations.get(locKey(c, s)) || null; };
  const out = [...lanes.values()].map(l => {
    const billed = l.recs.filter(r => r.billing.state === 'billed');
    const m = metrics(billed), o = loc(l.origin), d = loc(l.dest);
    if (!o) unmatched.set(l.origin, true); if (!d) unmatched.set(l.dest, true);
    return { key: l.key, equipment: l.equipment, origin: l.origin, dest: l.dest, ...m,
      pending: l.recs.filter(r => r.billing.state === 'pending').length, flagged: l.recs.filter(r => r.billing.state === 'flagged').length,
      multiStop: l.recs.filter(r => r.multi).length, oc: o, dc: d, shipmentIds: l.recs.map(r => r.id) };
  });
  out.sort((a, b) => b.eligibleCases - a.eligibleCases || b.billedCents - a.billedCents || a.key.localeCompare(b.key));
  out.forEach((l, i) => { l.no = i + 1; });          // stable lane number shared by dashboard, map and deck table
  const billedAll = recs.filter(r => r.billing.state === 'billed');
  const byMonth = new Map(); for (const r of billedAll) { const k = r.date.slice(0, 7); if (!byMonth.has(k)) byMonth.set(k, []); byMonth.get(k).push(r); }
  const monthly = [...byMonth.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([month, rs]) => { const m = metrics(rs); return { month, shipments: m.shipments, billedCents: m.billedCents, eligibleCents: m.eligibleCents, eligibleCases: m.eligibleCases, cpc: m.cpc }; });
  return { filters: { ...f, basis }, snapshotAt: new Date().toISOString(), source: store.source, basis,
    totals: metrics(billedAll), monthly, lanes: out, shipments: recs,
    internal: { pendingBilling: recs.filter(r => r.billing.state === 'pending').length, flagged: recs.filter(r => r.billing.state === 'flagged').length,
      pendingWeight: (() => { const q = q0(); recs.filter(r => r.billing.state === 'pending').forEach(r => qadd(q, r.lbs)); return q; })(),
      excluded }, unmatched: [...unmatched.keys()] };
}

function mappingStatus(store) {
  return { fields: Object.entries(MAP.required).map(([k, v]) => ({ file: k, required: v })), assumptions: MAP._note,
    unmappedValues: Object.fromEntries(Object.entries(store.unmapped).map(([k, v]) => [k, [...v]])),
    sunnybrookFieldPaths: MAP.sunnybrookFieldPaths, duplicateInvoiceLinesIgnored: store.dupLines,
    counts: { shipments: store.shipments.size, invoiceLines: store.lines.size, multiStopShipments: store.stops.size, locations: store.locations.size },
    lastLoaded: store.loadedAt };
}

function serialize(st) {
  return { source: st.source, loadedAt: st.loadedAt, dupLines: st.dupLines, shipments: [...st.shipments.values()], stops: [...st.stops.entries()],
    lines: [...st.lines.values()], locations: [...st.locations.entries()], unmapped: Object.fromEntries(Object.entries(st.unmapped).map(([k, v]) => [k, [...v]])) };
}
function deserialize(o) {
  const st = emptyStore(o.source); st.loadedAt = o.loadedAt ? new Date(o.loadedAt) : null; st.dupLines = o.dupLines || 0;
  o.shipments.forEach(x => st.shipments.set(x.id, x)); o.stops.forEach(([k, v]) => st.stops.set(k, v)); o.lines.forEach(x => st.lines.set(x.key, x));
  o.locations.forEach(([k, v]) => st.locations.set(k, v)); for (const k of Object.keys(st.unmapped)) st.unmapped[k] = new Set(o.unmapped[k] || []);
  return st;
}
module.exports = { serialize, deserialize, emptyStore, importShipments, importStops, importInvoices, importLocations, buildReport, mappingStatus, metrics, cents, qty, MAP };
