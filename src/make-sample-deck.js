'use strict';
const fs = require('fs'), path = require('path');
const { loadSample } = require('./store'), R = require('./report'), { deckModel } = require('./deckmodel'), { buildDeck } = require('./deck');
(async () => {
  const { store } = loadSample();
  const rep = R.buildReport(store, { customerId: 'C-101', from: '2026-10-01', to: '2026-11-30', basis: 'allin' });
  const out = path.join(__dirname, '..', 'samples'); fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'ESPI_Sample_GoldenValley_Oct-Nov2026.pptx'), await buildDeck(deckModel(rep)));
  console.log('wrote samples/ESPI_Sample_GoldenValley_Oct-Nov2026.pptx');
})().catch(e => { console.error(e); process.exit(1); });
