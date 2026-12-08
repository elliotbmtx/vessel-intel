// Build per-vessel estimates for the most recent processed day from all processed history.
//
// Every vessel's history is split into voyages ("legs") between stops or coverage edges.
// For a vessel under way, the destination estimate blends four kinds of evidence:
//   lane     - past legs (any vessel) that passed the same spot on the same course, weighted up
//              when they share the vessel's origin, type, size, draught, flag (military) or are its own
//   route    - the vessel's own earlier legs that started from the same place
//   habit    - the vessel's own earlier destinations, whatever the origin
//   declared - where past legs that broadcast the same destination text actually ended
// The blend weights are tuned on half of the vessels and scored on the other half.
//
// Usage: node build-estimates.js <processed-dir> <output.json> [--diag]
const fs = require('fs');
const path = require('path');

const [dir, output] = process.argv.slice(2);
const DIAG = process.argv.includes('--diag');
if (!dir || !output) { console.error('Usage: node build-estimates.js <processed-dir> <output.json> [--diag]'); process.exit(1); }

const GROUP = { tanker: 'merchant', cargo: 'merchant', passenger: 'passenger', military: 'military' };
const STOP_KN = 0.5, STOP_MIN_S = 3600, LOST_S = 3 * 3600, EDGE_S = 3600;
const NEAR_NM = 3, COURSE_DEG = 30, MIN_CASES = 5;
const K = { lane: 5, route: 2, habit: 5, declared: 5, company: 2, fleet: 3 };   // evidence count at which a source reaches half its weight

const PLACES = [
  ['Skagen', 10.60, 57.72], ['Skagen anchorage', 10.78, 57.75], ['Aalbaek Bay anchorage', 10.58, 57.60], ['Frederikshavn', 10.55, 57.44], ['Hirtshals', 9.96, 57.60],
  ['Hanstholm', 8.60, 57.12], ['Thyboron', 8.22, 56.70], ['Hvide Sande', 8.12, 56.00], ['Esbjerg', 8.44, 55.46], ['Aalborg', 9.93, 57.05], ['Grenaa', 10.93, 56.41],
  ['Aarhus', 10.23, 56.15], ['Studstrup', 10.35, 56.25], ['Horsens', 9.87, 55.86], ['Fredericia', 9.77, 55.56], ['Kolding', 9.50, 55.49], ['Aabenraa', 9.43, 55.04],
  ['Sonderborg', 9.78, 54.91], ['Flensburg', 9.45, 54.80], ['Odense', 10.55, 55.47], ['Svendborg', 10.61, 55.06], ['Nyborg', 10.80, 55.30], ['Korsor', 11.13, 55.33],
  ['Stigsnaes', 11.25, 55.21], ['Kalundborg', 11.09, 55.68], ['Copenhagen', 12.62, 55.70], ['Koge', 12.20, 55.45], ['Helsingor / Helsingborg', 12.65, 56.04],
  ['Malmo', 12.98, 55.62], ['Trelleborg', 13.15, 55.36], ['Ystad', 13.83, 55.42], ['Gothenburg', 11.85, 57.69], ['Varberg', 12.24, 57.11], ['Halmstad', 12.84, 56.65],
  ['Stenungsund', 11.82, 58.07], ['Brofjorden', 11.42, 58.35], ['Ronne', 14.69, 55.10], ['Rodby', 11.35, 54.65], ['Gedser', 11.93, 54.57], ['Puttgarden', 11.23, 54.50],
  ['Rostock', 12.10, 54.18], ['Kiel', 10.17, 54.36], ['Lubeck-Travemunde', 10.88, 53.96], ['Sassnitz', 13.65, 54.52], ['Swinoujscie', 14.26, 53.92]
];
try { for (const p of JSON.parse(fs.readFileSync(path.join(__dirname, 'places-extra.json'), 'utf8'))) PLACES.push(p); } catch (e) { /* optional file */ }

const rad = Math.PI / 180;
function nm(aLon, aLat, bLon, bLat) { const dLat = (bLat - aLat) * 60, dLon = (bLon - aLon) * 60 * Math.cos((aLat + bLat) / 2 * rad); return Math.hypot(dLat, dLon); }
function bearing(aLon, aLat, bLon, bLat) { return (Math.atan2((bLon - aLon) * Math.cos(aLat * rad), bLat - aLat) / rad + 360) % 360; }
function angDiff(a, b) { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; }
function nearestPlace(lon, lat) { let best = null; for (const p of PLACES) { const d = nm(lon, lat, p[1], p[2]); if (!best || d < best.d) best = { name: p[0], d }; } return best; }
function region(lon, lat) {
  if (lat >= 57.3 && lon < 9.6) return 'North Sea via Skagerrak';
  if (lon < 8.3) return 'North Sea, west of Jutland';
  if (lat >= 58.0 && lon < 11.0) return 'Norway / Oslofjord';
  if (lat >= 58.0) return 'Swedish west coast, north';
  if (lon >= 14.3) return 'Baltic Sea, east of Bornholm';
  return null;
}
const OFFSHORE = 'Offshore stop', LOST = 'Goes dark (signal lost at sea)';
function stopLabel(lon, lat) { const p = nearestPlace(lon, lat); return p.d <= 6 ? p.name : (region(lon, lat) || OFFSHORE); }
function edgeLabel(lon, lat) { const r = region(lon, lat); if (r) return r; const p = nearestPlace(lon, lat); return p.d <= 10 ? p.name : LOST; }
function destKey(text) {                    // "DKCPH>SEGOT" -> "SEGOT"; "St. Petersburg" -> "STPETERSBURG"
  if (!text) return null;
  let s = String(text).toUpperCase();
  const cut = Math.max(s.lastIndexOf('>'), s.lastIndexOf(' TO '));
  if (cut >= 0) s = s.slice(cut + (s[cut] === '>' ? 1 : 4));
  s = s.replace(/[^A-Z0-9]/g, '');
  return s.length >= 3 && !/^(UNKNOWN|UNKNOW|NONE|NIL|NA|NAVY|PATROL|SEA|ATSEA|ORDERS|FORORDERS|TBA|TBN|XXX+|0+)$/.test(s) ? s : null;
}
function at(list, t) { let v = null; for (const e of list) { if (e[0] <= t) v = e[1]; else break; } return v == null && list.length ? list[0][1] : v; }

// ---------- Load ----------
const files = fs.readdirSync(dir).filter((f) => /^\d{4}-\d\d-\d\d\.json$/.test(f)).sort();
if (!files.length) { console.error('No processed days found'); process.exit(1); }
const dayStart = (f) => Date.parse(f.slice(0, 10) + 'T00:00:00Z') / 1000;
const intervals = [];                       // contiguous runs of days we hold data for
for (const f of files) { const s = dayStart(f), last = intervals[intervals.length - 1]; if (last && s - last[1] < 60) last[1] = s + 86400; else intervals.push([s, s + 86400]); }
const censoredEnd = (t) => intervals.some((iv) => t > iv[1] - EDGE_S && t <= iv[1]);
const censoredStart = (t) => intervals.some((iv) => t >= iv[0] && t < iv[0] + EDGE_S);

// Presence grid for the hypothetical-contact estimates: ship visits (one vessel in one map cell on one day)
// by vessel type and moving/stopped. All vessel types, split in four parts: two to build and tune, two to test.
const CCATS = ['tanker', 'cargo', 'passenger', 'military', 'fishing', 'other'];
const occ = [new Map(), new Map(), new Map(), new Map()];
const quarterOf = (mmsi) => (parseInt(String(mmsi).slice(-2), 10) % 4) || 0;
const halfOf = (mmsi) => (parseInt(String(mmsi).slice(-2), 10) % 2 === 0 ? 'tune' : 'test');

const hist = new Map();                     // mmsi -> { cats, pts, len, name, drs: [[t, m]], dsts: [[t, text]] }
let latest = null;
for (const f of files) {
  const day = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
  for (const v of day.vessels) {
    { const ci = CCATS.indexOf(v.cat) < 0 ? 5 : CCATS.indexOf(v.cat), g = occ[quarterOf(v.mmsi)], seen = new Set();
      for (const p of v.track) { const key = Math.floor(p[0] / 0.1) + ':' + Math.floor(p[1] / 0.05), st = p[3] != null && p[3] < STOP_KN ? 1 : 0; if (seen.has(key + st)) continue; seen.add(key + st);
        let a = g.get(key); if (!a) { a = new Array(12).fill(0); g.set(key, a); } a[ci * 2 + st]++; } }
    if (!GROUP[v.cat] || !v.track.length) continue;
    let h = hist.get(v.mmsi); if (!h) { h = { cats: {}, pts: [], drs: [], dsts: [], names: new Set(), calls: new Set(), imos: new Set() }; hist.set(v.mmsi, h); }
    if (v.name) h.names.add(v.name.trim().toUpperCase()); if (v.callsign) h.calls.add(v.callsign.trim().toUpperCase()); if (v.imo) h.imos.add(String(v.imo).trim());
    h.cats[v.cat] = (h.cats[v.cat] || 0) + 1;
    if (v.length) h.len = v.length; if (v.width) h.wid = v.width; if (v.name) h.name = v.name;
    for (const p of v.track) h.pts.push(p);
    for (const d of v.draughts || []) h.drs.push(d);
    for (const d of v.dests || []) h.dsts.push(d);
  }
  latest = { file: f, day };
}

// ---------- Split into legs ----------
const legs = [];
const stopsNow = new Map();                 // mmsi -> stop the vessel is in at its final point
const legOfLast = new Map();                // mmsi -> leg containing the vessel's final point
const ownLegs = new Map();                  // mmsi -> its legs in time order
const stopHours = new Map();                // mmsi -> { label: hours }
const offshoreCells = new Map();            // diagnostics: unnamed stop locations
for (const [mmsi, h] of hist) {
  const cat = Object.entries(h.cats).sort((a, b) => b[1] - a[1])[0][0], group = GROUP[cat];
  h.cat = cat; h.group = group;
  h.drs.sort((a, b) => a[0] - b[0]); h.dsts.sort((a, b) => a[0] - b[0]);
  const pts = h.pts.sort((a, b) => a[2] - b[2]);
  const n = pts.length, inStop = new Array(n).fill(-1), stops = [];
  for (let i = 0; i < n;) {
    if (!(pts[i][3] != null && pts[i][3] < STOP_KN)) { i++; continue; }
    let j = i; while (j + 1 < n && pts[j + 1][3] != null && pts[j + 1][3] < STOP_KN && pts[j + 1][2] - pts[j][2] <= LOST_S) j++;
    if (pts[j][2] - pts[i][2] >= STOP_MIN_S) {
      let lon = 0, lat = 0; for (let k = i; k <= j; k++) { lon += pts[k][0]; lat += pts[k][1]; }
      const s = { lon: lon / (j - i + 1), lat: lat / (j - i + 1), since: pts[i][2], until: pts[j][2] };
      s.label = stopLabel(s.lon, s.lat); stops.push(s);
      const sh = stopHours.get(mmsi) || {}; sh[s.label] = (sh[s.label] || 0) + (s.until - s.since) / 3600; stopHours.set(mmsi, sh);
      if (s.label === OFFSHORE) { const key = s.lon.toFixed(1) + ',' + s.lat.toFixed(1); const c = offshoreCells.get(key) || { n: 0, names: new Set(), lon: 0, lat: 0 }; c.n++; c.lon += s.lon; c.lat += s.lat; if (c.names.size < 4) c.names.add((h.name || mmsi) + ' [' + cat + ']'); offshoreCells.set(key, c); }
      for (let k = i; k <= j; k++) inStop[k] = stops.length - 1;
    }
    i = j + 1;
  }
  if (n && inStop[n - 1] >= 0) stopsNow.set(mmsi, stops[inStop[n - 1]]);
  const mine = [];
  for (let i = 0; i < n;) {
    if (inStop[i] >= 0) { i++; continue; }
    let j = i; while (j + 1 < n && inStop[j + 1] < 0 && pts[j + 1][2] - pts[j][2] <= LOST_S) j++;
    const seg = pts.slice(i, j + 1), a = seg[0], b = seg[seg.length - 1];
    let dist = 0; for (let k = 1; k < seg.length; k++) dist += nm(seg[k - 1][0], seg[k - 1][1], seg[k][0], seg[k][1]);
    if (seg.length >= 4 && dist >= 10) {
      const prevStop = i > 0 && inStop[i - 1] >= 0 && a[2] - pts[i - 1][2] <= LOST_S ? stops[inStop[i - 1]] : null;
      const nextStop = j + 1 < n && inStop[j + 1] >= 0 && pts[j + 1][2] - b[2] <= LOST_S ? stops[inStop[j + 1]] : null;
      const leg = { mmsi, group, cat, len: h.len || null, flag: mmsi.slice(0, 3), pts: seg,
        from: prevStop ? prevStop.label : edgeLabel(a[0], a[1]), fromOk: !!prevStop || !censoredStart(a[2]), fromT: a[2],
        to: nextStop ? nextStop.label : edgeLabel(b[0], b[1]), toOk: !!nextStop || !censoredEnd(b[2]), toT: b[2] };
      const tq = seg[Math.floor(seg.length * 0.3)][2];
      leg.dr = at(h.drs, tq); leg.dkey = destKey(at(h.dsts, tq));
      legs.push(leg); mine.push(leg);
      if (j === n - 1) legOfLast.set(mmsi, leg);
    }
    i = j + 1;
  }
  if (mine.length) ownLegs.set(mmsi, mine);
}

// ---------- Ships sailing in company with a military vessel ----------
// Two ships count as "in company" when both are making way and stay close together for a sustained
// stretch while covering real distance. Two warships: within 2 nm for an hour. A warship and a
// merchant ship: within 1.5 nm for 90 minutes, because shipping lanes put strangers side by side.
const SLOT = 600, CO_KN = 3, CO_MOVE_NM = 5;
const milSlots = new Map();                 // slot -> [[mmsi, lon, lat]]
const slotPts = (h) => { const out = new Map(); for (const p of h.pts) if (p[3] != null && p[3] >= CO_KN) out.set(Math.floor(p[2] / SLOT), p); return out; };
for (const [mmsi, h] of hist) if (h.group === 'military') for (const [s, p] of slotPts(h)) { let a = milSlots.get(s); if (!a) { a = []; milSlots.set(s, a); } a.push([mmsi, p[0], p[1]]); }
const pairSlots = new Map();                // "mil|other" -> Map(slot -> [dist, lon, lat])
for (const [mmsi, h] of hist) {
  const milSelf = h.group === 'military';
  for (const [s, p] of slotPts(h)) {
    const a = milSlots.get(s); if (!a) continue;
    for (const m of a) {
      if (m[0] === mmsi || (milSelf && m[0] > mmsi)) continue;      // each warship pair once
      if (Math.abs(m[2] - p[1]) > 0.04) continue;
      const d = nm(m[1], m[2], p[0], p[1]); if (d > (milSelf ? 2 : 1.5)) continue;
      const key = m[0] + '|' + mmsi; let ps = pairSlots.get(key); if (!ps) { ps = new Map(); pairSlots.set(key, ps); }
      ps.set(s, [d, p[0], p[1]]);
    }
  }
}
const companyOf = new Map();                // mmsi -> [{ other, t0, t1, hours, dist }]
let companyEpisodes = 0;
for (const [key, ps] of pairSlots) {
  const [a, b] = key.split('|'), bothMil = hist.get(b).group === 'military', need = bothMil ? 6 : 9;
  const slots = [...ps.keys()].sort((x, y) => x - y);
  for (let i = 0; i < slots.length;) {
    let j = i; while (j + 1 < slots.length && slots[j + 1] - slots[j] <= 2) j++;
    const span = slots[j] - slots[i] + 1, first = ps.get(slots[i]), last = ps.get(slots[j]);
    if (span >= need && (j - i + 1) >= 0.7 * span && nm(first[1], first[2], last[1], last[2]) >= CO_MOVE_NM) {
      const ds = []; for (let k = i; k <= j; k++) ds.push(ps.get(slots[k])[0]); ds.sort((x, y) => x - y);
      const ep = { t0: slots[i] * SLOT, t1: (slots[j] + 1) * SLOT, hours: +(span * SLOT / 3600).toFixed(1), dist: +ds[ds.length >> 1].toFixed(1) };
      for (const [me, other] of [[a, b], [b, a]]) { let l = companyOf.get(me); if (!l) { l = []; companyOf.set(me, l); } l.push({ other, ...ep }); }
      companyEpisodes++;
    }
    i = j + 1;
  }
}
console.log('In-company episodes involving a military vessel:', companyEpisodes, '| vessels involved:', companyOf.size);
if (DIAG) {
  const rows = []; for (const [me, l] of companyOf) if (hist.get(me).group === 'military') for (const e of l) rows.push([e.hours, (hist.get(me).name || me) + ' [' + me.slice(0, 3) + '] with ' + (hist.get(e.other).name || e.other) + ' [' + hist.get(e.other).cat + ' ' + e.other.slice(0, 3) + '] ' + new Date(e.t0 * 1000).toISOString().slice(0, 16) + ' ' + e.hours + ' h at ' + e.dist + ' nm']);
  rows.sort((x, y) => y[0] - x[0]); console.log(rows.slice(0, 60).map((r) => '  ' + r[1]).join('\n'));
  const byCat = {}; for (const [me, l] of companyOf) if (hist.get(me).group === 'military') for (const e of l) { const c = hist.get(e.other).cat; byCat[c] = (byCat[c] || 0) + 1; } console.log('  partner types:', JSON.stringify(byCat));
}

// ---------- Tanker risk indicators ----------
// Observable warning signs drawn from public reporting on sanction-evading ("shadow fleet") tankers.
// Each one is a fact about the broadcasts, with points; the total is a count of signs, not a probability.
const RISK_FLAGS = { 626: 'Gabon', 613: 'Cameroon', 518: 'Cook Islands', 511: 'Palau', 616: 'Comoros', 620: 'Comoros', 667: 'Sierra Leone', 629: 'Gambia', 632: 'Guinea',
  630: 'Guinea-Bissau', 668: 'Sao Tome and Principe', 621: 'Djibouti', 674: 'Tanzania', 677: 'Tanzania', 341: 'St Kitts and Nevis', 334: 'Honduras', 312: 'Belize', 671: 'Togo', 457: 'Mongolia', 669: 'Eswatini' };
const RU_PORT = /PRIMORSK|UST.?LUGA|VYSOTSK|VYBORG|PETERSBURG|KALININGRAD|NOVOROSS|MURMANSK|TAMAN|TUAPSE|\bRU ?(PRI|ULU|LED|VYS|VYG|KGD|NVS|MMK|TUA|ULG)\b/;
const VAGUE = /ORDER|\bTBN\b|\bTBA\b|UNKNOWN|^AT ?SEA$|^SEA$|^N\/?A$/;
const DARK_S = 2 * 3600;
function imoValid(imo) { if (!/^\d{7}$/.test(imo)) return false; let sum = 0; for (let i = 0; i < 6; i++) sum += +imo[i] * (7 - i); return sum % 10 === +imo[6]; }
// Sanctions list (US Treasury OFAC), matched by IMO number first, then by transponder number.
let SANCTIONS = { ships: {} }; try { SANCTIONS = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'sanctions.json'), 'utf8')); } catch (e) { console.log('No sanctions list loaded'); }
const sancByMmsi = {}; for (const [i, x] of Object.entries(SANCTIONS.ships)) if (x.mmsi) sancByMmsi[x.mmsi] = i;
function sanctionOf(mmsi) {
  const h = hist.get(mmsi); let imo = h ? [...h.imos].find((i) => SANCTIONS.ships[i]) : null, via = 'IMO number';
  if (!imo && sancByMmsi[mmsi]) { imo = sancByMmsi[mmsi]; via = 'transponder number'; }
  if (!imo) return null; const x = SANCTIONS.ships[imo];
  return { imo, listedAs: x.name, programme: x.program.replace(/[[]]/g, '').replace(/s+/g, ', '), via, renamed: h && h.names.size ? ![...h.names].includes(x.name.toUpperCase()) : false };
}
const imoOwners = new Map();                // IMO number -> set of MMSIs broadcasting it
for (const [mmsi, h] of hist) for (const i of h.imos) if (imoValid(i)) { let o = imoOwners.get(i); if (!o) { o = new Set(); imoOwners.set(i, o); } o.add(mmsi); }
const inCoverage = (p) => p[0] >= 9.8 && p[0] <= 14.3 && p[1] >= 54.3 && p[1] <= 57.5 && nearestPlace(p[0], p[1]).d > 3;      // Danish straits and Kattegat, where shore stations overlap
const RISK_MIN_M = 90;                      // seagoing tankers only; harbour bunker boats behave differently
function riskOf(mmsi) {
  const h = hist.get(mmsi); if (!h || h.cat !== 'tanker' || !(h.len >= RISK_MIN_M)) return null;
  const items = [], add = (key, label, points, hit, detail) => items.push({ key, label, points, hit: !!hit, detail });
  const mid = mmsi.slice(0, 3);
  add('flag', 'Flag often used by sanction-evading tankers', 2, RISK_FLAGS[mid], RISK_FLAGS[mid] ? 'Flies the flag of ' + RISK_FLAGS[mid] + '.' : 'Flag is not on the watch list.');
  const texts = [...new Set(h.dsts.map((d) => String(d[1]).toUpperCase().trim()))];
  const ru = texts.filter((t) => RU_PORT.test(t));
  add('russia', 'Broadcast a Russian oil-port destination', 2, ru.length, ru.length ? 'Broadcast "' + ru.slice(0, 3).join('", "') + '".' : 'No Russian port among its ' + texts.length + ' broadcast destinations.');
  const vague = texts.filter((t) => VAGUE.test(t));
  add('vague', 'Destination withheld or vague', 1, vague.length, vague.length ? 'Broadcast "' + vague.slice(0, 2).join('", "') + '".' : 'Named a destination each time.');
  let dark = 0, longest = 0;
  for (let i = 1; i < h.pts.length; i++) {
    const a = h.pts[i - 1], b = h.pts[i], gap = b[2] - a[2]; if (gap < DARK_S) continue;
    if (!intervals.some((iv) => a[2] >= iv[0] && b[2] <= iv[1])) continue;            // we hold data for the whole gap
    if (!inCoverage(a) || !inCoverage(b)) continue;
    if (!((a[3] != null && a[3] >= 1) || nm(a[0], a[1], b[0], b[1]) >= 3)) continue;   // was moving, so not simply switched off alongside
    dark++; if (gap > longest) longest = gap;
  }
  add('dark', 'Stopped broadcasting inside shore coverage', 2, dark, dark ? dark + (dark === 1 ? ' silence' : ' silences') + ' of 2 h or more while under way, longest ' + (longest / 3600).toFixed(1) + ' h.' : 'No silence of 2 h or more while under way inside coverage.');
  const imos = [...h.imos], bad = imos.filter((i) => !imoValid(i)), shared = imos.filter((i) => imoValid(i) && imoOwners.get(i).size > 1);
  const idNotes = [];
  if (h.names.size > 1) idNotes.push(h.names.size + ' names used (' + [...h.names].slice(0, 3).join(', ') + ')');
  if (h.calls.size > 1) idNotes.push(h.calls.size + ' call signs used');
  if (!imos.length) idNotes.push('no IMO number broadcast'); else if (bad.length) idNotes.push('invalid IMO number broadcast (' + bad[0] + ')');
  if (shared.length) { const o = [...imoOwners.get(shared[0])].filter((m) => m !== mmsi)[0]; idNotes.push('IMO ' + shared[0] + ' also broadcast by ' + ((hist.get(o).name || 'another vessel') + ' (MMSI ' + o + ')')); };
  if (imos.length > 1) idNotes.push(imos.length + ' different IMO numbers broadcast');
  add('identity', 'Identity inconsistencies', 2, idNotes.length, idNotes.length ? 'Over ' + files.length + ' days: ' + idNotes.join('; ') + '.' : 'One name, one call sign and one valid IMO number throughout.');
  const off = (stopHours.get(mmsi) || {})[OFFSHORE] || 0;
  add('loiter', 'Long stationary spells offshore', 1, off >= 12, off >= 12 ? Math.round(off) + ' h stationary away from any port or anchorage.' : 'Under 12 h stationary away from ports and anchorages.');
  const co = (companyOf.get(mmsi) || []);
  add('navy', 'Military vessel came alongside', 1, co.length, co.length ? co.length + (co.length === 1 ? ' time' : ' times') + ', ' + co.reduce((x, e) => x + e.hours, 0).toFixed(1) + ' h in total.' : 'None recorded.');
  const score = items.reduce((x, i) => x + (i.hit ? i.points : 0), 0), max = items.reduce((x, i) => x + i.points, 0);
  return { score, max, level: score >= 4 ? 'Several warning signs' : score >= 2 ? 'Some warning signs' : 'Few or none', items };
}

// ---------- Indexes ----------
const cellKey = (lon, lat) => Math.floor(lon / 0.1) + ':' + Math.floor(lat / 0.05);
const index = new Map();
legs.forEach((leg, li) => {
  for (let k = 0; k < leg.pts.length - 1; k++) {
    const p = leg.pts[k], q = leg.pts[k + 1];
    if (nm(p[0], p[1], q[0], q[1]) < 0.3) continue;
    const key = cellKey(p[0], p[1]); let arr = index.get(key); if (!arr) { arr = []; index.set(key, arr); }
    arr.push([p[0], p[1], bearing(p[0], p[1], q[0], q[1]), li, p[2]]);
  }
});
const declared = new Map();                 // dest text -> { label: count }, and per vessel so it can be left out
const declaredOwn = new Map();
for (const leg of legs) {
  if (!leg.toOk || !leg.dkey) continue;
  const a = declared.get(leg.dkey) || {}; a[leg.to] = (a[leg.to] || 0) + 1; declared.set(leg.dkey, a);
  const k = leg.dkey + '|' + leg.mmsi, b = declaredOwn.get(k) || {}; b[leg.to] = (b[leg.to] || 0) + 1; declaredOwn.set(k, b);
}

// ---------- Hypothetical contact: what a ship at a given spot most likely is, does and is bound for ----------
// Three fitted pieces, each tested on the half of the vessels it was not built from:
//   presence - share of ship-time in the surrounding cells by vessel type (kernel over 3x3 cells, Dirichlet prior)
//   flow     - where voyages crossing the surrounding cells ended and began, by direction of travel
//   motion   - how far and in what direction ships are found some hours after a known position, speed and
//              course; used to rank vessels that stopped broadcasting as candidates for the contact
const KERNEL = [[0, 0, 1], [1, 0, 0.5], [-1, 0, 0.5], [0, 1, 0.5], [0, -1, 0.5], [1, 1, 0.25], [1, -1, 0.25], [-1, 1, 0.25], [-1, -1, 0.25]];
const SECT = (b) => Math.round(b / 45) % 8;
const mergeOcc = (list) => { const m = new Map(); for (const g of list) for (const [key, a] of g) { const t = m.get(key) || new Array(12).fill(0); for (let i = 0; i < 12; i++) t[i] += a[i]; m.set(key, t); } return m; };
function buildFlows(pick) {
  const m = new Map();
  for (const [key, arr] of index) {
    const seen = new Set();
    for (const e of arr) {
      const leg = legs[e[3]]; if (!pick(leg)) continue;
      const s = SECT(e[2]), id = e[3] * 8 + s; if (seen.has(id)) continue; seen.add(id);
      let c = m.get(key); if (!c) { c = []; m.set(key, c); }
      const f = c[s] || (c[s] = { to: {}, from: {}, n: 0 });
      f.n++; if (leg.toOk) f.to[leg.to] = (f.to[leg.to] || 0) + 1; if (leg.fromOk) f.from[leg.from] = (f.from[leg.from] || 0) + 1;
    }
  }
  return m;
}
function flowAt(m, lon, lat, sector) {      // sector null = direction of travel unknown
  const cx = Math.floor(lon / 0.1), cy = Math.floor(lat / 0.05), to = {}; let n = 0;
  for (const [dx, dy, w] of KERNEL) {
    const c = m.get((cx + dx) + ':' + (cy + dy)); if (!c) continue;
    for (let s = 0; s < 8; s++) {
      const f = c[s]; if (!f) continue;
      let ws = w; if (sector != null) { const d = Math.min((s - sector + 8) % 8, (sector - s + 8) % 8); ws = d === 0 ? w : d === 1 ? w * 0.3 : 0; }
      if (!ws) continue;
      for (const l in f.to) { to[l] = (to[l] || 0) + ws * f.to[l]; n += ws * f.to[l]; }
    }
  }
  return { rows: Object.entries(to).map(([l, c]) => [l, c / n]).sort((a, b) => b[1] - a[1]), n };
}
function presenceAt(grid, cx, cy, base, prior) {   // probability of each vessel type for a ship present in this cell
  const c = new Array(6).fill(0); let n = 0;
  for (const [dx, dy, w] of KERNEL) { const a = grid.get((cx + dx) + ':' + (cy + dy)); if (!a) continue; for (let i = 0; i < 6; i++) { const x = w * (a[2 * i] + a[2 * i + 1]); c[i] += x; n += x; } }
  return { p: c.map((x, i) => (x + prior * base[i]) / (n + prior)), n };
}
const baseShare = (grid) => { const c = new Array(6).fill(0); let n = 0; for (const a of grid.values()) for (let i = 0; i < 6; i++) { c[i] += a[2 * i] + a[2 * i + 1]; n += a[2 * i] + a[2 * i + 1]; } return c.map((x) => x / n); };

// Motion model: for a ship making way, where is it some hours later, as a multiple of (speed x time) and an angle off its course
const MB = [0.5, 1, 2, 3, 4, 6, 8, 12], RB = 20, RSTEP = 0.1, TB = 12, TSTEP = 15, MOVE_KN = 3;
const motionCounts = { tune: MB.map(() => new Array(RB * TB + 1).fill(0)), test: MB.map(() => new Array(RB * TB + 1).fill(0)) };
function nearIdx(pts, t, tol) {             // index of the report closest to time t, or -1 if none within tol seconds
  let lo = 0, hi = pts.length - 1; while (lo < hi) { const mid = (lo + hi) >> 1; if (pts[mid][2] < t) lo = mid + 1; else hi = mid; }
  let best = -1, bd = tol + 1; for (const k of [lo - 1, lo]) if (k >= 0 && k < pts.length) { const d = Math.abs(pts[k][2] - t); if (d < bd) { bd = d; best = k; } }
  return best;
}
function stateAt(pts, i) {                  // speed and course at report i, or null if not making way or no usable course
  const p = pts[i], q = pts[i - 1]; if (!q || p[3] == null || p[3] < MOVE_KN || p[2] - q[2] > 900 || nm(q[0], q[1], p[0], p[1]) < 0.3) return null;
  return { lon: p[0], lat: p[1], t: p[2], sog: p[3], course: bearing(q[0], q[1], p[0], p[1]) };
}
function motionBin(s, hours, lon, lat) {
  const reach = s.sog * hours, d = nm(s.lon, s.lat, lon, lat), r = d / reach; if (r >= RB * RSTEP) return RB * TB;
  const th = d < 0.05 ? 0 : angDiff(bearing(s.lon, s.lat, lon, lat), s.course);
  return Math.floor(r / RSTEP) * TB + Math.min(TB - 1, Math.floor(th / TSTEP));
}
for (const [mmsi, h] of hist) {
  const pts = h.pts, C = motionCounts[halfOf(mmsi)];
  for (let i = 1; i < pts.length; i += 3) {
    const s = stateAt(pts, i); if (!s) continue;
    for (let b = 0; b < MB.length; b++) { const j = nearIdx(pts, s.t + MB[b] * 3600, 600); if (j > i) C[b][motionBin(s, (pts[j][2] - s.t) / 3600, pts[j][0], pts[j][1])]++; }
  }
}
// Turn counts into, per bin, a probability, a density per unit of normalised area, and a tail value:
// the share of outcomes that are no more likely than this one (small tail = an unusual place to turn up)
function motionModel(countSets) {
  return MB.map((_, b) => {
    const c = new Array(RB * TB + 1).fill(0); for (const S of countSets) for (let k = 0; k < c.length; k++) c[k] += S[b][k];
    const N = c.reduce((a, x) => a + x, 0), p = c.map((x) => (x + 0.05) / (N + 0.05 * c.length));
    const dens = p.map((x, k) => { if (k === RB * TB) return 0; const r1 = Math.floor(k / TB) * RSTEP, r2 = r1 + RSTEP; return x / ((r2 * r2 - r1 * r1) * TSTEP * rad); });
    const order = dens.map((d, k) => k).sort((x, y) => dens[x] - dens[y]); const tail = new Array(c.length); let acc = 0; for (const k of order) { acc += p[k]; tail[k] = acc; }
    return { n: N, p, dens, tail };
  });
}
const bucketFor = (hours) => { let best = 0; for (let b = 1; b < MB.length; b++) if (Math.abs(Math.log(hours / MB[b])) < Math.abs(Math.log(hours / MB[best]))) best = b; return best; };
let PRIOR = 2;
function contactTests() {
  const out = {};
  // presence: built from one half of the vessels, scored on the reports of the other half
  { const score = (grid, held, prior) => { const base = baseShare(grid), top = base.indexOf(Math.max(...base)); let n = 0, hit = 0, ll = 0, llBase = 0, hitBase = 0;
      for (const [key, a] of held) { const [cx, cy] = key.split(':').map(Number), pr = presenceAt(grid, cx, cy, base, prior).p, best = pr.indexOf(Math.max(...pr));
        for (let i = 0; i < 6; i++) { const k = a[2 * i] + a[2 * i + 1]; if (!k) continue; n += k; if (i === best) hit += k; if (i === top) hitBase += k; ll -= k * Math.log(pr[i]); llBase -= k * Math.log(base[i]); } }
      return { visits: n, top1: +(hit / n).toFixed(3), baseTop1: +(hitBase / n).toFixed(3), logLoss: +(ll / n).toFixed(3), baseLogLoss: +(llBase / n).toFixed(3) }; };
    // prior strength chosen inside the build half (parts 0 and 2 against each other), then judged on parts 1 and 3
    let best = null; for (const pr of [1, 2, 4, 8, 16, 32, 64, 128, 256, 512]) { const l = score(occ[0], occ[2], pr).logLoss + score(occ[2], occ[0], pr).logLoss; if (!best || l < best.l) best = { pr, l }; }
    PRIOR = best.pr; out.presence = score(mergeOcc([occ[0], occ[2]]), mergeOcc([occ[1], occ[3]]), PRIOR); out.presence.prior = PRIOR; }
  // flow: destination of held-out voyages from position alone, and from position plus direction of travel
  { const m = buildFlows((l) => halfOf(l.mmsi) === 'tune'), all = {}; for (const l of legs) if (l.toOk && halfOf(l.mmsi) === 'tune') all[l.to] = (all[l.to] || 0) + 1;
    const common = Object.entries(all).sort((a, b) => b[1] - a[1])[0][0];
    const r = { n: 0, base: 0, pos1: 0, pos3: 0, dir1: 0, dir3: 0 };
    for (const l of legs) { if (!l.toOk || halfOf(l.mmsi) !== 'test') continue; const i = Math.floor(l.pts.length * 0.3), p = l.pts[i], q = l.pts[i + 1]; if (!q || nm(p[0], p[1], q[0], q[1]) < 0.3) continue;
      const a = flowAt(m, p[0], p[1], null).rows, d = flowAt(m, p[0], p[1], SECT(bearing(p[0], p[1], q[0], q[1]))).rows;
      r.n++; if (l.to === common) r.base++; if (a[0] && a[0][0] === l.to) r.pos1++; if (a.slice(0, 3).some((x) => x[0] === l.to)) r.pos3++; if (d[0] && d[0][0] === l.to) r.dir1++; if (d.slice(0, 3).some((x) => x[0] === l.to)) r.dir3++; }
    out.flow = { voyages: r.n, base: +(r.base / r.n).toFixed(3), pos1: +(r.pos1 / r.n).toFixed(3), pos3: +(r.pos3 / r.n).toFixed(3), dir1: +(r.dir1 / r.n).toFixed(3), dir3: +(r.dir3 / r.n).toFixed(3) }; }
  // motion: (a) do held-out ships turn up inside the model's 50% and 90% regions that often?
  { const M = motionModel([motionCounts.tune]); out.coverage = MB.map((hrs, b) => { let n = 0, in50 = 0, in90 = 0; motionCounts.test[b].forEach((k, bin) => { n += k; if (M[b].tail[bin] > 0.5) in50 += k; if (M[b].tail[bin] > 0.1) in90 += k; }); return { hours: hrs, n, in50: +(in50 / n).toFixed(3), in90: +(in90 / n).toFixed(3) }; });
    // (b) re-identification: a held-out ship is silenced for some hours, then its true position is given as a contact.
    //     Every ship that was making way at the moment of silence is a candidate. How often is the right one ranked first?
    out.reid = [1, 2, 4, 8].map((hrs) => {
      const b = MB.indexOf(hrs), r = { hours: hrs, n: 0, top1: 0, top3: 0, cands: 0, reach: 0 };
      for (const iv of intervals) for (let T = iv[0] + hrs * 3600; T <= iv[1]; T += 6 * 3600) {
        const then = [];
        for (const [mmsi, h] of hist) { const i = nearIdx(h.pts, T - hrs * 3600, 600); if (i < 1) continue; const s = stateAt(h.pts, i); if (s) { s.mmsi = mmsi; s.h = h; then.push(s); } }
        for (const A of then) { if (halfOf(A.mmsi) !== 'test') continue; const j = nearIdx(A.h.pts, T, 600); if (j < 0) continue; const c = A.h.pts[j];
          const score = (s) => { const reach = s.sog * hrs, bin = motionBin(s, hrs, c[0], c[1]); return M[b].dens[bin] / (reach * reach); };
          const own = score(A); let better = 0, inReach = 0; for (const s of then) { const v = s === A ? own : score(s); if (v > 0) inReach++; if (s !== A && v >= own) better++; }
          r.n++; r.cands += then.length; r.reach += inReach; if (better === 0 && own > 0) r.top1++; if (better < 3 && own > 0) r.top3++; }
      }
      return { hours: hrs, n: r.n, top1: +(r.top1 / r.n).toFixed(3), top3: +(r.top3 / r.n).toFixed(3), ci1: wilsonEarly(r.top1, r.n), candidates: Math.round(r.cands / r.n), inReach: +(r.reach / r.n).toFixed(1) };
    }); }
  return out;
}
function wilsonEarly(k, n) { if (!n) return null; const z = 1.96, p = k / n, d = 1 + z * z / n, c = p + z * z / (2 * n), h = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)); return [+((c - h) / d).toFixed(3), +((c + h) / d).toFixed(3)]; }
{
  const tests = contactTests();
  const labels = [], li = (l) => { let i = labels.indexOf(l); if (i < 0) { i = labels.length; labels.push(l); } return i; };
  const pairs = (o) => { const a = []; for (const l in o) a.push(li(l), o[l]); return a; };
  const flows = {}; for (const [key, c] of buildFlows(() => true)) { const row = []; for (let s = 0; s < 8; s++) row.push(c[s] ? [pairs(c[s].to), pairs(c[s].from)] : 0); flows[key] = row; }
  const cells = {}, both = mergeOcc(occ);
  for (const [key, a] of both) cells[key] = a;
  const M = motionModel([motionCounts.tune, motionCounts.test]);
  const contactOut = { days: files.length, cats: CCATS, base: baseShare(both).map((x) => +x.toFixed(4)), prior: PRIOR, kernel: KERNEL, labels, cells, flows,
    motion: { hours: MB, rBins: RB, rStep: RSTEP, tBins: TB, tStep: TSTEP, minKn: MOVE_KN, n: M.map((m) => m.n), dens: M.map((m) => m.dens.map((x) => +x.toPrecision(4))), tail: M.map((m) => m.tail.map((x) => +x.toFixed(4))) }, tests };
  const file = path.join(path.dirname(output), 'contact.json');
  fs.writeFileSync(file, JSON.stringify(contactOut));
  console.log('Contact model written, MB:', (fs.statSync(file).size / 1e6).toFixed(1));
  console.log(JSON.stringify(tests, null, 1));
  if (process.argv.includes('--contact-only')) process.exit(0);
}

// Military legs by flag, for the "fleet" evidence: where sister ships of the same navy went from the same place
const milLegsByFlag = new Map();
for (const leg of legs) if (leg.group === 'military') { let a = milLegsByFlag.get(leg.flag); if (!a) { a = []; milLegsByFlag.set(leg.flag, a); } a.push(leg); }

// Feature bits for a lane analogue relative to the query
const SMOOTH = 3;
const B_ORIGIN = 1, B_CAT = 2, B_LEN = 4, B_DR = 8, B_FLAG = 16, B_OWN = 32, B_GROUP = 64;

// q: { lon, lat, course, mmsi, group, cat, len, dr, flag, from, fromOk, dkey, t, leg, strict }
// strict = backtest rules: the vessel's own legs count only if they ended before this leg began,
// and the declared-destination table leaves this vessel out entirely.
function gather(q) {
  const cx = Math.floor(q.lon / 0.1), cy = Math.floor(q.lat / 0.05), best = new Map();
  for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
    const arr = index.get((cx + dx) + ':' + (cy + dy)); if (!arr) continue;
    for (const e of arr) {
      const leg = legs[e[3]];
      if (leg === q.leg) continue;
      if (leg.mmsi === q.mmsi && q.strict && !(leg.toT < q.leg.fromT)) continue;
      if (angDiff(e[2], q.course) > COURSE_DEG) continue;
      const d = nm(q.lon, q.lat, e[0], e[1]); if (d > NEAR_NM) continue;
      const cur = best.get(e[3]); if (!cur || d < cur.d) best.set(e[3], { d, t: e[4] });
    }
  }
  const laneAgg = new Map(), back = [], remain = {}; let nLane = 0;   // lane voyages are pooled by (destination, match bits): the list per case would grow with the square of the history
  for (const [li, hit] of best) {
    const leg = legs[li];
    let bits = 0;
    if (q.fromOk && leg.fromOk && leg.from === q.from) bits |= B_ORIGIN;
    if (leg.cat === q.cat) bits |= B_CAT;
    if (leg.len && q.len && leg.len / q.len > 0.75 && leg.len / q.len < 1.33) bits |= B_LEN;
    if (leg.dr && q.dr && Math.abs(leg.dr - q.dr) <= 1.0) bits |= B_DR;
    if (q.group === 'military' && leg.group === 'military' && leg.flag === q.flag) bits |= B_FLAG;
    if (leg.mmsi === q.mmsi) bits |= B_OWN;
    if (leg.group === q.group) bits |= B_GROUP;
    if (leg.toOk) { const k = leg.to + '' + bits, a = laneAgg.get(k); if (a) a[2]++; else laneAgg.set(k, [leg.to, bits, 1]); nLane++; if (!q.strict) (remain[leg.to] = remain[leg.to] || []).push((leg.toT - hit.t) / 3600); }
    if (!q.strict && leg.fromOk && leg.group === q.group) back.push(leg.from);
  }
  const lane = [...laneAgg.values()];
  const route = {}, habit = {}; let nRoute = 0, nHabit = 0;
  for (const leg of ownLegs.get(q.mmsi) || []) {
    if (leg === q.leg || !leg.toOk) continue;
    if (q.strict && !(leg.toT < q.leg.fromT)) continue;
    habit[leg.to] = (habit[leg.to] || 0) + 1; nHabit++;
    if (q.fromOk && leg.fromOk && leg.from === q.from) { route[leg.to] = (route[leg.to] || 0) + 1; nRoute++; }
  }
  const decl = {}; let nDecl = 0;
  if (q.dkey && declared.has(q.dkey)) {
    const all = declared.get(q.dkey), own = q.strict ? (declaredOwn.get(q.dkey + '|' + q.mmsi) || {}) : {};
    for (const l in all) { const c = all[l] - (own[l] || 0); if (c > 0) { decl[l] = c; nDecl += c; } }
  }
  // Military only. company: the ship has been sailing alongside another for at least an hour, so that ship's
  // earlier destinations and the destination it broadcasts are evidence too. fleet: where other ships of
  // the same navy went from the same starting place. Only voyages that had already ended are used.
  const comp = {}, fleet = {}; let nComp = 0, nFleet = 0;
  if (q.group === 'military') {
    const cutoff = q.strict ? q.leg.fromT : q.t;
    for (const e of companyOf.get(q.mmsi) || []) {
      if (!(e.t0 + 3600 <= q.t && e.t1 >= q.t - 1800)) continue;
      for (const leg of ownLegs.get(e.other) || []) { if (!leg.toOk || !(leg.toT < cutoff)) continue; comp[leg.to] = (comp[leg.to] || 0) + 1; nComp++; }
      const dk = destKey(at(hist.get(e.other).dsts, q.t));
      if (dk && declared.has(dk)) {
        const all = declared.get(dk), o1 = q.strict ? (declaredOwn.get(dk + '|' + q.mmsi) || {}) : {}, o2 = q.strict ? (declaredOwn.get(dk + '|' + e.other) || {}) : {};
        const c = {}; let n = 0; for (const l in all) { const k = all[l] - (o1[l] || 0) - (o2[l] || 0); if (k > 0) { c[l] = k; n += k; } }
        if (n >= MIN_CASES) { for (const l in c) comp[l] = (comp[l] || 0) + 3 * c[l] / n; nComp += 3; }
      }
    }
    if (q.fromOk) for (const leg of milLegsByFlag.get(q.flag) || []) {
      if (leg.mmsi === q.mmsi || !leg.toOk || !leg.fromOk || leg.from !== q.from || !(leg.toT < cutoff)) continue;
      fleet[leg.to] = (fleet[leg.to] || 0) + 1; nFleet++;
    }
  }
  return { lane, nLane, back, remain, route, nRoute, habit, nHabit, decl, nDecl, comp, nComp, fleet, nFleet };
}

function laneWeights(P) {
  const w = new Float64Array(128);
  for (let b = 0; b < 128; b++) w[b] = (b & B_ORIGIN ? P.origin : 1) * (b & B_CAT ? P.cat : 1) * (b & B_LEN ? P.len : 1) * (b & B_DR ? P.dr : 1) * (b & B_FLAG ? P.flag : 1) * (b & B_OWN ? P.own : 1) * (b & B_GROUP ? P.group : 1);
  return w;
}
// Blend the evidence into one ranked distribution. `use` can switch a source off.
function blend(g, P, w, use) {
  const score = {}; let total = 0;
  const add = (counts, n, weight, k) => {
    if (!n || !weight) return;
    let sum = 0; for (const l in counts) sum += counts[l]; if (!sum) return;
    const lam = weight * n / (n + k); total += lam;
    for (const l in counts) score[l] = (score[l] || 0) + lam * counts[l] / sum;
  };
  if (!use || use.lane !== false) {
    // A few closely matched voyages must not drown out everything else: mix in the plain
    // (unweighted) picture with the strength of SMOOTH voyages at the top weight.
    const c = {}, plain = {}; let wmax = 0;
    for (const [l, bits, n] of g.lane) { c[l] = (c[l] || 0) + n * w[bits]; plain[l] = (plain[l] || 0) + n; if (w[bits] > wmax) wmax = w[bits]; }
    for (const l in plain) c[l] += SMOOTH * wmax * plain[l] / g.nLane;
    add(c, g.nLane, 1, K.lane);
  }
  if (!use || use.route !== false) add(g.route, g.nRoute, P.bRoute, K.route);
  if (!use || use.habit !== false) add(g.habit, g.nHabit, P.bHabit, K.habit);
  if (!use || use.declared !== false) add(g.decl, g.nDecl, P.bDeclared, K.declared);
  if (!use || use.company !== false) add(g.comp, g.nComp, P.bCompany, K.company);
  if (!use || use.fleet !== false) add(g.fleet, g.nFleet, P.bFleet, K.fleet);
  if (!total) return [];
  return Object.entries(score).map(([l, s]) => [l, s / total]).sort((a, b) => b[1] - a[1]);
}
const enough = (g) => g.nLane >= MIN_CASES || g.nRoute >= 2 || g.nHabit >= 3 || g.nDecl >= MIN_CASES;
function topRows(ranked) {
  const top = ranked.slice(0, 3), rest = ranked.slice(3).reduce((a, r) => a + r[1], 0);
  if (rest > 0.0005) top.push(['Elsewhere', rest]);
  return top.map(([k, p]) => [k, +p.toFixed(3)]);
}
function countRows(list) { const c = {}; for (const l of list) c[l] = (c[l] || 0) + 1; return Object.entries(c).map(([l, n]) => [l, n / list.length]).sort((a, b) => b[1] - a[1]); }
const median = (a) => { const s = a.slice().sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };

// ---------- Backtest ----------
// Each completed leg is hidden in turn and its ending predicted from a point part-way along it.
function legQuery(leg, frac) {
  const k = Math.min(leg.pts.length - 2, Math.floor(leg.pts.length * frac)), p = leg.pts[k], q = leg.pts[k + 1];
  if (nm(p[0], p[1], q[0], q[1]) < 0.3) return null;
  const h = hist.get(leg.mmsi);
  return { lon: p[0], lat: p[1], course: bearing(p[0], p[1], q[0], q[1]), mmsi: leg.mmsi, group: leg.group, cat: leg.cat, len: leg.len, flag: leg.flag,
    dr: at(h.drs, p[2]), dkey: destKey(at(h.dsts, p[2])), from: leg.from, fromOk: leg.fromOk, t: p[2], leg, strict: true };
}
const baseCounts = {};
for (const leg of legs) if (leg.toOk) { const b = baseCounts[leg.group] = baseCounts[leg.group] || {}; b[leg.to] = (b[leg.to] || 0) + 1; }
const baseTop = {}; for (const g in baseCounts) baseTop[g] = Object.entries(baseCounts[g]).sort((a, b) => b[1] - a[1])[0][0];

const half = (leg) => (parseInt(leg.mmsi.slice(-2), 10) % 2 === 0 ? 'tune' : 'test');
function cases(frac) {
  const out = [];
  for (const leg of legs) {
    if (!leg.toOk || leg.pts.length < 8) continue;
    const q = legQuery(leg, frac); if (!q) continue;
    out.push({ leg, g: gather(q), half: half(leg) });
  }
  return out;
}
function evaluate(list, P, use) {
  const w = laneWeights(P), r = { tested: 0, answered: 0, top1: 0, top3: 0, baseTop1: 0 };
  for (const c of list) {
    r.tested++; if (baseTop[c.leg.group] === c.leg.to) r.baseTop1++;
    if (!enough(c.g)) continue;
    const ranked = blend(c.g, P, w, use); if (!ranked.length) continue;
    r.answered++;
    if (ranked[0][0] === c.leg.to) r.top1++;
    if (ranked.slice(0, 3).some((x) => x[0] === c.leg.to)) r.top3++;
  }
  return r;
}

const at30 = cases(0.3);
const tune = at30.filter((c) => c.half === 'tune'), test = at30.filter((c) => c.half === 'test');
const OLD = { origin: 1, cat: 1, len: 1, dr: 1, flag: 1, own: 0, group: 1e6, bRoute: 0, bHabit: 0, bDeclared: 0 };   // the previous method, for comparison
let P = { origin: 4, cat: 1.5, len: 1.5, dr: 1.5, flag: 3, own: 5, group: 5, bRoute: 2, bHabit: 0.5, bDeclared: 2, bCompany: 0, bFleet: 0 };
const GRID = { origin: [1, 2, 4, 8, 16], cat: [1, 1.5, 3], len: [1, 1.5, 3], dr: [1, 1.5, 3], flag: [1, 3, 10], own: [1, 5, 20], group: [1, 3, 10, 30], bRoute: [0, 1, 2, 4, 8], bHabit: [0, 0.25, 0.5, 1, 2], bDeclared: [0, 1, 2, 4, 8],
  // Company and fleet evidence were tried on the 31-day set (grids [0,1,2,4,8] and [0,0.5,1,2,4]) and are switched off:
  // no held-out military voyage had a companion at the test point, and fleet evidence moved the result by one voyage
  // in each direction (first choice 41.0% -> 42.3%, top three 52.6% -> 51.3%, 78 voyages).
  // Retried on 121 days (531 held-out military voyages, 32 with a companion, 471 with fleet evidence): tuning chose
  // bFleet 0.5, bCompany 0, and held-out results fell (first choice 48.0% -> 45.8%, top three 70.6% -> 70.2%). Still off.
  // Set TRY_COMPANY=1 to repeat the test.
  bCompany: process.env.TRY_COMPANY ? [0, 1, 2, 4, 8] : [0], bFleet: process.env.TRY_COMPANY ? [0, 0.5, 1, 2, 4] : [0] };
for (let pass = 0; pass < 2; pass++) for (const key of Object.keys(GRID)) {
  let bestV = P[key], bestS = -1;
  for (const v of GRID[key]) { const s = evaluate(tune, Object.assign({}, P, { [key]: v })).top1; if (s > bestS) { bestS = s; bestV = v; } }
  P[key] = bestV;
}
const W = laneWeights(P);
const pct = (a, b) => b ? (100 * a / b).toFixed(1) + '%' : 'n/a';
const line = (name, r) => console.log(name.padEnd(34), 'tested', String(r.tested).padStart(6), '| answered', pct(r.answered, r.tested).padStart(6), '| first choice right (of all tested)', pct(r.top1, r.tested).padStart(6), '| top three', pct(r.top3, r.tested).padStart(6), '| commonest-guess', pct(r.baseTop1, r.tested).padStart(6));

console.log('Days of history:', files.length, '| vessels with history:', hist.size, '| legs:', legs.length);
console.log('Tuned weights:', JSON.stringify(P));
const bt = evaluate(test, P), btOld = evaluate(test, OLD);
line('Held-out half, previous method', btOld);
line('Held-out half, new method', bt);
line('  without declared destination', evaluate(test, P, { declared: false }));
line('  without own history', evaluate(test, Object.assign({}, P, { own: 1 }), { route: false, habit: false }));
const byGroup = {};
for (const g of ['merchant', 'passenger', 'military']) {
  const sub = test.filter((c) => c.leg.group === g), all = at30.filter((c) => c.leg.group === g);
  byGroup[g] = { heldOut: evaluate(sub, P), old: evaluate(sub, OLD), all: evaluate(all, P) };
  line('  ' + g + ' (held-out)', byGroup[g].heldOut); line('  ' + g + ' (previous method)', byGroup[g].old);
}
// Military legs are few and behave differently, so try weights tuned on military legs alone.
const tuneMil = tune.filter((c) => c.leg.group === 'military'), testMil = test.filter((c) => c.leg.group === 'military');
let PM = Object.assign({}, P);
for (let pass = 0; pass < 2; pass++) for (const key of Object.keys(GRID)) {
  let bestV = PM[key], bestS = -1;
  for (const v of GRID[key]) { const r = evaluate(tuneMil, Object.assign({}, PM, { [key]: v })), sc = r.top1 + r.top3 / 1000; if (sc > bestS) { bestS = sc; bestV = v; } }
  PM[key] = bestV;
}
console.log('Military-only weights:', JSON.stringify(PM));
const WM = laneWeights(PM); byGroup.military.heldOut = evaluate(testMil, PM);
line('  military, own weights (held-out)', byGroup.military.heldOut);
const milNoNew = evaluate(testMil, PM, { company: false, fleet: false });
line('    without company and fleet', milNoNew);
line('    without company only', evaluate(testMil, PM, { company: false }));
console.log('    military held-out voyages with company evidence:', testMil.filter((c) => c.g.nComp > 0).length, '| with fleet evidence:', testMil.filter((c) => c.g.nFleet > 0).length, '| tune side:', tuneMil.filter((c) => c.g.nComp > 0).length, tuneMil.filter((c) => c.g.nFleet > 0).length);
const progress = {};
for (const f of [0.5, 0.7]) { const r = evaluate(cases(f).filter((c) => c.half === 'test'), P); progress[f] = r; line('Held-out, ' + f * 100 + '% through voyage', r); }
progress[0.3] = bt;

// Probability calibration. The blended shares are too cautious (a stated 50% came true about 64% of the time),
// so raise each share to a power gamma and renormalise. Gamma is fitted on the tuning half by minimising
// log loss, then judged on the held-out half with log loss and Brier score.
function sharpen(ranked, gamma) { if (gamma === 1 || !ranked.length) return ranked; let t = 0; const out = ranked.map(([l, p]) => { const q = Math.pow(p, gamma); t += q; return [l, q]; }); return out.map(([l, q]) => [l, q / t]); }
// Second step: the sharpened shares give no chance at all to a port the comparable voyages never reached, and they
// are over-confident when the evidence is thin. So mix in the plain share of each port for that kind of ship, with
// weight a / (a + n), n being the number of comparable voyages and records behind the estimate. a is fitted with
// gamma on the tuning half (a = 0 switches the step off, so it is only kept if it helps there).
const baseDist = {}; for (const g in baseCounts) { let t = 0; for (const l in baseCounts[g]) t += baseCounts[g][l]; baseDist[g] = {}; for (const l in baseCounts[g]) baseDist[g][l] = baseCounts[g][l] / t; }
const evidence = (g) => g.nLane + g.nRoute + g.nHabit + g.nDecl;
// One power for every estimate leaves the unsure ones over-confident (a stated 34% came true 26% of the time on
// 121 days). So the power may differ by how sure the blended estimate was to begin with: four bands of the
// leading share, each fitted on the tuning half by log loss. Base-rate mixing (below) was tested on 121 days
// and the fit chose a = 0, i.e. no gain; the code stays so the test repeats on every build.
const BAND_EDGES = [0.35, 0.5, 0.7];
const bandOf = (r) => { const p = r[0][1]; let b = 0; while (b < BAND_EDGES.length && p >= BAND_EDGES[b]) b++; return b; };
function fitBands(list, Pq, Wq, g0) {
  const grid = []; for (let g = 0.4; g <= 4.001; g += 0.1) grid.push(+g.toFixed(1));
  const ll = BAND_EDGES.concat([1]).map(() => new Float64Array(grid.length)), n = BAND_EDGES.concat([1]).map(() => 0);
  for (const c of list) { if (!enough(c.g)) continue; const raw = blend(c.g, Pq, Wq); if (!raw.length) continue; const b = bandOf(raw); n[b]++;
    grid.forEach((g, i) => { const r = sharpen(raw, g); ll[b][i] -= Math.log(Math.max((r.find((x) => x[0] === c.leg.to) || [0, 0])[1], 0.005)); }); }
  return ll.map((a, b) => { if (n[b] < 100) return g0; let bi = 0; for (let i = 1; i < a.length; i++) if (a[i] < a[bi]) bi = i; return grid[bi]; });
}
function calibrate(ranked, gamma, a, g, group) {
  if (Array.isArray(gamma)) gamma = ranked.length ? gamma[bandOf(ranked)] : 1;
  const r = sharpen(ranked, gamma); if (!a || !r.length) return r;
  const eps = a / (a + evidence(g)), base = baseDist[group] || {}, out = {};
  for (const [l, p] of r) out[l] = (1 - eps) * p;
  for (const l in base) out[l] = (out[l] || 0) + eps * base[l];
  return Object.entries(out).sort((x, y) => y[1] - x[1]);
}
function properScores(list, Pq, Wq, gamma, a) {
  let ll = 0, brier = 0, n = 0;
  for (const c of list) { if (!enough(c.g)) continue; const r = calibrate(blend(c.g, Pq, Wq), gamma, a, c.g, c.leg.group); if (!r.length) continue; n++;
    const pt = (r.find((x) => x[0] === c.leg.to) || [0, 0])[1]; ll -= Math.log(Math.max(pt, 0.005));
    let b = (1 - pt) * (1 - pt); for (const x of r) if (x[0] !== c.leg.to) b += x[1] * x[1]; brier += b; }
  return { logLoss: n ? ll / n : null, brier: n ? brier / n : null, n };
}
function fitGamma(list, Pq, Wq) { let best = 1, bestL = Infinity; for (let g = 0.6; g <= 4.001; g += 0.1) { const l = properScores(list, Pq, Wq, g).logLoss; if (l != null && l < bestL) { bestL = l; best = +g.toFixed(1); } } return best; }
function fitMix(list, Pq, Wq, gamma) { let best = [gamma, 0], bestL = properScores(list, Pq, Wq, gamma, 0).logLoss;
  for (const a of [0.25, 0.5, 1, 2, 4, 8, 16]) for (let g = Math.max(0.6, gamma - 0.3); g <= gamma + 1.001; g += 0.1) { const l = properScores(list, Pq, Wq, g, a).logLoss; if (l != null && l < bestL) { bestL = l; best = [+g.toFixed(1), a]; } }
  return best; }
const GAMMA0 = fitGamma(tune, P, W), GAMMA0_M = tuneMil.length >= 20 ? fitGamma(tuneMil, PM, WM) : GAMMA0;
const [GAMMA1, MIX] = fitMix(tune, P, W, GAMMA0), GAMMA = process.env.NO_BANDS ? GAMMA1 : fitBands(tune, P, W, GAMMA1), [GAMMA_M, MIX_M] = tuneMil.length >= 20 ? fitMix(tuneMil, PM, WM, GAMMA0_M) : [GAMMA1, MIX];
{ const o = properScores(test, P, W, GAMMA0, 0), n = properScores(test, P, W, GAMMA1, MIX), om = properScores(testMil, PM, WM, GAMMA0_M, 0), nm2 = properScores(testMil, PM, WM, GAMMA_M, MIX_M);
  console.log('Base-rate mixing: gamma', GAMMA0, '->', GAMMA1, 'a', MIX, '| held-out log loss', o.logLoss.toFixed(3), '->', n.logLoss.toFixed(3), '| Brier', o.brier.toFixed(3), '->', n.brier.toFixed(3),
    '| military gamma', GAMMA0_M, '->', GAMMA_M, 'a', MIX_M, 'log loss', om.logLoss.toFixed(3), '->', nm2.logLoss.toFixed(3), 'Brier', om.brier.toFixed(3), '->', nm2.brier.toFixed(3)); }
{ const o = properScores(test, P, W, GAMMA1, MIX), n = properScores(test, P, W, GAMMA, MIX); console.log('Banded powers:', JSON.stringify(GAMMA), '| held-out log loss', o.logLoss.toFixed(3), '->', n.logLoss.toFixed(3), '| Brier', o.brier.toFixed(3), '->', n.brier.toFixed(3)); }
const psRaw = properScores(test, P, W, 1), psCal = properScores(test, P, W, GAMMA, MIX);
console.log('Probability calibration: gamma', JSON.stringify(GAMMA), 'mix', MIX, '(military', GAMMA_M, MIX_M + ') | held-out log loss', psRaw.logLoss.toFixed(3), '->', psCal.logLoss.toFixed(3), '| Brier', psRaw.brier.toFixed(3), '->', psCal.brier.toFixed(3));
// 95% Wilson interval for a proportion: how far the true accuracy could plausibly be from the measured one
function wilson(k, n) { if (!n) return null; const z = 1.96, p = k / n, d = 1 + z * z / n, c = p + z * z / (2 * n), h = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)); return [+((c - h) / d).toFixed(3), +((c + h) / d).toFixed(3)]; }

// Calibration: when the model says X%, how often is it right?
const calib = [[0, 0.4], [0.4, 0.6], [0.6, 0.8], [0.8, 1.001]].map(([lo, hi]) => ({ lo, hi, n: 0, right: 0, said: 0 }));
for (const c of test) { if (!enough(c.g)) continue; const r = calibrate(blend(c.g, P, W), GAMMA, MIX, c.g, c.leg.group); if (!r.length) continue; const b = calib.find((x) => r[0][1] >= x.lo && r[0][1] < x.hi); b.n++; b.said += r[0][1]; if (r[0][0] === c.leg.to) b.right++; }
console.log('Calibration (stated confidence -> how often right):', calib.map((b) => Math.round(100 * b.said / (b.n || 1)) + '% -> ' + pct(b.right, b.n) + ' (n=' + b.n + ')').join(' | '));

if (DIAG) {
  for (const g of Object.keys(baseCounts)) console.log('Endings,', g + ':', Object.entries(baseCounts[g]).sort((a, b) => b[1] - a[1]).slice(0, 14).map((e) => e[0] + ' ' + e[1]).join(' | '));
  const miss = {}; const w = W;
  for (const c of test) { if (!enough(c.g)) continue; const r = blend(c.g, P, w); if (r.length && r[0][0] !== c.leg.to) { const k = c.leg.to; miss[k] = (miss[k] || 0) + 1; } }
  console.log('Most-missed true endings:', Object.entries(miss).sort((a, b) => b[1] - a[1]).slice(0, 12).map((e) => e[0] + ' ' + e[1]).join(' | '));
  console.log('Unnamed stop locations (count, lon, lat, examples):');
  for (const [, c] of [...offshoreCells].sort((a, b) => b[1].n - a[1].n).slice(0, 45)) console.log('  ', String(c.n).padStart(4), (c.lon / c.n).toFixed(2), (c.lat / c.n).toFixed(2), [...c.names].join('; '));
  const lostCells = new Map();
  for (const l of legs) if (l.to === LOST && l.toOk) { const b = l.pts[l.pts.length - 1], key = b[0].toFixed(1) + ',' + b[1].toFixed(1); const c = lostCells.get(key) || { n: 0, mil: 0 }; c.n++; if (l.group === 'military') c.mil++; lostCells.set(key, c); }
  console.log('Signal-lost endings by location (lon,lat count/military):', [...lostCells].sort((a, b) => b[1].n - a[1].n).slice(0, 40).map((e) => e[0] + ' ' + e[1].n + '/' + e[1].mil).join(' | '));
  let mil = 0, milOk = 0; for (const l of legs) if (l.group === 'military') { mil++; if (l.toOk) milOk++; }
  console.log('Military legs:', mil, '| with a known ending:', milOk, '| military vessels:', [...hist.values()].filter((h) => h.group === 'military').length);
}

// ---------- Sanctions-resemblance model ----------
// A regularised logistic regression that learns, from the tankers seen here, what separates those on the
// US sanctions list from the rest. Its output is the probability that a tanker with these observable
// traits is on the list. Tested by repeated 5-fold cross-validation: every probability shown for a ship
// comes from models that never saw that ship.
const FAR_DEST = /SUEZ|PORT ?SA[IE]+D|\bEG ?(PSD|SUZ|SCN)\b|SINGAPORE|\bSG ?SIN\b|INDIA|SIKKA|VADINAR|PARADIP|MUNDRA|CHINA|\bCN ?[A-Z]{3}\b|\bIN ?(SIK|VAD|MUN|PRT|JGA|IXY|BOM|MAA|COK)\b/;
const riskRows = [];
for (const [mmsi, h] of hist) {
  const r = riskOf(mmsi); if (!r) continue;
  const hit = (k) => (r.items.find((i) => i.key === k).hit ? 1 : 0);
  const texts = [...new Set(h.dsts.map((d) => String(d[1]).toUpperCase().trim()))];
  const own = ownLegs.get(mmsi) || [], sh = stopHours.get(mmsi) || {};
  const portHours = Object.entries(sh).filter((e) => e[0] !== OFFSHORE).reduce((a, e) => a + e[1], 0);
  riskRows.push({ mmsi, r, y: sanctionOf(mmsi) ? 1 : 0, mid: mmsi.slice(0, 3), x: {
    length: Math.log(h.len / 100), russia: hit('russia'), vague: hit('vague'), far: texts.some((t) => FAR_DEST.test(t)) ? 1 : 0,
    watch: hit('flag'), dark: hit('dark'), identity: hit('identity'), loiter: hit('loiter'), navy: hit('navy'),
    east: own.some((l) => /east of Bornholm/.test(l.from) || /east of Bornholm/.test(l.to)) ? 1 : 0, noPort: portHours < 1 ? 1 : 0, flag: 0 } });
}
const RISK_LABEL = { length: 'Size', russia: 'Russian oil-port destination broadcast', vague: 'Destination withheld or vague', far: 'Bound for Suez, India, China or Singapore',
  watch: 'Flag on the watch list', dark: 'Silences inside shore coverage', identity: 'Identity inconsistencies', loiter: 'Long stationary spells offshore', navy: 'Military vessel came alongside',
  east: 'Uses the eastern Baltic route', noPort: 'No port call in these waters', flag: 'Share of sanctioned ships under this flag' };
const FEATS = Object.keys(RISK_LABEL);
let RISK_META = null; const riskModel = new Map();
{
  const N = riskRows.length, POS = riskRows.filter((d) => d.y).length, base = POS / (N || 1);
  // Flag effect: smoothed log-odds of being listed among training ships under the same flag (empirical Bayes, strength 20)
  const flagEnc = (train) => { const c = {}; for (const d of train) { const e = c[d.mid] || (c[d.mid] = [0, 0]); e[0] += d.y; e[1]++; } const p0 = train.filter((d) => d.y).length / train.length;
    return (mid) => { const e = c[mid] || [0, 0], p = (e[0] + 20 * p0) / (e[1] + 20); return Math.log(p / (1 - p)) - Math.log(p0 / (1 - p0)); }; };
  const fit = (train, lambda) => {
    const enc = flagEnc(train), X = train.map((d) => FEATS.map((k) => k === 'flag' ? enc(d.mid) : d.x[k]));
    const mu = FEATS.map((_, j) => X.reduce((a, r) => a + r[j], 0) / X.length), sd = FEATS.map((_, j) => Math.sqrt(X.reduce((a, r) => a + (r[j] - mu[j]) ** 2, 0) / X.length) || 1);
    const Z = X.map((r) => r.map((v, j) => (v - mu[j]) / sd[j])), w = FEATS.map(() => 0); let b = Math.log(base / (1 - base));
    for (let it = 0; it < 600; it++) { const g = FEATS.map(() => 0); let gb = 0;
      for (let i = 0; i < Z.length; i++) { let z = b; for (let j = 0; j < w.length; j++) z += w[j] * Z[i][j]; const e = 1 / (1 + Math.exp(-z)) - train[i].y; gb += e; for (let j = 0; j < w.length; j++) g[j] += e * Z[i][j]; }
      for (let j = 0; j < w.length; j++) w[j] -= 0.5 * (g[j] / Z.length + lambda * w[j]); b -= 0.5 * gb / Z.length; }
    const parts = (d) => FEATS.map((k, j) => w[j] * (((k === 'flag' ? enc(d.mid) : d.x[k]) - mu[j]) / sd[j]));
    return { w, b, parts, prob: (d) => 1 / (1 + Math.exp(-(b + parts(d).reduce((a, v) => a + v, 0)))) };
  };
  const auc = (rows, p) => { let wins = 0, n = 0; for (let i = 0; i < rows.length; i++) if (rows[i].y) for (let j = 0; j < rows.length; j++) if (!rows[j].y) { n++; wins += p[i] > p[j] ? 1 : p[i] === p[j] ? 0.5 : 0; } return n ? wins / n : null; };
  if (POS >= 10) {
    let seed = 12345; const rnd = () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
    const REPEATS = 5, FOLDS = 5, LAMBDAS = [0.003, 0.01, 0.03, 0.1], folds = [];
    for (let rp = 0; rp < REPEATS; rp++) { const fold = new Array(N); for (const cls of [1, 0]) { const idx = riskRows.map((d, i) => i).filter((i) => riskRows[i].y === cls); for (let i = idx.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [idx[i], idx[j]] = [idx[j], idx[i]]; } idx.forEach((i, k) => { fold[i] = k % FOLDS; }); } folds.push(fold); }
    const cv = (lambda) => { const sum = new Array(N).fill(0), aucs = [];
      for (const fold of folds) { const p = new Array(N); for (let k = 0; k < FOLDS; k++) { const m = fit(riskRows.filter((_, i) => fold[i] !== k), lambda); riskRows.forEach((d, i) => { if (fold[i] === k) p[i] = m.prob(d); }); } aucs.push(auc(riskRows, p)); p.forEach((v, i) => { sum[i] += v / REPEATS; }); }
      return { p: sum, auc: aucs.reduce((a, v) => a + v, 0) / aucs.length, aucs }; };
    let best = null; for (const l of LAMBDAS) { const r = cv(l); r.lambda = l; if (!best || r.auc > best.auc) best = r; }
    const final = fit(riskRows, best.lambda), order = riskRows.map((d, i) => i).sort((a, b) => best.p[b] - best.p[a]);
    const topk = (k) => order.slice(0, k).filter((i) => riskRows[i].y).length;
    let ap = 0, seen = 0; order.forEach((i, rank) => { if (riskRows[i].y) { seen++; ap += seen / (rank + 1); } }); ap /= POS;
    const ll = riskRows.reduce((a, d, i) => a - Math.log(Math.max(1e-6, d.y ? best.p[i] : 1 - best.p[i])), 0) / N, ll0 = -(base * Math.log(base) + (1 - base) * Math.log(1 - base));
    const coef = FEATS.map((k, j) => [k, +final.w[j].toFixed(2)]).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]));
    RISK_META = { tankers: N, listed: POS, base: +base.toFixed(4), auc: +best.auc.toFixed(3), aucRange: [+Math.min(...best.aucs).toFixed(3), +Math.max(...best.aucs).toFixed(3)], avgPrecision: +ap.toFixed(3),
      top10: topk(10), top25: topk(25), top50: topk(50), logLoss: [+ll0.toFixed(4), +ll.toFixed(4)], lambda: best.lambda, coef, list: SANCTIONS.source, fetched: SANCTIONS.fetched };
    console.log('Sanctions-resemblance model:', N, 'tankers,', POS, 'listed | cross-validated AUC', RISK_META.auc, 'range', RISK_META.aucRange.join('-'), '| average precision', RISK_META.avgPrecision, '(chance ' + base.toFixed(3) + ')',
      '| listed among top 10/25/50:', topk(10), topk(25), topk(50), '| log loss', ll0.toFixed(4), '->', ll.toFixed(4), '| lambda', best.lambda);
    console.log('  standardised coefficients:', coef.map((c) => c[0] + ' ' + c[1]).join(', '));
    riskRows.forEach((d, i) => {
      const parts = final.parts(d), drivers = FEATS.map((k, j) => ({ key: k, label: RISK_LABEL[k], effect: +parts[j].toFixed(2) })).filter((x) => Math.abs(x.effect) >= 0.15).sort((a, b) => Math.abs(b.effect) - Math.abs(a.effect)).slice(0, 5);
      const p = best.p[i], rank = order.indexOf(i) + 1;
      riskModel.set(d.mmsi, { p: +p.toFixed(3), base: +base.toFixed(3), rank, of: N, level: p >= 10 * base ? 'Strong resemblance' : p >= 3 * base ? 'Some resemblance' : 'Little resemblance', drivers, items: d.r.items });
    });
    if (DIAG) { console.log('  Highest-ranked tankers NOT on the list:'); order.filter((i) => !riskRows[i].y).slice(0, 20).forEach((i) => { const d = riskRows[i], h = hist.get(d.mmsi); console.log('   ', (best.p[i] * 100).toFixed(0) + '%', h.name, d.mmsi, h.len + 'm', '|', [...new Set(h.dsts.map((x) => x[1]))].slice(0, 3).join(' ; ')); });
      console.log('  Listed tankers, lowest-ranked:'); order.filter((i) => riskRows[i].y).slice(-6).forEach((i) => console.log('   ', (best.p[i] * 100).toFixed(0) + '%', 'rank', order.indexOf(i) + 1, hist.get(riskRows[i].mmsi).name)); }
  } else console.log('Sanctions-resemblance model: too few listed tankers to fit (' + POS + ')');
}

// ---------- Cargo on board ----------
// How deep a ship sits says how much it carries. Each ship's broadcast draught is placed between its own
// lightest and deepest draught seen in the history; where a ship has shown only one state, the two ends come
// from straight-line fits of ballast and laden draught against length over the ships that showed both.
// Tonnes (tankers only) = load fraction x deadweight, with deadweight from hull volume:
// length x beam x laden draught x block coefficient x sea-water density, less the ship's own weight.
// The coefficient ranges are standard naval-architecture values, not fitted, and not checked against cargo records.
const drRange = (h) => { const d = h.drs.map((x) => x[1]).filter((x) => x > 2 && x < 25); return d.length ? [Math.min(...d), Math.max(...d)] : null; };
const cargoFit = {};
for (const cat of ['tanker', 'cargo']) {
  const pts = []; for (const h of hist.values()) { if (h.cat !== cat || !(h.len >= 90)) continue; const r = drRange(h); if (r && r[1] - r[0] >= 2) pts.push([h.len, r[0], r[1]]); }
  const ls = (k) => { const n = pts.length; let sx = 0, sy = 0, sxx = 0, sxy = 0, syy = 0; for (const p of pts) { sx += p[0]; sy += p[k]; sxx += p[0] * p[0]; sxy += p[0] * p[k]; syy += p[k] * p[k]; }
    const b = (n * sxy - sx * sy) / (n * sxx - sx * sx), a = (sy - b * sx) / n; let res = 0; for (const p of pts) res += (p[k] - a - b * p[0]) ** 2; return { a: +a.toFixed(3), b: +b.toFixed(5), r2: +(1 - res / (syy - sy * sy / n)).toFixed(3), sd: +Math.sqrt(res / Math.max(1, n - 2)).toFixed(2) }; };
  cargoFit[cat] = pts.length >= 20 ? { n: pts.length, ballast: ls(1), laden: ls(2) } : { n: pts.length };
  console.log('Draught fit,', cat + ':', JSON.stringify(cargoFit[cat]));
}
function cargoOf(h, draught) {
  if (!(h.cat === 'tanker' || h.cat === 'cargo') || !(h.len >= 90) || !(draught > 2 && draught < 25)) return null;
  const f = cargoFit[h.cat]; if (!f.laden) return null;
  const r = drRange(h), own = !!r && r[1] - r[0] >= 2;
  const Tb = own ? r[0] : f.ballast.a + f.ballast.b * h.len, Tl = own ? r[1] : Math.max(f.laden.a + f.laden.b * h.len, draught);
  if (!(Tl - Tb >= 1)) return null;
  const frac = Math.max(0, Math.min(1, (draught - Tb) / (Tl - Tb)));
  const out = { draught, ballast: +Tb.toFixed(1), laden: +Tl.toFixed(1), frac: +frac.toFixed(2), basis: own ? 'own' : 'fleet', state: frac >= 0.75 ? 'Laden' : frac <= 0.25 ? 'In ballast' : 'Part laden' };
  if (h.cat === 'tanker' && h.wid) { const vol = 0.97 * h.len * h.wid * Tl * 1.025, t = (cb, k) => frac * 0.95 * (1 - k) * cb * vol; out.tonnes = [Math.round(t(0.80, 0.18) / 100) * 100, Math.round(t(0.85, 0.13) / 100) * 100]; }
  return out;
}
// Oil leaving the Baltic: tankers crossing westward out of the Skagerrak (10 E, north of Jutland) that were seen
// in the southern Baltic approaches in the five days before. Tonnes from the cargo estimate at the crossing.
const outflowDays = {};
for (const [mmsi, h] of hist) {
  if (h.cat !== 'tanker' || !(h.len >= 90)) continue;
  let lastX = 0, lastEast = 0;
  for (let i = 1; i < h.pts.length; i++) {
    const p = h.pts[i - 1], q = h.pts[i];
    if (q[0] >= 12.5 && q[1] <= 55.4) lastEast = q[2];
    if (!(p[0] > 10.0 && q[0] <= 10.0 && q[1] >= 57.6 && q[1] <= 58.7 && q[2] - p[2] <= 3600 && q[2] - lastX > 86400)) continue;
    lastX = q[2]; if (q[2] - lastEast > 5 * 86400) continue;
    const day = new Date(q[2] * 1000).toISOString().slice(0, 10), d = outflowDays[day] || (outflowDays[day] = { n: 0, laden: 0, noEst: 0, lo: 0, hi: 0, listed: 0, alike: 0 });
    const c = cargoOf(h, at(h.drs, q[2])); d.n++;
    if (!c || !c.tonnes) { d.noEst++; continue; }
    if (c.frac >= 0.5) d.laden++; d.lo += c.tonnes[0]; d.hi += c.tonnes[1];
    const mid = (c.tonnes[0] + c.tonnes[1]) / 2; if (sanctionOf(mmsi)) d.listed += mid; else if ((riskModel.get(mmsi) || {}).p >= 0.25) d.alike += mid;
  }
}
const OUTFLOW = { perDay: Object.keys(outflowDays).sort().map((k) => { const d = outflowDays[k]; return [k, d.n, d.laden, Math.round(d.lo), Math.round(d.hi), Math.round(d.listed), Math.round(d.alike), d.noEst]; }) };
{ const T = OUTFLOW.perDay.reduce((a, r) => { a.n += r[1]; a.laden += r[2]; a.lo += r[3]; a.hi += r[4]; a.listed += r[5]; a.alike += r[6]; a.noEst += r[7]; return a; }, { n: 0, laden: 0, lo: 0, hi: 0, listed: 0, alike: 0, noEst: 0 });
  T.days = files.length; OUTFLOW.total = T; console.log('Baltic tanker exits:', JSON.stringify(T)); }

// ---------- Estimates for the latest day ----------
function usual(mmsi) {                      // where this vessel spends its stopped time
  const sh = stopHours.get(mmsi); if (!sh) return null;
  const total = Object.values(sh).reduce((a, b) => a + b, 0); if (total < 100) return null;
  const rows = Object.entries(sh).filter((e) => e[0] !== OFFSHORE).sort((a, b) => b[1] - a[1]);
  return rows.length ? { label: rows[0][0], share: +(rows[0][1] / total).toFixed(2), hours: Math.round(total) } : null;
}
function departures(mmsi, label, cat) {     // where legs leaving a place went: this vessel's own, else its type's
  const own = (ownLegs.get(mmsi) || []).filter((l) => l.fromOk && l.toOk && l.from === label).map((l) => l.to);
  if (own.length >= 2) return { rows: topRows(countRows(own)), n: own.length, basis: 'own' };
  const others = legs.filter((l) => l.cat === cat && l.fromOk && l.toOk && l.from === label).map((l) => l.to);
  return others.length >= MIN_CASES ? { rows: topRows(countRows(others)), n: others.length, basis: 'type' } : null;
}

let withEst = 0, withTo = 0;
for (const v of latest.day.vessels) {
  const group = GROUP[v.cat]; if (!group) continue;
  const est = {}, l = v.last, stop = stopsNow.get(v.mmsi), leg = legOfLast.get(v.mmsi), h = hist.get(v.mmsi);
  const moving = l.sog != null && l.sog >= STOP_KN;
  const home = usual(v.mmsi); if (home) est.usual = home;
  if (h) est.voyages = (ownLegs.get(v.mmsi) || []).length;
  if (!moving && stop) {
    const p = nearestPlace(stop.lon, stop.lat), hours = (l.t - stop.since) / 3600;
    est.activity = (p.d <= 3 ? 'In port or at berth, ' + p.name : p.d <= 8 ? 'At anchor or waiting near ' + p.name : 'Stationary offshore') + ', for at least ' + hours.toFixed(0) + ' h';
    if (stop.label !== OFFSHORE) { const next = departures(v.mmsi, stop.label, v.cat); if (next) est.next = next; }
  } else if (moving && leg && leg.pts.length >= 2) {
    const a = leg.pts[leg.pts.length - 2], b = leg.pts[leg.pts.length - 1];
    const course = nm(a[0], a[1], b[0], b[1]) >= 0.3 ? bearing(a[0], a[1], b[0], b[1]) : l.cog;
    if (leg.fromOk) est.fromSeen = { label: leg.from, hoursAgo: +((l.t - leg.fromT) / 3600).toFixed(1) };
    if (course != null) {
      const q = { lon: l.lon, lat: l.lat, course, mmsi: v.mmsi, group, cat: v.cat, len: v.length || null, flag: v.mmsi.slice(0, 3), dr: v.draught || null,
        dkey: destKey(v.dest), from: leg.from, fromOk: leg.fromOk, t: l.t, leg, strict: false };
      const g = gather(q);
      { const Wb = group === 'military' ? WM : W; let wmax = 0; for (const h of g.lane) if (Wb[h[1]] > wmax) wmax = Wb[h[1]];
        est.basis = { lane: g.nLane, close: g.lane.reduce((a, h) => a + (Wb[h[1]] >= wmax / 2 ? h[2] : 0), 0), route: g.nRoute, habit: g.nHabit, declared: g.nDecl, company: Math.round(g.nComp), fleet: g.nFleet }; }
      if (enough(g)) {
        const Pg = group === "military" ? PM : P, Wg = group === "military" ? WM : W;
        const ranked = calibrate(blend(g, Pg, Wg), group === 'military' ? GAMMA_M : GAMMA, group === 'military' ? MIX_M : MIX, g, group);
        est.to = topRows(ranked); withTo++;
        const top = ranked[0][0]; if (g.remain[top]) est.etaH = +median(g.remain[top]).toFixed(1);
        // Does the destination the ship broadcasts fit what its behaviour suggests?
        if (g.nDecl >= MIN_CASES) {
          const said = Object.entries(g.decl).sort((x, y) => y[1] - x[1])[0];
          const behaviour = blend(g, Pg, Wg, { declared: false });
          if (said[1] / g.nDecl >= 0.6 && behaviour.length && g.nLane >= MIN_CASES) {
            const p = (behaviour.find((r) => r[0] === said[0]) || [0, 0])[1];
            est.declared = { text: v.dest, means: said[0], fits: p >= 0.1, p: +p.toFixed(2) };
          }
        }
      }
      if (!est.fromSeen && g.back.length >= MIN_CASES) { est.from = topRows(countRows(g.back)); est.nFrom = g.back.length; }
    }
    est.activity = 'Under way';
  }
  const eps = companyOf.get(v.mmsi);
  if (eps) {
    const by = new Map();
    for (const e of eps) { const o = hist.get(e.other); let r = by.get(e.other); if (!r) { r = { mmsi: e.other, name: o.name || null, cat: o.cat, times: 0, hours: 0, last: 0, now: false, dist: e.dist }; by.set(e.other, r); }
      r.times++; r.hours = +(r.hours + e.hours).toFixed(1); if (e.t1 > r.last) { r.last = e.t1; r.dist = e.dist; } if (e.t1 >= l.t - 1800) r.now = true; }
    est.company = [...by.values()].sort((a, b) => (b.now - a.now) || (b.hours - a.hours)).slice(0, 8);
  }
  if (h) { const cargo = cargoOf(h, v.draught); if (cargo) est.cargo = cargo; }
  const risk = riskModel.get(v.mmsi); if (risk) est.risk = risk;
  const sanc = sanctionOf(v.mmsi); if (sanc) est.sanction = sanc;
  if (Object.keys(est).length) { v.est = est; withEst++; }
}

const slim = (r) => ({ tested: r.tested, answered: r.answered, top1: r.top1, top3: r.top3, baseTop1: r.baseTop1, ci1: wilson(r.top1, r.tested), ci3: wilson(r.top3, r.tested) });
const meta = { day: latest.file.slice(0, 10), historyDays: files.length, legs: legs.length, weights: P, militaryWeights: PM, sharpening: { gamma: GAMMA, military: GAMMA_M, mix: MIX, militaryMix: MIX_M, logLoss: [+psRaw.logLoss.toFixed(3), +psCal.logLoss.toFixed(3)], brier: [+psRaw.brier.toFixed(3), +psCal.brier.toFixed(3)] }, risk: RISK_META, outflow: OUTFLOW, cargoFit,
  backtest: slim(bt), previous: slim(btOld),
  groups: Object.fromEntries(Object.entries(byGroup).map(([g, r]) => [g, slim(r.heldOut)])),
  progress: Object.fromEntries(Object.entries(progress).map(([f, r]) => [f, slim(r)])),
  calibration: calib.map((b) => ({ said: b.n ? +(b.said / b.n).toFixed(2) : null, right: b.n ? +(b.right / b.n).toFixed(2) : null, n: b.n })) };
fs.writeFileSync(output, JSON.stringify({ meta, vessels: latest.day.vessels }));
console.log('Vessels on', meta.day, 'with estimates:', withEst, '| with a destination estimate:', withTo, '| output MB:', (fs.statSync(output).size / 1e6).toFixed(1));
