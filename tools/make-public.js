// Make the data file for the public website from the full build.
// Usage: node tools/make-public.js data/current.json data/public.json
//
// The sanctions-resemblance model gives every tanker a probability of being on the US list. For a ship that is
// NOT on any list that figure is a statistical resemblance, not evidence of wrongdoing, so the public site does not
// publish it beside a named ship. This removes the per-ship score, rank and drivers for unlisted ships and keeps only
// aggregate counts. Listed ships keep theirs (the list is public), and the model's test results stay in meta.
// The full file stays on the analyst's machine (data/current.json is not committed).
const fs = require('fs');
const [input, output] = process.argv.slice(2);
if (!input || !output) { console.error('Usage: node tools/make-public.js <current.json> <public.json>'); process.exit(1); }
const d = JSON.parse(fs.readFileSync(input, 'utf8'));
let withheld = 0, alike = 0;
for (const v of d.vessels) {
  const e = v.est; if (!e || !e.risk || e.sanction) continue;
  if (e.risk.p >= 0.15) alike++;
  delete e.risk; withheld++;
}
d.meta.public = { withheld, alike, note: 'Per-ship resemblance scores for unlisted tankers are withheld on the public site.' };
fs.writeFileSync(output, JSON.stringify(d));
console.log('Withheld scores for', withheld, 'unlisted tankers;', alike, 'of them score 15% or more. Wrote', output);
