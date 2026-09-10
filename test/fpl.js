// The FPL dashboard: projections built purely from FPL's own numbers.
// No network needed — a small synthetic bootstrap-static/fixtures payload:
//
//   node test/fpl.js

import { computeDashboard } from '../fpl.js';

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

const ready = d.topPicks.MID.find((p) => p.id === 10);
const crocked = d.topPicks.FWD.find((p) => p.id === 20);
ok('a fit in-form player against easy fixtures gets a positive projection', ready?.projTotal > 0, ready?.projTotal);
ok('an injured player with 0% chance of playing is projected near zero', crocked?.projTotal === 0, crocked?.projTotal);
ok('the fit player outscores the injured one despite similar underlying form', ready.projTotal > crocked.projTotal);

ok('the injured, meaningfully-owned player is flagged for the fitness watch',
  d.injuryWatch.some((p) => p.id === 20));
ok('a fully fit player is not flagged', !d.injuryWatch.some((p) => p.id === 10));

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


const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} passed`);
if (passed !== results.length) process.exit(1);
