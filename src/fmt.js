'use strict';
const n0 = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const money = c => c == null ? '—' : (c < 0 ? '-$' : '$') + (Math.abs(c) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const cpc = v => v == null ? 'Unavailable' : '$' + v.toFixed(2);
const num = v => n0.format(Math.round(v));
// Sum of known values; asterisk when some shipments lack the quantity (never present an incomplete sum as complete)
const qtyStr = q => q.known === 0 ? '—' : num(q.sum) + (q.missing || q.invalid ? '*' : '');
const laTime = d => new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', dateStyle: 'medium', timeStyle: 'short' }).format(d) + ' PT';
module.exports = { money, cpc, num, qtyStr, laTime };
