# Methods: every estimate, formula and test

This document describes each quantity Vessel Intel shows: what it estimates, the formula used, how the parameters were fitted, and how the result was tested on data the fit never saw. All figures refer to the build of 29 Nov 2026 on 121 days of Danish Maritime Authority AIS data (1 Aug–29 Nov 2026: 7,798 vessels, 79,396 voyages). The code is in `tools/build-estimates.js`, and each step below names the function that implements it.

Notation: n is a count of evidence, d a destination, and 1[·] an indicator. "Held-out" means the half of the vessels (split by MMSI parity) not used for fitting.

---

## 0. From broadcasts to voyages
- **Reduction** (`process-day.js`): each day's raw CSV (~3 GB) is reduced to one record per vessel. It keeps identity (name, call sign, IMO, type, size), a track thinned to one point per 10 minutes, broadcast draughts and destinations, and coverage gaps over 30 minutes.
- **Stops**: speed under 0.5 kn for at least 1 hour. A stop is labelled with the nearest named port or anchorage within 6 nm, else with its sea region, else "offshore stop".
- **Voyages ("legs")** run between consecutive stops, or between a stop and the edge of coverage (a silence over 3 h, or leaving the area).
- **Spatial index**: track points are binned into cells of 0.1° longitude × 0.05° latitude (about 3 nm × 3 nm at 57°N).

---

## 1. Destination of a ship under way

### 1.1 Evidence sources (`gather`)
For a ship at position x on course c:

**Lane analogues.** These are all past legs by any vessel with a track point within 3 nm of x whose course was within 30° of c. Each analogue gets match bits b for: same origin, same category, length ratio within 0.75–1.33, draught within 1 m, same flag (navies only), the ship's own earlier leg, and same group (merchant, passenger or military). Its similarity weight is

$$\omega(b) = \prod_{f \in b} \theta_f$$

| θ (fitted by grid search on the tuning half) | origin | category | length | draught | flag | own | group |
|---|---|---|---|---|---|---|---|
| Merchant and passenger | 16 | 3 | 3 | 3 | 10 | 20 | 30 |
| Military (tuned on military legs only) | 2 | 3 | 3 | 1.5 | 10 | 1 | 30 |

So that a handful of closely matched voyages cannot drown out everything else, the unweighted picture is mixed in at the strength of S = 3 voyages at the top weight:

$$c_\text{lane}(d) = \sum_{\text{analogues}} \omega(b)\,1[\text{to}=d] \;+\; S\,\omega_{\max}\,\frac{\#\{\text{to}=d\}}{n_\text{lane}}$$

**Own route.** This ship's earlier legs from the same origin, counted by destination.
**Habit.** This ship's earlier legs from anywhere, counted by destination.
**Declared destination.** The broadcast text is normalised (for example "DKCPH>SEGOT" becomes SEGOT). The evidence is the count of where past legs broadcasting the same text actually ended, leaving this vessel out.

### 1.2 Consensus (`blend`)
Each source s becomes a distribution Pₛ(d) = cₛ(d)/Σcₛ. Its reliability weight rises with its evidence count, and is half its maximum at n = kₛ:

$$\lambda_s = w_s\,\frac{n_s}{n_s + k_s}, \qquad k = \{\text{lane } 5,\ \text{route } 2,\ \text{habit } 5,\ \text{declared } 5\}$$

$$P_\text{blend}(d) = \frac{\sum_s \lambda_s P_s(d)}{\sum_s \lambda_s}$$

The fitted source weights w (lane fixed at 1) are: merchant route 1, habit 0, declared 1; military route 1, habit 0.5, declared 0. An estimate is made only with enough evidence: at least 5 lane analogues, 2 own-route legs, 3 habit legs or 5 declared-destination cases.

### 1.3 Calibration (`calibrate`, `fitBands`)
The blended shares were too cautious (a stated 50% came true about 64% of the time), so they are sharpened with a power transform and renormalised:

$$P(d) = \frac{P_\text{blend}(d)^{\gamma}}{\sum_{d'} P_\text{blend}(d')^{\gamma}}$$

One γ for all estimates left the unsure ones over-confident, so γ depends on the band of the leading share q_max: [<0.35, 0.35–0.5, 0.5–0.7, ≥0.7] → γ = [1.4, 1.6, 1.7, 1.8]. Each value was fitted by minimising log loss on the tuning half. Military uses γ = 1.2. A base-rate mixture P' = (1−ε)P + ε·π_group with ε = a/(a+n) was also tested, and the fit chose a = 0 (no gain).

Proper scores on held-out voyages:

| | Log loss −log P(true d) | Brier Σ(P(d) − 1[d = true])² |
|---|---|---|
| Before calibration | 0.798 | 0.328 |
| After | **0.725** | **0.311** |

Reliability on held-out voyages:

| Stated (band average) | 33% | 50% | 70% | 96% |
|---|---|---|---|---|
| Came true | 26% | 47% | 64% | 93% |
| Voyages | 790 | 1,342 | 1,700 | 6,914 |

### 1.4 Backtest (`cases`, `evaluate`)
Every completed leg of a held-out vessel is hidden in turn and predicted from a point 30% of the way along it. The ship's own legs count only if they ended before this one began, and its own broadcasts are removed from the declared-destination table. Accuracy carries the 95% **Wilson score interval**:

$$\frac{\hat p + \frac{z^2}{2n} \pm z\sqrt{\frac{\hat p(1-\hat p)}{n} + \frac{z^2}{4n^2}}}{1 + \frac{z^2}{n}}, \quad z = 1.96$$

| Held-out group | Voyages | First choice right | Top three |
|---|---|---|---|
| All | 10,783 | **77.7%** (76.9–78.5) | **91.4%** (90.8–91.9) |
| Merchant | 6,860 | 72.1% (71.0–73.1) | 89.6% |
| Passenger | 3,392 | 93.9% (93.0–94.7) | 98.4% |
| Military | 531 | 48.0% (43.8–52.3) | 70.6% |
| From 50% along | 10,447 | 77.8% | 92.2% |
| From 70% along | 10,903 | 80.5% | 93.7% |
| Baseline: always the commonest destination | 10,783 | 22.8% | — |
| Earlier method (unweighted lane lookup only) | 10,783 | 55.6% | 79.3% |

---

## 2. Sanctions resemblance (`riskOf`, risk model block)

**Population:** tankers of 90 m or more seen in the 121 days (1,768). **Label:** on the US Treasury OFAC SDN list, matched by IMO number, else by MMSI (51 listed; base rate 2.88%).

**Features** (x, then standardised z = (x − μ)/σ on the training fold):

| Feature | Definition | Standardised coefficient β |
|---|---|---|
| flag | Empirical-Bayes flag risk: p_f = (k_f + 20p₀)/(n_f + 20) from training ships under the same MMSI country code; x = logit p_f − logit p₀ | **+1.20** |
| length | log(L / 100 m) | +0.50 |
| noPort | Under 1 h in any port in these waters | +0.33 |
| identity | More than one name or call sign, invalid IMO check digit, or IMO shared with another MMSI | −0.29 |
| russia | Broadcast a Russian oil-port destination (Primorsk, Ust-Luga, …) | +0.28 |
| loiter | 12 h or more stationary away from ports and anchorages | +0.18 |
| vague | Destination "FOR ORDERS", "TBN", blank and similar | +0.16 |
| dark | Silences of 2 h or more while moving, inside shore coverage, with data either side | −0.14 |
| far | Bound for Suez, India, China or Singapore | −0.13 |
| east | Used the route east of Bornholm | −0.11 |
| navy | A military vessel stayed alongside | +0.08 |
| watch | Flag on a flag-of-convenience watch list | −0.03 |

**Model:** L2-penalised logistic regression fitted by gradient descent:

$$\text{logit}\,P(\text{listed}) = \beta_0 + \sum_j \beta_j z_j, \qquad \min_\beta \; -\frac{1}{N}\sum_i \big[y_i \log p_i + (1-y_i)\log(1-p_i)\big] + \frac{\lambda}{2}\lVert\beta\rVert^2$$

**Validation:** 5 repeats × 5-fold **stratified** cross-validation, with λ ∈ {0.003, 0.01, 0.03, 0.1} chosen by mean AUC (λ = 0.01). The flag encoding is recomputed inside each training fold to avoid target leakage. Each ship's reported probability is the **average of its out-of-fold predictions**, so no ship's own label contributes to its own score.

| Metric | Value |
|---|---|
| AUC (Mann–Whitney: P(listed ship ranked above unlisted)) | **0.966** (0.964–0.970 across repeats) |
| Average precision | 0.496 (chance 0.029) |
| Listed among top 10 / 25 / 50 | 5 / 13 / 29 |
| Log loss (base-rate model → fitted) | 0.131 → 0.063 |

**Drivers shown per ship:** the terms βⱼzⱼ with |βⱼzⱼ| ≥ 0.15, largest five. They are presented as "what raises or lowers" the figure. **Level:** p ≥ 10 × base is "strong", p ≥ 3 × base is "some", otherwise "little" resemblance.

**Ethics:** an unlisted ship's resemblance is not evidence of wrongdoing. The public site (`tools/make-public.js`) removes per-ship scores for unlisted tankers and reports only counts.

---

## 3. Cargo on board (`cargoOf`)
Load fraction from draught T:

$$f = \operatorname{clip}_{[0,1]}\frac{T - T_b}{T_l - T_b}$$

T_b and T_l are the ship's own lightest and deepest observed draught when they differ by at least 2 m. Otherwise they come from least-squares fits on length, over ships that showed both states:

| | n | Ballast T_b (m) | R² | Laden T_l (m) | R² |
|---|---|---|---|---|---|
| Tankers | 1,089 | 2.849 + 0.02213 L | 0.74 | 3.097 + 0.04311 L | 0.80 |
| Cargo ships | 1,857 | 1.332 + 0.0277 L | 0.84 | 3.415 + 0.03901 L | 0.70 |

The state is laden if f ≥ 0.75, in ballast if f ≤ 0.25, and part laden otherwise. For tankers, cargo tonnes come from displacement:

$$\text{cargo} = 0.95\,f\,(1-k)\,\rho\,C_b\,(0.97L)\,B\,T_l, \qquad \rho = 1.025\ \text{t/m}^3$$

Here C_b ∈ [0.80, 0.85] is the block coefficient, k ∈ [0.18, 0.13] the lightship share, and 0.95 allows for bunkers and stores, which gives a low–high range. These coefficients are standard naval-architecture values. They were not fitted and have not been checked against cargo manifests.

## 4. Tanker outflow
A tanker of 90 m or more is counted when it crosses westward over 10°E north of Jutland (leaving the Skagerrak), having been seen in the southern Baltic approaches within the previous five days. Its tonnes come from §3 at the crossing. Over 121 days: 1,182 exits (707 laden), 46.94–52.92 Mt in total, of which 3.15 Mt (6%) was on US-listed tankers and 2.52 Mt (5%) on unlisted tankers scoring 25% or more. Monthly midpoints: Aug 11.6, Sep 12.8, Oct 12.6 and Nov 13.0 Mt.

---

## 5. Hypothetical contact (`contactTests`, `presenceAt`, `flowAt`, `motionModel`)

### 5.1 What kind of ship is it?
A ship-visit (one vessel, one cell, one day) count nᵢ,c by type i is taken over a 3 × 3 kernel κ (centre 1, edges 0.5, corners 0.25), with a Dirichlet prior towards the area-wide share πᵢ:

$$P(i \mid x) = \frac{\sum_c \kappa_c n_{i,c} + \alpha\,\pi_i}{\sum_c \kappa_c n_c + \alpha}, \qquad \alpha = 512$$

α was fitted by log loss on half the ships and tested on the other half: 0.818 against 0.916 for πᵢ alone (621,739 visits).

### 5.2 Where is it going?
The flow grid N_{c,h}(d) counts voyages that crossed cell c in heading sector h = round(course/45°) mod 8 and ended at d:

$$P(d \mid x, h) \propto \sum_c \kappa_c \big[N_{c,h}(d) + 0.3\,N_{c,h\pm1}(d)\big]$$

On 11,146 held-out voyages it was right first time 42.1% from position alone and 50.7% with heading (top three 70.3%), against 23.7% for always naming the busiest destination. Live mode uses the same formula on live positions.

### 5.3 Which ship could it be?
The motion density comes from 13.9 million pairs of positions (a report, and the same ship 0.5–12 h later). Each later position is expressed as r = distance/(speed × t) and θ = angle off the last course. These are binned into 20 r bins of 0.1 and 12 θ bins of 15°, with add-0.05 smoothing:

$$g_t(r,\theta) = \frac{p_t(r,\theta)}{\text{area of bin}}, \qquad \text{likelihood of candidate} = \frac{g_t(r,\theta)}{R^2},\ R = \text{speed}\times t$$

Dividing by R² makes this a density per square mile, so a slow ship close by and a fast ship far away compare fairly. The 50% and 90% regions are the highest-density bins up to that mass. Held-out results:

| Silent for | 1 h | 2 h | 4 h | 8 h |
|---|---|---|---|---|
| Right ship ranked first | 72.4% | 51.5% | 27.2% | 15.5% |
| In top three | 92.6% | 79.9% | 52.2% | 26.9% |
| Candidates in reach (avg) | 14.9 | 38.6 | 102 | 236 |

Coverage of the 90% region was 88.9–91.5% from 0.5 to 12 h.

---

## 6. Warships in company
Positions are aligned on 10-minute slots. Both ships must be making way (≥ 3 kn) and the stretch must cover at least 5 nm. The thresholds are within 2 nm for 1 h for two warships, and within 1.5 nm for 90 minutes for a warship and a merchant ship (the longer time is because shipping lanes put strangers side by side).

## 7. Negative results (tested, then switched off)
- **Company and fleet evidence for warship destinations** (a companion's destinations; sister ships of the same navy from the same port): no held-out gain over 121 days, so the weights are 0. The test repeats with `TRY_COMPANY=1`.
- **Base-rate mixing** in calibration: the fitted a = 0.
- **Habit evidence for merchant ships**: weight 0 was best. It is kept at 0.5 for warships.
- **Low-confidence band**: still over-confident (33% stated, 26% observed). This is shown in the app rather than hidden.
