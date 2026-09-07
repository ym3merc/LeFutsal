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

const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} passed`);
if (passed !== results.length) process.exit(1);
