// The FPL dashboard: projections built purely from FPL's own numbers.
// No network needed — a small synthetic bootstrap-static/fixtures payload:
//
//   node test/fpl.js

import { computeDashboard, computeReview, mergeHistory, historyRows } from '../fpl.js';

const results = [];
const ok = (label, pass, extra = '') => {
  results.push(pass);
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${label}${extra ? `  — ${extra}` : ''}`);
};

const HOUR = 3600000;

const bootstrap = {
  events: [
    { id: 1, name: 'Gameweek 1', finished: true, deadline_time: new Date(Date.now() - 7 * 24 * HOUR).toISOString() },
    { id: 2, name: 'Gameweek 2', finished: false, deadline_time: new Date(Date.now() + 2 * HOUR).toISOString() },
    { id: 3, name: 'Gameweek 3', finished: false, deadline_time: new Date(Date.now() + 9 * 24 * HOUR).toISOString() },
    { id: 4, name: 'Gameweek 4', finished: false, deadline_time: new Date(Date.now() + 16 * 24 * HOUR).toISOString() },
  ],
  teams: [
    { id: 1, name: 'Strongtown', short_name: 'STR', strength_overall_home: 1300, strength_overall_away: 1280, strength_attack_home: 1300, strength_attack_away: 1280, strength_defence_home: 1300, strength_defence_away: 1280 },
    { id: 2, name: 'Weakfield', short_name: 'WEA', strength_overall_home: 1000, strength_overall_away: 980, strength_attack_home: 1000, strength_attack_away: 980, strength_defence_home: 1000, strength_defence_away: 980 },
  ],
  elements: [
    // Fit, in-form midfielder with an easy run of fixtures.
    { id: 10, web_name: 'Ready', team: 1, element_type: 3, now_cost: 80, form: '6.0', points_per_game: '5.0', selected_by_percent: '25.0', status: 'a', chance_of_playing_next_round: null, news: '' },
    // Injured forward with a hard run — should project near zero and show up as a flag.
    { id: 20, web_name: 'Crocked', team: 2, element_type: 4, now_cost: 75, form: '5.5', points_per_game: '4.5', selected_by_percent: '18.0', status: 'i', chance_of_playing_next_round: 0, news: 'Hamstring injury - expected back in 4 weeks' },
  ],
};

const fixtures = [
  // GW2: Strongtown at home to Weakfield — easy for STR (1), hard for WEA (5).
  { event: 2, team_h: 1, team_a: 2, team_h_difficulty: 1, team_a_difficulty: 5 },
  // GW3: reverse fixture, same shape.
  { event: 3, team_h: 2, team_a: 1, team_h_difficulty: 4, team_a_difficulty: 2 },
  // GW4 is out of the two-gameweek window and must not affect projections.
  { event: 4, team_h: 1, team_a: 2, team_h_difficulty: 1, team_a_difficulty: 5 },
];

const d = computeDashboard(bootstrap, fixtures);

ok('picks the next two unfinished gameweeks, skipping the finished one',
  d.gameweeks.map((g) => g.gw).join(',') === '2,3', d.gameweeks.map((g) => g.gw).join(','));
ok('the deadline is the nearer of the two gameweeks', d.deadline.gw === 2);

ok('team form ranks the stronger side first', d.teamForm[0].short === 'STR', d.teamForm.map((t) => t.short).join(','));
ok('a team fixture list is scoped to the two-gameweek window',
  d.teamForm.find((t) => t.short === 'STR').fixtures.every((f) => f.gw === 2 || f.gw === 3));

// One ranked list is sent, not a slice per position: everything the page shows
// is a filter over it, so anyone projected to score has to be in it.
const ready = d.players.find((p) => p.id === 10);
const crocked = d.players.find((p) => p.id === 20);
ok('a fit in-form player against easy fixtures gets a positive projection', ready?.projTotal > 0, ready?.projTotal);
ok('a player projected at zero is left out of the ranking entirely', !crocked, crocked?.projTotal);
ok('the ranking is ordered by projection', d.players.every((p, i) => !i || d.players[i - 1].projTotal >= p.projTotal));
ok('each ranked player carries the value reading the finder sorts on',
  d.players.every((p) => typeof p.ptsPerM === 'number'));

ok('the injured, meaningfully-owned player is flagged for the fitness watch',
  d.injuryWatch.some((p) => p.id === 20));
ok('a fully fit player is not flagged', !d.injuryWatch.some((p) => p.id === 10));

// A fixture run is read five deep, beyond the two gameweeks the projections
// are built from — GW4 is outside that window and must still show up here.
const str = d.teamForm.find((t) => t.short === 'STR');
ok('a team carries its next fixtures beyond the projection window',
  str.next5.map((f) => f.gw).join(',') === '2,3,4', str.next5.map((f) => f.gw).join(','));
ok('the run is capped at five', d.teamForm.every((t) => t.next5.length <= 5));
ok('each fixture in the run names an opponent and a side',
  str.next5.every((f) => f.opponent && typeof f.home === 'boolean'));

ok('each gameweek carries a gameweek MVP', d.gameweeks.every((g) => g.mvp));
ok('too few players for a full XI is a graceful null, not a crash', d.gameweeks[0].bestXI === null);

/* ── the Best XI optimiser: budget and the 3-per-club rule ────────────────
 * Club T1 is deliberately given the cheapest AND highest-projected player at
 * every position, so an unconstrained top-N-per-position pick would field
 * most of an XI from one club. The optimiser must swap enough of them out to
 * respect FPL's own 3-per-club rule while staying inside the £100m budget. */
const club = (id, short, overall) => ({
  id, name: short, short_name: short,
  strength_overall_home: overall, strength_overall_away: overall,
});
const player = (id, team, type, cost, form) => ({
  id, web_name: `P${id}`, team, element_type: type, now_cost: cost,
  form: String(form), points_per_game: String(form), selected_by_percent: '5.0',
  status: 'a', chance_of_playing_next_round: null, news: '',
});

// Three other clubs share the remaining supply so that capping T1 at 3 is
// actually achievable: with 10 outfield slots and T1 limited to 3, at least 7
// non-T1 players are needed, so a single backup club (max 3) would not be enough.
const xiBootstrap = {
  events: bootstrap.events,
  teams: [club(1, 'T1', 4), club(2, 'T2', 3), club(3, 'T3', 3), club(4, 'T4', 2)],
  elements: [
    player(101, 4, 1, 45, 6),                                    // the one goalkeeper
    ...[102, 103, 104, 105].map((id) => player(id, 1, 2, 45, 9)), // T1: 4 cheap, elite defenders
    ...[106, 107, 108, 109].map((id) => player(id, 1, 3, 45, 9)), // T1: 4 cheap, elite midfielders
    ...[110, 111].map((id) => player(id, 1, 4, 45, 9)),           // T1: 2 cheap, elite forwards
    ...[112, 113, 114].map((id) => player(id, 2, 2, 55, 6)),      // T2/T3/T4: weaker, pricier backups
    ...[115, 116, 117].map((id) => player(id, 2, 3, 55, 6)),
    ...[118, 119].map((id) => player(id, 3, 4, 55, 6)),
    ...[120, 121].map((id) => player(id, 3, 2, 55, 6)),
    ...[122, 123].map((id) => player(id, 3, 3, 55, 6)),
    ...[124].map((id) => player(id, 4, 2, 55, 6)),
    ...[125].map((id) => player(id, 4, 3, 55, 6)),
    ...[126].map((id) => player(id, 4, 4, 55, 6)),
  ],
};
const xiFixtures = [
  { event: 2, team_h: 1, team_a: 2, team_h_difficulty: 3, team_a_difficulty: 3 },
  { event: 2, team_h: 3, team_a: 4, team_h_difficulty: 3, team_a_difficulty: 3 },
  { event: 3, team_h: 2, team_a: 1, team_h_difficulty: 3, team_a_difficulty: 3 },
  { event: 3, team_h: 4, team_a: 3, team_h_difficulty: 3, team_a_difficulty: 3 },
];
const xi = computeDashboard(xiBootstrap, xiFixtures).gameweeks[0].bestXI;

ok('a best XI is found even when one club dominates the projections', Boolean(xi));
if (xi) {
  const t1Count = xi.players.filter((p) => p.team === 'T1').length;
  ok('fields exactly 11 players', xi.players.length === 11, xi.players.length);
  ok('stays within the £100m budget', xi.totalCost <= 100, xi.totalCost);
  ok('caps the dominant club at 3 despite it having the best player at every slot',
    t1Count <= 3, `T1 count: ${t1Count}`);
  ok('includes exactly one goalkeeper', xi.players.filter((p) => p.pos === 'GKP').length === 1);
}

const xiMvp = computeDashboard(xiBootstrap, xiFixtures).gameweeks[0].mvp;
ok('the gameweek MVP carries a z-score against their position\'s field',
  typeof xiMvp?.gwZ === 'number' && xiMvp.gwZ > 0, xiMvp?.gwZ);


/* ── club kits ─────────────────────────────────────────────────────────── */
// The shirt table is keyed by FPL's short name, so it has to agree with what
// the live API actually returns — a club it has never heard of would silently
// draw grey for a whole season.
{
  const { KITS, kitFor, inkOn, shirtSVG, UNKNOWN_KIT } = await import('../public/kits.js');

  ok('every kit names a shirt colour',
    Object.values(KITS).every((k) => /^#[0-9A-F]{6}$/i.test(k.shirt)));
  ok('every kit names a sleeve colour',
    Object.values(KITS).every((k) => /^#[0-9A-F]{6}$/i.test(k.sleeve)));
  ok('a stripe, where present, is a colour',
    Object.values(KITS).every((k) => k.stripe === null || /^#[0-9A-F]{6}$/i.test(k.stripe)));

  ok('an unknown club still gets a kit rather than nothing', kitFor('ZZZ') === UNKNOWN_KIT);
  ok('the lookup is case-insensitive', kitFor('ars') === KITS.ARS);

  // Readable on the shirt: white kits take dark text, dark kits take light.
  ok('a white shirt is given dark ink', inkOn(KITS.TOT) !== '#FFFFFF', inkOn(KITS.TOT));
  ok('a dark shirt is given light ink', inkOn(KITS.CHE) === '#FFFFFF', inkOn(KITS.CHE));

  const svg = shirtSVG('NEW', { label: '9' });
  ok('a striped club draws its stripes', svg.includes(KITS.NEW.stripe));
  ok('the shirt carries its label', svg.includes('>9<'));
  ok('the number is outlined so it survives stripes',
    /paint-order:stroke/.test(svg) && /stroke-width="3"/.test(svg));
  ok('a shirt with no number draws no text', !/<text/.test(shirtSVG('CHE')));
  {
    const { haloOn, KITS: K2 } = await import('../public/kits.js');
    ok('a light-ink shirt gets a dark halo', haloOn(K2.CHE).startsWith('rgba(0,0,0'), haloOn(K2.CHE));
    ok('a dark-ink shirt gets a light halo', haloOn(K2.TOT).startsWith('rgba(255'), haloOn(K2.TOT));
  }
  ok('two shirts on one page get different clip ids',
    shirtSVG('NEW').match(/id="(k[^"]+)"/)[1] !== shirtSVG('NEW').match(/id="(k[^"]+)"/)[1]);

  // The real API is the authority on which clubs exist this season.
  // A controller that is explicitly cleared: AbortSignal.timeout leaves a live
  // handle behind, and node trips over it on the way out.
  const ctl = new AbortController();
  const bail = setTimeout(() => ctl.abort(), 15000);
  try {
    const res = await fetch('https://fantasy.premierleague.com/api/bootstrap-static/',
      { signal: ctl.signal });
    const { teams } = await res.json();
    const missing = teams.map((t) => t.short_name).filter((s) => !KITS[s]);
    ok(`every club in this season's API has a kit (${teams.length} clubs)`,
      missing.length === 0, missing.join(', ') || 'none missing');
  } catch (err) {
    console.log(`SKIP  live club list unavailable (${err.message})`);
  } finally {
    clearTimeout(bail);
  }
}


/* ── marking last week's advice ────────────────────────────────────────── */
// The point of the section is the gap between what was advised and what was
// available, so the arithmetic has to be right and the comparison has to be
// against a snapshot taken BEFORE the gameweek, never re-derived after it.
{
  const pts = (id, n, minutes = 90) => ({ ...player(id, 1, 2, 45, 6), event_points: n, minutes });
  const reviewBootstrap = {
    events: [{ id: 7, name: 'Gameweek 7', is_current: true, finished: true, data_checked: true,
               deadline_time: '2026-09-01T10:00:00Z' }],
    teams: [club(1, 'T1', 4), club(2, 'T2', 3), club(3, 'T3', 3), club(4, 'T4', 2)],
    elements: [
      { ...player(201, 4, 1, 45, 6), event_points: 6, minutes: 90 },       // keeper
      ...[202, 203, 204].map((id, i) => ({ ...player(id, 1, 2, 45, 6), event_points: 10 - i, minutes: 90 })),
      ...[205, 206, 207].map((id, i) => ({ ...player(id, 2, 2, 45, 6), event_points: 7 - i, minutes: 90 })),
      ...[208, 209, 210].map((id, i) => ({ ...player(id, 3, 3, 45, 6), event_points: 9 - i, minutes: 90 })),
      ...[211, 212, 213].map((id, i) => ({ ...player(id, 4, 3, 45, 6), event_points: 5 - i, minutes: 90 })),
      ...[214, 215, 216].map((id, i) => ({ ...player(id, 2, 4, 45, 6), event_points: 8 - i, minutes: 90 })),
      // nobody who stayed on the bench scored anything, which is the point of them
      ...[217, 218].map((id) => ({ ...player(id, 3, 4, 45, 6), event_points: 0, minutes: 0 })),
    ],
  };

  const noSnapshot = computeReview(reviewBootstrap, null);
  ok('the best possible XI is found without any recommendation on record',
    noSnapshot?.best?.players.length === 11, noSnapshot?.best?.players.length);
  ok('with nothing on record there is no delta to report',
    noSnapshot.delta === null && noSnapshot.captured === false);
  ok('the best XI is scored on what players actually got',
    noSnapshot.best.points > 0, `${noSnapshot.best.points} pts`);

  // A recommendation that happens to be the perfect XI must show a zero gap.
  const perfect = {
    gw: 7,
    shape: noSnapshot.best.shape,
    xi: noSnapshot.best.players.map((p) => ({ id: p.id, name: p.name, team: p.team, pos: p.pos, price: p.price, proj: 5 })),
  };
  const spotOn = computeReview(reviewBootstrap, perfect);
  ok('advice that matched the best XI shows no gap', spotOn.delta === 0, String(spotOn.delta));
  ok('and reports what it had projected', spotOn.recommended.projected === 55, spotOn.recommended.projected);

  // A deliberately poor XI: the same shape, but the lowest scorers available.
  const worst = {
    gw: 7,
    shape: noSnapshot.best.shape,
    xi: noSnapshot.best.players.map((p) => ({ ...p, proj: 5 })),
  };
  worst.xi[1] = { ...worst.xi[1], id: 218, name: 'P218', team: 'T3', pos: 'FWD', price: 4.5, proj: 5 };
  const poor = computeReview(reviewBootstrap, worst);
  ok('a worse recommendation shows a negative gap', poor.delta < 0, String(poor.delta));
  ok('the gap is exactly recommended minus best',
    Math.abs(poor.delta - (poor.recommended.points - poor.best.points)) < 0.05,
    `${poor.recommended.points} - ${poor.best.points} = ${poor.delta}`);
  ok('a player who never came on still counts as zero',
    poor.recommended.players.some((p) => p.minutes === 0 && p.gwProj === 0));

  // A snapshot from a different gameweek must not be marked against this one.
  const stale = computeReview(reviewBootstrap, { ...perfect, gw: 6 });
  ok('a snapshot from another gameweek is ignored', stale.captured === false);

  // Nothing to review before a season starts.
  ok('no current gameweek means no review',
    computeReview({ ...reviewBootstrap, events: [] }, perfect) === null);

  /* ── the season record ─────────────────────────────────────────────────
   * One row per gameweek, rewritten while provisional, and older weeks kept
   * even though the snapshots behind them are pruned away. */
  const h1 = mergeHistory({}, poor);
  ok('a marked gameweek becomes a row', h1[7].recommended === poor.recommended.points
    && h1[7].best === poor.best.points, JSON.stringify(h1[7]));
  ok('re-scoring the same, unchanged gameweek writes nothing',
    mergeHistory(h1, poor) === null);

  // The week is scored as soon as it finishes and re-scored once bonus points
  // are confirmed; the confirmed figure must replace the provisional row.
  const h2 = mergeHistory({ ...h1, 7: { ...h1[7], recommended: 1, final: false } }, poor);
  ok('a confirmed score replaces the provisional row rather than adding one',
    Object.keys(h2).length === 1 && h2[7].final === true && h2[7].recommended === poor.recommended.points,
    JSON.stringify(h2[7]));

  const h3 = mergeHistory({ ...h1, 6: { gw: 6, recommended: 40, best: 90, delta: -50, final: true } }, spotOn);
  ok('an older gameweek stays in the record', historyRows(h3).map((r) => r.gw).join(',') === '6,7',
    historyRows(h3).map((r) => r.gw).join(','));
  ok('the record reads oldest gameweek first', historyRows(h3)[0].gw === 6);
  ok('a review with nothing on record adds no row', mergeHistory({}, noSnapshot) === null);
}

const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} passed`);
if (passed !== results.length) process.exit(1);
