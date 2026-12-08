# Vessel Intel: maritime awareness for the Danish straits and western Baltic

**Live demo:** [elliotbmtx.github.io/vessel-intel](https://elliotbmtx.github.io/vessel-intel/) · [live mode](https://elliotbmtx.github.io/vessel-intel/#live) (real-time ship positions)

Vessel Intel is a browser-based tool that turns raw ship-transponder (AIS) broadcasts into answers an analyst can act on: where a ship is going, how likely that is to be right, whether a tanker looks like the sanctioned "shadow fleet", how much oil is leaving the Baltic, which warships are sailing together, and what an unidentified radar contact most probably is. Every probability shown is produced by a fitted model and then **tested on data the model never saw**, and every panel can open the exact formula and numbers behind the figure.

It covers the Skagerrak, Kattegat, the Belts and the Øresund. Every tanker leaving the Baltic for the Atlantic passes through these waters, including Russian crude exports.

<!-- Add a screenshot saved as docs/screenshot.png, then delete this line and the two comment marks around the next line:
![Screenshot of the globe with ship positions and an open vessel panel](docs/screenshot.png)
-->

---

## Why this matters for defence and security work

| Operational question | What the tool gives you | How far you can trust it (held-out test) |
|---|---|---|
| Where is this ship going? | Ranked destinations with probabilities | First choice right **77.7%**, top three **91.4%** (10,783 voyages) |
| Where is this *warship* going? | Separate model tuned on military voyages only | First choice **48.0%** (95% CI 43.8–52.3%), top three **70.6%** (531 voyages) |
| Does this tanker resemble the sanctioned shadow fleet? | Cross-validated probability plus the traits driving it | AUC **0.966**; 13 of the top 25 are actually listed (base rate 2.9%) |
| How much oil is leaving the Baltic, and how much on sanctioned hulls? | Daily and weekly tonnage from draught physics | 47–53 Mt over 121 days; **6%** on US-listed tankers |
| What is that unidentified contact? | Likely ship type, likely destination, and which ship that went quiet it could be | Right ship named first **72%** of the time one hour after it went silent |
| Which warships are operating together? | Detected "in company" pairs and groups | Rule-based, with stated thresholds |
| What changed today? | A one-click **Daily brief** | Each line links to the ship |

It follows the pattern used by intelligence platforms such as Palantir Gotham/Foundry, Windward and Kpler: **fuse open sources → estimate the unknowns → quantify the uncertainty → explain the reasoning → put it in front of an analyst on a map**. There is no LLM in the loop. Every number comes from a stated formula and can be reproduced.

### Design principles
1. **Every probability is tested out of sample.** Models are tuned on one half of the ships (split by MMSI parity) and scored on the other half. The sanctions model uses repeated cross-validation, so no ship scores itself.
2. **Calibration, not just accuracy.** The tool checks whether a stated 70% comes true about 70% of the time, and the write-up shows the bands where it does not.
3. **Explainable by default.** Every estimate has a "How this was calculated" drop-down with the formula, the inputs for that ship and the result.
4. **Negative results are reported.** Ideas that did not improve the held-out score were switched off, and the write-up says so.
5. **Careful with accusations.** A statistical resemblance to sanctioned ships is not evidence of wrongdoing. The public site withholds the per-ship scores of ships that are not on a list and shows only aggregate counts.

---

## What it does

- **Globe map** of every vessel broadcasting in the area (MapLibre with Sentinel-2 satellite imagery), with categories (military, tanker, cargo, passenger, fishing, other) shown as co-equal layers.
- **Vessel panel**: identity, size, course and speed, broadcast destination, track, nearby vessels, ship photo, warship class and role (from a reference table), and every estimate below.
- **Live mode** (`Live` button or `#live`): real-time positions from the Open Waters AIS community network, straight into the browser with no server or key. Ships under way get a fresh destination estimate from their live position and heading.
- **Place a contact**: drop a point anywhere to get what kind of ship is most likely there, where it is probably heading, and which recently silent vessels could plausibly have reached it.
- **Tanker outflow**: oil leaving the Baltic per day or week, split into US-sanctioned, look-alike and other tankers.
- **Daily brief**: sanctioned tankers present, look-alikes (count only on the public site), destinations that contradict behaviour, tankers loitering offshore more than 24 h, warships in company, and warships under way with their most likely destination.

---

## The estimates and how each is made

The full formulas, parameter values and test results are in **[METHODS.md](METHODS.md)**. This section is a summary.

### 1. Destination: a consensus of four kinds of evidence
For a ship under way, four independent sources each give a probability distribution over destinations:

| Source | Evidence | Reliability weight |
|---|---|---|
| **Lane analogues** | Past voyages by *any* ship that passed within 3 nm on a course within 30°, weighted up when they share this ship's origin, type, size, draught, flag (navies) or are its own | λ = n/(n+5) |
| **Own route** | This ship's earlier voyages from the same port | w·n/(n+2) |
| **Habit** | This ship's earlier destinations from anywhere | w·n/(n+5) |
| **Declared destination** | Where past ships broadcasting the same destination text actually ended up | w·n/(n+5) |

The **consensus** is a reliability-weighted mixture, P(d) = Σ λₛ Pₛ(d) / Σ λₛ. Each source's weight grows with how much evidence it has (a shrinkage weight n/(n+k)), so a source with only two data points cannot dominate. The similarity weights in the lane model are multiplicative (ω = Πθ_f for each matching feature) and were chosen by grid search on the tuning half. The mixture is then **calibrated** by power sharpening, P ∝ q^γ, with γ fitted by log loss in four confidence bands. On held-out voyages this lowered log loss from 0.798 to 0.725 and the Brier score from 0.328 to 0.311. Reported accuracy carries 95% **Wilson score intervals**.

### 2. Sanctions resemblance: regularised logistic regression
For each tanker over 90 m: logit P(listed) = β₀ + Σ βⱼ zⱼ over 12 standardised behavioural features. The features are flag risk (empirical-Bayes encoded), size, Russian oil-port destinations, vague or withheld destinations, far-east or Suez destinations, flag-of-convenience watch list, AIS silences inside shore coverage, identity inconsistencies (names, call signs, invalid IMO check digits, shared IMOs), offshore loitering, military vessel alongside, use of the eastern Baltic route, and no port call. It is fitted with an L2 (ridge) penalty, with λ chosen by **5 × 5 repeated stratified cross-validation**. The reported figure for each ship is its *out-of-fold* probability. Labels come from IMO matches against the **US Treasury OFAC SDN list**. Results: AUC 0.966 (range 0.964–0.970 across repeats), average precision 0.496 against a 0.029 base rate, and log loss 0.131 → 0.063.

### 3. Cargo on board: draught physics
Load fraction f = (T − T_ballast)/(T_laden − T_ballast), using the ship's own lightest and deepest observed draughts. Where it has shown only one state, the ends come from fleet regressions on length (tankers: T_b = 2.849 + 0.0221 L, R² 0.74; T_l = 3.097 + 0.0431 L, R² 0.80; n = 1,089). Tonnes = 0.95 · f · (1 − k) · 1.025 · C_b · 0.97 L · B · T_l, with block coefficient C_b 0.80–0.85 and lightship share k 0.18–0.13 giving a low–high range.

### 4. Tanker outflow
Tankers over 90 m crossing west through the Skagerrak at 10°E, having been in the southern Baltic approaches within the previous five days. Over 121 days: **1,182 exits (707 laden), 46.9–52.9 million tonnes** (about 3 M barrels a day if all crude), 3.15 Mt (6%) on US-sanctioned tankers and 2.52 Mt (5%) on unlisted look-alikes.

### 5. Hypothetical contact
- **Ship type**: a Dirichlet–multinomial model on a 3 × 3 kernel of 0.1° × 0.05° cells, P(type) = (Σ κ_c n_c,i + α π_i)/(Σ κ_c n_c + α), with α = 512 fitted by log loss (0.818 against 0.916 for the area-wide share).
- **Destination**: the same voyage-flow grid by 45° heading sector (neighbouring sectors weighted 0.3). Right first time 50.7% with heading (42.1% without) against 23.7% for the busiest destination.
- **Which ship could it be**: an empirical motion density g_h(r, θ) built from 13.9 million position pairs, where r is distance as a multiple of speed × time and θ the angle off course. Ships that went silent are ranked by how plausibly they could be at the contact. Re-identification on held-out ships: the right ship is first 72% / in the top three 93% at 1 h, and 52% / 80% at 2 h. The 90% reachable region holds the ship 89–92% of the time.

### 6. Warships in company and activity
Two warships within 2 nm for an hour, or a warship and a merchant ship within 1.5 nm for 90 minutes, both making way and covering at least 5 nm. Activity is read from speed and the nearest of about 95 named ports and anchorages.

---

## Data sources

| Source | Use | Licence or terms |
|---|---|---|
| Danish Maritime Authority AIS archive | 121 days of positions (1 Aug–29 Nov 2026): 7,798 vessels, 79,396 voyages | Free public data, attribution to the DMA |
| Open Waters AIS (openwaters.io) | Live mode | Community network; data includes aisstream.io and BarentsWatch (Norwegian Coastal Administration, NLOD) |
| US Treasury OFAC SDN list | Sanctioned-vessel labels (matched by IMO) | US government, public domain |
| EOX Sentinel-2 cloudless | Satellite base map | CC BY-NC-SA 4.0, contains modified Copernicus data |
| Wikimedia Commons | Ship photos (looked up by name) | Per-image licences, credited in the panel |

Raw AIS files (about 3 GB a day) are reduced to small per-day summaries and deleted. Only derived estimates are published.

---

## Limits (stated plainly)
- Only one sanctions list (US OFAC) is used. EU and UK lists would add labels.
- AIS is self-reported: ships that switch off or spoof are seen only through gaps and inconsistencies.
- Warship destinations are much harder to predict (48% first choice) because navies rarely broadcast them and voyages are few.
- The lowest confidence band is still over-confident: a stated 33% came true 26% of the time.
- Cargo tonnes come from physics and standard coefficients. They are not checked against bills of lading.
- Live mode relies on a community feed. Part of it comes from aisstream.io, which closes on 31 Dec 2026, so coverage may thin.

---

## Run it yourself

```bash
# any static web server works; this one needs only Node.js
node serve.js            # then open http://localhost:5175
```

Rebuild the estimates from raw data (about 16 minutes for 121 days):

```bash
VESSEL_DATA=~/vessel-data tools/fetch-days.sh 2026-08-01 121
node --max-old-space-size=8192 tools/build-estimates.js ~/vessel-data/processed data/current.json
node tools/make-public.js data/current.json data/public.json
```

| File | Purpose |
|---|---|
| `index.html`, `app.js` | The map, panels, brief, contact tool and worked formulas |
| `live.js` | Live mode (WebSocket to Open Waters AIS) |
| `navy.js` | Warship class and role reference table |
| `tools/process-day.js` | Reduces one day of raw AIS to one record per vessel |
| `tools/build-estimates.js` | Builds voyages, fits and tests every model, and writes the estimates |
| `tools/build-sanctions.js` | Extracts vessels from the OFAC SDN list |
| `tools/make-public.js` | Writes the public data file without per-ship scores for unlisted tankers |

Built with vanilla JavaScript, MapLibre GL and Node.js. No frameworks, no API keys, no LLM.

## Licence
Code: MIT (see `LICENSE`). Data remains under its sources' terms above.
