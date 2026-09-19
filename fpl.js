// A general Fantasy Premier League dashboard: which players and teams look
// good for the next two gameweeks, built from the FPL API's own numbers.
//
// Kept at arm's length exactly like feeds.js — this has nothing to do with any
// one person's squad, holds no shared state, never throws, and a bad response
// just means the last good dashboard (or nothing) is shown until the next try.

const FPL_BASE = 'https://fantasy.premierleague.com/api';

// FPL's own fixture difficulty rating (1 easiest .. 5 hardest), turned into a
// scoring multiplier. Not a model of our own — just reading the signal FPL
// already publishes.
const FIXTURE_MULT = { 1: 1.30, 2: 1.15, 3: 1.00, 4: 0.85, 5: 0.70 };
const POSITION = { 1: 'GKP', 2: 'DEF', 3: 'MID', 4: 'FWD' };

const round1 = (n) => Math.round(n * 10) / 10;

/** Build the dashboard from one bootstrap-static payload and one fixtures list. */
export function computeDashboard(bootstrap, fixtures) {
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
        opponent: teams.get(oppId)?.short_name ?? '?',
        home: isHome,
        difficulty: isHome ? f.team_h_difficulty : f.team_a_difficulty,
      });
    };
    add(f.team_h, f.team_a, true);
    add(f.team_a, f.team_h, false);
  }

  // The next five, for a player's own card. The two-gameweek window above is
  // what the projections are built from; a fixture run is read five deep.
  const next5 = new Map();
  for (const f of [...fixtures].sort((a, b) => (a.event ?? 99) - (b.event ?? 99))) {
    const add = (teamId, oppId, isHome) => {
      const list = next5.get(teamId) ?? next5.set(teamId, []).get(teamId);
      if (list.length >= 5) return;
      list.push({
        gw: f.event,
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
      next5: next5.get(t.id) || [],
    }))
    .sort((a, b) => b.overall - a.overall)
    .map((t, i) => ({ ...t, rank: i + 1 }));

  const maxOverall = Math.max(...teamForm.map((t) => t.overall), 1);

  // Per player: a form/fixture/availability projection for each of the two
  // gameweeks, using only fields FPL already computes (form, points per game,
  // chance of playing, fixture difficulty) rather than a bespoke model.
  const players = elements.map((p) => {
    const team = teams.get(p.team);
    const fixturesForTeam = byTeam.get(p.team) || [];
    const form = Number(p.form) || 0;
    const ppg = Number(p.points_per_game) || 0;
    const base = Math.max(form, ppg * 0.6);
    const chance = p.chance_of_playing_next_round;
    // A fit player with no flag plays; anyone flagged is discounted toward how
    // likely FPL itself says they are to feature, injured/suspended floored low.
    const confidence = p.status === 'a' ? (chance ?? 100) : Math.min(chance ?? 25, 25);

    const byGw = gwIds.map((gw) => {
      const fx = fixturesForTeam.filter((f) => f.gw === gw);
      if (!fx.length) return { gw, proj: 0, opponents: [] };
      const proj = fx.reduce((sum, f) => sum + base * (FIXTURE_MULT[f.difficulty] ?? 1) * (confidence / 100), 0);
      return {
        gw,
        proj: round1(proj),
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

  /**
   * One ranked list, not four sliced ones.
   *
   * The page used to be sent the top eight per position, the top eight by
   * value and the top eight differentials — three answers to three questions
   * the server had to guess in advance. Send the ranking instead and let the
   * dashboard filter it: every one of those lists is a filter over this one,
   * and so is every question nobody thought to ask.
   *
   * Capped at 150. Past that the projection is indistinguishable from noise
   * and it is only weight on a free instance's socket.
   */
  const ranked = players
    .filter((p) => p.projTotal > 0 && p.price > 0)
    .sort((a, b) => b.projTotal - a.projTotal)
    .slice(0, 150)
    .map((p) => ({ ...p, ptsPerM: round1(p.projTotal / p.price) }));

  const injuryWatch = players
    .filter((p) => p.status !== 'a' && (p.ownership >= 2 || p.status === 'i' || p.status === 's'))
    .sort((a, b) => b.ownership - a.ownership)
    .slice(0, 12);

  // One statistically-best XI per gameweek, and the single player projected to
  // gather the most points that week — both computed fresh per gameweek, since
  // fixtures (and so who's actually worth starting) change week to week.
  const gameweeks = gwIds.map((gw) => ({
    gw,
    name: upcoming.find((e) => e.id === gw)?.name ?? `Gameweek ${gw}`,
    bestXI: pickBestXI(players, gw),
    mvp: players
      .filter((p) => (p.byGw.find((g) => g.gw === gw)?.proj ?? 0) > 0)
      .map((p) => {
        const g = p.byGw.find((x) => x.gw === gw);
        return { ...p, gwProj: g.proj, gwOpponents: g.opponents, gwZ: g.z ?? 0 };
      })
      .sort((a, b) => b.gwProj - a.gwProj)[0] ?? null,
  }));

  return {
    fetchedAt: Date.now(),
    deadline: { gw: upcoming[0].id, name: upcoming[0].name, isoUtc: upcoming[0].deadline_time },
    gameweeks,
    teamForm,
    maxOverall,
    players: ranked,
    injuryWatch,
  };
}

/* ────────────────────────────────────────────── how the advice actually did */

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
export function computeReview(bootstrap, snapshot) {
  const events = Array.isArray(bootstrap?.events) ? bootstrap.events : [];
  const elements = Array.isArray(bootstrap?.elements) ? bootstrap.elements : [];
  const teamsRaw = Array.isArray(bootstrap?.teams) ? bootstrap.teams : [];
  const current = events.find((e) => e.is_current);
  if (!current || !elements.length) return null;

  const teams = new Map(teamsRaw.map((t) => [t.id, t]));
  const asPlayer = (e) => ({
    id: e.id,
    name: e.web_name,
    team: teams.get(e.team)?.short_name ?? '?',
    pos: POSITION[e.element_type] ?? '?',
    price: e.now_cost / 10,
    minutes: e.minutes,
    gwProj: e.event_points ?? 0,          // what they actually got, scored the same way
    // Carried so a player tapped out of a reviewed XI has a card worth reading;
    // most of them are nowhere near the ranked lists the dashboard returns.
    ownership: Number(e.selected_by_percent) || 0,
    status: e.status,
    news: String(e.news || '').slice(0, 140),
  });

  const played = elements.filter((e) => POSITION[e.element_type]).map(asPlayer);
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
/**
 * Fold one gameweek's review into the season record, or `null` if it adds
 * nothing new.
 *
 * One row per gameweek, rewritten while the week is still provisional and
 * frozen once FPL marks it data-checked. Keeping it as a map keyed by
 * gameweek makes a re-poll idempotent — the same week can be scored a dozen
 * times on a Sunday and still occupy one row.
 */
export function mergeHistory(history, review) {
  if (!review?.recommended) return null;
  const row = {
    gw: review.gw,
    name: review.name,
    recommended: review.recommended.points,
    projected: review.recommended.projected,
    best: review.best.points,
    delta: review.delta,
    final: review.dataChecked === true,
  };
  const prev = history[row.gw];
  if (prev && prev.recommended === row.recommended && prev.best === row.best && prev.final === row.final) {
    return null;
  }
  return { ...history, [row.gw]: row };
}

/** The season record as a table reads it: oldest gameweek first. */
export const historyRows = (history) =>
  Object.values(history ?? {}).sort((a, b) => a.gw - b.gw);

/** Formation shapes FPL itself allows: outfield defender/midfielder/forward counts summing to 10. */
const FPL_SHAPES = [
  { def: 3, mid: 4, fwd: 3 }, { def: 3, mid: 5, fwd: 2 },
  { def: 4, mid: 3, fwd: 3 }, { def: 4, mid: 4, fwd: 2 }, { def: 4, mid: 5, fwd: 1 },
  { def: 5, mid: 3, fwd: 2 }, { def: 5, mid: 4, fwd: 1 },
];
const SQUAD_BUDGET = 100.0;
const MAX_PER_CLUB = 3;

/**
 * The highest-projected valid XI for one gameweek: a real FPL formation, within
 * the £100m budget and the 3-per-club rule everyone actually plays under.
 *
 * This is a greedy constructive heuristic, not an exhaustive search: take the
 * top projected player at each slot, then repeatedly swap the weakest offending
 * starter for the best affordable, rule-compliant alternative until the budget
 * and club limit both hold. It runs in a few hundred comparisons and lands on
 * the true optimum or somewhere imperceptibly below it — a full integer program
 * would guarantee the optimum but is more machinery than a gameweek pick needs.
 */
function pickBestXI(players, gw) {
  const scored = [];
  for (const p of players) {
    const g = p.byGw.find((x) => x.gw === gw);
    if (!g || g.proj <= 0) continue;
    scored.push({ ...p, gwProj: g.proj, gwOpponents: g.opponents, gwZ: g.z ?? 0 });
  }
  return bestXIOf(scored);
}

/**
 * The highest-scoring valid XI from an already-scored list.
 *
 * Split out from pickBestXI so the same search — real formation, budget and
 * three-per-club — can be run over what players are PROJECTED to get and over
 * what they ACTUALLY got. Comparing a projection against a best XI chosen by a
 * different set of rules would flatter or punish it for the wrong reason.
 */
function bestXIOf(scored) {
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

/**
 * @param {object} opts
 * @param {() => boolean} opts.isWatched  whether anybody is connected.
 * @param {() => void} opts.onUpdate      called when there is a fresh dashboard.
 */
/**
 * What is written down about a gameweek, so it can be marked afterwards.
 *
 * Only the XI and what it was projected to get — enough to redraw the pitch
 * and to compare against reality. Kept for the gameweek being reviewed and
 * the one just captured, and nothing older: this is a scorecard for the week,
 * not a season archive.
 */
function snapshotOf(gw, xi) {
  return {
    gw,
    capturedAt: Date.now(),
    shape: xi.shape,
    xi: xi.players.map((p) => ({
      id: p.id, name: p.name, team: p.team, pos: p.pos, price: p.price, proj: p.gwProj,
    })),
  };
}

export function createFplBoard({
  isWatched = () => true, onUpdate = () => {}, fetchImpl = fetch, store = null,
} = {}) {
  const state = { dashboard: null, review: null, error: null };
  // gw -> snapshot, pruned to the gameweek under review and the next one.
  let snapshots = {};
  // gw -> { recommended, best, delta }. Never pruned: the pitches are a weekly
  // scorecard, but the two numbers are the season-long record the advice is
  // meant to be tuned against.
  let history = {};
  let timer = null;

  const reviewGw = (bootstrap) =>
    (bootstrap?.events ?? []).find((e) => e.is_current)?.id ?? null;

  /** Keep this week's card and next week's, drop the rest. */
  async function persist(bootstrap) {
    const keep = reviewGw(bootstrap);
    snapshots = Object.fromEntries(
      Object.entries(snapshots).filter(([gw]) => keep === null || Number(gw) >= keep));
    try { await store?.save({ snapshots, history }); } catch (err) { console.warn(`[fpl] could not save: ${err.message}`); }
  }

  async function fetchJson(url) {
    const res = await fetchImpl(url, {
      headers: { 'User-Agent': 'LeFutsal/1.0 (weekly kickabout team sheet)' },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
    return res.json();
  }

  async function poll() {
    if (!isWatched()) { schedule(); return; }
    try {
      const [bootstrap, fixtures] = await Promise.all([
        fetchJson(`${FPL_BASE}/bootstrap-static/`),
        fetchJson(`${FPL_BASE}/fixtures/?future=1`),
      ]);
      state.dashboard = computeDashboard(bootstrap, fixtures);

      // Write down what is being advised for the next gameweek, before it is
      // played. Marking it afterwards is only meaningful against what was
      // actually said at the time.
      const next = state.dashboard.gameweeks?.[0];
      if (next?.bestXI && !snapshots[next.gw]) {
        snapshots[next.gw] = snapshotOf(next.gw, next.bestXI);
        await persist(bootstrap);
      }

      state.review = computeReview(bootstrap, snapshots[reviewGw(bootstrap)]);
      const merged = mergeHistory(history, state.review);
      if (merged) { history = merged; await persist(bootstrap); }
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
   * Friday-evening injury update reaches the board before the deadline does.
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
      ? { ready: true, ...state.dashboard, review: state.review, history: historyRows(history) }
      : { ready: false, error: state.error }),
    wake() { if (!state.dashboard) poll(); },
    async start() {
      try {
        const saved = await store?.load();
        // Older deploys wrote the snapshot map alone, with no history beside it.
        if (saved && typeof saved === 'object') {
          snapshots = saved.snapshots ?? saved;
          history = saved.history ?? {};
        }
      } catch (err) {
        console.warn(`[fpl] could not read what was written down: ${err.message}`);
      }
      await poll();
    },
    stop() { clearTimeout(timer); },
  };
}
