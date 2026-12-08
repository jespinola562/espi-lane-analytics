'use strict';
const PptxGenJS = require('pptxgenjs'), sharp = require('sharp'), fs = require('fs'), path = require('path');
const GEO = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'assets', 'na_states.geojson'), 'utf8')); // Natural Earth, public domain
const NAVY = '0A6092', ORANGE = '3A464E', SKY = '6FB1D8', LOGO = path.join(__dirname, '..', 'public', 'logo.png'), INK = '1F2933', MUTED = '5B6770', LIGHT = 'F3F5F7', RULE = 'C9D1D8', RED = 'B42318';
const FONT = 'Calibri';
const ROWS = 9;
const TITLE = { x: 0.4, y: 0.3, w: 8.0, h: 0.55, fontFace: FONT, fontSize: 22, bold: true, color: NAVY, valign: 'middle', margin: 0, isTextBox: true, fit: 'shrink' };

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
      line: { color: l.equipment === 'Reefer' ? SKY : NAVY, width, endArrowType: 'triangle' } });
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
      { image: { data: 'data:image/png;base64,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', x: 8.55, y: 0.24, w: 1.05, h: 0.354 } },
      { text: { text: 'ESPI Freight Corp', options: { x: 7.4, y: 5.28, w: 2.2, h: 0.22, fontFace: FONT, fontSize: 8, color: MUTED, align: 'right' } } }],
    slideNumber: { x: 9.55, y: 5.28, w: 0.3, h: 0.22, fontFace: FONT, fontSize: 8, color: MUTED },
    placeholders: [{ placeholder: { options: { name: 'title', type: 'title', x: 0.4, y: 0.28, w: 8.0, h: 0.6, fontFace: FONT, fontSize: 22, bold: true, color: NAVY, valign: 'middle', margin: 0 }, text: '' } }] });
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
    sl.addText([{ text: 'Lane connections (city-to-city, not driving routes). ', options: { bold: true } }, { text: 'Line width = eligible case volume · arrow = direction of freight · numbers match the lane table · light blue = reefer, dark blue = other equipment.' }],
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

  // 2b. Trends and lane ranking (native, editable PowerPoint charts)
  if (m.monthly && m.monthly.length >= 2 || m.lanes.some(l => l.perCaseNum != null)) {
    sec('Trends'); s = pres.addSlide({ masterName: 'ESPI_CONTENT', sectionTitle: 'Trends' });
    s.addText('Cost per case — trend and lanes', TITLE);
    const axisOpts = { catAxisLabelFontFace: FONT, catAxisLabelFontSize: 9, valAxisLabelFontFace: FONT, valAxisLabelFontSize: 9, valGridLine: { color: 'E3E8EC', size: 0.5 }, catGridLine: { style: 'none' }, showLegend: false, showTitle: false };
    if (m.monthly && m.monthly.length >= 2) {
      const lab = x => ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][+x.slice(5) - 1] + " '" + x.slice(2, 4);
      s.addText('Cost per case by delivery month', { x: 0.4, y: 1.0, w: 4.4, h: 0.28, fontFace: FONT, fontSize: 12, bold: true, color: NAVY, margin: 0, isTextBox: true });
      s.addChart(pres.charts.LINE, [{ name: '$ / case', labels: m.monthly.map(x => lab(x.month)), values: m.monthly.map(x => Math.round(x.cpc * 1000) / 1000) }],
        { x: 0.3, y: 1.3, w: 4.5, h: 3.4, ...axisOpts, chartColors: [NAVY], lineSize: 2.5, lineDataSymbolSize: 7, valAxisLabelFormatCode: '$0.00', showValue: true, dataLabelFormatCode: '$0.00', dataLabelFontSize: 8, dataLabelPosition: 't', dataLabelColor: ORANGE });
    }
    const rk = m.lanes.filter(l => l.perCaseNum != null).sort((a, b) => a.perCaseNum - b.perCaseNum).slice(0, 10).reverse();
    if (rk.length) {
      s.addText('Cost per case by lane (lowest at top)', { x: 5.1, y: 1.0, w: 4.5, h: 0.28, fontFace: FONT, fontSize: 12, bold: true, color: NAVY, margin: 0, isTextBox: true });
      s.addChart(pres.charts.BAR, [{ name: '$ / case', labels: rk.map(l => `${l.origin.split(',')[0]} → ${l.dest.split(',')[0]}`), values: rk.map(l => Math.round(l.perCaseNum * 1000) / 1000) }],
        { x: 5.0, y: 1.3, w: 4.7, h: 3.4, ...axisOpts, barDir: 'bar', chartColors: [NAVY], barGapWidthPct: 40, valAxisLabelFormatCode: '$0.00', showValue: true, dataLabelFormatCode: '$0.00', dataLabelFontSize: 8, dataLabelColor: ORANGE });
    }
    s.addText('Per-case figures use shipments with a reported case count. Same data as the lane table that follows.', { x: 0.4, y: 4.8, w: 9.2, h: 0.3, fontFace: FONT, fontSize: 8.5, color: MUTED, margin: 0, isTextBox: true });
    footer(s, m);
  }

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
