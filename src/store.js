'use strict';
const fs = require('fs'), path = require('path');
const R = require('./report');
const read = f => fs.readFileSync(path.join(__dirname, '..', 'data', f), 'utf8');
function loadSample() {
  const s = R.emptyStore('sample');
  R.importLocations(s, read('locations.csv'));
  const results = [R.importShipments(s, read('shipments.csv')), R.importStops(s, read('stops.csv')), R.importInvoices(s, read('invoice_lines.csv'))];
  return { store: s, results };
}
module.exports = { loadSample };
