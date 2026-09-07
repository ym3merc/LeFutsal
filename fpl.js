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

  return {
    fetchedAt: Date.now(),
    deadline: { gw: upcoming[0].id, name: upcoming[0].name, isoUtc: upcoming[0].deadline_time },
    gameweeks: upcoming.map((e) => ({ gw: e.id, name: e.name })),
    teamForm,
    maxOverall,
    topPicks,
    bestValue,
    differentials,
    injuryWatch,
  };
}

/**
 * @param {object} opts
 * @param {() => boolean} opts.isWatched  whether anybody is connected.
 * @param {() => void} opts.onUpdate      called when there is a fresh dashboard.
 */
export function createFplBoard({ isWatched = () => true, onUpdate = () => {}, fetchImpl = fetch } = {}) {
  const state = { dashboard: null, error: null };
  let timer = null;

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
      ? { ready: true, ...state.dashboard }
      : { ready: false, error: state.error }),
    wake() { if (!state.dashboard) poll(); },
    async start() { await poll(); },
    stop() { clearTimeout(timer); },
  };
}
