// Moneyball for Fantasy Premier League.
//
// The dashboard's original projection reads a player's own points back to
// itself: form is points scored recently, points-per-game is points scored on
// average. That is the scout's eye — it rates a player by the runs batted in.
//
// This file does the other thing. It values a player by the underlying game
// metrics that CAUSE points, each one converted at the rate FPL's own scoring
// system pays for it: expected goals at 4/5/6 points a goal depending on where
// the player stands, expected assists at 3, the chance of a clean sheet from
// the expected goals their side concedes, saves at one point per three, the
// new defensive-contribution threshold, bonus, cards and appearance points.
//
// Three things make this more than arithmetic on a rate card:
//
//   Shrinkage.  Four hundred minutes of finishing is not evidence of a 0.9
//   xG/90 striker. Every rate is pulled toward the average for that position,
//   hard when the sample is small and barely at all once a player has a season
//   behind them. This is the single biggest difference between a metrics model
//   that works and one that crowns whoever had three good weeks.
//
//   Minutes.  A points projection is worthless if the player is on the bench.
//   Expected minutes, the chance of playing at all and the chance of passing
//   the hour are modelled separately and multiply through everything else.
//
//   Opposition.  Rates are earned against an average opponent; the fixture in
//   front of the player is not average. Attacking output and goals conceded
//   are each adjusted for who is on the other side of the ball.
//
// Nothing here fetches anything. It takes a bootstrap-static payload and
// hands back numbers, so it can be run over a live season or over a historical
// one in a backtest without changing a line.

const POSITION = { 1: 'GKP', 2: 'DEF', 3: 'MID', 4: 'FWD' };

/* ── what FPL pays for what ─────────────────────────────────────────────── */
// Straight from the official scoring table, so the projection is denominated
// in the currency it will be marked in.
const GOAL_POINTS = { GKP: 6, DEF: 6, MID: 5, FWD: 4 };
const ASSIST_POINTS = 3;
const CLEAN_SHEET_POINTS = { GKP: 4, DEF: 4, MID: 1, FWD: 0 };
const SAVES_PER_POINT = 3;
// Defensive contribution (2025/26): two points for clearances, blocks,
// interceptions and tackles past a threshold — ten for a defender, twelve for
// everyone further forward, with recoveries also counting for them.
const DEFCON_POINTS = 2;
const DEFCON_THRESHOLD = { DEF: 10, MID: 12, FWD: 12 };
// A goalkeeper or defender loses a point for every second goal their team ships.
const CONCEDE_PENALTY_EVERY = 2;

/**
 * How hard each rate is pulled toward its position's average, measured in
 * full matches of evidence.
 *
 * A rate with k = 8 needs eight 90s before the player's own record outweighs
 * the prior. The numbers are not tuned to a fit; they are the honest reading
 * of how noisy each statistic is. Expected goals stabilise quickly because a
 * shot is a shot. Bonus points are a judge's scorecard and wander for months,
 * so they are held close to the average far longer.
 */
const SHRINK_90S = {
  xg: 6, xa: 8, xgc: 5, saves: 4, defcon: 4, bonus: 12, cards: 10,
};

/** A cameo, for turning leftover minutes into an appearance probability. */
const CAMEO_MINUTES = 22;

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const round2 = (n) => Math.round(n * 100) / 100;
const round1 = (n) => Math.round(n * 10) / 10;

/* ── is there anything to model with? ───────────────────────────────────── */

/**
 * The share of the league's minutes that come with underlying metrics attached.
 *
 * FPL only began publishing expected goals in 2022/23, the per-90 fields later
 * still, and every counter in the payload reads zero for the first days of a
 * new season. A metrics model fed nothing would confidently rank the entire
 * league at its positional average, which is worse than useless — so the
 * caller checks coverage first and simply does not use this model until there
 * is enough of a season behind it.
 */
export function metricsCoverage(elements = []) {
  let total = 0;
  let covered = 0;
  for (const e of elements) {
    const mins = num(e.minutes);
    if (mins <= 0) continue;
    total += mins;
    const hasXg = e.expected_goals != null || e.expected_goals_per_90 != null;
    const hasXgc = e.expected_goals_conceded != null || e.expected_goals_conceded_per_90 != null;
    if (hasXg || hasXgc) covered += mins;
  }
  return total > 0 ? covered / total : 0;
}

/**
 * How many league games each team has already played.
 *
 * Needed to turn season totals into per-game rates honestly: a player at a
 * club with a game in hand has not had the same chance to accumulate. Taken
 * from finished fixtures where the full list is available, and from the
 * finished gameweeks otherwise — the fixtures endpoint is sometimes fetched
 * with `future=1`, which has nothing finished in it at all.
 */
export function teamGamesPlayed(fixtures = [], events = []) {
  const played = new Map();
  let anyFinished = false;
  for (const f of fixtures) {
    if (!f?.finished) continue;
    anyFinished = true;
    played.set(f.team_h, (played.get(f.team_h) ?? 0) + 1);
    played.set(f.team_a, (played.get(f.team_a) ?? 0) + 1);
  }
  const fallback = events.filter((e) => e?.finished).length;
  return { get: (teamId) => (anyFinished ? played.get(teamId) ?? 0 : fallback), fallback };
}

/* ── per-90 rates, shrunk toward the position ───────────────────────────── */

/**
 * The raw per-90 rates a player has actually produced.
 *
 * Computed from season totals over minutes rather than read from FPL's own
 * `*_per_90` fields, because the totals are present in every season of the
 * API and the per-90 fields are not — with the per-90 field used as a fallback
 * where a total is missing. Below a quarter of a match there is no rate worth
 * computing and the shrinkage below will supply the whole number.
 */
function rawRates(e, pos) {
  const minutes = num(e.minutes);
  const per90 = (total, apiField) => {
    if (minutes >= 22.5 && total != null && total !== '') return num(total) / (minutes / 90);
    return num(apiField);
  };

  // Defensive contribution has its own field in 2025/26. Older payloads carry
  // only the raw counters, so it is rebuilt from them: a defender's threshold
  // counts clearances, blocks, interceptions and tackles, everyone else's
  // counts recoveries too.
  const defconTotal = e.defensive_contribution != null
    ? num(e.defensive_contribution)
    : num(e.clearances_blocks_interceptions) + num(e.tackles) +
      (pos === 'DEF' ? 0 : num(e.recoveries));

  return {
    xg: per90(e.expected_goals, e.expected_goals_per_90),
    xa: per90(e.expected_assists, e.expected_assists_per_90),
    xgc: per90(e.expected_goals_conceded, e.expected_goals_conceded_per_90),
    saves: per90(e.saves, e.saves_per_90),
    defcon: per90(defconTotal, e.defensive_contribution_per_90),
    bonus: per90(e.bonus, null),
    cards: per90(num(e.yellow_cards) + num(e.red_cards) * 3, null),
  };
}

/**
 * The average rate for a position, weighted by minutes.
 *
 * Minutes-weighted so the prior describes the football actually being played
 * rather than the long tail of players who came on twice in October. This is
 * what a player with no record of their own is assumed to be, and what every
 * player is partly assumed to be until they have played enough to say
 * otherwise.
 */
function positionPriors(profiles) {
  const priors = {};
  for (const pos of Object.values(POSITION)) {
    const cohort = profiles.filter((p) => p.pos === pos && p.minutes > 0);
    const totalMins = cohort.reduce((s, p) => s + p.minutes, 0);
    const prior = { xg: 0, xa: 0, xgc: 0, saves: 0, defcon: 0, bonus: 0, cards: 0 };
    if (totalMins > 0) {
      for (const key of Object.keys(prior)) {
        prior[key] = cohort.reduce((s, p) => s + p.raw[key] * p.minutes, 0) / totalMins;
      }
    }
    priors[pos] = prior;
  }
  return priors;
}

/** Player's own rate and the position's, mixed by how much evidence there is. */
function shrink(raw, prior, ninetys) {
  const out = {};
  for (const key of Object.keys(raw)) {
    const k = SHRINK_90S[key] ?? 6;
    out[key] = round2((raw[key] * ninetys + prior[key] * k) / (ninetys + k));
  }
  return out;
}

/* ── will they even be on the pitch? ────────────────────────────────────── */

/**
 * Expected minutes, the chance of playing, and the chance of lasting an hour.
 *
 * Three separate numbers because FPL pays for them separately: one point for
 * appearing, a second for reaching sixty minutes, and a clean sheet only
 * counts for a player who got there. A starter is taken to pass the hour;
 * whatever minutes a player has beyond their starts are treated as cameos and
 * converted into a chance of coming off the bench.
 *
 * `chance_of_playing_next_round` is FPL's own published number and overrides
 * the season record entirely when a player is flagged — a fit season means
 * nothing the week the hamstring goes.
 */
function minutesModel(e, pos, games) {
  const minutes = num(e.minutes);
  const starts = num(e.starts);
  const played = Math.max(1, games);

  const startRate = clamp(starts / played, 0, 1);
  const perGame = clamp(minutes / played, 0, 90);
  // Minutes not explained by starts are bench appearances; how many depends on
  // how long a substitute typically gets.
  const subMinutes = Math.max(0, perGame - 90 * startRate);
  const subRate = clamp(subMinutes / CAMEO_MINUTES, 0, 1 - startRate);

  const availability = availabilityOf(e);

  const pStart = startRate * availability;
  const pPlay = clamp((startRate + subRate) * availability, 0, 1);
  return {
    availability,
    pPlay: round2(pPlay),
    p60: round2(pStart),
    // A starter plays out the match, a substitute gets a cameo.
    expMinutes: round1(clamp(pStart * 90 + (pPlay - pStart) * CAMEO_MINUTES, 0, 90)),
  };
}

/**
 * What FPL's status flags are worth as a probability of featuring.
 *
 * `chance_of_playing_next_round` is a real number from the people who read the
 * press conferences, so where it exists it is used as it stands. Where it does
 * not, the flag itself is the evidence: a fit player plays, a doubt is a coin
 * toss, an injury is a long shot, and a suspension or a player who is not in
 * the squad at all is not a gamble, it is an absence.
 *
 * Shared with the form model in fpl.js, deliberately. Two availability numbers
 * for the same player on the same page is a bug waiting to be reported.
 */
export function availabilityOf(e) {
  const declared = e?.chance_of_playing_next_round;
  if (Number.isFinite(declared)) return clamp(declared / 100, 0, 1);
  switch (e?.status) {
    case 'a': return 1;      // available
    case 'd': return 0.5;    // doubtful, with nothing more specific said
    case 'i': return 0.25;   // injured
    default: return 0;       // suspended, unavailable, or not in the squad
  }
}

/* ── the opponent in front of them ──────────────────────────────────────── */

// FPL's own fixture difficulty (1 easiest .. 5 hardest) as a multiplier on
// what a player is expected to produce, and on what their side is expected to
// concede. Attacking output swings harder than defending does, which is what
// the fixture-difficulty literature and the league's own scorelines both show.
const ATTACK_MULT = { 1: 1.35, 2: 1.16, 3: 1.00, 4: 0.85, 5: 0.71 };
const CONCEDE_MULT = { 1: 0.74, 2: 0.87, 3: 1.00, 4: 1.15, 5: 1.32 };
// Home advantage, net of whatever FPL's difficulty rating already prices in.
const HOME_ATTACK = 1.06;
const HOME_CONCEDE = 0.94;

/**
 * The fixture adjustment, optionally sharpened by an outside rating.
 *
 * FPL's difficulty rating is a blunt instrument: it is set before the season,
 * moves rarely, and has only five values for twenty teams. Where a club
 * rating from an open source is available — ClubElo, say — the gap between
 * the two sides is folded in on top, bounded so that a rating feed having a
 * bad day can tilt a projection but never run away with it.
 */
export function fixtureAdjustment(fixture, { ratings = null } = {}) {
  const fdr = clamp(Math.round(num(fixture.difficulty) || 3), 1, 5);
  let attack = ATTACK_MULT[fdr] * (fixture.home ? HOME_ATTACK : 1);
  let concede = CONCEDE_MULT[fdr] * (fixture.home ? HOME_CONCEDE : 1);

  const mine = ratings?.get?.(fixture.teamId);
  const theirs = ratings?.get?.(fixture.opponentId);
  if (Number.isFinite(mine) && Number.isFinite(theirs)) {
    // A hundred Elo points is roughly a two-thirds/one-third match. Capped at
    // ±20% so the published difficulty stays the backbone of the adjustment.
    const edge = clamp((mine - theirs) / 400, -0.5, 0.5);
    attack *= clamp(1 + edge * 0.4, 0.8, 1.2);
    concede *= clamp(1 - edge * 0.4, 0.8, 1.2);
  }
  return { attack, concede };
}

/* ── the projection itself ──────────────────────────────────────────────── */

/** P(X ≥ threshold) for a Poisson count with the given mean. */
function poissonAtLeast(mean, threshold) {
  if (mean <= 0) return 0;
  if (threshold <= 0) return 1;
  // Sum the tail's complement term by term; the counts involved here are small
  // enough that this is both exact and cheap.
  let term = Math.exp(-mean);
  let cdf = term;
  for (let k = 1; k < threshold; k++) {
    term *= mean / k;
    cdf += term;
  }
  return clamp(1 - cdf, 0, 1);
}

/**
 * What one player is expected to score in one fixture, broken down by where
 * the points come from.
 *
 * The breakdown is not decoration. A projection that cannot say "six of these
 * eight points are a clean sheet against a side that has scored twice away all
 * season" is a number nobody can argue with, and a number nobody can argue
 * with is a number nobody should act on.
 */
export function projectFixture(profile, fixture, opts = {}) {
  const { rates, pos, minutes } = profile;
  const adj = fixtureAdjustment(fixture, opts);
  const share = minutes.expMinutes / 90;

  const xg = rates.xg * adj.attack * share;
  const xa = rates.xa * adj.attack * share;
  const xgcWhileOn = rates.xgc * adj.concede * share;
  // A clean sheet is the team conceding nothing over the whole match, and only
  // pays a player who was there for an hour of it.
  const xgcFullMatch = rates.xgc * adj.concede;
  const pCleanSheet = Math.exp(-xgcFullMatch);

  const parts = {
    goals: round2(xg * GOAL_POINTS[pos]),
    assists: round2(xa * ASSIST_POINTS),
    cleanSheet: round2(minutes.p60 * pCleanSheet * (CLEAN_SHEET_POINTS[pos] ?? 0)),
    conceded: round2(pos === 'GKP' || pos === 'DEF'
      ? -(xgcWhileOn / CONCEDE_PENALTY_EVERY) : 0),
    saves: round2(pos === 'GKP' ? (rates.saves * adj.concede * share) / SAVES_PER_POINT : 0),
    defcon: round2(DEFCON_THRESHOLD[pos]
      ? poissonAtLeast(rates.defcon * share, DEFCON_THRESHOLD[pos]) * DEFCON_POINTS : 0),
    bonus: round2(rates.bonus * share),
    cards: round2(-rates.cards * share),
    appearance: round2(minutes.pPlay + minutes.p60),
  };

  const proj = Object.values(parts).reduce((s, v) => s + v, 0);
  return {
    proj: round1(Math.max(0, proj)),
    parts,
    pCleanSheet: round2(pCleanSheet),
    attackMult: round2(adj.attack),
    concedeMult: round2(adj.concede),
  };
}

/**
 * Every player's metric profile, built once per refresh.
 *
 * @param {object} bootstrap  an FPL bootstrap-static payload.
 * @param {object} [opts]
 * @param {Array}  [opts.fixtures]  the full fixture list, for games played.
 * @returns {{ coverage: number, priors: object, byId: Map<number, object> }}
 */
export function buildProfiles(bootstrap, { fixtures = [] } = {}) {
  const elements = Array.isArray(bootstrap?.elements) ? bootstrap.elements : [];
  const events = Array.isArray(bootstrap?.events) ? bootstrap.events : [];
  const games = teamGamesPlayed(fixtures, events);

  const base = elements
    .filter((e) => POSITION[e.element_type])
    .map((e) => {
      const pos = POSITION[e.element_type];
      return {
        id: e.id,
        pos,
        team: e.team,
        minutes: num(e.minutes),
        games: Math.max(0, games.get(e.team)),
        raw: rawRates(e, pos),
        minutesModel: minutesModel(e, pos, games.get(e.team)),
      };
    });

  const priors = positionPriors(base);
  const byId = new Map();
  for (const p of base) {
    const ninetys = p.minutes / 90;
    byId.set(p.id, {
      id: p.id,
      pos: p.pos,
      team: p.team,
      ninetys: round1(ninetys),
      raw: p.raw,
      rates: shrink(p.raw, priors[p.pos], ninetys),
      // Everything the projection needs to know about whether they will play,
      // with the season total kept alongside it as the evidence behind it.
      minutes: { total: p.minutes, gamesPlayed: p.games, ...p.minutesModel },
    });
  }

  return { coverage: metricsCoverage(elements), priors, byId };
}

/* ── moneyball proper: what is the market getting wrong? ────────────────── */

/**
 * Replacement level: what the cheapest credible starter at a position gives you.
 *
 * Baseball's version of this question is "what would a minor-league call-up
 * produce", and it is the right question here too, because an FPL squad has
 * fifteen places and a hard budget. A midfielder projected at six points is
 * only worth six points minus whatever the £4.5m midfielder you would
 * otherwise have played was going to get — that difference is what the money
 * actually buys.
 *
 * Taken as the 80th percentile of projections among players cheap enough to be
 * squad filler, which is roughly the standard of the best freely available
 * option rather than the worst player in the league.
 */
export function replacementLevel(players, { cheapThreshold = 5.0, percentile = 0.8 } = {}) {
  const levels = {};
  for (const pos of Object.values(POSITION)) {
    const pool = players
      .filter((p) => p.pos === pos && p.price <= cheapThreshold && p.projTotal > 0)
      .map((p) => p.projTotal)
      .sort((a, b) => a - b);
    levels[pos] = pool.length
      ? pool[Math.min(pool.length - 1, Math.floor(pool.length * percentile))]
      : 0;
  }
  return levels;
}

/**
 * The moneyball board: who the underlying numbers like more than the market does.
 *
 * Three columns matter. Points above replacement is the honest measure of what
 * a pick is worth. Points above replacement per million is what it is worth
 * for the money, which is the constraint that actually binds. And the gap
 * between a player's projection rank and their ownership rank is the market
 * inefficiency itself — a player the numbers rate fiftieth and the market
 * rates four-hundredth is the whole thesis of the exercise in one number.
 */
export function marketBoard(players, { limit = 10 } = {}) {
  const eligible = players.filter((p) => p.projTotal > 0 && p.price > 0);
  if (!eligible.length) return { replacement: replacementLevel(players), value: [], inefficiency: [] };

  const replacement = replacementLevel(eligible);
  const byProj = [...eligible].sort((a, b) => b.projTotal - a.projTotal);
  const byOwnership = [...eligible].sort((a, b) => b.ownership - a.ownership);
  const projRank = new Map(byProj.map((p, i) => [p.id, i + 1]));
  const ownRank = new Map(byOwnership.map((p, i) => [p.id, i + 1]));

  const scored = eligible.map((p) => {
    const vor = round1(p.projTotal - (replacement[p.pos] ?? 0));
    return {
      ...p,
      vor,
      vorPerM: round2(vor / p.price),
      projRank: projRank.get(p.id),
      ownRank: ownRank.get(p.id),
      // Positive means the market is behind the numbers.
      edge: ownRank.get(p.id) - projRank.get(p.id),
    };
  });

  return {
    replacement,
    value: [...scored].sort((a, b) => b.vorPerM - a.vorPerM).slice(0, limit),
    inefficiency: [...scored]
      .filter((p) => p.vor > 0 && p.projRank <= 120)
      .sort((a, b) => b.edge - a.edge)
      .slice(0, limit),
  };
}

export const __testing = { poissonAtLeast, shrink, minutesModel, positionPriors, POSITION };
