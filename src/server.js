'use strict';
const http = require('http'), fs = require('fs'), path = require('path');
try { for (const l of fs.readFileSync(path.join(__dirname, '..', '.env'), 'utf8').split('\n')) { const m = l.match(/^([A-Z_]+)=([^#]*)/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim(); } } catch {}
const R = require('./report'), { loadSample } = require('./store'), { deckModel } = require('./deckmodel'), { buildDeck } = require('./deck'), SB = require('./sunnybrook');
const crypto = require('crypto');
const PROD = process.env.NODE_ENV === 'production', DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'var'), DB = path.join(DATA_DIR, 'store.json');
const PASS = process.env.APP_PASSWORD || '', INGEST_KEY = process.env.INGEST_KEY || '';
if (PROD && (PASS.length < 12 || INGEST_KEY.length < 24)) { console.error('Set APP_PASSWORD (12+ chars) and INGEST_KEY (24+ chars) before running in production.'); process.exit(1); }
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
let store, lastImport = null;
try { const o = JSON.parse(fs.readFileSync(DB, 'utf8')); store = R.deserialize(o.store); lastImport = o.lastImport || null; console.log('Loaded saved data:', store.shipments.size, 'shipments'); } catch {}
if (!store) { if (!PROD || process.env.USE_SAMPLE === 'true') ({ store } = loadSample()); else { store = R.emptyStore('sunnybrook'); R.importLocations(store, fs.readFileSync(path.join(__dirname, '..', 'data', 'locations.csv'), 'utf8')); } }
const save = () => { try { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(DB + '.tmp', JSON.stringify({ store: R.serialize(store), lastImport })); fs.renameSync(DB + '.tmp', DB); } catch (e) { console.error('save failed:', e.message); } };
const toCsv = recs => { const h = [...new Set(recs.flatMap(r => Object.keys(r)))]; const q = v => { v = v == null ? '' : String(v); return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }; return [h.join(','), ...recs.map(r => h.map(k => q(r[k])).join(','))].join('\n'); };

const PUB = path.join(__dirname, '..', 'public'), ASSETS = path.join(__dirname, '..', 'assets');
const json = (res, code, o) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
const body = req => new Promise(r => { let b = ''; req.on('data', c => { b += c; if (b.length > 20e6) req.destroy(); }); req.on('end', () => r(b)); });
const ingest = async (req, res, kind) => {   // n8n pushes data here: JSON {records:[...]} or raw CSV; idempotent upserts
  const raw = await body(req); let text = raw;
  if ((req.headers['content-type'] || '').includes('json')) { const o = JSON.parse(raw); text = toCsv(Array.isArray(o) ? o : o.records || []); }
  const fn = { shipments: R.importShipments, invoices: R.importInvoices, stops: R.importStops, locations: (s2, t) => { R.importLocations(s2, t); return { kind: 'locations', imported: s2.locations.size, rejected: [], missingColumns: [] }; } }[kind];
  if (!fn) return json(res, 400, { error: 'kind must be shipments, invoices, stops or locations' });
  if (store.source === 'sample' || store.source === 'csv-import') { const keep = store.locations; store = R.emptyStore('sunnybrook'); store.locations = keep; }
  store.source = 'sunnybrook';
  const r = fn(store, text); store.loadedAt = new Date(); lastImport = { ...r, rejected: r.rejected.slice(0, 50), at: new Date() }; save();
  return json(res, r.missingColumns.length ? 422 : 200, lastImport);
};
const filt = q => ({ customerId: q.get('customer') || '', from: q.get('from') || '', to: q.get('to') || '', equipment: q.get('equipment') || 'all', origin: q.get('origin') || '', dest: q.get('dest') || '', basis: q.get('basis') || 'allin' });

http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x'), p = u.pathname, q = u.searchParams;
  try {
    if (p === '/healthz') return json(res, 200, { ok: true });
    if (p.startsWith('/api/ingest/') && req.method === 'POST') {
      if (!INGEST_KEY || !same(req.headers.authorization || '', 'Bearer ' + INGEST_KEY)) return json(res, 401, { error: 'bad ingest key' });
      return await ingest(req, res, p.split('/').pop());
    }
    if (PASS) {   // dashboard + API sit behind a login (HTTP Basic; any username)
      const a = (req.headers.authorization || '').split(' ');
      const pw = a[0] === 'Basic' ? Buffer.from(a[1] || '', 'base64').toString().split(':').slice(1).join(':') : '';
      if (!same(pw, PASS)) { res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="ESPI lane analytics"' }); return res.end('Login required'); }
    }
    if (p === '/api/meta') {
      const sh = [...store.shipments.values()];
      return json(res, 200, { source: store.source, customers: [...new Map(sh.map(s => [s.customerId, s.customerName]))].map(([id, name]) => ({ id, name })),
        equipment: [...new Set(sh.map(s => s.equipment))], dates: [sh.map(s => s.date).sort()[0], sh.map(s => s.date).sort().pop()], lastRefresh: store.loadedAt, lastImport, sync: SB.configured() });
    }
    if (p === '/api/report') { const r = R.buildReport(store, filt(q)); return json(res, 200, r); }
    if (p === '/api/geo') { res.writeHead(200, { 'Content-Type': 'application/json' }); return fs.createReadStream(path.join(ASSETS, 'na_states.geojson')).pipe(res); }
    if (p === '/api/mapping') return json(res, 200, R.mappingStatus(store));
    if (p === '/api/deck/preview') return json(res, 200, deckModel(R.buildReport(store, filt(q))));
    if (p === '/api/deck.pptx') {
      const model = deckModel(R.buildReport(store, filt(q)));
      const name = `ESPI_${model.customer.replace(/[^A-Za-z0-9]+/g, '_')}_${model.period.from}_${model.period.to}.pptx`;
      res.writeHead(200, { 'Content-Type': 'application/vnd.openxmlformats-officedocument.presentationml.presentation', 'Content-Disposition': `attachment; filename="${name}"` });
      return res.end(await buildDeck(model));
    }
    if (p.startsWith('/api/import/') && req.method === 'POST') {
      const kind = p.split('/').pop(), text = await body(req);
      if (kind === 'sample') { if (PROD) return json(res, 403, { error: 'disabled in production' }); ({ store } = loadSample()); lastImport = { kind, at: new Date() }; return json(res, 200, { ok: true }); }
      if (store.source === 'sample') { const keepLoc = store.locations; store = R.emptyStore('csv-import'); store.locations = keepLoc; }   // first real import replaces fixtures
      const fn = { shipments: R.importShipments, invoices: R.importInvoices, stops: R.importStops, locations: (s, t) => (R.importLocations(s, t), { kind: 'locations', imported: s.locations.size, rejected: [] }) }[kind];
      if (!fn) return json(res, 400, { error: 'unknown kind' });
      const result = fn(store, text); save(); lastImport = { ...result, rejected: result.rejected.slice(0, 50), at: new Date() }; return json(res, 200, lastImport);
    }
    if (p === '/api/sync' && req.method === 'POST') { const c = SB.configured(); return json(res, c.ok ? 501 : 412, { error: c.ok ? 'Mapping to the store is not implemented until field paths are verified.' : 'Sunnybrook adapter not configured', ...c }); }
    const file = path.join(PUB, p === '/' ? 'index.html' : path.normalize(p).replace(/^(\.\.[\/\\])+/, ''));
    if (!file.startsWith(PUB) || !fs.existsSync(file)) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': file.endsWith('.html') ? 'text/html; charset=utf-8' : 'text/plain' }); fs.createReadStream(file).pipe(res);
  } catch (e) { json(res, 400, { error: e.message }); }
}).listen(process.env.PORT || 3000, '0.0.0.0', () => console.log('ESPI lane analytics on http://localhost:' + (process.env.PORT || 3000)));
