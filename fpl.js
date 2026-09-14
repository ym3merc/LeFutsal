// A general Fantasy Premier League dashboard: which players and teams look
// good for the next two gameweeks, built from the FPL API's own numbers.
//
// Kept at arm's length exactly like feeds.js — this has nothing to do with any
// one person's squad, holds no shared state, never throws, and a bad response
// just means the last good dashboard (or nothing) is shown until the next try.
//
// Two models run side by side over the same data:
//
//   baseline   form and points-per-game against fixture difficulty. A player's
//              own recent points, read back to them. Cheap, stable, and blind
//              to whether those points were earned or borrowed.
//
//   moneyball  the underlying game metrics that produce points — expected
//              goals and assists, expected goals conceded, saves, defensive
//              contributions — each converted at FPL's own scoring rate, with
//              minutes modelled separately. See metrics.js.
//
// The recommendation is a blend of the two, and the weight between them is not
// a guess: every gameweek is marked against the best XI that was available and
// the weight is re-fitted on what actually worked. See ledger.js. That loop —
// predict, mark, correct — is the whole point of the exercise, and it runs on
// the ordinary poll below without a scheduler anywhere.

import { availabilityOf, buildProfiles, projectFixture, marketBoard } from './metrics.js';
import {
  DEFAULT_BLEND, appendEntry, emptyLedger, gradeGameweek, normaliseLedger,
  seasonSummary, tuneBlend,
} from './ledger.js';
import { createClubElo } from './connectors.js';

const FPL_BASE = 'https://fantasy.premierleague.com/api';

// FPL's own fixture difficulty rating (1 easiest .. 5 hardest), turned into a
// scoring multiplier. Not a model of our own — just reading the signal FPL
// already publishes.
const FIXTURE_MULT = { 1: 1.30, 2: 1.15, 3: 1.00, 4: 0.85, 5: 0.70 };
const POSITION = { 1: 'GKP', 2: 'DEF', 3: 'MID', 4: 'FWD' };

/**
 * How much of the league's minutes must carry underlying metrics before the
 * moneyball model is allowed to influence anything.
 *
 * Every counter in the FPL payload reads zero on the first morning of a
 * season, and a metrics model fed zeroes ranks the whole league at its
 * positional average with total confidence. Below this line the blend is
 * forced to zero and the board runs on form alone, exactly as it did before
 * any of this existed.
 */
const MIN_COVERAGE = 0.25;

/** How many players per position are written down as having been considered. */
const SHORTLIST_PER_POSITION = 25;

const round1 = (n) => Math.round(n * 10) / 10;
const round2 = (n) => Math.round(n * 100) / 100;
const clamp01 = (n) => Math.min(1, Math.max(0, n));

/**
 * Build the dashboard from one bootstrap-static payload and one fixtures list.
 *
 * @param {object} bootstrap
 * @param {Array}  fixtures   ideally the whole season, not just what is left:
 *   the metrics model needs to know how many games each club has played to
 *   turn season totals into honest rates.
 * @param {object} [opts]
 * @param {number} [opts.blend]     0 = form only, 1 = metrics only. Normally
 *   whatever the ledger last fitted.
 * @param {Map}    [opts.ratings]   club ratings from an outside source.
 */
export function computeDashboard(bootstrap, fixtures, { blend = DEFAULT_BLEND, ratings = null } = {}) {
  const events = Array.isArray(bootstrap?.events) ? bootstrap.events : [];
  const teamsRaw = Array.isArray(bootstrap?.teams) ? bootstrap.teams : [];
  const elements = Array.isArray(bootstrap?.elements) ? bootstrap.elements : [];
  const teams = new Map(teamsRaw.map((t) => [t.id, t]));

  // `finished` lags behind the deadline — a gameweek's matches can still be
  // playing out for days after its deadline has passed. The deadline itself is
  // what decides whether a transfer or captaincy call can still be made.
  const now = Date.now();
  const upcoming = events
    .filter((e) => new Date(e.deadline_time).getTime() > now)
    .sort((a, b) => a.id - b.id)
    .slice(0, 2);
  if (!upcoming.length) throw new Error('no upcoming deadline in bootstrap-static');
  const gwIds = upcoming.map((e) => e.id);

  // Every team's fixtures across the two gameweeks, from both sides of each match.
  const byTeam = new Map();
  for (const f of fixtures) {
    if (!gwIds.includes(f.event)) continue;
    const add = (teamId, oppId, isHome) => {
      if (!byTeam.has(teamId)) byTeam.set(teamId, []);
      byTeam.get(teamId).push({
        gw: f.event,
        teamId,
        opponentId: oppId,
        opponent: teams.get(oppId)?.short_name ?? '?',
        home: isHome,
        difficulty: isHome ? f.team_h_difficulty : f.team_a_difficulty,
      });
    };
    add(f.team_h, f.team_a, true);
    add(f.team_a, f.team_h, false);
  }

  // Team form as a whole: FPL's own blended home/away strength rating, ranked,
  // each with what the two gameweeks actually hold for them. (FPL's separate
  // attack/defence strength fields are unpopulated this season — every team
  // reads 0 — so `strength_overall_*` is the only signal worth reading.)
  const teamForm = teamsRaw
    .map((t) => ({
      id: t.id,
      name: t.name,
      short: t.short_name,
      overall: round1((t.strength_overall_home + t.strength_overall_away) / 2),
      fixtures: (byTeam.get(t.id) || []).sort((a, b) => a.gw - b.gw),
    }))
    .sort((a, b) => b.overall - a.overall)
    .map((t, i) => ({ ...t, rank: i + 1 }));

  const maxOverall = Math.max(...teamForm.map((t) => t.overall), 1);

  // The metrics model's view of the same league, and how much of a season
  // there is behind it. Early enough in a season there is nothing to model
  // with, and the blend is held at zero until there is.
  const profiles = buildProfiles(bootstrap, { fixtures });
  const coverage = profiles.coverage;
  const blendW = coverage >= MIN_COVERAGE ? clamp01(blend) : 0;

  // Per player: two projections per gameweek, and the blend of them that the
  // board actually recommends on.
  //
  //   baseline   form and points-per-game against fixture difficulty, using
  //              only fields FPL already computes.
  //   moneyball  expected goals, assists, goals conceded, saves and defensive
  //              contributions, priced at FPL's own scoring rates. metrics.js.
  const players = elements.map((p) => {
    const team = teams.get(p.team);
    const fixturesForTeam = byTeam.get(p.team) || [];
    const form = Number(p.form) || 0;
    const ppg = Number(p.points_per_game) || 0;
    const base = Math.max(form, ppg * 0.6);
    // How likely they are to feature at all — FPL's own published number where
    // there is one, and the meaning of the flag where there is not. The same
    // function the metrics model uses, so the badge on the card and the
    // projection behind it can never disagree. See metrics.js.
    const confidence = availabilityOf(p) * 100;
    const profile = profiles.byId.get(p.id);

    const byGw = gwIds.map((gw) => {
      const fx = fixturesForTeam.filter((f) => f.gw === gw);
      if (!fx.length) return { gw, proj: 0, baseProj: 0, mbProj: 0, opponents: [] };
      const baseProj = fx.reduce(
        (sum, f) => sum + base * (FIXTURE_MULT[f.difficulty] ?? 1) * (confidence / 100), 0);
      // A double gameweek is two fixtures' worth of chances, so the projections
      // add; a blank is the empty sum above, which is zero.
      const shots = blendW > 0 && profile
        ? fx.map((f) => projectFixture(profile, f, { ratings }))
        : [];
      const mbProj = shots.reduce((sum, s) => sum + s.proj, 0);
      return {
        gw,
        proj: round1((1 - blendW) * baseProj + blendW * mbProj),
        baseProj: round1(baseProj),
        mbProj: round1(mbProj),
        // Where the metrics model thinks the points come from, for the one
        // gameweek anyone is about to act on.
        parts: gw === gwIds[0] && shots.length ? mergeParts(shots) : null,
        opponents: fx.map((f) => `${f.opponent}${f.home ? '' : ' (a)'}`),
      };
    });

    return {
      id: p.id,
      name: p.web_name,
      team: team?.short_name ?? '?',
      pos: POSITION[p.element_type] ?? '?',
      price: p.now_cost / 10,
      form,
      ppg,
      ownership: Number(p.selected_by_percent) || 0,
      status: p.status,
      news: String(p.news || '').slice(0, 140),
      confidence: Math.round(confidence),
      byGw,
      projTotal: round1(byGw.reduce((s, g) => s + g.proj, 0)),
      baselineTotal: round1(byGw.reduce((s, g) => s + g.baseProj, 0)),
      moneyballTotal: round1(byGw.reduce((s, g) => s + g.mbProj, 0)),
      metrics: profile ? {
        ninetys: profile.ninetys,
        xg90: profile.rates.xg,
        xa90: profile.rates.xa,
        xgi90: round2(profile.rates.xg + profile.rates.xa),
        xgc90: profile.rates.xgc,
        defcon90: profile.rates.defcon,
        bonus90: profile.rates.bonus,
        saves90: profile.rates.saves,
        expMinutes: profile.minutes.expMinutes,
        p60: profile.minutes.p60,
      } : null,
    };
  });

  // How many standard deviations above/below a "normal" week a projection is,
  // for a player's own position and gameweek — a mean and stdev taken over
  // every player actually projected to feature, not a bespoke score.
  for (const gw of gwIds) {
    for (const pos of Object.keys(POSITION).map((k) => POSITION[k])) {
      const values = players
        .filter((p) => p.pos === pos)
        .map((p) => p.byGw.find((g) => g.gw === gw)?.proj ?? 0)
        .filter((v) => v > 0);
      if (values.length < 2) continue;
      const mean = values.reduce((s, v) => s + v, 0) / values.length;
      const variance = values.reduce((s, v) => s + (v - mean) ** 2, 0) / values.length;
      const stdev = Math.sqrt(variance) || 1;
      for (const p of players) {
        if (p.pos !== pos) continue;
        const g = p.byGw.find((x) => x.gw === gw);
        if (g && g.proj > 0) g.z = round1((g.proj - mean) / stdev);
      }
    }
  }

  const topPicks = { GKP: [], DEF: [], MID: [], FWD: [] };
  for (const p of players) if (topPicks[p.pos]) topPicks[p.pos].push(p);
  for (const pos of Object.keys(topPicks)) {
    topPicks[pos] = topPicks[pos].sort((a, b) => b.projTotal - a.projTotal).slice(0, 8);
  }

  const bestValue = players
    .filter((p) => p.projTotal > 0 && p.price > 0)
    .map((p) => ({ ...p, ptsPerM: round1(p.projTotal / p.price) }))
    .sort((a, b) => b.ptsPerM - a.ptsPerM)
    .slice(0, 8);

  const differentials = players
    .filter((p) => p.ownership < 10 && p.projTotal > 0)
    .sort((a, b) => b.projTotal - a.projTotal)
    .slice(0, 8);

  const injuryWatch = players
    .filter((p) => p.status !== 'a' && (p.ownership >= 2 || p.status === 'i' || p.status === 's'))
    .sort((a, b) => b.ownership - a.ownership)
    .slice(0, 12);

  // One statistically-best XI per gameweek, and the single player projected to
  // gather the most points that week — both computed fresh per gameweek, since
  // fixtures (and so who's actually worth starting) change week to week.
  //
  // For the gameweek about to be played, each model's own XI is worked out as
  // well. They are what gets written down and marked, and showing them side by
  // side is the honest way to present a blend: here is what each half of the
  // recommendation would have done on its own.
  const gameweeks = gwIds.map((gw, i) => {
    const first = i === 0;
    const bestXI = bestXIOf(scoreFor(players, gw, 'proj'));
    return {
      gw,
      name: upcoming.find((e) => e.id === gw)?.name ?? `Gameweek ${gw}`,
      bestXI,
      models: first ? {
        baseline: bestXIOf(scoreFor(players, gw, 'baseProj')),
        moneyball: blendW > 0 ? bestXIOf(scoreFor(players, gw, 'mbProj')) : null,
        blended: bestXI,
      } : null,
      mvp: scoreFor(players, gw, 'proj').sort((a, b) => b.gwProj - a.gwProj)[0] ?? null,
    };
  });

  // Everyone who was seriously in the running for the first gameweek, with
  // each model's number on them. This is what the marking runs against later:
  // without it, "the model missed him" and "the model never looked at him" are
  // indistinguishable afterwards. Every player any model actually picked is in
  // it by construction — the budget occasionally pulls a cheap name in from
  // outside the top twenty-five, and a picked player missing from the record
  // would be marked as a bare id.
  const shortlist = buildShortlist(players, gwIds[0], SHORTLIST_PER_POSITION,
    Object.values(gameweeks[0]?.models ?? {}).flatMap((xi) => xi?.players ?? []));

  return {
    fetchedAt: Date.now(),
    deadline: { gw: upcoming[0].id, name: upcoming[0].name, isoUtc: upcoming[0].deadline_time },
    gameweeks,
    teamForm,
    maxOverall,
    topPicks,
    bestValue,
    differentials,
    injuryWatch,
    moneyball: {
      // What the metrics model is running on, so the dashboard can be honest
      // about it rather than presenting a projection with no provenance.
      coverage: round2(coverage),
      blend: round2(blendW),
      requestedBlend: round2(clamp01(blend)),
      ratedClubs: ratings?.size ?? 0,
      ...marketBoard(players.filter((p) => p.pos !== '?')),
    },
    shortlist,
  };
}

/** One gameweek's slice of every player, scored on whichever model is asked for. */
function scoreFor(players, gw, key) {
  const out = [];
  for (const p of players) {
    const g = p.byGw.find((x) => x.gw === gw);
    const value = g?.[key] ?? 0;
    if (!g || value <= 0) continue;
    out.push({ ...p, gwProj: value, gwOpponents: g.opponents, gwZ: g.z ?? 0, gwParts: g.parts ?? null });
  }
  return out;
}

/** A double gameweek's two projections, added up part by part. */
function mergeParts(shots) {
  const out = {};
  for (const s of shots) {
    for (const [k, v] of Object.entries(s.parts)) out[k] = round2((out[k] ?? 0) + v);
  }
  return out;
}

/**
 * The candidates written down before a deadline.
 *
 * Deep enough per position that the optimiser re-run during tuning has a real
 * choice under the budget and three-per-club rules — a shortlist of eleven
 * would make every re-fit produce the same team. Deliberately not the whole
 * league: this is stored every week for a season.
 */
function buildShortlist(players, gw, perPosition = SHORTLIST_PER_POSITION, alsoInclude = []) {
  const row = (p) => {
    const g = p.byGw.find((x) => x.gw === gw);
    return {
      id: p.id, name: p.name, team: p.team, pos: p.pos, price: p.price,
      baseline: g?.baseProj ?? 0, moneyball: g?.mbProj ?? 0, blended: g?.proj ?? 0,
    };
  };

  const rows = new Map();
  for (const pos of Object.values(POSITION)) {
    const cohort = players
      .filter((p) => p.pos === pos)
      .map(row)
      .filter((r) => r.baseline > 0 || r.moneyball > 0)
      .sort((a, b) => Math.max(b.baseline, b.moneyball) - Math.max(a.baseline, a.moneyball))
      .slice(0, perPosition);
    for (const r of cohort) rows.set(r.id, r);
  }
  for (const p of alsoInclude) if (!rows.has(p.id)) rows.set(p.id, row(p));
  return [...rows.values()];
}

/* ────────────────────────────────────────────── how the advice actually did */

/** Every player who could have been picked, in the shape the optimiser wants. */
function leaguePool(bootstrap) {
  const teams = new Map((bootstrap?.teams ?? []).map((t) => [t.id, t]));
  return (bootstrap?.elements ?? [])
    .filter((e) => POSITION[e.element_type])
    .map((e) => ({
      id: e.id,
      name: e.web_name,
      team: teams.get(e.team)?.short_name ?? '?',
      pos: POSITION[e.element_type],
      price: e.now_cost / 10,
    }));
}

/** The current gameweek's points, read off bootstrap-static. */
const liveFromBootstrap = (elements) => new Map(elements.map((e) => [
  e.id, { points: e.event_points ?? 0, minutes: e.minutes ?? 0 },
]));

/**
 * What every player really scored in one gameweek, from event/{gw}/live.
 *
 * The endpoint that matters for marking: it is keyed by gameweek, so it still
 * says the right thing in March about what happened in September, and it
 * carries minutes alongside points so a player who never came on can be shown
 * as such rather than as a bad pick.
 */
export function actualsFromLive(live) {
  const rows = Array.isArray(live?.elements) ? live.elements : [];
  const out = new Map();
  for (const r of rows) {
    if (!Number.isFinite(r?.id)) continue;
    out.set(r.id, {
      points: Number(r.stats?.total_points) || 0,
      minutes: Number(r.stats?.minutes) || 0,
    });
  }
  return out;
}

/**
 * Score last week's recommendation against the best that was available.
 *
 * Only honest if the recommendation was written down BEFORE the deadline —
 * re-deriving it now would use form the players earned during the very
 * gameweek being judged, and would tell you nothing. So the snapshot taken
 * while the gameweek was still upcoming is the input, and this only reports
 * on a gameweek that has one.
 *
 * The gap between the two is the number worth looking at: the recommendation
 * is not competing with a realistic alternative, it is competing with perfect
 * hindsight, which nobody reaches.
 */
export function computeReview(bootstrap, snapshot, actuals = null) {
  const events = Array.isArray(bootstrap?.events) ? bootstrap.events : [];
  const elements = Array.isArray(bootstrap?.elements) ? bootstrap.elements : [];
  const current = events.find((e) => e.is_current);
  if (!current || !elements.length) return null;

  // While a gameweek is still being played, bootstrap-static's `event_points`
  // is the live figure and is the right thing to read. Once the season moves
  // on it refers to a different gameweek entirely, so anything looking further
  // back is handed the per-gameweek figures from the live endpoint instead.
  const scored = actuals ?? liveFromBootstrap(elements);
  const played = leaguePool(bootstrap).map((p) => ({
    ...p,
    minutes: scored.get(p.id)?.minutes ?? 0,
    gwProj: scored.get(p.id)?.points ?? 0,   // what they actually got
  }));
  const best = bestXIOf(played);
  if (!best) return null;

  const points = new Map(played.map((p) => [p.id, p]));
  const recommended = snapshot?.gw === current.id && Array.isArray(snapshot.xi)
    ? {
        shape: snapshot.shape ?? null,
        players: snapshot.xi.map((p) => ({
          ...p,
          gwProj: points.get(p.id)?.gwProj ?? 0,   // actual, for drawing
          projected: p.proj ?? 0,                  // what we said beforehand
          minutes: points.get(p.id)?.minutes ?? 0,
        })),
      }
    : null;

  const sum = (xi) => round1((xi?.players ?? []).reduce((n, p) => n + (p.gwProj ?? 0), 0));
  const bestPts = sum(best);
  const gotPts = recommended ? sum(recommended) : null;

  return {
    gw: current.id,
    name: current.name,
    finished: current.finished === true,
    dataChecked: current.data_checked === true,
    best: { ...best, points: bestPts },
    recommended: recommended && {
      ...recommended,
      points: gotPts,
      projected: round1(recommended.players.reduce((n, p) => n + (p.projected ?? 0), 0)),
    },
    delta: gotPts === null ? null : round1(gotPts - bestPts),
    captured: Boolean(recommended),
  };
}
/** Formation shapes FPL itself allows: outfield defender/midfielder/forward counts summing to 10. */
const FPL_SHAPES = [
  { def: 3, mid: 4, fwd: 3 }, { def: 3, mid: 5, fwd: 2 },
  { def: 4, mid: 3, fwd: 3 }, { def: 4, mid: 4, fwd: 2 }, { def: 4, mid: 5, fwd: 1 },
  { def: 5, mid: 3, fwd: 2 }, { def: 5, mid: 4, fwd: 1 },
];
const SQUAD_BUDGET = 100.0;
const MAX_PER_CLUB = 3;

/**
 * The highest-scoring valid XI from an already-scored list: a real FPL
 * formation, within the £100m budget and the 3-per-club rule everyone actually
 * plays under.
 *
 * This is a greedy constructive heuristic, not an exhaustive search: take the
 * top scoring player at each slot, then repeatedly swap the weakest offending
 * starter for the best affordable, rule-compliant alternative until the budget
 * and club limit both hold. It runs in a few hundred comparisons and lands on
 * the true optimum or somewhere imperceptibly below it — a full integer program
 * would guarantee the optimum but is more machinery than a gameweek pick needs.
 *
 * One function, used four ways: over what each model PROJECTS, over what
 * players ACTUALLY got, and over a re-weighted blend while the ledger is
 * re-fitting itself. Comparing a projection against a best XI chosen by a
 * different set of rules would flatter or punish it for the wrong reason, so
 * all four go through here.
 */
export function bestXIOf(scored) {
  const byPos = { GKP: [], DEF: [], MID: [], FWD: [] };
  for (const p of scored) if (byPos[p.pos]) byPos[p.pos].push(p);
  for (const pos of Object.keys(byPos)) byPos[pos].sort((a, b) => b.gwProj - a.gwProj);

  let best = null;
  for (const shape of FPL_SHAPES) {
    const xi = selectShape(byPos, shape);
    if (xi && (!best || xi.totalProj > best.totalProj)) best = xi;
  }
  return best;
}

function selectShape(byPos, shape) {
  const need = { GKP: 1, DEF: shape.def, MID: shape.mid, FWD: shape.fwd };
  for (const pos of Object.keys(need)) {
    if ((byPos[pos]?.length ?? 0) < need[pos]) return null; // not enough fit, projected players
  }
  let squad = Object.entries(need).flatMap(([pos, n]) => byPos[pos].slice(0, n));

  const cost = (list) => round1(list.reduce((s, p) => s + p.price, 0));
  const clubCounts = (list) => {
    const m = new Map();
    for (const p of list) m.set(p.team, (m.get(p.team) ?? 0) + 1);
    return m;
  };

  let guard = 0;
  while (guard++ < 200) {
    const clubs = clubCounts(squad);
    const overClub = squad.filter((p) => clubs.get(p.team) > MAX_PER_CLUB);
    const overBudget = cost(squad) > SQUAD_BUDGET;
    if (!overClub.length && !overBudget) break;

    // Fix the club breach first — it can't be solved by cheaper alternatives —
    // then work down from the weakest starter until the budget clears.
    const offenders = overClub.length ? overClub : [...squad].sort((a, b) => a.gwProj - b.gwProj);
    offenders.sort((a, b) => a.gwProj - b.gwProj);
    const out = offenders[0];
    const roomLeft = SQUAD_BUDGET - cost(squad) + out.price;
    const usedIds = new Set(squad.map((p) => p.id));

    const candidates = byPos[out.pos].filter((p) => {
      if (usedIds.has(p.id) || p.price > roomLeft) return false;
      const already = p.team === out.team ? (clubs.get(p.team) ?? 0) - 1 : (clubs.get(p.team) ?? 0);
      return already < MAX_PER_CLUB;
    });
    if (!candidates.length) return null; // this shape cannot be made to fit either rule

    squad = squad.map((p) => (p.id === out.id ? candidates[0] : p));
  }
  if (cost(squad) > SQUAD_BUDGET || [...clubCounts(squad).values()].some((n) => n > MAX_PER_CLUB)) return null;

  return {
    shape,
    players: squad,
    totalCost: cost(squad),
    totalProj: round1(squad.reduce((s, p) => s + p.gwProj, 0)),
  };
}

/* ─────────────────────────────────────────────── the automated weekly loop */

/**
 * What is written down about a gameweek before it is played.
 *
 * Three things, and each earns its place:
 *
 *   the XI each model picked, so the recommendation can be marked against
 *   reality rather than re-derived afterwards — re-deriving it would use form
 *   the players earned during the very gameweek being judged, and would tell
 *   you nothing;
 *
 *   the shortlist every model was choosing from, with each model's number on
 *   every player, so the re-fit later has something to search over and so
 *   "the model rated him badly" and "the model never considered him" stay
 *   distinguishable;
 *
 *   the blend weight in force at the time, so a week's result can be read
 *   against the settings that produced it.
 *
 * Written on every poll until the deadline passes, and then never again — the
 * gameweek drops out of the upcoming list the moment its deadline does, so
 * what ends up marked is exactly the last advice the board was giving when the
 * deadline hit. That is what anyone acting on it would have acted on.
 */
function snapshotOf(gw, shortlist, blendW) {
  const xiOf = (xi) => (xi ? {
    shape: xi.shape,
    ids: xi.players.map((p) => p.id),
    projected: round1(xi.totalProj),
    cost: xi.totalCost,
  } : null);

  return {
    gw: gw.gw,
    name: gw.name,
    capturedAt: Date.now(),
    blend: { w: blendW },
    recommended: 'blended',
    // The recommended XI in full, which is what the review pitch redraws.
    shape: gw.bestXI.shape,
    xi: gw.bestXI.players.map((p) => ({
      id: p.id, name: p.name, team: p.team, pos: p.pos, price: p.price, proj: p.gwProj,
    })),
    models: {
      baseline: xiOf(gw.models?.baseline),
      moneyball: xiOf(gw.models?.moneyball),
      blended: xiOf(gw.bestXI),
    },
    board: shortlist,
  };
}

/** Storage format. Bumped when the shape of what is saved changes. */
const STATE_VERSION = 2;

/**
 * Read whatever is in storage, whatever version wrote it.
 *
 * Version 1 was a bare map of gameweek to snapshot, with no ledger and no
 * shortlists. Those snapshots are still perfectly good recommendations to mark
 * — they just cannot contribute to a re-fit, which is handled by the marking
 * code rather than by throwing a season's record away on an upgrade.
 */
function readState(saved) {
  if (!saved || typeof saved !== 'object') {
    return { snapshots: {}, ledger: emptyLedger() };
  }
  if (saved.version === STATE_VERSION || saved.snapshots) {
    return {
      snapshots: saved.snapshots && typeof saved.snapshots === 'object' ? saved.snapshots : {},
      ledger: normaliseLedger(saved.ledger),
    };
  }
  const snapshots = Object.fromEntries(
    Object.entries(saved).filter(([gw, snap]) => Number.isFinite(Number(gw)) && snap?.xi));
  return { snapshots, ledger: emptyLedger() };
}

/**
 * @param {object} opts
 * @param {() => boolean} opts.isWatched  whether anybody is connected.
 * @param {() => void} opts.onUpdate      called when there is a fresh dashboard.
 * @param {object} [opts.store]           where the season's record is kept.
 * @param {object} [opts.ratings]         an outside club-rating feed; ClubElo by default.
 */
export function createFplBoard({
  isWatched = () => true, onUpdate = () => {}, fetchImpl = fetch, store = null, ratings = null,
} = {}) {
  const state = { dashboard: null, review: null, season: null, error: null };
  // gw -> what was advised, for gameweeks not yet marked.
  let snapshots = {};
  let ledger = emptyLedger();
  let timer = null;
  const elo = ratings ?? createClubElo({ fetchImpl, log: (msg) => console.log(msg) });

  const currentGw = (bootstrap) =>
    (bootstrap?.events ?? []).find((e) => e.is_current)?.id ?? null;
  const isGraded = (gw) => ledger.entries.some((e) => e.gw === Number(gw));

  async function persist() {
    try {
      await store?.save({ version: STATE_VERSION, snapshots, ledger });
    } catch (err) {
      console.warn(`[fpl] could not save: ${err.message}`);
    }
  }

  async function fetchJson(url) {
    const res = await fetchImpl(url, {
      headers: { 'User-Agent': 'LeFutsal/1.0 (weekly kickabout team sheet)' },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
    return res.json();
  }

  /**
   * Mark every gameweek that has become final since the last look, and re-fit.
   *
   * `data_checked` is FPL's own word for "bonus points are settled and nothing
   * will move again", which is the earliest moment a gameweek can honestly be
   * marked. Anything before that grades against provisional bonus and would
   * have to be rewritten a day later.
   *
   * Nothing here is time-triggered. If the board sat unwatched for a fortnight
   * it simply marks both gameweeks the next time somebody opens the tab, in
   * order, from snapshots that were written before either deadline. A missed
   * week is a delayed mark, never a lost one — which is exactly the property a
   * scheduler would have been bought for, without the scheduler.
   */
  async function settle(bootstrap) {
    const events = bootstrap?.events ?? [];
    const due = events
      .filter((e) => e.data_checked && snapshots[e.id] && !isGraded(e.id))
      .sort((a, b) => a.id - b.id);
    if (!due.length) return false;

    const pool = leaguePool(bootstrap);
    let marked = false;
    for (const event of due) {
      let actuals;
      try {
        actuals = actualsFromLive(await fetchJson(`${FPL_BASE}/event/${event.id}/live/`));
      } catch (err) {
        console.warn(`[fpl] could not mark GW${event.id} yet: ${err?.message || err}`);
        continue;                                  // try again on the next poll
      }
      if (!actuals.size) continue;

      const entry = gradeGameweek({
        snapshot: snapshots[event.id], actuals, event, pickXI: bestXIOf, pool,
      });
      if (!entry) continue;

      ledger = appendEntry(ledger, entry);
      // The loop closes here: what just happened changes what is advised next.
      ledger.blend = tuneBlend(ledger, bestXIOf, { current: ledger.blend.w });
      marked = true;
      console.log(`[fpl] marked ${entry.name}: ${entry.recommended?.points ?? '?'} of a possible ` +
        `${entry.best.points} (${entry.pctOfMax ?? '?'}%), blend now ${ledger.blend.w}`);
    }
    return marked;
  }

  /** A snapshot has done its job once its gameweek is marked and behind us. */
  function prune(bootstrap) {
    const current = currentGw(bootstrap);
    const before = Object.keys(snapshots).length;
    snapshots = Object.fromEntries(Object.entries(snapshots).filter(([gw]) =>
      !(isGraded(gw) && current !== null && Number(gw) < current)));
    return Object.keys(snapshots).length !== before;
  }

  async function poll() {
    if (!isWatched()) { schedule(); return; }
    try {
      const [bootstrap, fixtures] = await Promise.all([
        fetchJson(`${FPL_BASE}/bootstrap-static/`),
        // The whole season, not just what is left: the metrics model needs to
        // know how many games each club has played to read season totals as rates.
        fetchJson(`${FPL_BASE}/fixtures/`),
      ]);
      const clubRatings = await elo.get(bootstrap?.teams ?? []);

      let dirty = false;
      try {
        const dashboard = computeDashboard(bootstrap, fixtures, {
          blend: ledger.blend.w, ratings: clubRatings,
        });
        // The shortlist is for the record, not for the browser.
        const { shortlist, ...wire } = dashboard;
        state.dashboard = { ...wire, ratings: elo.describe?.() ?? null };

        const next = dashboard.gameweeks[0];
        if (next?.bestXI && !isGraded(next.gw)) {
          snapshots[next.gw] = snapshotOf(next, shortlist, dashboard.moneyball.blend);
          dirty = true;
        }
      } catch (err) {
        // Between a season's last deadline and the next season's first there
        // is nothing to advise, which is not a failure — and must not stop the
        // final gameweek of the season from being marked, which is what would
        // happen if this took the whole poll down with it.
        console.warn(`[fpl] nothing to advise right now: ${err?.message || err}`);
      }

      if (await settle(bootstrap)) dirty = true;
      if (prune(bootstrap)) dirty = true;
      if (dirty) await persist();

      state.review = computeReview(bootstrap, snapshots[currentGw(bootstrap)]);
      state.season = seasonSummary(ledger);
      state.error = null;
      onUpdate();
    } catch (err) {
      console.warn(`[fpl] ${err?.message || err}`);
      // Keep showing the last good dashboard through a blip; only report an
      // error once there has never been one, same policy as the other feeds.
      if (!state.dashboard) {
        state.error = String(err?.message || err);
        onUpdate();
      }
    }
    schedule();
  }

  /**
   * Poll every 30 minutes normally — plenty for form, fixtures and prices —
   * but every 10 minutes inside the last 3 hours before the deadline, so a
   * Friday-evening injury update reaches the board before the deadline does,
   * and so the recommendation that gets written down is the final one.
   */
  function schedule() {
    clearTimeout(timer);
    const msToDeadline = state.dashboard?.deadline?.isoUtc
      ? new Date(state.dashboard.deadline.isoUtc).getTime() - Date.now()
      : Infinity;
    const every = msToDeadline > 0 && msToDeadline < 3 * 60 * 60 * 1000 ? 10 * 60 * 1000 : 30 * 60 * 1000;
    timer = setTimeout(poll, every);
    timer.unref?.();
  }

  return {
    snapshot: () => (state.dashboard
      ? { ready: true, ...state.dashboard, review: state.review, season: state.season }
      : { ready: false, error: state.error }),
    wake() { if (!state.dashboard) poll(); },
    async start() {
      try {
        const restored = readState(await store?.load());
        snapshots = restored.snapshots;
        ledger = restored.ledger;
        if (ledger.entries.length) {
          console.log(`[fpl] ${ledger.entries.length} marked gameweeks on record, ` +
            `blend ${ledger.blend.w} (${ledger.blend.note})`);
        }
      } catch (err) {
        console.warn(`[fpl] could not read what was written down: ${err.message}`);
      }
      await poll();
    },
    stop() { clearTimeout(timer); },
    /** For tests and for the backtest: the record, without going through a socket. */
    ledger: () => ledger,
  };
}
