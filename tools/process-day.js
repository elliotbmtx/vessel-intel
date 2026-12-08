// Reduce one day of Danish AIS data (CSV) to one record per vessel:
// identity, last known position, and a thinned track.
// Usage: node process-day.js <input.csv> <output.json>
const fs = require('fs');
const readline = require('readline');

const [input, output] = process.argv.slice(2);
if (!input || !output) { console.error('Usage: node process-day.js <input.csv> <output.json>'); process.exit(1); }

const TRACK_STEP_S = 10 * 60;          // keep one track point per 10 minutes
const GAP_S = 30 * 60;                 // silence longer than this is recorded as a gap
const TRACKED = new Set(['tanker', 'cargo', 'passenger', 'military']);
const BLANK = new Set(['', 'Unknown', 'Undefined', 'Unknown value']);

function category(shipType) {
  const t = (shipType || '').toLowerCase();
  if (t.includes('tanker')) return 'tanker';
  if (t.includes('cargo')) return 'cargo';
  if (t.includes('passenger')) return 'passenger';
  if (t.includes('fishing')) return 'fishing';
  if (t.includes('military')) return 'military';
  return 'other';
}

function splitCsv(line) {
  if (line.indexOf('"') === -1) return line.split(',');
  const out = []; let cur = '', quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') quoted = !quoted;
    else if (c === ',' && !quoted) { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out;
}

function parseTime(s) {                 // "29/11/2026 13:45:10" (UTC)
  const m = /^(\d\d)\/(\d\d)\/(\d{4}) (\d\d):(\d\d):(\d\d)$/.exec(s);
  return m ? Date.UTC(+m[3], +m[2] - 1, +m[1], +m[4], +m[5], +m[6]) / 1000 : NaN;
}

const num = (s) => { const n = parseFloat(s); return Number.isFinite(n) ? n : null; };

async function main() {
  const rl = readline.createInterface({ input: fs.createReadStream(input, { encoding: 'utf8' }), crlfDelay: Infinity });
  let col = null, rows = 0, kept = 0;
  const vessels = new Map();
  const mobileTypes = {};

  for await (const line of rl) {
    if (!col) {
      const header = splitCsv(line.replace(/^#\s*/, '')).map((h) => h.trim());
      col = {}; header.forEach((h, i) => { col[h] = i; });
      console.log('Columns:', header.join(' | '));
      continue;
    }
    rows++;
    const f = splitCsv(line);
    const mobile = f[col['Type of mobile']];
    mobileTypes[mobile] = (mobileTypes[mobile] || 0) + 1;
    if (mobile !== 'Class A' && mobile !== 'Class B') continue;

    const lat = num(f[col['Latitude']]), lon = num(f[col['Longitude']]);
    const t = parseTime(f[col['Timestamp']]);
    const mmsi = f[col['MMSI']];
    if (!mmsi || !Number.isFinite(t)) continue;

    let v = vessels.get(mmsi);
    if (!v) { v = { mmsi, cls: mobile, track: [], gaps: [], draughts: [], dests: [], lastTrackT: -Infinity }; vessels.set(mmsi, v); }

    const set = (key, name) => { const val = (f[col[name]] || '').trim(); if (!BLANK.has(val)) v[key] = val; };
    set('name', 'Name'); set('imo', 'IMO'); set('callsign', 'Callsign'); set('shipType', 'Ship type');
    set('cargoType', 'Cargo type'); set('dest', 'Destination'); set('nav', 'Navigational status');
    const len = num(f[col['Length']]), wid = num(f[col['Width']]), dr = num(f[col['Draught']]);
    if (len) v.length = len; if (wid) v.width = wid;
    if (dr && dr !== v.draught) { v.draught = dr; if (v.draughts.length < 20) v.draughts.push([t, dr]); }
    const dest = (f[col['Destination']] || '').trim();
    if (!BLANK.has(dest) && dest !== v.lastDest) { v.lastDest = dest; if (v.dests.length < 20) v.dests.push([t, dest]); }

    if (lat === null || lon === null || Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
    kept++;
    if (v.prev && t - v.prev[2] > GAP_S && v.gaps.length < 50) v.gaps.push([v.prev[2], t, v.prev[0], v.prev[1], +lon.toFixed(4), +lat.toFixed(4)]);
    if (!v.prev || t >= v.prev[2]) v.prev = [+lon.toFixed(4), +lat.toFixed(4), t];
    if (!v.last || t >= v.last.t) v.last = { t, lat, lon, sog: num(f[col['SOG']]), cog: num(f[col['COG']]), hdg: num(f[col['Heading']]) };
    if (!v.first || t < v.first) v.first = t;
    if (t - v.lastTrackT >= TRACK_STEP_S) { v.track.push([+lon.toFixed(4), +lat.toFixed(4), t, num(f[col['SOG']])]); v.lastTrackT = t; }
  }

  const counts = {}, rawTypes = {};
  const out = [];
  for (const v of vessels.values()) {
    if (!v.last) continue;
    v.cat = category(v.shipType);
    counts[v.cat] = (counts[v.cat] || 0) + 1;
    const raw = v.shipType || '(none)';
    rawTypes[raw] = (rawTypes[raw] || 0) + 1;
    if (!TRACKED.has(v.cat)) v.track = [];
    delete v.lastTrackT; delete v.prev; delete v.lastDest;
    out.push(v);
  }

  fs.writeFileSync(output, JSON.stringify({ source: input.split(/[\\/]/).pop(), vessels: out }));
  console.log('Rows read:', rows, '| position rows kept:', kept);
  console.log('Message sources:', JSON.stringify(mobileTypes));
  console.log('Vessels with a position:', out.length);
  console.log('By category:', JSON.stringify(counts));
  console.log('By reported ship type:', JSON.stringify(Object.fromEntries(Object.entries(rawTypes).sort((a, b) => b[1] - a[1]))));
  console.log('Output size (MB):', (fs.statSync(output).size / 1e6).toFixed(1));
}

main().catch((e) => { console.error(e); process.exit(1); });
