'use strict';
const PptxGenJS = require('pptxgenjs'), sharp = require('sharp'), fs = require('fs'), path = require('path');
const GEO = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'assets', 'na_states.geojson'), 'utf8')); // Natural Earth, public domain
const NAVY = '0B2545', ORANGE = 'E8731A', INK = '1F2933', MUTED = '5B6770', LIGHT = 'F3F5F7', RULE = 'C9D1D8', RED = 'B42318';
const FONT = 'Calibri';
const ROWS = 9;
const TITLE = { x: 0.4, y: 0.3, w: 9.2, h: 0.55, fontFace: FONT, fontSize: 22, bold: true, color: NAVY, valign: 'middle', margin: 0, isTextBox: true, fit: 'shrink' };

function makeProj(pts, W, H) {
  let lo = Math.min(...pts.map(p => p.lon)), hi = Math.max(...pts.map(p => p.lon)), la0 = Math.min(...pts.map(p => p.lat)), la1 = Math.max(...pts.map(p => p.lat));
  const midLat = (la0 + la1) / 2, k = Math.cos(midLat * Math.PI / 180);
  const padLon = Math.max(1.2, (hi - lo) * 0.12), padLat = Math.max(1.0, (la1 - la0) * 0.15);
  lo -= padLon; hi += padLon; la0 -= padLat; la1 += padLat;
  const s = Math.min(W / ((hi - lo) * k), H / (la1 - la0)), w = (hi - lo) * k * s, h = (la1 - la0) * s;
  const ox = (W - w) / 2, oy = (H - h) / 2;
  return { x: lon => ox + (lon - lo) * k * s, y: lat => oy + (la1 - lat) * s };
}
async function baseMapPng(pr, W, H) {
  const S = 100; let d = '';
  for (const f of GEO.features) {
    const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
    for (const poly of polys) for (const ring of poly) {
      let any = false;
      const pts = ring.map(([lo, la]) => { const x = pr.x(lo) * S, y = pr.y(la) * S; if (x > -50 && x < W * S + 50 && y > -50 && y < H * S + 50) any = true; return x.toFixed(1) + ',' + y.toFixed(1); });
      if (any) d += 'M' + pts.join('L') + 'Z';
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W * S}" height="${H * S}"><rect width="100%" height="100%" fill="#DCE6EE"/><path d="${d}" fill="#F7F4EC" stroke="#9AA7B2" stroke-width="1"/></svg>`;
  return 'image/png;base64,' + (await sharp(Buffer.from(svg)).png().toBuffer()).toString('base64');
}

async function addMap(pres, slide, lanes, box) {
  const pts = []; lanes.forEach(l => pts.push(l.oc, l.dc));
  const pr = makeProj(pts, box.w, box.h);
  slide.addImage({ data: await baseMapPng(pr, box.w, box.h), x: box.x, y: box.y, w: box.w, h: box.h, altText: 'Basemap of US states (Natural Earth)' });
  const maxC = Math.max(1, ...lanes.map(l => l.casesNum));
  const seen = new Map();
  for (const [li, l] of lanes.entries()) {
    let x1 = box.x + pr.x(l.oc.lon), y1 = box.y + pr.y(l.oc.lat), x2 = box.x + pr.x(l.dc.lon), y2 = box.y + pr.y(l.dc.lat);
    const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy) || 1;
    const off = l.origin < l.dest ? 0.05 : -0.05, nx = -dy / len * off, ny = dx / len * off;   // separate reverse-direction lanes
    x1 += nx; x2 += nx; y1 += ny; y2 += ny;
    const width = 1 + 4 * (l.casesNum / maxC);
    slide.addShape(pres.ShapeType.line, { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1), flipH: x2 < x1, flipV: y2 < y1,
      line: { color: l.equipment === 'Reefer' ? '1D6FA5' : ORANGE, width, endArrowType: 'triangle' } });
    const t = 0.3 + 0.13 * (li % 5), mx = x1 + (x2 - x1) * t, my = y1 + (y2 - y1) * t;   // stagger badges so shared paths stay readable
    slide.addShape(pres.ShapeType.ellipse, { x: mx - 0.13, y: my - 0.13, w: 0.26, h: 0.26, fill: { color: NAVY }, line: { color: 'FFFFFF', width: 1 } });
    slide.addText(String(l.no), { x: mx - 0.13, y: my - 0.13, w: 0.26, h: 0.26, fontFace: FONT, fontSize: 8, bold: true, color: 'FFFFFF', align: 'center', valign: 'middle', margin: 0, isTextBox: true });
    for (const [p, nm] of [[l.oc, l.origin], [l.dc, l.dest]]) if (!seen.has(nm)) seen.set(nm, { x: box.x + pr.x(p.lon), y: box.y + pr.y(p.lat) });
  }
  const placed = [];
  for (const [nm, p] of seen) {
    const crowd = placed.some(q => Math.hypot(q.x - p.x, q.y - p.y) < 0.55);   // skip labels that would collide; regional slide shows them
    if (!crowd) placed.push(p);
    slide.addShape(pres.ShapeType.ellipse, { x: p.x - 0.04, y: p.y - 0.04, w: 0.08, h: 0.08, fill: { color: INK }, line: { color: 'FFFFFF', width: 0.5 } });
    if (!crowd) slide.addText(nm.split(',')[0], { x: p.x + 0.06, y: p.y - 0.22, w: 1.3, h: 0.18, fontFace: FONT, fontSize: 8, color: INK, margin: 0, isTextBox: true });
  }
  return { pr, box };
}

function footer(slide, m) {
  slide.addText(m.sample ? 'SAMPLE DATA — fictional records, not actual customer billing' : 'Prepared by ESPI Freight Corp', { x: 0.4, y: 5.28, w: 6, h: 0.22, fontFace: FONT, fontSize: 8, color: m.sample ? RED : MUTED, bold: !!m.sample, margin: 0, isTextBox: true });
}

async function buildDeck(m) {
  const pres = new PptxGenJS();
  pres.layout = 'LAYOUT_16x9'; pres.title = `${m.customer} freight summary`; pres.author = 'ESPI Freight Corp'; pres.company = 'ESPI Freight Corp';
  pres.theme = { headFontFace: FONT, bodyFontFace: FONT };
  pres.defineSlideMaster({ title: 'ESPI_CONTENT', background: { color: 'FFFFFF' },
    objects: [{ rect: { x: 0, y: 0, w: 10, h: 0.12, fill: { color: NAVY } } }, { rect: { x: 0, y: 0.12, w: 10, h: 0.04, fill: { color: ORANGE } } },
      { text: { text: 'ESPI Freight Corp', options: { x: 7.4, y: 5.28, w: 2.2, h: 0.22, fontFace: FONT, fontSize: 8, color: MUTED, align: 'right' } } }],
    slideNumber: { x: 9.55, y: 5.28, w: 0.3, h: 0.22, fontFace: FONT, fontSize: 8, color: MUTED },
    placeholders: [{ placeholder: { options: { name: 'title', type: 'title', x: 0.4, y: 0.28, w: 9.2, h: 0.6, fontFace: FONT, fontSize: 22, bold: true, color: NAVY, valign: 'middle', margin: 0 }, text: '' } }] });
  const period = `${m.period.from} to ${m.period.to}`;
  const sec = t => pres.addSection({ title: t });

  // 1. Summary
  sec('Summary'); let s = pres.addSlide({ masterName: 'ESPI_CONTENT', sectionTitle: 'Summary' });
  s.addText(`${m.customer} — Freight summary`, TITLE);
  s.addText(`Delivery dates ${period} (America/Los_Angeles)  ·  Snapshot ${m.snapshot}`, { x: 0.4, y: 0.9, w: 9.2, h: 0.28, fontFace: FONT, fontSize: 11, color: MUTED, margin: 0, isTextBox: true });
  m.kpi.forEach(([lab, val], i) => {
    const x = 0.4 + (i % 3) * 3.1, y = 1.4 + Math.floor(i / 3) * 1.2, hero = lab === 'Cost per case';
    s.addShape(pres.ShapeType.rect, { x, y, w: 2.9, h: 1.0, fill: { color: hero ? NAVY : LIGHT }, line: { color: hero ? NAVY : RULE, width: 0.75 } });
    s.addText(lab, { x: x + 0.15, y: y + 0.08, w: 2.6, h: 0.25, fontFace: FONT, fontSize: 11, color: hero ? 'D6DEE6' : MUTED, margin: 0, isTextBox: true });
    s.addText(val, { x: x + 0.15, y: y + 0.38, w: 2.6, h: 0.5, fontFace: FONT, fontSize: 24, bold: true, color: hero ? 'FFFFFF' : NAVY, margin: 0, isTextBox: true, fit: 'shrink' });
  });
  const notes = [m.coverage, m.incompleteNote, m.excludedNote, 'Basis: ' + m.basis].filter(Boolean);
  s.addText(notes.map((t, i) => ({ text: t, options: { breakLine: i < notes.length - 1 } })), { x: 0.4, y: 3.9, w: 9.2, h: 1.25, fontFace: FONT, fontSize: 10.5, color: INK, valign: 'top', margin: 0, paraSpaceAfter: 4, isTextBox: true });
  footer(s, m);

  // 2. Map (+ regional detail when lanes are crowded)
  sec('Lane map'); const drawn = m.lanes.filter(l => l.drawn);
  const mapSlide = async (title, lanes, extra) => {
    const sl = pres.addSlide({ masterName: 'ESPI_CONTENT', sectionTitle: 'Lane map' });
    sl.addText(title, TITLE);
    const box = { x: 0.4, y: 1.0, w: 6.0, h: 3.75 };
    if (!lanes.length) { sl.addText('No lanes with matched locations to display.', { x: 0.4, y: 2.5, w: 6, h: 0.5, fontFace: FONT, fontSize: 14, color: MUTED, isTextBox: true }); }
    else await addMap(pres, sl, lanes, box);
    sl.addText([{ text: 'Lane connections (city-to-city, not driving routes). ', options: { bold: true } }, { text: 'Line width = eligible case volume · arrow = direction of freight · numbers match the lane table · blue = reefer, orange = other equipment.' }],
      { x: 0.4, y: 4.8, w: 6.0, h: 0.42, fontFace: FONT, fontSize: 8.5, color: MUTED, margin: 0, valign: 'top', isTextBox: true });
    const list = lanes.slice(0, 8).map((l, i) => ({ text: `${l.no}  ${l.origin.split(',')[0]} → ${l.dest.split(',')[0]} (${l.equipment}) — ${l.perCase}/case · ${l.cases} cases`, options: { breakLine: i < Math.min(8, lanes.length) - 1 } }));
    sl.addText('Busiest lanes', { x: 6.65, y: 1.0, w: 2.95, h: 0.3, fontFace: FONT, fontSize: 12, bold: true, color: NAVY, margin: 0, isTextBox: true });
    sl.addText(list.length ? list : [{ text: '—' }], { x: 6.65, y: 1.32, w: 2.95, h: 2.7, fontFace: FONT, fontSize: 9, color: INK, valign: 'top', margin: 0, paraSpaceAfter: 5, isTextBox: true });
    const side = []; if (extra) side.push(extra);
    if (m.unmatched.length) side.push(`Locations not yet matched (connections omitted): ${m.unmatched.join('; ')}`);
    const hid = m.lanes.filter(l => l.mapped && !l.drawn).length; if (hid && !extra) side.push(`${hid} lower-volume lane(s) are not drawn (map shows the top ${m.mapLimit}); all appear in the table.`);
    side.push('Basemap: Natural Earth (public domain).');
    sl.addText(side.map((t, i) => ({ text: t, options: { breakLine: i < side.length - 1 } })), { x: 6.65, y: 4.1, w: 2.95, h: 1.1, fontFace: FONT, fontSize: 8, color: MUTED, valign: 'top', margin: 0, paraSpaceAfter: 3, isTextBox: true });
    footer(sl, m); return sl;
  };
  await mapSlide('Shipping lanes', drawn);
  const span = l => Math.max(Math.abs(l.oc.lon - l.dc.lon), Math.abs(l.oc.lat - l.dc.lat));
  const crowded = drawn.filter(l => span(l) < 6);   // short/regional lanes get a zoomed slide when a long lane stretches the main map
  if (crowded.length && drawn.some(l => span(l) >= 6)) await mapSlide('Shipping lanes — regional detail', crowded, 'Zoomed regional view of the shorter lanes that overlap on the main map.');

  // 3. Lane economics (paginated)
  sec('Lane economics'); const pages = Math.max(1, Math.ceil(m.lanes.length / ROWS));
  const H = t => ({ text: t, options: { bold: true, color: 'FFFFFF', fill: { color: NAVY }, align: 'center', valign: 'middle' } });
  const cell = (t, o = {}) => ({ text: String(t), options: { align: 'right', ...o } });
  for (let p = 0; p < pages; p++) {
    s = pres.addSlide({ masterName: 'ESPI_CONTENT', sectionTitle: 'Lane economics' });
    s.addText(`Lane economics${pages > 1 ? ` (${p + 1} of ${pages})` : ''}`, TITLE);
    const rows = [['#', 'Lane (origin → destination)', 'Equipment', 'Shipments', 'Weight (lb)', 'Cases', 'Pallets', 'Net billed', '$ / case'].map(H)];
    m.lanes.slice(p * ROWS, (p + 1) * ROWS).forEach((l, i) => rows.push([cell(l.no, { align: 'center' }), cell(l.name, { align: 'left' }), cell(l.equipment, { align: 'left' }), cell(l.shipments), cell(l.lbs), cell(l.cases), cell(l.pallets), cell(l.billed), cell(l.perCase, { bold: true })].map(c => ({ ...c, options: { ...c.options, fill: { color: i % 2 ? 'FFFFFF' : LIGHT } } }))));
    if (p === pages - 1) { const t = m.totalsRow; rows.push([cell(''), cell('Total (all lanes)', { align: 'left', bold: true }), cell(''), cell(t.shipments, { bold: true }), cell(t.lbs, { bold: true }), cell(t.cases, { bold: true }), cell(t.pallets, { bold: true }), cell(t.billed, { bold: true }), cell(t.perCase, { bold: true })].map(c => ({ ...c, options: { ...c.options, fill: { color: 'E4EAF0' } } }))); }
    s.addTable(rows, { x: 0.4, y: 1.0, w: 9.2, colW: [0.35, 2.85, 0.85, 0.75, 0.95, 0.75, 0.7, 1.1, 0.9], rowH: 0.34, fontFace: FONT, fontSize: 9, color: INK, border: { type: 'solid', pt: 0.5, color: RULE }, valign: 'middle' });
    const fn = [m.incompleteNote, '$ / case = net billed freight ÷ cases, using only shipments with a reported case count. “Unavailable” = no eligible cases.'].filter(Boolean).join('  ');
    s.addText(fn, { x: 0.4, y: 4.75, w: 9.2, h: 0.45, fontFace: FONT, fontSize: 8.5, color: MUTED, margin: 0, valign: 'top', isTextBox: true });
    footer(s, m);
  }

  // 4. Methodology
  sec('Methodology'); s = pres.addSlide({ masterName: 'ESPI_CONTENT', sectionTitle: 'Methodology' });
  s.addText('Methodology', TITLE);
  const meth = [
    ['Calculation. ', 'Cost per case = net billed freight ÷ shipped cases, summed (weighted) across the shipments in each lane or total. It is not an average of per-load rates.'],
    ['Billing basis. ', m.basis + '. Amounts are USD as posted at the snapshot time.'],
    ['Date basis. ', `Shipments delivered ${period} (America/Los_Angeles). Canceled and voided loads and loads not yet billed are not included.`],
    ['Snapshot. ', m.snapshot + '.'],
    ['Lanes. ', 'A lane is origin city/state to final destination city/state, by equipment type. Multi-stop loads count once, from first pickup to final delivery.'],
    ['Exclusions. ', [m.excludedNote, 'Loads whose billing is under review are excluded until reconciled.', m.incompleteNote].filter(Boolean).join(' ')]
  ];
  s.addText(meth.flatMap((r, i) => [{ text: r[0], options: { bold: true, color: NAVY } }, { text: r[1], options: { breakLine: i < meth.length - 1 } }]), { x: 0.4, y: 1.0, w: 9.2, h: 4.1, fontFace: FONT, fontSize: 11, color: INK, valign: 'top', margin: 0, paraSpaceAfter: 7, isTextBox: true });
  footer(s, m);
  let JSZip; try { JSZip = require('jszip'); } catch { JSZip = require(require.resolve('jszip', { paths: [require.resolve('pptxgenjs')] })); }   // strip zip folder entries some cloud viewers reject
  const zip = await JSZip.loadAsync(await pres.write({ outputType: 'nodebuffer' }));
  const clean = new JSZip();
  for (const k of Object.keys(zip.files)) if (!zip.files[k].dir) clean.file(k, await zip.files[k].async('nodebuffer'), { createFolders: false });
  return clean.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}
module.exports = { buildDeck };
