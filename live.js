// ---------- Live mode ----------
// Real-time ship broadcasts from Open Waters AIS (https://openwaters.io/ais/), a community AIS network that
// allows anonymous browser connections, so live mode needs no server and no key and works on a static host.
// Live positions replace the archive positions; estimates that depend on a ship's history (sanctions
// resemblance, cargo range, usual port) still come from the 121-day build, and the destination is re-estimated
// from the live position and heading with the same traffic-flow model the contact tool uses.
var LIVE = { on: false, ws: null, idx: null, n: 0, dirty: false, timer: null, retry: 0, since: 0, attrib: {}, sanctions: null };
var LIVE_URL = 'wss://ais.openwaters.io/v1/stream';
var LIVE_BOX = [[53.5, 3, 59.5, 16]];   // lat/lon box of the study area; Open Waters allows up to 100 square degrees anonymously
var LIVE_TYPES = { PositionReport: 1, StandardClassBPositionReport: 1, ExtendedClassBPositionReport: 1, ShipStaticData: 1, StaticDataReport: 1 };

// AIS ship-type code (ITU-R M.1371) to the categories used on the map
function aisCat(code) {
  code = +code;
  if (code === 35) return 'military';
  if (code >= 80 && code <= 89) return 'tanker';
  if (code >= 70 && code <= 79) return 'cargo';
  if (code >= 60 && code <= 69) return 'passenger';
  if (code === 30) return 'fishing';
  return 'other';
}
function aisText(x) { return x == null ? null : String(x).replace(/@+$/g, '').replace(/\s+/g, ' ').trim() || null; }

function liveStart() {
  if (LIVE.on || !ships.length) return;
  LIVE.on = true; LIVE.since = Date.now() / 1000; LIVE.idx = {};
  ships.forEach(function (v) { LIVE.idx[v.mmsi] = v; v._arch = { last: v.last, at: v.at, dest: v.dest, draught: v.draught }; });
  if (!LIVE.sanctions) fetch('data/sanctions.json').then(function (r) { return r.json(); }).then(function (d) { LIVE.sanctions = d; }).catch(function () {});
  document.getElementById('live').classList.add('on');
  liveConnect();
  LIVE.timer = setInterval(liveTick, 2000);
  closePanel(); refresh(); buildLegend(); liveStatus();
}
function liveStop() {
  if (!LIVE.on) return;
  LIVE.on = false; clearInterval(LIVE.timer);
  if (LIVE.ws) { LIVE.ws.onclose = null; LIVE.ws.close(); LIVE.ws = null; }
  ships = ships.filter(function (v) { return !v.live; });   // live-only ships were appended, so archive ids stay valid
  ships.forEach(function (v) { if (v._arch) { v.last = v._arch.last; v.at = v._arch.at; v.dest = v._arch.dest; v.draught = v._arch.draught; } delete v.liveT; delete v._arch; });
  document.getElementById('live').classList.remove('on');
  buildLegend(); refresh(); closePanel();
  if (META) document.getElementById('source').textContent = 'Real ship broadcasts, ' + META.day + ', Danish waters · ' + META.historyDays + ' days of history';
}
function liveConnect() {
  var ws = new WebSocket(LIVE_URL); LIVE.ws = ws;
  ws.onopen = function () { LIVE.retry = 0; ws.send(JSON.stringify({ type: 'subscribe', bbox: LIVE_BOX })); liveStatus(); };
  ws.onmessage = function (m) {
    var handle = function (txt) { var ev; try { ev = JSON.parse(txt); } catch (e) { return; } if (ev.type === 'event') liveEvent(ev); else if (ev.type === 'error') liveStatus('Feed error: ' + String(ev.error || '').slice(0, 80)); };
    if (typeof m.data === 'string') handle(m.data); else if (m.data && m.data.text) m.data.text().then(handle);
  };
  ws.onclose = function () {   // reconnect with exponential backoff and jitter
    if (!LIVE.on) return;
    var wait = Math.min(60, Math.pow(2, LIVE.retry++)) * 1000 * (0.75 + Math.random() / 2);
    liveStatus('Connection lost, retrying in ' + Math.round(wait / 1000) + ' s'); setTimeout(function () { if (LIVE.on) liveConnect(); }, wait);
  };
}
function liveEvent(ev) {
  if (!LIVE_TYPES[ev.msg_type] || !/^\d{9}$/.test(String(ev.mmsi))) return;
  var mmsi = String(ev.mmsi), msg = ev.message || {}, v = LIVE.idx[mmsi], t = Date.parse(ev.time) / 1000 || Date.now() / 1000;
  if (ev.attribution) LIVE.attrib[ev.attribution] = 1;
  var isPos = /Position/.test(ev.msg_type) && ev.lat != null && ev.lon != null && Math.abs(ev.lat) <= 90 && Math.abs(ev.lon) <= 180;
  if (!v) {
    if (!isPos) { v = LIVE.idx[mmsi] = { mmsi: mmsi, cat: 'other', live: true, pending: true, track: [], gaps: [], draughts: [], dests: [] }; }
    else { v = LIVE.idx[mmsi] = { mmsi: mmsi, cat: 'other', live: true, track: [], gaps: [], draughts: [], dests: [] }; }
  }
  if (ev.msg_type === 'ShipStaticData') {
    var d = msg.Dimension || {};
    v.name = aisText(msg.Name) || v.name; v.callsign = aisText(msg.CallSign) || v.callsign; v.dest = aisText(msg.Destination) || v.dest;
    if (msg.MaximumStaticDraught > 0) v.draught = msg.MaximumStaticDraught;
    if (msg.ImoNumber > 0) v.imo = v.imo || String(msg.ImoNumber);
    if (d.A + d.B > 0 && !v.length) { v.length = d.A + d.B; v.width = d.C + d.D || v.width; }
    if (v.live && msg.Type) v.cat = aisCat(msg.Type);
    liveSanction(v);
  } else if (ev.msg_type === 'StaticDataReport') {
    var a = msg.ReportA || {}, b = msg.ReportB || {};
    if (a.Valid && a.Name) v.name = aisText(a.Name) || v.name;
    if (b.Valid) { v.callsign = aisText(b.CallSign) || v.callsign; if (v.live && b.ShipType) v.cat = aisCat(b.ShipType); }
  }
  if (isPos) {
    var sog = msg.Sog != null && msg.Sog < 102.2 ? msg.Sog : null, cog = msg.Cog != null && msg.Cog < 360 ? msg.Cog : null, hdg = msg.TrueHeading != null && msg.TrueHeading < 360 ? msg.TrueHeading : null;
    v.last = { t: t, lat: ev.lat, lon: ev.lon, sog: sog, cog: cog, hdg: hdg }; v.at = [ev.lon, ev.lat]; v.liveT = t;
    if (v.pending || (v.live && v.id == null)) { delete v.pending; v.id = ships.length; ships.push(v); }
  }
  LIVE.n++; LIVE.dirty = true;
}
// Exact sanctions match for ships first seen live (archive ships were matched in the build)
function liveSanction(v) {
  var S = LIVE.sanctions; if (!S || !v.live || (v.est && v.est.sanction)) return;
  var hit = v.imo && S.ships[v.imo], via = 'IMO number';
  if (!hit) { for (var k in S.ships) if (S.ships[k].mmsi === v.mmsi) { hit = S.ships[k]; via = 'MMSI'; break; } }
  if (hit) { v.est = v.est || {}; v.est.sanction = { imo: v.imo, listedAs: hit.name, programme: hit.program, via: via, renamed: !!(v.name && hit.name && v.name !== hit.name) }; }
}
function liveTick() {
  if (!LIVE.dirty) return; LIVE.dirty = false;
  refresh(); liveStatus();
  if (Date.now() / 1000 - (LIVE.legendAt || 0) > 10) { LIVE.legendAt = Date.now() / 1000; buildLegend(); }
}
function liveStatus(extra) {
  var cutoff = Date.now() / 1000 - 1800, n = ships.filter(function (v) { return v.liveT && v.liveT >= cutoff; }).length;
  document.getElementById('source').textContent = extra || ('Live · ' + n.toLocaleString() + ' ships reporting in the last 30 min · ' + LIVE.n.toLocaleString() + ' messages · estimates from ' + (META ? META.historyDays : '') + ' days of history');
}
// Destination from the live position and heading: the same flow model as the contact tool (tested on held-out voyages)
function liveFlow(at, cog) {
  if (!CM) return null;
  var cx = Math.floor(at[0] / 0.1), cy = Math.floor(at[1] / 0.05), sector = cog == null ? null : Math.round(cog / 45) % 8, to = {}, n = 0;
  CM.kernel.forEach(function (k) {
    var row = CM.flows[(cx + k[0]) + ':' + (cy + k[1])]; if (!row) return;
    for (var s = 0; s < 8; s++) {
      var f = row[s]; if (!f) continue; var w = k[2];
      if (sector != null) { var d = Math.min((s - sector + 8) % 8, (sector - s + 8) % 8); w = d === 0 ? w : d === 1 ? w * 0.3 : 0; }
      if (!w) continue;
      for (var i = 0; i < f[0].length; i += 2) { to[f[0][i]] = (to[f[0][i]] || 0) + w * f[0][i + 1]; n += w * f[0][i + 1]; }
    }
  });
  return { n: n, rows: shareRows(to, 3), sector: sector };
}
function liveSection(s) {
  if (!s.liveT) return '';
  var ago = Math.max(0, Date.now() / 1000 - s.liveT), when = ago < 90 ? Math.round(ago) + ' s ago' : Math.round(ago / 60) + ' min ago';
  var html = '<div>Position received ' + when + '.</div>';
  var moving = s.last.sog != null && s.last.sog > 3, fl = moving ? liveFlow(s.at, s.last.cog) : null;
  if (fl && fl.n >= 5) {
    var T = CM.tests.flow;
    html += '<p class="note" style="margin:10px 0 4px">Going next, from its live position' + (fl.sector != null ? ' heading ' + SECTORS[fl.sector] : '') + '</p>' + bars(fl.rows) +
      '<p class="note">From ' + Math.round(fl.n) + ' past voyages through this spot in that direction. On held-out voyages this was right first time ' + pc(T.dir1) + ' and in the top three ' + pc(T.dir3) + '.</p>' +
      calc([eq('P(d | cell, heading h) = Σ<sub>c</sub> κ<sub>c</sub> [N<sub>c,h</sub>(d) + 0.3 N<sub>c,h±45°</sub>(d)] / Σ<sub>d′</sub> (same)'),
        '<p class="note">N<sub>c,h</sub>(d) counts past voyages that crossed grid cell c (0.1° × 0.05°) in heading sector h and ended at d; κ<sub>c</sub> are the 3 × 3 kernel weights; neighbouring 45° sectors count 0.3. Heading sector h = round(course / 45°) mod 8.</p>']);
  }
  if (!s.live && s.est) html += '<p class="note">The other estimates below come from its history up to ' + esc(META ? META.day : '') + '.</p>';
  if (s.live) html += '<p class="note">First seen live, so there is no history for it in the 121-day build: only live position, broadcast details and an exact sanctions-list check.</p>';
  var by = Object.keys(LIVE.attrib).join(' ');
  html += '<p class="note">Live data: Open Waters AIS (openwaters.io/ais)' + (/aisstream/i.test(by) ? ', including aisstream.io' : '') +
    (/BarentsWatch/i.test(by) ? ' and BarentsWatch (Norwegian Coastal Administration, NLOD licence)' : '') + '.</p>';
  return section('Live', 'Real time', html);
}
document.getElementById('live').onclick = function () { if (LIVE.on) liveStop(); else liveStart(); };
// Open with #live in the address to start in live mode
(function autoLive() { if (location.hash !== '#live') return; var w = setInterval(function () { if (ships.length) { clearInterval(w); liveStart(); } }, 500); })();
