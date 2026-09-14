# The FPL dashboard as a data-science project

The dashboard used to do what every FPL tip sheet does: rank players by their
recent points, adjust for how hard the next fixture looks, and present the
result with no way of telling whether any of it worked.

It now does three things instead.

1. **It values players by the game metrics that produce points**, not by the
   points themselves — expected goals and assists, expected goals conceded,
   saves, defensive contributions — each converted at FPL's own scoring rate.
2. **It marks itself every week**, against the best XI that was actually
   available, from a recommendation written down *before* the deadline.
3. **It corrects itself**, re-fitting the weight between the two models on what
   has genuinely been working.

Nothing is scheduled, nothing is manual, and every number on the page has a
report card next to it.

---

## The weekly loop

```mermaid
flowchart LR
  A["poll<br/>every 30 min<br/>every 10 min near the deadline"] --> B["bootstrap-static<br/>fixtures<br/>ClubElo"]
  B --> C["two projections per player<br/>form · metrics"]
  C --> D["blend at the fitted weight"]
  D --> E["constrained best XI<br/>formation · £100m · 3 per club"]
  E --> F["write it down<br/>XI + shortlist + weight"]
  F -.->|deadline passes| G["matches played"]
  G --> H{"data_checked?"}
  H -->|no| A
  H -->|yes| I["event/{gw}/live<br/>what everyone really scored"]
  I --> J["mark against the best XI<br/>available in hindsight"]
  J --> K["file it in the ledger<br/>permanently"]
  K --> L["re-fit the blend<br/>on the last 8 marked weeks"]
  L --> A
```

The whole loop lives inside the poll that was already running. There is no
cron, no worker and no scheduler — and that is not laziness, it is the
property worth having: a board that sat unwatched for a fortnight marks both
gameweeks the next time somebody opens the tab, in order, from snapshots
written before either deadline. A missed week is a delayed mark, never a lost
one.

### What gets written down, and when

The snapshot is rewritten on **every poll until the deadline passes**, and
never touched afterwards — a gameweek drops out of the "upcoming" list the
moment its deadline does. So what ends up being marked is exactly the last
advice the board was giving when the deadline hit, which is what anybody acting
on it would have acted on. Marking a recommendation re-derived after the fact
would use form the players earned *during* the very gameweek being judged, and
would prove nothing.

Three things are recorded per gameweek:

| Recorded | Why it has to be |
| --- | --- |
| Each model's XI | so the recommendation is marked, not reconstructed |
| The shortlist (25 per position, with each model's number on every player) | so a re-fit has something to search over, and so "rated him badly" stays distinguishable from "never looked at him" |
| The blend weight in force | so a week's result can be read against the settings that produced it |

---

## Where the data comes from

### Fantasy Premier League API — no key, no rate limit worth worrying about

`fantasy.premierleague.com/api`. The backbone, and definitionally correct about
FPL scoring because FPL is the thing being predicted.

| Endpoint | What it gives | Used for |
| --- | --- | --- |
| `bootstrap-static/` | every player and club; season totals | everything |
| `fixtures/` | the whole season, with FPL's difficulty rating and which matches are played | fixture adjustment, games played |
| `event/{gw}/live/` | what every player really scored in one gameweek | marking |
| `element-summary/{id}/` | per-gameweek history for one player | **not polled** — one request per player is 700 requests for something the season totals already answer |

The fields that matter, all from `bootstrap-static`:

| Field | Reading |
| --- | --- |
| `expected_goals`, `expected_assists` | the shots and chances behind the returns |
| `expected_goals_conceded` | the team's defensive record, from the player's own minutes |
| `saves`, `bonus`, `yellow_cards`, `red_cards` | the rest of the scoring surface |
| `defensive_contribution` | the 2025/26 threshold stat (rebuilt from `clearances_blocks_interceptions` + `tackles` + `recoveries` on older payloads) |
| `minutes`, `starts` | the minutes model, which multiplies through everything |
| `status`, `chance_of_playing_next_round` | availability |
| `now_cost`, `selected_by_percent` | the budget constraint, and the market to be wrong about |
| `form`, `points_per_game` | the baseline model, kept as the thing to beat |

### ClubElo — no key, CC-BY, optional

`api.clubelo.com/{date}`. A continuously updated Elo rating for every European
club. FPL's own fixture difficulty has five values for twenty teams, is set
largely before a ball is kicked and moves rarely; the Elo gap between the two
sides sharpens it. Bounded to ±20% so a rating feed having a bad day can tilt a
projection but never run away with it, cached for twelve hours, and entirely
optional — an unreachable feed or an unmatched club falls back to FPL's rating
and nothing else changes.

### football-data.org — key required, already wired

Live scores and tables for the sidebar. No underlying metrics on the free tier,
so it plays no part in the projections.

### Deliberately not wired in

**Understat** and **FBref** (StatsBomb data) have richer inputs than FPL exposes
— shot quality by location, progressive carries, pressures — and both are
reachable from Python through [`soccerdata`](https://github.com/probberechts/soccerdata)
or `understatapi`. They are not in the server because both are *scraped* rather
than served: the shape of the page is the API, it changes without notice, and
the terms are not a licence to poll from a server on a schedule. Their proper
place in this project is offline, in the backtest, where a human is present
when it breaks.

**[vaastav/Fantasy-Premier-League](https://github.com/vaastav/Fantasy-Premier-League)**
mirrors every FPL season as per-gameweek CSVs. It is the right source for
fitting and validating over past seasons and the wrong one for a live dashboard
— it is a snapshot repository, not a feed. Backtest only, and the backtest
script below reads it directly.

**openfootball/football.json** is fixtures and results only; the FPL fixtures
endpoint already covers it.

---

## The model

`metrics.js`. Every rate is per 90 minutes, and every rate is converted at the
rate FPL pays for it.

```
xPts  =  xG90 × goal points for the position        (6 / 6 / 5 / 4)
      +  xA90 × 3
      +  P(60 min) × P(clean sheet) × CS points     (4 / 4 / 1 / 0)
      −  xGC90 / 2                                  (goalkeepers and defenders)
      +  saves90 / 3                                (goalkeepers)
      +  P(DefCon ≥ threshold) × 2                  (10 for DEF, 12 for MID/FWD)
      +  bonus90  −  cards90
      +  P(plays) + P(60 min)                       (appearance points)
```

scaled by expected minutes, multiplied by availability, and summed over however
many fixtures the gameweek holds — which is two in a double gameweek and none
in a blank.

`P(clean sheet)` is the Poisson zero, `exp(−xGC)`, on the team's expected goals
conceded adjusted for the opponent. `P(DefCon ≥ threshold)` is the Poisson tail
on the player's own rate over their expected minutes.

Three things make this more than arithmetic on a rate card.

### Shrinkage — the one that matters most

Four hundred minutes of finishing is not evidence of a 0.9 xG/90 striker. Every
rate is pulled toward the average for its position, weighted by how much
evidence there is:

```
rate = (player's own rate × 90s played  +  positional average × k) / (90s played + k)
```

`k` is how many full matches of evidence it takes for a player's own record to
outweigh the field, set by how noisy each statistic actually is:

| Statistic | `k` | Why |
| --- | --- | --- |
| xG | 6 | a shot is a shot; stabilises quickly |
| xA | 8 | depends on a team-mate finishing |
| xGC | 5 | a team-level property, and teams are consistent |
| saves, defensive contributions | 4 | high-volume counting stats |
| bonus | 12 | a judge's scorecard; wanders for months |
| cards | 10 | rare events |

The positional average is itself **minutes-weighted**, so the prior describes
the football actually being played rather than the long tail of players who came
on twice in October.

This is the single biggest difference between a metrics model that works and
one that crowns whoever had three good weeks.

### Minutes

A points projection is worthless if the player is on the bench, so three
separate numbers are modelled, because FPL pays for them separately: the chance
of appearing at all, the chance of passing the hour (which is what a clean
sheet requires), and expected minutes (which scales every rate). A starter is
taken to play out the match; whatever minutes a player has beyond their starts
are treated as cameos and converted into a chance of coming off the bench.

Availability comes from `chance_of_playing_next_round` where it exists, and from
the flag where it does not — fit plays, a doubt is a coin toss, an injury is a
long shot, a suspension is an absence. **The same function feeds the form model**,
so the availability badge on a card and the projection behind it can never
disagree.

### The opposition

Rates are earned against an average opponent; the fixture in front of the player
is not average. Attacking output and goals conceded are adjusted separately, with
a small home-advantage tilt on top of whatever FPL's difficulty rating already
prices in, and the ClubElo gap folded in where it is available.

### Moneyball proper

Baseball's version of the question is "what would a minor-league call-up
produce". Here it is "what would the £4.5m midfielder I would otherwise have
played produce", because an FPL squad has fifteen places and a hard budget.

- **Replacement level** — the 80th percentile of projections among players cheap
  enough to be squad filler. Roughly the best freely available option, not the
  worst player in the league.
- **Points above replacement per £m** — what the money actually buys.
- **Rank gap** — projection rank minus ownership rank. A player the numbers rate
  fiftieth and the market rates four-hundredth is the whole thesis in one number.

---

## Picking the XI

`bestXIOf` in `fpl.js`. A real FPL formation, the £100m budget and the
three-per-club rule, enforced by a greedy constructive heuristic: take the top
scorer at each slot, then repeatedly swap the weakest offending starter for the
best affordable, compliant alternative until both constraints hold. A few
hundred comparisons, landing on the optimum or imperceptibly below it.

One function is used four ways — over what each model projects, over what
players actually got, and over a re-weighted blend while the tuner is fitting.
Comparing a projection against a ceiling chosen under *different* rules would
flatter or punish it for the wrong reason.

---

## Marking

`ledger.js`. Once FPL sets `data_checked` on a gameweek — its own word for
"bonus points are settled and nothing will move again" — the snapshot is marked.

The ceiling is **the best XI available from the whole league**, not from the
model's own shortlist. Leaving a player out of consideration is exactly the kind
of miss this is meant to catch, so it costs the model points.

| Measure | The question it answers |
| --- | --- |
| Points, and % of the maximum | how much of what was there did the advice get? |
| Players also in the best XI (of 11) | did it name the right people, or get carried by one captain? |
| Spearman rank correlation | is the **order** right? Only the top eleven are ever picked |
| MAE / RMSE | is the **scale** right? |

Both error and correlation are kept because they answer different questions. A
model can be systematically two points low on everybody and still pick a perfect
team; a model with excellent average error can be hopeless at the top of the
range, which is the only part anyone picks from. The backtest's self-test shows
exactly this: the metrics model has the *worse* MAE and the *better* rank
correlation, and it is the rank correlation that wins gameweeks.

---

## Correcting

The two models are blended, and the weight is re-fitted every week:

- **Objective:** the points the blended XI would *actually* have scored,
  averaged over the window. Not the projection error — those are not the same
  target, and what is optimised should be what is being asked for.
- **Search:** one free parameter, on a grid of 0.05.
- **Window:** the last 8 marked gameweeks.
- **Guards:** nothing moves off 0.5 until 4 gameweeks have been marked; ties go
  to the weight nearest the one already in force, so the blend does not wander
  between two equally good answers week to week.

This is deliberately timid. With one football season a year there is barely
enough data to fit a single number honestly, and a model that re-fits
aggressively on eight data points is not learning, it is chasing noise. The
blend sweep in the backtest is the check on that: what matters is not where the
peak is but **how flat the curve is around it**. A sharp peak with a cliff either
side is a coincidence; a broad plateau means the blend is doing something real
and the exact weight hardly matters.

### The cold-start guard

Every counter in the FPL payload reads zero on the first morning of a season,
and a metrics model fed zeroes ranks the whole league at its positional average
with total confidence. Below **25% of league minutes carrying underlying
metrics**, the blend is forced to zero and the board runs on form alone, exactly
as it did before any of this existed.

---

## Backtesting

The dashboard grades itself a week at a time, which is the right way round but
slow: a season is 38 data points and they arrive one a week. The backtest asks
the same question of a season that has already happened.

```bash
npm run backtest -- --selftest                    # no network; checks the plumbing
npm run backtest -- --season 2023-24 --from 8
npm run backtest -- --season 2023-24 --out reports/2023-24.json

# offline, against a local clone
git clone --depth 1 https://github.com/vaastav/Fantasy-Premier-League
npm run backtest -- --data Fantasy-Premier-League/data --season 2022-23
```

Two rules make it honest, and both are easy to break by accident:

- **Nothing from the future.** For gameweek N the payload is rebuilt from
  gameweeks 1…N−1 only — cumulative minutes, cumulative expected goals, the
  price as it was that week. Feeding a model season-end totals and asking it to
  predict week six is how a backtest comes back saying 94% and a season comes
  back saying 61%.
- **The same code.** It drives `computeDashboard` and `bestXIOf`, the functions
  the live board runs on, not a copy of the maths written for the experiment.

`--selftest` runs a synthetic season with a known answer — points arrive lumpily
(nothing for three weeks, then a brace) while expected goals arrive smoothly, so
a correct implementation *must* end with the metrics model ahead. It exits
non-zero if it does not, and needs no network.

---

## Operational notes

**Storage.** One row, in the same Postgres (or JSON file) the board already
uses, in its own `fpl_review` table. Per-gameweek summaries are kept for the
whole season — that is the record, and it is small. The per-player detail behind
them is only needed for re-fitting, so it is kept for a rolling 8 gameweeks and
dropped after that. A full season lands in the low hundreds of kilobytes.

**Failure modes.** Every fetch failure keeps the last good dashboard on screen
and retries on the next poll. An unmarkable gameweek stays unmarked and is
retried rather than being marked wrongly. A storage write that fails is logged
and retried. None of it can reach the team sheet — the FPL board holds no shared
state and never throws into the socket.

**Upgrades.** The storage reader handles the older format (a bare map of
gameweek to snapshot, with no ledger). Those snapshots are still perfectly good
recommendations to mark; they just cannot contribute to a re-fit.

**Cost.** Three FPL endpoints on a 30-minute poll, plus one ClubElo CSV every
twelve hours, and only while somebody has the tab open. No keys, no quota, no
bill.

---

## What this does not do

Worth saying plainly, because a model's honest limits are part of its output.

- **No captaincy, chips or transfer costs.** It picks a best XI, not a squad
  strategy. A −4 hit, a bench boost and a triple captain are all decisions this
  says nothing about.
- **No squad continuity.** Each gameweek is picked from scratch, as if the
  budget were fresh. Real FPL is a path, not a series of independent choices.
- **No penalty or set-piece duty.** FPL publishes `penalties_order` and
  `corners_and_indirect_freekicks_order`; neither is read yet, and both are
  worth real points.
- **No last-season prior.** At the start of a season the model has no evidence
  and falls back entirely to form. Carrying last season's rates in as the prior
  is the obvious next improvement.
- **A heuristic, not an optimum.** The XI search is greedy. An integer program
  would guarantee the optimum, at more machinery than a gameweek pick needs.
- **One season of evidence.** Every conclusion the scorecard reaches rests on a
  few dozen gameweeks. Treat the blend weight as a direction, not a discovery.

---

## Where the code is

| File | What it holds |
| --- | --- |
| `metrics.js` | rates, shrinkage, minutes, fixture adjustment, expected points, replacement level |
| `ledger.js` | marking, accuracy measures, the season record, the re-fit |
| `connectors.js` | ClubElo, and the record of which open sources are and are not wired in |
| `fpl.js` | both models, the XI optimiser, and the poll that runs the whole loop |
| `public/fpldashboard.js` | the scorecard, the blend dial, the moneyball board |
| `scripts/backtest.js` | replaying a finished season through the live code |
| `test/metrics.js`, `test/ledger.js` | the properties above, asserted |
