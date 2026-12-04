'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), { spawnSync } = require('child_process');
const fs = require('fs'), path = require('path');
const R = require('../src/report'), { loadSample } = require('../src/store'), { deckModel } = require('../src/deckmodel'), { buildDeck } = require('../src/deck');
const fresh = () => loadSample().store;
const rep = (f, s = fresh()) => R.buildReport(s, { customerId: 'C-101', basis: 'allin', ...f });
const A = { from: '2026-10-01', to: '2026-10-14', equipment: 'reefer' };   // loads S-1001..S-1003 only

test('acceptance: 2,800 / 2,000 cases with credit = $1.35; unknown-case $250 excluded and reported', () => {
  const l = rep(A).lanes[0];
  assert.equal(l.eligibleCents, 270000); assert.equal(l.eligibleCases, 2000);
  assert.equal(l.cpc.toFixed(2), '1.35');
  assert.equal(l.billedCents, 295000); assert.equal(l.excludedCents, 25000);
  assert.equal(l.cases.missing, 1);
});
test('without the credit the weighted rate is $1.40', () => {
  const s = fresh(); s.lines.delete('INV-5004|1');
  assert.equal(rep(A, s).lanes[0].cpc.toFixed(2), '1.40');
});
test('duplicate invoice import is idempotent', () => {
  const s = fresh(); const before = rep({}, s).totals.billedCents, n = s.lines.size;
  const csv = fs.readFileSync(path.join(__dirname, '../data/invoice_lines.csv'), 'utf8');
  const r = R.importInvoices(s, csv); assert.equal(s.lines.size, n); assert.equal(r.imported, 0); assert.equal(rep({}, s).totals.billedCents, before);
});
test('equipment types and reverse lanes are separate', () => {
  const r = rep({}); const keys = r.lanes.map(l => l.key);
  assert.ok(keys.includes('reefer|SACRAMENTO, CA>SAN BERNARDINO, CA') && keys.includes('reefer|SAN BERNARDINO, CA>SACRAMENTO, CA'));
  assert.ok(keys.includes('dry_van|ONTARIO, CA>SAN BERNARDINO, CA'));
  assert.equal(rep({ equipment: 'dry_van' }).lanes.every(l => l.equipment === 'dry_van'), true);
});
test('missing, zero and invalid cases stay distinct; zero cases are ineligible', () => {
  const s = fresh(); const r = rep({}, s);
  const by = id => r.shipments.find(x => x.id === id);
  assert.equal(by('S-1003').cases.state, 'unknown'); assert.equal(by('S-1010').cases.state, 'zero');
  assert.equal(by('S-1010').eligible, false); assert.match(by('S-1010').reason, /zero/);
  assert.equal(R.qty('abc').state, 'invalid'); assert.equal(R.qty('').state, 'unknown'); assert.equal(R.qty('0').state, 'zero');
});
test('billed zero is eligible (known case count) while no invoice is pending billing', () => {
  const r = rep({}); const by = id => r.shipments.find(x => x.id === id);
  assert.equal(by('S-1011').billing.state, 'billed'); assert.equal(by('S-1011').eligible, true); assert.equal(by('S-1011').billing.net, 0);
  assert.equal(by('S-1009').billing.state, 'pending');           // draft line does not count as posted
  assert.equal(r.totals.shipments, r.shipments.filter(x => x.billing.state === 'billed').length);   // pending excluded from KPI
});
test('canceled loads are excluded even with posted charges', () => {
  const r = rep({}); assert.equal(r.shipments.some(x => x.id === 'S-1008'), false); assert.equal(r.internal.excluded.canceled, 1);
});
test('multi-stop load: one lane first pickup to final delivery, billed once', () => {
  const r = rep({}); const x = r.shipments.find(s => s.id === 'S-1007');
  assert.equal(x.multi, true); assert.equal(x.origin, 'Sacramento, CA'); assert.equal(x.dest, 'Los Angeles, CA'); assert.equal(x.billing.net, 150000);
  assert.equal(r.lanes.find(l => l.dest === 'Los Angeles, CA' && l.origin === 'Sacramento, CA').billedCents, 150000);
});
test('non-USD, unknown charge type, tax and weight-unit handling', () => {
  const r = rep({}); const by = id => r.shipments.find(x => x.id === id);
  assert.match(by('S-1012').reason, /non-USD/); assert.match(by('S-1014').reason, /unknown charge type/);
  assert.equal(by('S-1005').billing.net, 240000); assert.equal(by('S-1005').taxCents, 1200);    // tax excluded by default
  assert.equal(Math.round(by('S-1014').lbs.v), 37479);                                         // 17,000 kg -> lb
});
test('linehaul-only basis applies only linehaul credits', () => {
  const l = rep({ ...A, basis: 'linehaul' }).lanes[0];   // 800 + 1500 - 100 = 2200 over 2000 cases
  assert.equal(l.eligibleCents, 220000); assert.equal(l.cpc.toFixed(2), '1.10');
});
test('lane rows reconcile to totals and zero denominator is Unavailable', () => {
  const r = rep({}), sum = k => r.lanes.reduce((a, l) => a + l[k], 0);
  assert.equal(sum('billedCents'), r.totals.billedCents); assert.equal(sum('eligibleCents'), r.totals.eligibleCents); assert.equal(sum('eligibleCases'), r.totals.eligibleCases);
  assert.equal(R.metrics([]).cpc, null);
});
test('CSV validation rejects bad rows and reports missing columns', () => {
  const s = R.emptyStore('t');
  const r = R.importShipments(s, 'shipment_id,customer_id\nA,B'); assert.ok(r.missingColumns.includes('delivery_date'));
  const i = R.importInvoices(s, 'invoice_id,line_id,shipment_id,status,post_date,type,amount,currency,credit_applies_to\nI,1,S,posted,2026-01-01,linehaul,12.345x,USD,'); assert.equal(i.rejected.length, 1);
  assert.equal(R.cents('1,234.50').v, 123450); assert.equal(R.cents('-0.1').v, -10);
});
test('deck model equals dashboard figures; no cross-customer data in the exported PPTX', async () => {
  const s = fresh(), report = rep({ from: '2026-10-01', to: '2026-11-30' }, s), m = deckModel(report);
  assert.equal(m.totalsRaw.billedCents, report.totals.billedCents); assert.equal(m.totalsRaw.eligibleCases, report.totals.eligibleCases);
  assert.equal(m.lanes.reduce((a, l) => a + l.shipments, 0), report.totals.shipments);
  const buf = await buildDeck(m); fs.writeFileSync('/tmp/_t.pptx', buf);
  const py = "import zipfile,re;z=zipfile.ZipFile('/tmp/_t.pptx');t=' '.join(z.read(n).decode('utf8','ignore') for n in z.namelist() if n.endswith('.xml'));print('Pacific' in t, 'C-102' in t, 'Golden Valley' in t, 'SAMPLE DATA' in t)";
  assert.equal(spawnSync('python3', ['-c', py]).stdout.toString().trim(), 'False False True True');
  assert.throws(() => deckModel(R.buildReport(s, {})), /single customer/);
});
