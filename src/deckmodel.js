'use strict';
// Customer-safe model consumed by BOTH the preview endpoint and the PPTX writer, so exports reconcile to the dashboard.
const { money, cpc, num, qtyStr, laTime } = require('./fmt');
const MAP_LIMIT = 12;
const EQ = { reefer: 'Reefer', dry_van: 'Dry van', flatbed: 'Flatbed' };

function deckModel(report, opts = {}) {
  const f = report.filters;
  if (!f.customerId) throw new Error('A single customer must be selected to export a customer deck.');
  const rs = report.shipments.filter(r => r.customerId === f.customerId);
  if (!rs.length) throw new Error('No shipments for this customer and period.');
  const T = report.totals, limit = opts.mapLimit || MAP_LIMIT;
  const lanes = report.lanes.filter(l => l.shipments > 0).map((l, i) => ({
    no: l.no, name: `${l.origin} → ${l.dest}`, origin: l.origin, dest: l.dest, equipment: EQ[l.equipment] || l.equipment,
    shipments: l.shipments, lbs: qtyStr(l.lbs), cases: qtyStr(l.cases), pallets: qtyStr(l.pallets),
    billed: money(l.billedCents), perCase: cpc(l.cpc), perCaseNum: l.cpc, casesNum: l.eligibleCases || 0,
    oc: l.oc, dc: l.dc, mapped: !!(l.oc && l.dc), drawn: !!(l.oc && l.dc) && l.no <= limit, eligibleCases: l.eligibleCases }));
  const cover = T.shipments ? Math.round(100 * T.eligibleShipments / T.shipments) : 0;
  const incomplete = ['lbs', 'cases', 'pallets'].filter(k => T[k].missing || T[k].invalid);
  const customerName = rs[0].customerName;
  return {
    customer: customerName, period: { from: f.from || 'start', to: f.to || 'latest' }, snapshot: laTime(new Date(report.snapshotAt)),
    sample: report.source === 'sample', mapLimit: limit,
    basis: report.basis === 'linehaul' ? 'Linehaul only (posted linehaul less credits attributed to linehaul)' : 'All-in (posted linehaul, fuel surcharge and accessorials, less posted credits; sales tax excluded)',
    kpi: [['Shipments', num(T.shipments)], ['Billed freight', money(T.billedCents)], ['Weight (lb)', qtyStr(T.lbs)], ['Cases', qtyStr(T.cases)], ['Pallets', qtyStr(T.pallets)], ['Cost per case', cpc(T.cpc)]],
    coverage: `Cost per case reflects ${T.eligibleShipments} of ${T.shipments} billed shipments (${cover}% of shipments; ${money(T.eligibleCents)} of ${money(T.billedCents)} billed freight) that have a reported case count.`,
    incompleteNote: incomplete.length ? `* Sum covers only shipments that reported the quantity (${incomplete.join(', ')}).` : '',
    totalsRow: { billed: money(T.billedCents), perCase: cpc(T.cpc), shipments: T.shipments, lbs: qtyStr(T.lbs), cases: qtyStr(T.cases), pallets: qtyStr(T.pallets) },
    totalsRaw: { billedCents: T.billedCents, eligibleCents: T.eligibleCents, eligibleCases: T.eligibleCases, shipments: T.shipments },
    monthly: report.monthly.filter(x => x.cpc != null), lanes, unmatched: report.unmatched,
    excludedNote: T.excludedCents ? `${money(T.excludedCents)} of billed freight is excluded from cost per case because the case count was not reported.` : '',
    laneCount: lanes.length
  };
}
module.exports = { deckModel };
