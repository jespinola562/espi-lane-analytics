'use strict';
// Minimal RFC-4180-ish CSV parser (quotes, escaped quotes, CRLF).
function parseCsv(text) {
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); f = ''; if (row.length > 1 || row[0] !== '') rows.push(row); row = []; }
    else f += c;
  }
  if (f !== '' || row.length) { row.push(f); rows.push(row); }
  if (!rows.length) return { headers: [], records: [] };
  const headers = rows.shift().map(s => s.trim());
  return { headers, records: rows.map(r => Object.fromEntries(headers.map((k, i) => [k, (r[i] ?? '').trim()]))) };
}
module.exports = { parseCsv };
