// Extract sanctioned vessels from the US Treasury (OFAC) SDN list.
// Usage: node tools/build-sanctions.js <sdn.csv> data/sanctions.json
const fs = require('fs');
const [input, output] = process.argv.slice(2);
function splitCsv(line) { const out = []; let cur = '', q = false; for (const c of line) { if (c === '"') q = !q; else if (c === ',' && !q) { out.push(cur.trim()); cur = ''; } else cur += c; } out.push(cur.trim()); return out; }
const ships = {}; let n = 0;
for (const line of fs.readFileSync(input, 'utf8').split(/\r?\n/)) {
  const f = splitCsv(line); if (f[2] !== 'vessel') continue;
  const remarks = f[11] || '', imo = (/IMO (\d{7})/.exec(remarks) || [])[1]; if (!imo) continue;
  const mmsi = (/MMSI (\d{9})/.exec(remarks) || [])[1] || null;
  ships[imo] = { name: f[1], program: f[3], type: f[6] === '-0-' ? null : f[6], flag: f[9] === '-0-' ? null : f[9], mmsi }; n++;
}
fs.writeFileSync(output, JSON.stringify({ source: 'US Treasury OFAC SDN list', fetched: new Date().toISOString().slice(0, 10), ships }));
const prog = {}; for (const s of Object.values(ships)) for (const p of s.program.split(/[;\] ]+\[?/)) if (p) prog[p.replace(/[\[\]]/g, '')] = (prog[p.replace(/[\[\]]/g, '')] || 0) + 1;
console.log('Sanctioned vessels with an IMO number:', n, '| programmes:', JSON.stringify(Object.fromEntries(Object.entries(prog).sort((a, b) => b[1] - a[1]).slice(0, 10))));
