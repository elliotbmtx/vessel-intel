// Vessel Intel prototype: real AIS positions for one day on a satellite globe.
// Full estimates when run locally; the public site loads a copy without per-ship scores for unlisted tankers (see tools/make-public.js)
var LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname) || location.protocol === 'file:';
var DATA_URL = LOCAL ? 'data/current.json' : 'data/public.json';
var META = null;

var TYPES = {
  tanker:    { label: 'Tankers',             one: 'Tanker',    color: '#e5484d', rank: 3 },
  cargo:     { label: 'Cargo and container', one: 'Cargo',     color: '#46a758', rank: 2 },
  passenger: { label: 'Passenger',           one: 'Passenger', color: '#3e8ee0', rank: 2 },
  fishing:   { label: 'Fishing',             one: 'Fishing',   color: '#f2c94c', rank: 1 },
  military:  { label: 'Military',            one: 'Military',  color: '#f1f3f4', rank: 4 },
  other:     { label: 'Other',               one: 'Other',     color: '#80868b', rank: 0 },
  contact:   { label: 'Hypothetical contact', one: 'Contact',  color: '#c58af9', rank: 5 }
};
var LEGEND = ['military', 'tanker', 'cargo', 'passenger', 'fishing', 'other'];

// First three digits of an MMSI identify the flag state.
var FLAG = { 461: 'Oman', 422: 'Iran', 667: 'Sierra Leone', 631: 'Equatorial Guinea', 616: 'Comoros', 620: 'Comoros', 629: 'Gambia', 341: 'St Kitts and Nevis', 312: 'Belize', 671: 'Togo', 314: 'Barbados', 468: 'Syria',
219: 'Denmark', 220: 'Denmark', 211: 'Germany', 218: 'Germany', 265: 'Sweden', 266: 'Sweden', 257: 'Norway', 258: 'Norway', 259: 'Norway',
  230: 'Finland', 261: 'Poland', 273: 'Russia', 276: 'Estonia', 275: 'Latvia', 277: 'Lithuania', 244: 'Netherlands', 245: 'Netherlands', 246: 'Netherlands',
  232: 'United Kingdom', 233: 'United Kingdom', 234: 'United Kingdom', 235: 'United Kingdom', 227: 'France', 228: 'France', 636: 'Liberia', 538: 'Marshall Islands',
  351: 'Panama', 352: 'Panama', 353: 'Panama', 354: 'Panama', 355: 'Panama', 356: 'Panama', 357: 'Panama', 370: 'Panama', 371: 'Panama', 372: 'Panama', 373: 'Panama', 374: 'Panama',
  248: 'Malta', 249: 'Malta', 256: 'Malta', 215: 'Malta', 229: 'Malta', 209: 'Cyprus', 210: 'Cyprus', 212: 'Cyprus', 237: 'Greece', 239: 'Greece', 240: 'Greece', 241: 'Greece',
  563: 'Singapore', 564: 'Singapore', 565: 'Singapore', 566: 'Singapore', 477: 'Hong Kong', 311: 'Bahamas', 308: 'Bahamas', 309: 'Bahamas', 255: 'Portugal (Madeira)', 263: 'Portugal',
  304: 'Antigua and Barbuda', 305: 'Antigua and Barbuda', 236: 'Gibraltar', 247: 'Italy', 224: 'Spain', 225: 'Spain', 205: 'Belgium', 250: 'Ireland', 271: 'Turkey', 626: 'Gabon', 613: 'Cameroon', 518: 'Cook Islands', 511: 'Palau' };

var FEATURES = [
  { name: 'Skagen anchorage', at: [10.75, 57.75] }, { name: 'Great Belt bridge', at: [11.03, 55.34] }, { name: 'Øresund bridge', at: [12.83, 55.57] },
  { name: 'Kadetrenden deep-water route', at: [12.2, 54.5] }, { name: 'Kriegers Flak wind farm', at: [12.9, 55.0] }, { name: 'Bornholm', at: [14.9, 55.13] },
  { name: 'Kiel Canal entrance', at: [10.15, 54.37] }, { name: 'Frederikshavn naval base', at: [10.55, 57.43] }, { name: 'Korsør naval base', at: [11.13, 55.33] },
  { name: 'Gothenburg approaches', at: [11.7, 57.65] }, { name: 'Fehmarn Belt', at: [11.3, 54.55] }, { name: 'Horns Rev wind farm', at: [7.85, 55.5] }
];
var SEAS = [['North Sea', 5.5, 56.3], ['Skagerrak', 9.3, 58.0], ['Kattegat', 11.5, 56.75], ['Baltic Sea', 16.5, 55.6], ['Great Belt', 10.9, 55.5]];

function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
function nm(a, b) { var dLat = (b[1] - a[1]) * 60, dLon = (b[0] - a[0]) * 60 * Math.cos((a[1] + b[1]) / 2 * Math.PI / 180); return Math.hypot(dLat, dLon); }
function nearest(at) { var best = null; FEATURES.forEach(function (f) { var d = nm(at, f.at); if (!best || d < best.d) best = { name: f.name, d: d }; }); return best; }
function dm(v, pos, neg) { var a = Math.abs(v), d = Math.floor(a), m = (a - d) * 60; return d + '°' + (m < 10 ? '0' : '') + m.toFixed(1) + '′' + (v >= 0 ? pos : neg); }
function fmt(at) { return dm(at[1], 'N', 'S') + ' ' + dm(at[0], 'E', 'W'); }
function utc(t) { var d = new Date(t * 1000), p = function (n) { return (n < 10 ? '0' : '') + n; }; return p(d.getUTCDate()) + ' ' + ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()] + ' ' + p(d.getUTCHours()) + ':' + p(d.getUTCMinutes()) + ' UTC'; }
function flagOf(v) { return FLAG[String(v.mmsi).slice(0, 3)] || 'Flag code ' + String(v.mmsi).slice(0, 3); }
function label(v) { return v.name || 'MMSI ' + v.mmsi; }

var ships = [], hidden = { other: true }, placing = false, contact = null;
var EMPTY = { type: 'FeatureCollection', features: [] };

var map = new maplibregl.Map({
  container: 'map', center: [12, 50], zoom: 2.1, minZoom: 1, maxZoom: 13, attributionControl: { compact: true },
  style: {
    version: 8, projection: { type: 'globe' },
    sources: { sat: { type: 'raster', tileSize: 256, maxzoom: 13,
      tiles: ['https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2020_3857/default/g/{z}/{y}/{x}.jpg'],
      attribution: 'Imagery: Sentinel-2 cloudless by EOX (contains modified Copernicus Sentinel data 2020) · Ship positions: Danish Maritime Authority AIS data' } },
    layers: [{ id: 'space', type: 'background', paint: { 'background-color': '#000' } }, { id: 'sat', type: 'raster', source: 'sat' }],
    sky: { 'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 4, 0.8, 7, 0] }
  }
});
map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'bottom-right');

function arrow(color) {
  var c = document.createElement('canvas'); c.width = c.height = 48; var x = c.getContext('2d');
  x.beginPath(); x.moveTo(24, 4); x.lineTo(37, 42); x.lineTo(24, 34); x.lineTo(11, 42); x.closePath();
  x.fillStyle = color; x.fill(); x.lineWidth = 3; x.strokeStyle = 'rgba(0,0,0,.75)'; x.stroke();
  return x.getImageData(0, 0, 48, 48);
}
function dot(color) {
  var c = document.createElement('canvas'); c.width = c.height = 48; var x = c.getContext('2d');
  x.beginPath(); x.arc(24, 24, 11, 0, Math.PI * 2); x.fillStyle = color; x.fill(); x.lineWidth = 3; x.strokeStyle = 'rgba(0,0,0,.75)'; x.stroke();
  return x.getImageData(0, 0, 48, 48);
}

// In live mode only ships heard in the last 30 minutes are drawn
function shown(s) { return !hidden[s.cat] && !(typeof LIVE !== 'undefined' && LIVE.on && !(s.liveT >= Date.now() / 1000 - 1800)); }
function fc() {
  var list = ships.filter(shown);
  var feats = list.map(function (s) {
    var moving = s.last.sog != null && s.last.sog > 0.5;
    var dir = s.last.cog != null ? s.last.cog : (s.last.hdg != null && s.last.hdg < 360 ? s.last.hdg : 0);
    return { type: 'Feature', geometry: { type: 'Point', coordinates: s.at }, properties: { id: s.id, icon: s.cat + (moving ? '' : '-stop'), cog: moving ? dir : 0, rank: TYPES[s.cat].rank } };
  });
  if (contact) feats.push({ type: 'Feature', geometry: { type: 'Point', coordinates: contact.at }, properties: { id: -1, icon: 'contact-stop', cog: 0, rank: 5 } });
  return { type: 'FeatureCollection', features: feats };
}

// 'style.load' fires as soon as the style is ready, so ships appear without waiting for satellite tiles.
map.once('style.load', function () {
  Object.keys(TYPES).forEach(function (t) { map.addImage(t, arrow(TYPES[t].color), { pixelRatio: 2 }); map.addImage(t + '-stop', dot(TYPES[t].color), { pixelRatio: 2 }); });
  map.addSource('past', { type: 'geojson', data: EMPTY });
  map.addSource('sel', { type: 'geojson', data: EMPTY });
  map.addSource('ships', { type: 'geojson', data: EMPTY });
  map.addLayer({ id: 'past', type: 'line', source: 'past', paint: { 'line-color': '#ffffff', 'line-width': 2 } });
  map.addLayer({ id: 'sel', type: 'circle', source: 'sel', paint: { 'circle-radius': 15, 'circle-color': 'rgba(255,255,255,.12)', 'circle-stroke-color': '#fff', 'circle-stroke-width': 1.5 } });
  map.addLayer({ id: 'ships', type: 'symbol', source: 'ships', layout: {
    'icon-image': ['get', 'icon'], 'icon-rotate': ['get', 'cog'], 'icon-rotation-alignment': 'map', 'icon-allow-overlap': true, 'symbol-sort-key': ['get', 'rank'],
    'icon-size': ['interpolate', ['linear'], ['zoom'], 2, 0.3, 5, 0.55, 8, 0.85, 11, 1.1] } });

  SEAS.forEach(function (s) { var el = document.createElement('div'); el.className = 'sea'; el.textContent = s[0]; new maplibregl.Marker({ element: el }).setLngLat([s[1], s[2]]).addTo(map); });

  map.on('click', 'ships', function (e) { e.preventDefault(); select(+e.features[0].properties.id); });
  map.on('mouseenter', 'ships', function () { map.getCanvas().style.cursor = 'pointer'; });
  map.on('mouseleave', 'ships', function () { map.getCanvas().style.cursor = placing ? 'crosshair' : ''; });
  map.on('click', function (e) {
    if (e.defaultPrevented || !placing) return;
    contact = { id: -1, cat: 'contact', at: [e.lngLat.lng, e.lngLat.lat] };
    setPlacing(false); refresh(); select(-1);
  });
  map.on('mousemove', function (e) { document.getElementById('cursor').textContent = fmt([e.lngLat.lng, e.lngLat.lat]); });

  fetch(DATA_URL).then(function (r) { if (!r.ok) throw r; return r.json(); })
    .catch(function () { return fetch('data/public.json').then(function (r) { return r.json(); }); })   // a fresh clone has only the public file
    .then(function (d) {
    META = d.meta || null;
    if (META) { var b = META.backtest; document.getElementById('source').textContent = 'Real ship broadcasts, ' + META.day + ', Danish waters · ' + META.historyDays + ' days of history'; if (b && b.tested) document.getElementById('foot').textContent = 'Destination estimates were tested on ' + b.tested.toLocaleString() + ' past voyages by ships the model was not tuned on: first choice right ' + Math.round(100 * b.top1 / b.tested) + '%, right answer in top three ' + Math.round(100 * b.top3 / b.tested) + '%. Always guessing the commonest destination scores ' + Math.round(100 * b.baseTop1 / b.tested) + '%.'; }
    ships = d.vessels.map(function (v, i) { v.id = i; v.at = [v.last.lon, v.last.lat]; return v; });
    buildLegend(); refresh();
    map.flyTo({ center: [11.6, 56.2], zoom: 5.6, duration: 3500, essential: true });
  }).catch(function () { document.getElementById('source').textContent = 'Could not load ship data'; });
});

function refresh() {
  if (map.getSource('ships')) map.getSource('ships').setData(fc());
  document.getElementById('count').textContent = ships.filter(shown).length.toLocaleString();
}

// ---------- Panel ----------
function facts(rows) { return '<div class="facts">' + rows.filter(function (r) { return r[1] != null && r[1] !== ''; }).map(function (r) { return '<div><span>' + esc(r[0]) + '</span><b>' + esc(r[1]) + '</b></div>'; }).join('') + '</div>'; }
function section(title, right, body) { return '<div class="sec"><h2><span>' + esc(title) + '</span><span>' + esc(right || '') + '</span></h2>' + body + '</div>'; }
function bars(rows) { return rows.map(function (r) { var p = Math.round(r[1] * 100); return '<div class="opt"><div><span>' + esc(r[0]) + '</span><em>' + p + '%</em></div><s><u style="width:' + p + '%"></u></s></div>'; }).join(''); }
function pctOf(a, b) { return b ? Math.round(100 * a / b) + '%' : 'n/a'; }
function evidence(e) {
  var b = e.basis || {}, parts = [];
  if (b.lane) parts.push(b.lane + ' past voyages through this spot on this course' + (b.close && b.close < b.lane ? ', ' + b.close + ' of them by closely comparable ships' : ''));
  if (b.route) parts.push(b.route + ' of this ship\x27s own voyages from the same origin');
  else if (b.habit) parts.push(b.habit + ' of this ship\x27s own earlier voyages');
  if (b.declared) parts.push(b.declared + ' voyages that broadcast the same destination');
  return parts.length ? 'Evidence: ' + parts.join('; ') + '.' : '';
}
function tested(s) {
  var g = META && META.groups && META.groups[s.cat === 'military' ? 'military' : s.cat === 'passenger' ? 'passenger' : 'merchant'];
  if (!g || !g.tested) return '';
  return ' For ' + (s.cat === 'military' ? 'military' : s.cat === 'passenger' ? 'passenger' : 'merchant') + ' vessels the first choice was right in ' + pctOf(g.top1, g.tested) + ' of ' + g.tested.toLocaleString() + ' test voyages' + (g.ci1 ? ' (95% range ' + Math.round(g.ci1[0] * 100) + ' to ' + Math.round(g.ci1[1] * 100) + '%)' : '') + '.';
}
// How far to trust the stated figure: among test voyages where the first choice was stated in the same range, how often it was right.
function trust(s) {
  var c = META && META.calibration, to = s.est && s.est.to; if (!c || !to || !to.length || s.cat === 'military') return '';
  var p = to[0][1], b = c[p < 0.4 ? 0 : p < 0.6 ? 1 : p < 0.8 ? 2 : 3]; if (!b || !b.n || b.said == null) return '';
  return ' When the first choice was stated at about ' + Math.round(b.said * 100) + '%, it was right ' + Math.round(b.right * 100) + '% of the time (' + b.n.toLocaleString() + ' test voyages).';
}
// ---------- Worked calculations: the formula behind each figure, with this ship's own numbers substituted ----------
function f2(x, d) { return (+x).toFixed(d == null ? 2 : d); }
function eq(html) { return '<div class="eq">' + html + '</div>'; }
function calc(rows, foot) {
  return '<details class="calc"><summary>How this was calculated</summary>' + rows.join('') + (foot ? '<p class="note">' + foot + '</p>' : '') + '</details>';
}
function ctable(head, body) { return '<div class="ct"><table><tr>' + head.map(function (h) { return '<th>' + h + '</th>'; }).join('') + '</tr>' + body.map(function (r) { return '<tr>' + r.map(function (c, i) { return '<td' + (i ? ' class="n"' : '') + '>' + c + '</td>'; }).join('') + '</tr>'; }).join('') + '</table></div>'; }
function wilsonText(g) { if (!g || !g.ci1) return ''; return eq('CI<sub>95%</sub> = [p̂ + z²/2n ± z√(p̂(1−p̂)/n + z²/4n²)] / (1 + z²/n), &nbsp; z = 1.96') +
  '<p class="note">Wilson score interval on the held-out hit rate: p̂ = ' + g.top1 + '/' + g.tested + ' = ' + f2(g.top1 / g.tested, 3) + ' gives ' + f2(g.ci1[0], 3) + ' to ' + f2(g.ci1[1], 3) + '.</p>'; }
var KSHRINK = { lane: 5, route: 2, habit: 5, declared: 5 };   // must match K in tools/build-estimates.js
function destinationCalc(s) {
  var e = s.est, b = e.basis || {}, mil = s.cat === 'military', W = META && (mil ? META.militaryWeights : META.weights); if (!W) return '';
  var src = [['Past voyages through this spot', 'lane', b.lane, 1], ['Own voyages from the same origin', 'route', b.route, W.bRoute], ['Own earlier voyages', 'habit', b.habit, W.bHabit], ['Voyages broadcasting the same destination', 'declared', b.declared, W.bDeclared]];
  var lam = src.map(function (r) { var n = r[2] || 0, k = KSHRINK[r[1]]; return r[3] * n / (n + k); }), L = lam.reduce(function (a, v) { return a + v; }, 0) || 1;
  var rows = src.map(function (r, i) { var n = r[2] || 0; return [r[0], n.toLocaleString(), KSHRINK[r[1]], f2(r[3], 2), f2(lam[i], 3), Math.round(100 * lam[i] / L) + '%']; });
  var sh = META.sharpening || {}, g = mil ? sh.military : sh.gamma, gtxt = Array.isArray(g) ? 'γ = ' + g.join(', ') + ' for a leading raw share below 0.35, 0.35–0.5, 0.5–0.7 and above 0.7' : 'γ = ' + g;
  var grp = META.groups && META.groups[mil ? 'military' : s.cat === 'passenger' ? 'passenger' : 'merchant'];
  var out = [
    '<p class="k1">1 · Weight of each kind of evidence (shrinkage)</p>',
    eq('λ<sub>s</sub> = w<sub>s</sub> · n<sub>s</sub> / (n<sub>s</sub> + k<sub>s</sub>)'),
    '<p class="note">n<sub>s</sub> is how many records of that kind exist; k<sub>s</sub> is the count at which a source earns half its weight, so a source backed by two voyages cannot outvote one backed by two hundred. w<sub>s</sub> was tuned on half the ships and tested on the other half.</p>',
    ctable(['Source', 'n', 'k', 'w', 'λ', 'Share'], rows),
    '<p class="k1">2 · Similarity weighting of past voyages</p>',
    eq('ω<sub>i</sub> = ∏<sub>f</sub> θ<sub>f</sub><sup>m<sub>if</sub></sup>, &nbsp; c(d) = Σ<sub>i</sub> ω<sub>i</sub>·1[d<sub>i</sub> = d] + 3·ω<sub>max</sub>·N<sub>d</sub>/N'),
    '<p class="note">m<sub>if</sub> = 1 when past voyage i matches this ship on feature f. Fitted θ: same origin ' + W.origin + ', same type ' + W.cat + ', similar length ' + W.len + ', similar draught ' + W.dr + ', same navy ' + W.flag + ', same ship ' + W.own + ', same group ' + W.group + '. ' +
      (b.close != null ? b.close + ' of the ' + (b.lane || 0) + ' voyages here are within half the top weight.' : '') + ' The last term mixes in the unweighted picture so a few close matches cannot drown it.</p>',
    '<p class="k1">3 · Blend and calibrate</p>',
    eq('q(d) = Σ<sub>s</sub> λ<sub>s</sub> · c<sub>s</sub>(d) / Σ<sub>d′</sub> c<sub>s</sub>(d′) / Σ<sub>s</sub> λ<sub>s</sub>, &nbsp; P(d) = q(d)<sup>γ</sup> / Σ<sub>d′</sub> q(d′)<sup>γ</sup>'),
    '<p class="note">' + gtxt + ', each fitted by minimising held-out log loss −(1/N) Σ log P(d<sub>true</sub>). Held-out log loss ' + (sh.logLoss ? f2(sh.logLoss[0], 3) + ' → ' + f2(sh.logLoss[1], 3) : '') + ', Brier score Σ(P(d) − 1[d = d<sub>true</sub>])² ' + (sh.brier ? f2(sh.brier[0], 3) + ' → ' + f2(sh.brier[1], 3) : '') + '.</p>',
    '<p class="k1">4 · How sure the accuracy figure itself is</p>', wilsonText(grp)
  ];
  return calc(out, 'Leading result for this ship: ' + esc(e.to[0][0]) + ' at ' + pc(e.to[0][1]) + '.');
}
function riskCalc(s) {
  var r = s.est.risk, m = META && META.risk; if (!m) return '';
  var lo = function (p) { return Math.log(p / (1 - p)); }, sum = r.drivers.reduce(function (a, d) { return a + d.effect; }, 0);
  var rows = r.drivers.map(function (d) { return [esc(d.label), (d.effect > 0 ? '+' : '') + f2(d.effect)]; });
  var coef = (m.coef || []).slice(0, 6).map(function (c) { return c[0] + ' ' + (c[1] > 0 ? '+' : '') + c[1]; }).join(', ');
  return calc([
    '<p class="k1">1 · Logistic model</p>',
    eq('P(listed | x) = σ(β<sub>0</sub> + Σ<sub>j</sub> β<sub>j</sub> z<sub>j</sub>), &nbsp; σ(t) = 1 / (1 + e<sup>−t</sup>), &nbsp; z<sub>j</sub> = (x<sub>j</sub> − μ<sub>j</sub>) / s<sub>j</sub>'),
    '<p class="note">Fitted on ' + m.tankers + ' tankers (' + m.listed + ' listed) by penalised maximum likelihood:</p>',
    eq('β̂ = argmin −(1/N) Σ<sub>i</sub> [y<sub>i</sub> log p<sub>i</sub> + (1 − y<sub>i</sub>) log(1 − p<sub>i</sub>)] + (λ/2) ‖β‖², &nbsp; λ = ' + m.lambda),
    '<p class="note">Largest standardised coefficients: ' + esc(coef) + '.</p>',
    '<p class="k1">2 · Flag, encoded with empirical-Bayes shrinkage</p>',
    eq('p̃<sub>flag</sub> = (k<sub>flag</sub> + 20 p<sub>0</sub>) / (n<sub>flag</sub> + 20), &nbsp; x<sub>flag</sub> = logit p̃<sub>flag</sub> − logit p<sub>0</sub>'),
    '<p class="note">A flag with few tankers is pulled toward the overall rate p<sub>0</sub> = ' + f2(m.base, 4) + ', so one listed ship under a rare flag cannot make the flag look damning.</p>',
    '<p class="k1">3 · This ship, in log-odds</p>',
    ctable(['Largest terms β<sub>j</sub> z<sub>j</sub> (shift from an average tanker)', 'Log-odds'], rows.concat([['This ship, logit p = log(p / (1 − p))', f2(lo(Math.max(r.p, 0.0005)))]])),
    '<p class="note">The figure shown is the average of out-of-fold predictions over 5 repeats of 5-fold stratified cross-validation, so this ship never helped fit the model that scores it; the contributions come from the fit on all ships and need not add up exactly.</p>',
    '<p class="k1">4 · How well the model ranks</p>',
    eq('AUC = P(p<sub>listed</sub> > p<sub>unlisted</sub>) = ' + f2(m.auc, 3) + ' &nbsp; (range over repeats ' + m.aucRange.join('–') + ')'),
    '<p class="note">Average precision ' + m.avgPrecision + ' against ' + f2(m.base, 3) + ' by chance; ' + m.top25 + ' of the top 25 are listed. Log loss ' + m.logLoss[0] + ' for a constant guess → ' + m.logLoss[1] + '.</p>'
  ]);
}
function cargoCalc(s) {
  var c = s.est.cargo, fit = META && META.cargoFit && META.cargoFit[s.cat]; if (!c) return '';
  var out = ['<p class="k1">1 · Loading fraction from draught</p>',
    eq('f = (T − T<sub>b</sub>) / (T<sub>l</sub> − T<sub>b</sub>) = (' + c.draught + ' − ' + c.ballast + ') / (' + c.laden + ' − ' + c.ballast + ') = ' + f2(Math.max(0, Math.min(1, (c.draught - c.ballast) / (c.laden - c.ballast))), 3))];
  if (c.basis !== 'own' && fit && s.length) out.push('<p class="note">T<sub>b</sub> and T<sub>l</sub> come from least-squares fits over ' + fit.n + ' ' + s.cat + ' ships that showed both states:</p>',
    eq('T<sub>b</sub> = ' + fit.ballast.a + ' + ' + fit.ballast.b + '·L &nbsp; (R² ' + fit.ballast.r2 + ', σ ' + fit.ballast.sd + ' m), &nbsp; T<sub>l</sub> = ' + fit.laden.a + ' + ' + fit.laden.b + '·L &nbsp; (R² ' + fit.laden.r2 + ', σ ' + fit.laden.sd + ' m), &nbsp; L = ' + s.length + ' m'));
  else out.push('<p class="note">T<sub>b</sub> and T<sub>l</sub> are this ship\'s own lightest and deepest broadcast draught.</p>');
  if (c.tonnes && s.length && s.width) {
    var f = Math.max(0, Math.min(1, (c.draught - c.ballast) / (c.laden - c.ballast))), V = 0.97 * s.length * s.width * c.laden * 1.025;
    var t = function (cb, k) { return Math.round(0.95 * f * (1 - k) * cb * V / 1000); };
    out.push('<p class="k1">2 · Tonnes from hull volume</p>',
      eq('Δ = ρ · C<sub>b</sub> · L<sub>wl</sub> · B · T<sub>l</sub>, &nbsp; DWT = (1 − k) · Δ, &nbsp; cargo = 0.95 · f · DWT'),
      eq('ρ = 1.025 t/m³, &nbsp; L<sub>wl</sub> = 0.97 × ' + s.length + ' m, &nbsp; B = ' + s.width + ' m, &nbsp; ρ·L<sub>wl</sub>·B·T<sub>l</sub> = ' + Math.round(V).toLocaleString() + ' t'),
      ctable(['Assumption', 'C<sub>b</sub>', 'k', 'Thousand t'], [['Low', '0.80', '0.18', t(0.80, 0.18)], ['High', '0.85', '0.13', t(0.85, 0.13)]]),
      '<p class="note">C<sub>b</sub> (block coefficient) and k (lightship share of displacement) are typical published ranges for tankers, not fitted here; 0.95 allows for fuel and stores. Inputs are rounded, so the result can differ from the figure above by about 1%.</p>');
  }
  return calc(out);
}
function estimates(s) {
  var e = s.est, out = '';
  if (!e) return section('Estimates', '', '<p class="note">Not enough history for this vessel yet.</p>');
  if (e.activity) out += section('Activity', 'From its track', '<div>' + esc(e.activity) + '</div>');
  if (e.fromSeen) out += section('Coming from', 'Observed', '<div>' + esc(e.fromSeen.label) + ', ' + e.fromSeen.hoursAgo + ' h ago</div>');
  else if (e.from) out += section('Coming from', 'Probability', bars(e.from) + '<p class="note">From ' + e.nFrom + ' past voyages through this spot on this course.</p>');
  if (e.to) out += section('Going to', 'Probability', bars(e.to) + '<p class="note">' + esc(evidence(e)) + (e.etaH != null ? ' Typical time remaining: ' + e.etaH + ' h.' : '') + esc(tested(s) + trust(s)) + '</p>' + destinationCalc(s));
  else if (e.activity === 'Under way') out += section('Going to', '', '<p class="note">Too few comparable past voyages here.</p>');
  if (e.declared && (s.cat === 'tanker' || s.cat === 'cargo')) out += section('Broadcast destination', 'From past voyages', '<div>Ships broadcasting "' + esc(e.declared.text) + '" usually end at ' + esc(e.declared.means) + '.</div>');
  if (e.next) out += section('When it leaves', 'Probability', bars(e.next.rows) + '<p class="note">' + (e.next.basis === 'own' ? 'From ' + e.next.n + ' of this ship\x27s own departures from here.' : 'From ' + e.next.n + ' departures from here by ships of the same type.') + '</p>');
  if (e.usual) out += section(s.cat === 'military' ? 'Home base (estimated)' : 'Most used port', 'From its stops', '<div>' + esc(e.usual.label) + '</div><p class="note">' + Math.round(e.usual.share * 100) + '% of its ' + e.usual.hours + ' stationary hours in ' + (META ? META.historyDays : '') + ' days of history' + (e.voyages != null ? ', ' + e.voyages + (e.voyages === 1 ? ' voyage' : ' voyages') + ' recorded' : '') + '.</p>');
  if (e.company) out += companySection(s, e.company);
  return out;
}
// Ships that stayed close to this one while both were under way. Says what was observed, not why.
function companySection(s, list) {
  var day = function (t) { var d = new Date(t * 1000); return d.getUTCDate() + ' ' + ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()]; };
  var rows = list.map(function (c) {
    var other = ships.filter(function (x) { return x.mmsi === c.mmsi; })[0], t = TYPES[c.cat] || TYPES.other;
    var text = '<span><i style="background:' + t.color + '"></i>' + esc(c.name || 'MMSI ' + c.mmsi) + '<small> ' + esc(t.one) + ' · ' + esc(flagOf(c)) + '</small></span><em>' + (c.now ? 'now · ' : '') + c.hours + ' h</em>';
    var line = other ? '<button type="button" class="row link" data-id="' + other.id + '">' + text + '</button>' : '<div class="row">' + text + '</div>';
    return line + '<p class="note">' + (c.times > 1 ? c.times + ' separate times, last ' : 'Once, ') + day(c.last) + ', typically ' + c.dist + ' nm apart.</p>';
  }).join('');
  var mil = s.cat === 'military';
  var note = mil ? 'Two warships count when they stay within 2 nm for an hour while under way; a warship and a merchant ship when within 1.5 nm for 90 minutes. This shows that they sailed together, not why: it can be formation sailing, an escort, or one ship shadowing the other.'
    : 'A military vessel stayed within 1.5 nm of this ship for at least 90 minutes while both were under way. This shows that it happened, not why: it can be an escort, an inspection, shadowing, or coincidence in a narrow lane.';
  return section(mil ? 'Sailed in company with' : 'Military vessel alongside', 'Past ' + (META ? META.historyDays : '') + ' days', rows + '<p class="note">' + note + '</p>');
}
// Sanctions: the list fact first, then the fitted resemblance model for tankers.
function sanctionSection(s) {
  var x = s.est && s.est.sanction; if (!x) return '';
  var src = META && META.risk ? META.risk.list + ', fetched ' + META.risk.fetched : 'US Treasury OFAC list';
  return section('On a sanctions list', 'Matched by ' + x.via, '<div class="risk"><b style="color:#e5484d">Listed</b><span>' + esc(x.programme) + '</span></div>' +
    '<div>Listed as ' + esc(x.listedAs) + ', IMO ' + esc(x.imo) + '.' + (x.renamed ? ' It now broadcasts a different name.' : '') + '</div><p class="note">' + esc(src) + '.</p>');
}
function riskSection(s) {
  var r = s.est && s.est.risk, m = META && META.risk;
  if (!r && META && META.public && s.cat === 'tanker' && !(s.est && s.est.sanction) && !s.live) return section('Resemblance to sanctioned tankers', 'Withheld',
    '<p class="note">This ship is not on a sanctions list. Its score on the resemblance model is withheld on the public site, because a resemblance is not evidence of wrongdoing. The model and its test results are described in the README.</p>');
  if (!r) return '';
  var pc = function (p) { return p < 0.01 ? 'under 1%' : Math.round(p * 100) + '%'; };
  var drivers = r.drivers.length ? r.drivers.map(function (d) {
    return '<div class="sign' + (d.effect > 0 ? ' hit' : '') + '"><i></i><span>' + esc(d.label) + '</span><em>' + (d.effect > 0 ? 'raises' : 'lowers') + '</em></div>';
  }).join('') : '<p class="note">No trait moves this ship far from the average tanker.</p>';
  var seen = r.items.filter(function (i) { return i.hit; }).map(function (i) { return '<div class="sign hit"><i></i><span>' + esc(i.label) + '</span><em></em><p>' + esc(i.detail) + '</p></div>'; }).join('');
  var note = m ? 'Probability that a tanker with these traits is on the US sanctions list, from a logistic regression fitted on ' + m.tankers + ' tankers seen here, ' + m.listed + ' of them listed. On average ' + pc(m.base) +
    ' are listed. Tested by cross-validation, so this ship was not used to produce its own figure: the model ranks a listed tanker above an unlisted one ' + Math.round(m.auc * 100) + '% of the time, and ' + m.top25 + ' of its top 25 are listed. ' +
    'A high figure for an unlisted ship means it looks like listed ships, not that it has done anything unlawful.' : '';
  return section('Resemblance to sanctioned tankers', 'Rank ' + r.rank + ' of ' + r.of, '<div class="risk"><b>' + pc(r.p) + '</b><span>' + esc(r.level) + '</span></div>' +
    '<div class="opt"><s><u style="width:' + Math.max(1, Math.round(r.p * 100)) + '%"></u></s></div>' + '<p class="note" style="margin:8px 0 6px">What moves the figure most</p>' + drivers +
    (seen ? '<p class="note" style="margin:8px 0 6px">Observed</p>' + seen : '') + '<p class="note">' + esc(note) + '</p>' + riskCalc(s));
}
function classSection(s) {
  var n = typeof navyOf === 'function' ? navyOf(s) : null; if (!n) return '';
  return section('Class and role', 'Reference table', facts([['Ship', n.ship], ['Class', n.cls], ['Role', n.role]]).replace('class="facts"', 'class="facts" style="border:0;padding:0"') + '<p class="note">Matched from the name it broadcasts; not confirmed.</p>');
}

// ---------- Photo from Wikimedia Commons ----------
var photoCache = {}, photoToken = 0, COMMONS = 'https://commons.wikimedia.org/w/api.php?origin=*&format=json&action=query&';
function commons(q) { return fetch(COMMONS + q).then(function (r) { return r.json(); }); }
function plain(html) { var d = document.createElement('div'); d.innerHTML = String(html || '').replace(/<(script|style)[\s\S]*?<\/\1>/gi, ''); return (d.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80); }
function pickImage(res, must) {
  var pages = res && res.query && res.query.pages ? Object.keys(res.query.pages).map(function (k) { return res.query.pages[k]; }) : [];
  pages.sort(function (a, b) { return (a.index || 0) - (b.index || 0); });
  for (var i = 0; i < pages.length; i++) {
    var p = pages[i], ii = p.imageinfo && p.imageinfo[0]; if (!ii || !ii.thumburl || !/\.(jpe?g|png)$/i.test(p.title)) continue;
    if (must && p.title.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').indexOf(must) === -1) continue;
    var m = ii.extmetadata || {};
    return { src: ii.thumburl, page: ii.descriptionurl, by: plain(m.Artist && m.Artist.value), lic: plain(m.LicenseShortName && m.LicenseShortName.value) };
  }
  return null;
}
var IMG = 'prop=imageinfo&iiprop=url%7Cextmetadata&iiurlwidth=800&iiextmetadatafilter=Artist%7CLicenseShortName&';
function findPhoto(s) {
  var imo = /^\d{7}$/.test(String(s.imo || '')) ? String(s.imo) : null, navy = typeof navyOf === 'function' ? navyOf(s) : null;
  if (imo) {
    var cat = 'Category:IMO ' + imo;
    return commons('list=categorymembers&cmtype=subcat%7Cfile&cmlimit=50&cmtitle=' + encodeURIComponent(cat)).then(function (res) {
      var mem = (res.query && res.query.categorymembers) || []; if (!mem.length) return null;
      var subs = mem.filter(function (m) { return m.ns === 14; }), name = (s.name || '').toUpperCase();
      var use = mem.some(function (m) { return m.ns === 6; }) ? cat : (subs.filter(function (m) { return name && m.title.toUpperCase().indexOf(name) !== -1; })[0] || subs[0]).title;
      return commons('generator=categorymembers&gcmtype=file&gcmlimit=10&' + IMG + 'gcmtitle=' + encodeURIComponent(use)).then(function (r) { var p = pickImage(r); if (p) p.what = 'This ship'; return p; });
    });
  }
  if (navy && navy.q && navy.ship) {
    var words = navy.ship.toLowerCase().split(' '), must = words[words.length - 1];
    return commons('generator=search&gsrnamespace=6&gsrlimit=8&' + IMG + 'gsrsearch=' + encodeURIComponent(navy.q)).then(function (r) { var p = pickImage(r, must); if (p) p.what = navy.ship; return p; });
  }
  return Promise.resolve(null);
}
function showPhoto(s) {
  var box = document.getElementById('photo'), token = ++photoToken; box.hidden = true; box.innerHTML = '';
  if (!s || s.id == null || s.id === -1) return;
  var key = s.mmsi, done = function (p) {
    photoCache[key] = p || false; if (token !== photoToken || !p) return;
    var img = new Image(); img.alt = 'Photograph of ' + label(s); img.referrerPolicy = 'no-referrer';
    img.onload = function () { if (token !== photoToken) return; box.innerHTML = ''; box.appendChild(img);
      var cap = document.createElement('figcaption'); cap.innerHTML = esc(p.what) + ' · photo ' + (p.by ? 'by ' + esc(p.by) + ', ' : '') + (p.lic ? esc(p.lic) + ', ' : '') + '<a target="_blank" rel="noopener" href="' + esc(/^https:\/\/commons\.wikimedia\.org\//.test(p.page) ? p.page : 'https://commons.wikimedia.org/') + '">Wikimedia Commons</a>';
      box.appendChild(cap); box.hidden = false; };
    if (/^https:\/\/[a-z]+\.wikimedia\.org\//.test(p.src)) img.src = p.src;
  };
  if (key in photoCache) return done(photoCache[key]);
  findPhoto(s).then(done).catch(function () { photoCache[key] = false; });
}
function gapNote(s) {
  if (!s.gaps || !s.gaps.length) return '';
  var longest = Math.max.apply(null, s.gaps.map(function (g) { return g[1] - g[0]; })) / 3600;
  return section('Transponder gaps this day', '', '<div>' + s.gaps.length + ' gap' + (s.gaps.length > 1 ? 's' : '') + ' over 30 minutes, longest ' + longest.toFixed(1) + ' h.</div><p class="note">Includes time outside shore coverage; not yet scored.</p>');
}
function pending(items) { return items.map(function (t) { return '<div class="row"><span>' + esc(t) + '</span><em>Not modelled yet</em></div>'; }).join(''); }

// ---------- Cargo on board and tanker outflow ----------
function kt(x) { return x >= 1e6 ? (x / 1e6).toFixed(2) + ' million t' : Math.round(x / 1000).toLocaleString('en-GB') + ' thousand t'; }
function cargoSection(s) {
  var c = s.est && s.est.cargo; if (!c) return '';
  var rows = [['Loading state', c.state + ' (about ' + Math.round(c.frac * 100) + '% of full load)'], ['Draught now', c.draught + ' m'], ['Empty to full', c.ballast + ' to ' + c.laden + ' m']];
  if (c.tonnes && c.tonnes[1] > 0) rows.push(['Cargo on board', Math.round(c.tonnes[0] / 1000) + ' to ' + Math.round(c.tonnes[1] / 1000) + ' thousand tonnes']);
  if (s.cat === 'tanker') rows.push(['Likely cargo', s.length >= 220 ? 'Crude oil or fuel oil (typical for this size)' : 'Oil products, chemicals or gas (cannot be told apart from broadcasts)']);
  var note = (c.basis === 'own' ? 'Empty and full draught are the ship\'s own lightest and deepest over ' + META.historyDays + ' days.' : 'This ship showed only one loading state, so empty and full draught come from ships of its length.') +
    ' Draught is typed in by the crew and can be stale or wrong.' + (c.tonnes ? ' Tonnes come from hull dimensions with standard coefficients and are not checked against cargo records.' : '');
  return section('On board', 'Estimate', facts(rows) + '<p class="note">' + note + '</p>' + cargoCalc(s));
}
function showOutflow() {
  var o = META && META.outflow; if (!o || !o.perDay.length) return;
  var T = o.total, mid = (T.lo + T.hi) / 2, weekly = o.perDay.length > 45, rowsIn = o.perDay;
  if (weekly) {   // long histories: one bar per week, as the daily average of that week
    rowsIn = [];
    for (var i0 = 0; i0 < o.perDay.length; i0 += 7) { var wk = o.perDay.slice(i0, i0 + 7), acc = [wk[0][0], 0, 0, 0, 0, 0, 0];
      wk.forEach(function (r) { for (var j = 1; j <= 6; j++) acc[j] += r[j] / wk.length; }); rowsIn.push(acc); }
  }
  var max = Math.max.apply(null, rowsIn.map(function (r) { return r[4]; }));
  var html = facts([['Period', o.perDay[0][0] + ' to ' + o.perDay[o.perDay.length - 1][0]], ['Tankers leaving', T.n + ' (' + T.laden + ' more than half full)'],
    ['Cargo carried out', kt(T.lo) + ' to ' + kt(T.hi)], ['Per day', kt(T.lo / T.days) + ' to ' + kt(T.hi / T.days)],
    ['As barrels per day', '~' + (mid / T.days * 7.3 / 1e6).toFixed(1) + ' million (if all were crude)'],
    ['On US-sanctioned tankers', kt(T.listed) + ' (' + Math.round(100 * T.listed / mid) + '%)'], ['On unlisted look-alikes', kt(T.alike) + ' (' + Math.round(100 * T.alike / mid) + '%)']]);
  var bars = rowsIn.map(function (r) { var m = (r[3] + r[4]) / 2, w = function (x) { return (100 * x / max).toFixed(1) + '%'; };
    return '<div class="flow"><span>' + esc(r[0].slice(5)) + '</span><s><u class="l" style="width:' + w(r[5]) + '"></u><u class="a" style="width:' + w(r[6]) + '"></u><u style="width:' + w(Math.max(0, m - r[5] - r[6])) + '"></u></s><em>' + Math.round(m / 1000) + '</em></div>'; }).join('');
  html += section(weekly ? 'Cargo leaving per day, by week' : 'Cargo leaving per day', weekly ? 'Thousand tonnes a day · week starting' : 'Thousand tonnes', '<p class="note"><i class="k l"></i>US-sanctioned <i class="k a"></i>look-alike <i class="k"></i>other tankers</p>' + bars);
  html += section('How this is counted', '', '<p class="note">Tankers over 90 m crossing west out of the Skagerrak after being seen in the southern Baltic approaches within five days. Cargo is estimated from each ship\'s broadcast draught and hull size; it covers oil, products, chemicals and gas together, and is not checked against cargo records. Look-alikes are unlisted tankers the sanctions model scores at 25% or more.</p>');
  map.getSource('sel').setData(EMPTY); map.getSource('past').setData(EMPTY);
  document.getElementById('swatch').style.background = TYPES.tanker.color;
  document.getElementById('pname').textContent = 'Tanker outflow from the Baltic';
  document.getElementById('psub').textContent = 'Estimated from broadcasts · ' + T.days + ' days';
  var body = document.getElementById('pbody'); body.innerHTML = html; body.scrollTop = 0;
  showPhoto(null); document.getElementById('panel').classList.add('open');
}
document.getElementById('flow').onclick = showOutflow;

// ---------- Daily brief: the ships an analyst should look at first, ranked from the estimates already made ----------
function showBrief() {
  if (!META || !ships.length) return;
  var est = ships.filter(function (v) { return v.est; });
  var row = function (v, right, sub) { return '<button type="button" class="row link" data-id="' + v.id + '"><span><i style="background:' + TYPES[v.cat].color + '"></i>' + esc(label(v)) + (sub ? '<small> · ' + esc(sub) + '</small>' : '') + '</span><em>' + esc(right) + '</em></button>'; };
  var none = '<p class="note">None on this day.</p>';
  var list = function (arr, f, keep) { return arr.length ? arr.slice(0, keep).map(f).join('') + (arr.length > keep ? '<p class="note">and ' + (arr.length - keep) + ' more</p>' : '') : none; };
  var load = function (v) { var c = v.est.cargo; return c ? c.state + (c.tonnes && c.tonnes[1] >= 1000 ? ', ' + Math.round(c.tonnes[0] / 1000) + ' to ' + Math.round(c.tonnes[1] / 1000) + ' thousand t' : '') : 'load unknown'; };
  var hoursOf = function (v) { var m = /for at least (\d+) h/.exec(v.est.activity || ''); return m ? +m[1] : 0; };

  var listed = est.filter(function (v) { return v.est.sanction; });
  var alike = est.filter(function (v) { return v.est.risk && !v.est.sanction && v.est.risk.p >= 0.15; }).sort(function (x, y) { return y.est.risk.p - x.est.risk.p; });
  var odd = est.filter(function (v) { return v.est.declared && v.est.declared.fits === false && (v.cat === 'tanker' || v.cat === 'cargo'); }).sort(function (x, y) { return x.est.declared.p - y.est.declared.p; });
  var idle = est.filter(function (v) { return v.cat === 'tanker' && /^Stationary offshore/.test(v.est.activity || '') && hoursOf(v) >= 24; }).sort(function (x, y) { return hoursOf(y) - hoursOf(x); });
  var seen = {}, groups = [];
  est.forEach(function (v) { if (v.cat !== 'military' || !v.est.company || seen[v.mmsi]) return;
    var now = v.est.company.filter(function (c) { return c.now; }); if (!now.length) return;
    seen[v.mmsi] = 1; now.forEach(function (c) { seen[c.mmsi] = 1; }); groups.push([v, now]); });
  var mil = est.filter(function (v) { return v.cat === 'military' && v.est.to && v.last.sog > 3; });

  var html = facts([['Day', META.day], ['History behind the estimates', META.historyDays + ' days'], ['Sanctioned tankers present', listed.length], ['Unlisted look-alikes', META.public ? META.public.alike : alike.length],
    ['Destinations that do not fit', odd.length], ['Warships in company', groups.length ? groups.length + ' group' + (groups.length > 1 ? 's' : '') : 0]]);
  html += section('Sanctioned tankers present', 'Load', list(listed, function (v) { return row(v, load(v), String(v.est.sanction.programme || '').split('] [').join(', ')); }, 12)
    + '<p class="note">Matched by IMO number against the US Treasury list only.</p>');
  if (META.public) html += section('Unlisted tankers that resemble them', 'Count', '<p class="note">' + META.public.alike + ' unlisted tankers score 15% or more on the sanctions-resemblance model. Their names and scores are withheld on the public site: a resemblance is not evidence of wrongdoing.</p>');
  else html += section('Unlisted tankers that resemble them', 'Probability', list(alike, function (v) { return row(v, pc(v.est.risk.p), load(v)); }, 10)
    + '<p class="note">Cross-validated probability of being on the US list, 15% or more. The average tanker here scores ' + pc(alike.length ? alike[0].est.risk.base : (META.risk && META.risk.base) || 0.03) + '.</p>');
  html += section('Broadcast destination does not fit behaviour', 'Fit', list(odd, function (v) { return row(v, pc(v.est.declared.p), '"' + v.est.declared.text + '" usually means ' + v.est.declared.means); }, 10)
    + '<p class="note">Fit is the probability the track-based estimate gives to the place the broadcast text usually means.</p>');
  html += section('Tankers stationary offshore over a day', 'Stationary', list(idle, function (v) { return row(v, hoursOf(v) + ' h', load(v)); }, 10));
  html += section('Warships sailing in company now', 'Together', list(groups, function (g) { return row(g[0], g[1][0].hours + ' h', 'with ' + g[1].map(function (c) { return c.name || 'MMSI ' + c.mmsi; }).join(', ')); }, 8));
  html += section('Warships under way', 'Most likely destination', list(mil, function (v) { return row(v, pc(v.est.to[0][1]), v.est.to[0][0]); }, 12));
  map.getSource('sel').setData(EMPTY); map.getSource('past').setData(EMPTY);
  document.getElementById('swatch').style.background = '#e8e8ea';
  document.getElementById('pname').textContent = 'Daily brief';
  document.getElementById('psub').textContent = 'What to look at first · ' + META.day;
  var body = document.getElementById('pbody'); body.innerHTML = html; body.scrollTop = 0;
  Array.prototype.forEach.call(body.querySelectorAll('[data-id]'), function (b) { b.onclick = function () { var v = ships[+b.getAttribute('data-id')]; hidden[v.cat] = false; buildLegend(); refresh(); select(v.id); }; });
  showPhoto(null); document.getElementById('panel').classList.add('open');
}
document.getElementById('brief').onclick = showBrief;

// ---------- Hypothetical contact: estimates from the month of tracks (fitted in tools/build-estimates.js) ----------
var CM = null;
fetch('data/contact.json').then(function (r) { return r.json(); }).then(function (d) { CM = d; if (contact && document.getElementById('pname').textContent === 'Hypothetical contact') select(-1); }).catch(function () {});
var SECTORS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
function bearingTo(a, b) { var r = Math.PI / 180; return (Math.atan2((b[0] - a[0]) * Math.cos(a[1] * r), b[1] - a[1]) / r + 360) % 360; }
function shareRows(o, keep) {
  var t = 0, k; for (k in o) t += o[k]; if (!t) return [];
  var rows = Object.keys(o).map(function (k) { return [CM.labels[k], o[k] / t]; }).sort(function (a, b) { return b[1] - a[1]; });
  var top = rows.slice(0, keep), rest = rows.slice(keep).reduce(function (a, r) { return a + r[1]; }, 0);
  if (rest > 0.005) top.push(['Elsewhere', rest]); return top;
}
function cmPresence(at) {
  var cx = Math.floor(at[0] / 0.1), cy = Math.floor(at[1] / 0.05), c = [0, 0, 0, 0], n = 0, stopped = 0, raw = 0;
  CM.kernel.forEach(function (k) { var a = CM.cells[(cx + k[0]) + ':' + (cy + k[1])]; if (!a) return;
    for (var i = 0; i < 4; i++) { var x = a[2 * i] + a[2 * i + 1]; c[i] += k[2] * x; n += k[2] * x; stopped += k[2] * a[2 * i + 1]; raw += x; } });
  var bs = CM.base.slice(0, 4).reduce(function (a, b) { return a + b; }, 0);
  var rows = c.map(function (x, i) { return [TYPES[CM.cats[i]].one, (x + CM.prior * CM.base[i] / bs) / (n + CM.prior)]; }).sort(function (a, b) { return b[1] - a[1]; });
  return { rows: rows, visits: raw, stopped: n ? stopped / n : null };
}
function cmFlow(at) {
  var cx = Math.floor(at[0] / 0.1), cy = Math.floor(at[1] / 0.05), sec = [], s;
  for (s = 0; s < 8; s++) sec.push({ n: 0, to: {}, from: {} });
  CM.kernel.forEach(function (k) { var row = CM.flows[(cx + k[0]) + ':' + (cy + k[1])]; if (!row) return;
    for (var s = 0; s < 8; s++) { var f = row[s]; if (!f) continue; var i;
      for (i = 0; i < f[0].length; i += 2) { sec[s].to[f[0][i]] = (sec[s].to[f[0][i]] || 0) + k[2] * f[0][i + 1]; sec[s].n += k[2] * f[0][i + 1]; }
      for (i = 0; i < f[1].length; i += 2) sec[s].from[f[1][i]] = (sec[s].from[f[1][i]] || 0) + k[2] * f[1][i + 1]; } });
  var total = sec.reduce(function (a, x) { return a + x.n; }, 0), to = {}, from = {};
  sec.forEach(function (x) { var k; for (k in x.to) to[k] = (to[k] || 0) + x.to[k]; for (k in x.from) from[k] = (from[k] || 0) + x.from[k]; });
  var heads = sec.map(function (x, s) { return { s: s, share: total ? x.n / total : 0 }; }).sort(function (a, b) { return b.share - a.share; }).filter(function (h) { return h.share >= 0.15; }).slice(0, 2);
  heads.forEach(function (h) { var o = {}; [[h.s, 1], [(h.s + 1) % 8, 0.3], [(h.s + 7) % 8, 0.3]].forEach(function (p) { var x = sec[p[0]].to; for (var k in x) o[k] = (o[k] || 0) + p[1] * x[k]; }); h.rows = shareRows(o, 3); });
  return { n: total, to: shareRows(to, 3), from: shareRows(from, 3), heads: heads };
}
// Ships that stopped broadcasting while under way, ranked by how well the contact's position fits where
// ships with that last speed and course are usually found after that long (fitted motion model).
function cmCandidates(at, now) {
  var M = CM.motion, out = [], total = 0;
  ships.forEach(function (v) {
    var l = v.last, hrs = (now - l.t) / 3600; if (!(hrs >= 0.33 && hrs <= 16) || l.sog == null || l.sog < M.minKn || l.cog == null || l.cog >= 360) return;
    var b = 0, i; for (i = 1; i < M.hours.length; i++) if (Math.abs(Math.log(hrs / M.hours[i])) < Math.abs(Math.log(hrs / M.hours[b]))) b = i;
    var reach = l.sog * hrs, d = nm(v.at, at), r = d / reach; if (r >= M.rBins * M.rStep) return;
    var th = d < 0.05 ? 0 : Math.abs(((bearingTo(v.at, at) - l.cog + 540) % 360) - 180);
    var bin = Math.floor(r / M.rStep) * M.tBins + Math.min(M.tBins - 1, Math.floor(th / M.tStep)), dens = M.dens[b][bin] / (reach * reach), tail = M.tail[b][bin];
    if (dens > 0 && tail >= 0.02) { out.push({ s: v, hrs: hrs, d: d, dens: dens, tail: tail }); total += dens; }
  });
  out.forEach(function (c) { c.p = c.dens / total; });
  return out.sort(function (a, b) { return b.p - a.p; });
}
function pc(x) { return Math.round(x * 100) + '%'; }
function contactEstimates(at, now) {
  if (!CM) return section('Estimates', '', '<p class="note">Loading the traffic model…</p>');
  var T = CM.tests, pr = cmPresence(at), fl = cmFlow(at), html = '';
  if (pr.visits < 5) html += section('What is it', '', '<p class="note">Almost no transponder-carrying ship passed within about 5 nm of here in ' + CM.days + ' days (' + pr.visits + ' visits). A ship here is off the usual lanes, which is itself worth a look.</p>');
  else html += section('What is it', 'Probability', bars(pr.rows) + '<p class="note">Share of the ' + pr.visits.toLocaleString('en-GB') + ' ship visits within about 5 nm of here over ' + CM.days + ' days. Covers tankers, cargo, passenger and military vessels only; fishing boats and small craft are not in the model. On vessels held back for testing this beat the area-wide average only slightly (log loss ' + T.presence.logLoss + ' against ' + T.presence.baseLogLoss + ').</p>');
  if (pr.stopped != null && pr.visits >= 5) html += section('Likely activity', 'Probability', bars([['Under way', 1 - pr.stopped], ['Stationary (anchored, waiting or berthed)', pr.stopped]].sort(function (a, b) { return b[1] - a[1]; })));
  if (fl.n >= 5) {
    var body = bars(fl.to);
    fl.heads.forEach(function (h) { body += '<p class="note">If heading ' + SECTORS[h.s] + ' (' + pc(h.share) + ' of passages here)</p>' + bars(h.rows); });
    html += section('Going next', 'Probability', body + '<p class="note">From ' + Math.round(fl.n) + ' weighted voyages through this spot. Tested on ' + T.flow.voyages.toLocaleString('en-GB') + ' held-out voyages: right first time ' + pc(T.flow.pos1) + ' from position alone and ' + pc(T.flow.dir1) + ' once the heading is known (top three ' + pc(T.flow.dir3) + '); always naming the busiest destination scores ' + pc(T.flow.base) + '.</p>');
    if (fl.from.length) html += section('Coming from', 'Probability', bars(fl.from));
  } else html += section('Going next', '', '<p class="note">Too few recorded voyages through this spot to estimate.</p>');
  var cands = cmCandidates(at, now), body2;
  if (!cands.length) body2 = '<p class="note">No ship that stopped broadcasting while under way in the last 16 hours could plausibly have reached this position.</p>';
  else {
    body2 = cands.slice(0, 6).map(function (c) { return '<button type="button" class="row link" data-id="' + c.s.id + '"><span><i style="background:' + TYPES[c.s.cat].color + '"></i>' + esc(label(c.s)) + ' · silent ' + c.hrs.toFixed(1) + ' h · ' + c.d.toFixed(0) + ' nm away</span><em>' + (c.p < 0.005 ? '<1%' : pc(c.p)) + '</em></button>'; }).join('');
    var h = cands[0].hrs, t = T.reid.reduce(function (a, b) { return Math.abs(Math.log(h / b.hours)) < Math.abs(Math.log(h / a.hours)) ? b : a; });
    body2 += '<p class="note">' + cands.length + ' ship' + (cands.length > 1 ? 's' : '') + ' in reach. Percentages assume the contact is one of them; it may be a vessel that never broadcast. Tested by silencing real ships and asking the model to pick them out of about ' + t.candidates + ' moving ships: after ' + t.hours + ' h the right ship came first ' + pc(t.top1) + ' of the time and in the top three ' + pc(t.top3) + ' (' + t.n.toLocaleString('en-GB') + ' trials).</p>';
  }
  html += section('Which known vessel could it be', 'Probability', body2);
  html += section('Method', '', calc([
    '<p class="k1">1 · Type of ship (Dirichlet–multinomial posterior)</p>',
    eq('P(type i | here) = (Σ<sub>c</sub> κ<sub>c</sub> n<sub>i,c</sub> + α π<sub>i</sub>) / (Σ<sub>c</sub> κ<sub>c</sub> n<sub>c</sub> + α), &nbsp; α = ' + CM.prior),
    '<p class="note">n<sub>i,c</sub> counts ship-days of type i in each 0.1° × 0.05° cell c of the 3 × 3 block around the point, with kernel weights κ<sub>c</sub>; π<sub>i</sub> is the area-wide share. α was fitted on half the ships by log loss and tested on the other half (' + T.presence.logLoss + ' against ' + T.presence.baseLogLoss + ' for the area-wide share).</p>',
    '<p class="k1">2 · Where it goes next</p>',
    eq('P(d | here, heading h) ∝ Σ<sub>c</sub> κ<sub>c</sub> [N<sub>c,h</sub>(d) + 0.3 N<sub>c,h±45°</sub>(d)]'),
    '<p class="k1">3 · Which silent ship (Bayes with an empirical motion model)</p>',
    eq('P(j | contact) = g<sub>t</sub>(r<sub>j</sub>, θ<sub>j</sub>) / R<sub>j</sub>² ÷ Σ<sub>k</sub> g<sub>t</sub>(r<sub>k</sub>, θ<sub>k</sub>) / R<sub>k</sub>², &nbsp; R<sub>j</sub> = v<sub>j</sub> t<sub>j</sub>, &nbsp; r<sub>j</sub> = d<sub>j</sub> / R<sub>j</sub>'),
    '<p class="note">g<sub>t</sub> is the measured density of where ships actually were after t hours, as a multiple r of the distance their last speed would carry them and an angle θ off their last course, from ' + (CM.motion.n || []).reduce(function (a, v) { return a + v; }, 0).toLocaleString('en-GB') + ' pairs of positions (a report, and the same ship 0.5 to 12 h later), binned by r in steps of ' + CM.motion.rStep + ' and θ in steps of ' + CM.motion.tStep + '°, with add-0.05 smoothing per bin. Dividing by R² turns it into a density per square mile, so a slow ship close by and a fast ship far away are compared fairly. Every candidate starts equally likely. The 90% region of g<sub>t</sub> contained the ship ' + pc(Math.min.apply(null, T.coverage.map(function (c) { return c.in90; }))) + ' to ' + pc(Math.max.apply(null, T.coverage.map(function (c) { return c.in90; }))) + ' of the time on held-out gaps.</p>'
  ]));
  return html;
}

// Only vessels whose last report is within 30 minutes of the reference time count as nearby.
function neighbours(at, selfId, radius, refT) {
  return ships.map(function (s) { return { s: s, d: nm(at, s.at) }; })
    .filter(function (x) { return x.s.id !== selfId && x.d <= radius && Math.abs(x.s.last.t - refT) <= 1800; })
    .sort(function (a, b) { return a.d - b.d; });
}
function neighbourList(list) {
  if (!list.length) return '<p class="note">None reported.</p>';
  return list.slice(0, 8).map(function (x) {
    return '<button type="button" class="row link" data-id="' + x.s.id + '"><span><i style="background:' + TYPES[x.s.cat].color + '"></i>' + esc(label(x.s)) + '</span><em>' + x.d.toFixed(1) + ' nm</em></button>';
  }).join('') + (list.length > 8 ? '<p class="note">and ' + (list.length - 8) + ' more</p>' : '');
}

function select(id) {
  var s = id === -1 ? contact : ships[id]; if (!s) return;
  var near = nearest(s.at), html = '', name, sub, track = EMPTY;
  map.getSource('sel').setData({ type: 'FeatureCollection', features: [{ type: 'Feature', geometry: { type: 'Point', coordinates: s.at }, properties: {} }] });

  if (id === -1) {
    name = 'Hypothetical contact'; sub = 'No transponder signal · position entered by analyst';
    var endOfDay = Math.max.apply(null, ships.map(function (v) { return v.last.t; }));
    var around = neighbours(s.at, -1, 10, endOfDay);
    html += facts([['Position', fmt(s.at)], ['Nearest feature', near.name], ['Distance to it', near.d.toFixed(1) + ' nm'], ['Vessels within 10 nm at end of day', around.length]]);
    html += section('Reported vessels nearby', 'Distance', neighbourList(around));
    html += contactEstimates(s.at, endOfDay);
  } else {
    name = label(s); sub = TYPES[s.cat].one + (s.shipType && s.cat === 'other' ? ' (' + s.shipType + ')' : '') + ' · ' + flagOf(s);
    var l = s.last, moving = l.sog != null && l.sog > 0.5, hours = s.first ? (l.t - s.first) / 3600 : 0;
    html += facts([['IMO', s.imo], ['MMSI', s.mmsi], ['Call sign', s.callsign], ['Size', s.length ? s.length + ' × ' + (s.width || '?') + ' m' : null],
      ['Position', fmt(s.at)], ['Last seen', utc(l.t)], ['Speed', l.sog != null ? l.sog.toFixed(1) + ' kn' : null], ['Course', l.cog != null ? Math.round(l.cog) + '°' : null],
      ['Draught', s.draught ? s.draught + ' m' : null], ['Status as broadcast', s.nav], ['Destination as broadcast', s.dest], ['Cargo class', s.cargoType],
      ['Nearest feature', near.name], ['Distance to it', near.d.toFixed(1) + ' nm']]);
    if (typeof liveSection === 'function') html += liveSection(s);
    html += '<!--risk-->';
    if (s.track && s.track.length > 1) {
      track = { type: 'Feature', geometry: { type: 'LineString', coordinates: s.track.map(function (p) { return [p[0], p[1]]; }).concat([s.at]) }, properties: {} };
      html += section('Track on this day', '', '<div>' + hours.toFixed(1) + ' hours in coverage, ' + (moving ? 'under way at last report' : 'stationary at last report') + '.</div>');
    }
    html += section('Vessels within 5 nm at that time', 'Distance', neighbourList(neighbours(s.at, s.id, 5, l.t)));
    html += estimates(s) + gapNote(s);
    html = html.replace('<!--risk-->', sanctionSection(s) + riskSection(s) + classSection(s));
    html += cargoSection(s);
  }
  map.getSource('past').setData(track);
  document.getElementById('swatch').style.background = TYPES[s.cat].color;
  document.getElementById('pname').textContent = name;
  document.getElementById('psub').textContent = sub;
  var body = document.getElementById('pbody'); body.innerHTML = html; body.scrollTop = 0;
  Array.prototype.forEach.call(body.querySelectorAll('[data-id]'), function (b) { b.onclick = function () { var v = ships[+b.getAttribute('data-id')]; hidden[v.cat] = false; buildLegend(); refresh(); select(v.id); }; });
  showPhoto(s);
  document.getElementById('panel').classList.add('open');
  map.easeTo({ center: s.at, zoom: Math.max(map.getZoom(), 7), padding: { right: window.innerWidth > 900 ? 390 : 0 }, duration: 900 });
}
function closePanel() {
  document.getElementById('panel').classList.remove('open');
  ['past', 'sel'].forEach(function (k) { map.getSource(k).setData(EMPTY); });
}
document.getElementById('close').onclick = closePanel;

// ---------- Controls ----------
function setPlacing(on) { placing = on; var b = document.getElementById('place'); b.classList.toggle('on', on); b.textContent = on ? 'Click the sea to place it' : 'Place a contact'; map.getCanvas().style.cursor = on ? 'crosshair' : ''; }
document.getElementById('place').onclick = function () { setPlacing(!placing); };

function buildLegend() {
  var el = document.getElementById('legend'); el.innerHTML = '';
  LEGEND.forEach(function (t) {
    var b = document.createElement('button'); b.type = 'button'; b.className = hidden[t] ? 'off' : ''; b.setAttribute('aria-pressed', !hidden[t]);
    b.innerHTML = '<i style="background:' + TYPES[t].color + '"></i><span>' + TYPES[t].label + '</span><span class="n">' + ships.filter(function (s) { return s.cat === t && (typeof LIVE === 'undefined' || !LIVE.on || s.liveT >= Date.now() / 1000 - 1800); }).length.toLocaleString() + '</span>';
    b.onclick = function () { hidden[t] = !hidden[t]; buildLegend(); refresh(); };
    el.appendChild(b);
  });
}

var q = document.getElementById('q'), results = document.getElementById('results');
q.oninput = function () {
  var v = q.value.trim().toLowerCase(); results.innerHTML = '';
  if (v.length < 2) { results.style.display = 'none'; return; }
  var hits = ships.filter(function (s) { return (s.name || '').toLowerCase().indexOf(v) >= 0 || String(s.imo || '').indexOf(v) === 0 || String(s.mmsi).indexOf(v) === 0; }).slice(0, 7);
  hits.forEach(function (s) {
    var b = document.createElement('button'); b.type = 'button';
    b.innerHTML = '<span>' + esc(label(s)) + '</span><small>' + TYPES[s.cat].one + ' · ' + esc(flagOf(s)) + '</small>';
    b.onclick = function () { results.style.display = 'none'; q.value = label(s); hidden[s.cat] = false; buildLegend(); refresh(); select(s.id); };
    results.appendChild(b);
  });
  results.style.display = hits.length ? 'block' : 'none';
};
