'use strict';
// Read-only Sunnybrook adapter SKELETON. Nothing here writes to the TMS (GET only).
// Routes and field paths are UNVERIFIED: fill SUNNYBROOK_SHIPMENT_PATH in .env and config/mapping.json
// (sunnybrookFieldPaths) from the n8n HTTP Request nodes / API docs / sanitized samples.
const MAP = require('./report').MAP;

function configured() {
  const p = MAP.sunnybrookFieldPaths, need = Object.entries(p).filter(([k, v]) => !k.startsWith('_') && !v).map(([k]) => k);
  const env = ['SUNNYBROOK_BASE_URL', 'SUNNYBROOK_TOKEN', 'SUNNYBROOK_SHIPMENT_PATH'].filter(k => !process.env[k]);
  return { ok: !need.length && !env.length, missingEnv: env, missingFieldPaths: need };
}

// Paged GET. Verify: date filter params, ordering, page numbering, termination. Some calls reportedly return HTTP 201 with an error body.
async function fetchAllPages(pathname, params = {}, maxPages = 500) {
  const out = [], size = Number(process.env.SUNNYBROOK_PAGE_SIZE || 100);
  for (let page = 1; page <= maxPages; page++) {
    const url = new URL(pathname, process.env.SUNNYBROOK_BASE_URL); Object.entries({ ...params, page, pageSize: size }).forEach(([k, v]) => url.searchParams.set(k, v));
    const res = await fetch(url, { headers: { Authorization: 'Bearer ' + process.env.SUNNYBROOK_TOKEN, Accept: 'application/json' } });
    const body = await res.json().catch(() => null);
    if (!res.ok || !body || body.error || body.errors) throw new Error(`Sunnybrook ${res.status} on page ${page}: ${JSON.stringify(body && (body.error || body.errors) || 'invalid payload')}`.slice(0, 300)); // never log the token
    const rows = Array.isArray(body.data) ? body.data : [];
    out.push(...rows); if (rows.length < size) break;
  }
  return out;
}
module.exports = { configured, fetchAllPages };
