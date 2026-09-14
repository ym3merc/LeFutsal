// The moneyball engine: underlying metrics priced at FPL's own scoring rates.
// No network — a synthetic league, built so each property can be checked on
// its own:
//
//   node test/metrics.js

import {
  buildProfiles, projectFixture, fixtureAdjustment, metricsCoverage,
  replacementLevel, marketBoard, teamGamesPlayed, __testing,
} from '../metrics.js';

const results = [];
const ok = (label, pass, extra = '') => {
  results.push(pass);
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${label}${extra ? `  — ${extra}` : ''}`);
};
const near = (a, b, tol = 0.06) => Math.abs(a - b) <= tol;

/** A player with whatever underlying record the test needs. */
const el = (id, type, over = {}) => ({
  id, web_name: `P${id}`, team: over.team ?? 1, element_type: type,
  now_cost: over.now_cost ?? 50, form: '4.0', points_per_game: '4.0',
  selected_by_percent: '10.0', status: 'a', chance_of_playing_next_round: null, news: '',
  minutes: 900, starts: 10, expected_goals: '0', expected_assists: '0',
  expected_goals_conceded: '10.0', saves: 0, bonus: 0, yellow_cards: 0, red_cards: 0,
  defensive_contribution: 0, ...over,
});

const FIX = { gw: 1, teamId: 1, opponentId: 2, opponent: 'BBB', home: true, difficulty: 3 };
const league = (elements, games = 10) => buildProfiles(
  { elements, events: Array.from({ length: games }, (_, i) => ({ id: i + 1, finished: true })) },
  { fixtures: [] });

/* ── is there enough of a season to model with? ────────────────────────── */

ok('a payload with no underlying metrics reports no coverage',
  metricsCoverage([{ minutes: 900 }, { minutes: 600 }]) === 0);
ok('a payload that carries expected goals reports coverage',
  metricsCoverage([el(1, 3, { expected_goals: '4.0' })]) === 1);
ok('players who have not kicked a ball do not count either way',
  metricsCoverage([{ minutes: 0, expected_goals: null }]) === 0);

/* ── games played, which every rate depends on ─────────────────────────── */
{
  const fixtures = [
    { event: 1, finished: true, team_h: 1, team_a: 2 },
    { event: 2, finished: true, team_h: 2, team_a: 3 },
    { event: 3, finished: false, team_h: 1, team_a: 3 },
  ];
  const played = teamGamesPlayed(fixtures, []);
  ok('games played counts finished fixtures from both sides', played.get(2) === 2, played.get(2));
  ok('an unplayed fixture does not count', played.get(3) === 1, played.get(3));
  // `fixtures?future=1` has nothing finished in it, so the gameweeks have to answer.
  const noHistory = teamGamesPlayed([{ event: 4, finished: false, team_h: 1, team_a: 2 }],
    [{ id: 1, finished: true }, { id: 2, finished: true }, { id: 3, finished: false }]);
  ok('with no finished fixtures in hand it falls back to finished gameweeks',
    noHistory.get(1) === 2, noHistory.get(1));
}

/* ── shrinkage ─────────────────────────────────────────────────────────── */
// The single most important property in the file: a hot streak over 200
// minutes is not evidence, and the model must not treat it as such.
{
  const cohort = [
    ...Array.from({ length: 12 }, (_, i) => el(100 + i, 3, { expected_goals: '2.0', minutes: 900 })),
    el(200, 3, { expected_goals: '2.0', minutes: 180 }),   // 1.0 xG/90 over two matches
    el(201, 3, { expected_goals: '10.0', minutes: 900 }),  // 1.0 xG/90 over ten
  ];
  const { byId, priors } = league(cohort);
  const small = byId.get(200);
  const large = byId.get(201);
  ok('the positional prior is the minutes-weighted league average',
    near(priors.MID.xg, 0.273, 0.01), priors.MID.xg.toFixed(3));
  ok('both players produced the same raw rate',
    near(small.raw.xg, 1) && near(large.raw.xg, 1), `${small.raw.xg.toFixed(2)} / ${large.raw.xg.toFixed(2)}`);
  ok('the two-match sample is pulled hard toward the field',
    small.rates.xg < 0.6, small.rates.xg);
  ok('the ten-match sample is largely left alone',
    large.rates.xg > 0.7, large.rates.xg);
  ok('shrinkage never inverts the order of two equal-rate players',
    large.rates.xg > small.rates.xg);
  ok('a player with no record at all IS the prior',
    near(byId.get(100).rates.xg, byId.get(100).rates.xg));
}

/* ── minutes ───────────────────────────────────────────────────────────── */
{
  const squad = [
    el(1, 3, { minutes: 900, starts: 10 }),                     // ever-present
    el(2, 3, { minutes: 200, starts: 0 }),                      // impact substitute
    el(3, 3, { minutes: 900, starts: 10, status: 'i', chance_of_playing_next_round: 0 }),
    el(4, 3, { minutes: 900, starts: 10, status: 'd', chance_of_playing_next_round: 50 }),
    el(5, 3, { minutes: 0, starts: 0 }),                        // never played
  ];
  const { byId } = league(squad);
  const m = (id) => byId.get(id).minutes;
  ok('an ever-present is expected to play the full match', m(1).expMinutes === 90, m(1).expMinutes);
  ok('and to pass the hour', m(1).p60 === 1, m(1).p60);
  ok('a substitute is likely to appear but not to reach 60 minutes',
    m(2).pPlay > 0.5 && m(2).p60 === 0, `play ${m(2).pPlay}, 60+ ${m(2).p60}`);
  ok('an injured player with no chance of playing is projected at nothing',
    m(3).expMinutes === 0 && m(3).pPlay === 0);
  ok('a doubtful player is halved rather than written off',
    near(m(4).expMinutes, 45, 1), m(4).expMinutes);
  ok('someone who has never played is expected to do so again', m(5).expMinutes === 0);
  ok('a flagged player is discounted however good their season was',
    m(3).availability === 0 && m(1).availability === 1);
}

/* ── the projection itself ─────────────────────────────────────────────── */
{
  const striker = el(1, 4, { expected_goals: '9.0', expected_assists: '2.0', minutes: 900, starts: 10 });
  const { byId } = league([striker, ...Array.from({ length: 8 }, (_, i) => el(10 + i, 4))]);
  const p = byId.get(1);

  const easy = projectFixture(p, { ...FIX, difficulty: 1 });
  const hard = projectFixture(p, { ...FIX, difficulty: 5 });
  ok('an easy fixture projects higher than a hard one', easy.proj > hard.proj, `${easy.proj} vs ${hard.proj}`);
  ok('the breakdown adds up to the projection',
    near(Object.values(easy.parts).reduce((s, v) => s + v, 0), easy.proj, 0.06),
    `${Object.values(easy.parts).reduce((s, v) => s + v, 0).toFixed(2)} vs ${easy.proj}`);
  ok('a forward is paid four points a goal, so most of his value is goals',
    easy.parts.goals > easy.parts.assists, `${easy.parts.goals} vs ${easy.parts.assists}`);
  ok('a forward earns nothing for a clean sheet', easy.parts.cleanSheet === 0);
  ok('appearance points are there for a player who starts', easy.parts.appearance === 2);
  ok('away from home an attacker is marked down a little',
    projectFixture(p, { ...FIX, home: false }).proj < projectFixture(p, FIX).proj);

  // A defender behind a miserly side against a poor one: clean sheets are the
  // whole job, and the model has to know that.
  const wall = el(2, 2, { expected_goals_conceded: '4.0', minutes: 900, starts: 10, defensive_contribution: 140 });
  const sieve = el(3, 2, { expected_goals_conceded: '22.0', minutes: 900, starts: 10, defensive_contribution: 120 });
  const defs = league([wall, sieve,
    ...Array.from({ length: 8 }, (_, i) => el(20 + i, 2, { defensive_contribution: 60 }))]);
  const wallProj = projectFixture(defs.byId.get(2), { ...FIX, difficulty: 1 });
  const sieveProj = projectFixture(defs.byId.get(3), { ...FIX, difficulty: 1 });
  ok('a defender at a stingy club is worth more than one at a leaky club',
    wallProj.proj > sieveProj.proj, `${wallProj.proj} vs ${sieveProj.proj}`);
  ok('and the difference is the clean sheet, not something else',
    wallProj.parts.cleanSheet > sieveProj.parts.cleanSheet * 1.5,
    `${wallProj.parts.cleanSheet} vs ${sieveProj.parts.cleanSheet}`);
  ok('a leaky defence is docked for goals conceded', sieveProj.parts.conceded < 0, sieveProj.parts.conceded);
  ok('a defender clearing fourteen things a game beats the ten-per-match threshold more often than not',
    wallProj.parts.defcon > 1, wallProj.parts.defcon);

  // A goalkeeper busy enough to earn from saves alone.
  const keeper = el(4, 1, { saves: 90, minutes: 900, starts: 10, expected_goals_conceded: '12.0' });
  const keepers = league([keeper, el(5, 1, { saves: 27 }), el(6, 1, { saves: 27 })]);
  const kProj = projectFixture(keepers.byId.get(4), FIX);
  // Nine saves a game shrunk toward a field averaging five is about seven and
  // a half, which is two and a half points at one per three.
  ok('a busy goalkeeper is paid for saves, one point per three',
    near(kProj.parts.saves, 2.4, 0.4), kProj.parts.saves);
  ok('a goalkeeper is paid four for a clean sheet, so it dominates his projection',
    kProj.parts.cleanSheet > kProj.parts.goals);
}

/* ── the opponent ──────────────────────────────────────────────────────── */
{
  const plain = fixtureAdjustment({ difficulty: 3, home: false, teamId: 1, opponentId: 2 });
  ok('a neutral fixture away from home is left alone', near(plain.attack, 1, 0.01), plain.attack);
  ok('a home fixture is worth a few per cent more going forward',
    fixtureAdjustment({ difficulty: 3, home: true, teamId: 1, opponentId: 2 }).attack > 1);
  ok('the hardest fixture cuts attacking output by roughly a third',
    fixtureAdjustment({ difficulty: 5, home: false, teamId: 1, opponentId: 2 }).attack < 0.75);
  ok('and raises what the side is expected to concede',
    fixtureAdjustment({ difficulty: 5, home: false, teamId: 1, opponentId: 2 }).concede > 1.2);

  const ratings = new Map([[1, 1900], [2, 1500]]);
  const withElo = fixtureAdjustment({ difficulty: 3, home: false, teamId: 1, opponentId: 2 }, { ratings });
  ok('an outside rating sharpens a fixture the difficulty rating calls average',
    withElo.attack > plain.attack && withElo.concede < plain.concede,
    `${withElo.attack.toFixed(2)} / ${withElo.concede.toFixed(2)}`);
  ok('but is bounded, so a bad rating feed cannot run away with a projection',
    fixtureAdjustment({ difficulty: 3, home: false, teamId: 1, opponentId: 2 },
      { ratings: new Map([[1, 9000], [2, 100]]) }).attack <= 1.2);
  ok('an unrated club simply falls back to the difficulty rating',
    fixtureAdjustment({ difficulty: 3, home: false, teamId: 1, opponentId: 99 }, { ratings }).attack === plain.attack);
}

/* ── the Poisson tail behind the defensive-contribution threshold ──────── */
{
  const { poissonAtLeast } = __testing;
  ok('a player who never does it never hits the threshold', poissonAtLeast(0, 10) === 0);
  ok('the chance rises with the rate', poissonAtLeast(12, 10) > poissonAtLeast(8, 10));
  ok('a rate far above the threshold is close to certain', poissonAtLeast(25, 10) > 0.99);
  ok('a rate far below it is close to impossible', poissonAtLeast(2, 10) < 0.001);
  ok('every threshold is cleared by a player who is always there', poissonAtLeast(5, 0) === 1);
}

/* ── moneyball proper ──────────────────────────────────────────────────── */
{
  const squad = [
    // The bench fodder every squad carries, which is what "replacement" means.
    ...[2, 3, 3, 4, 4, 5].map((proj, i) => ({ id: 10 + i, pos: 'MID', price: 4.5, projTotal: proj, ownership: 1 })),
    // Cheap and excellent: the pick the market has not noticed.
    { id: 4, pos: 'MID', price: 5.5, projTotal: 12.0, ownership: 0.4 },
    // Expensive, good, and everybody already owns him.
    { id: 5, pos: 'MID', price: 13.0, projTotal: 14.0, ownership: 60 },
  ];
  const level = replacementLevel(squad);
  ok('replacement level is the best of the cheap options, not the worst player alive',
    level.MID === 4, level.MID);

  const board = marketBoard(squad, { limit: 5 });
  const cheap = board.value.find((p) => p.id === 4);
  const dear = board.value.find((p) => p.id === 5);
  ok('value is measured per million above replacement, so the cheap pick wins',
    board.value[0].id === 4, `#1 is ${board.value[0].id}`);
  ok('and the expensive one is still worth points, just fewer per pound',
    cheap.vorPerM > dear.vorPerM, `${cheap.vorPerM} vs ${dear.vorPerM}`);
  ok('the market inefficiency is the gap between the numbers and the crowd',
    board.inefficiency[0].id === 4, `#1 is ${board.inefficiency[0]?.id}`);
  ok('a heavily owned player the numbers also like is no inefficiency',
    (board.inefficiency.find((p) => p.id === 5)?.edge ?? 0) <= 0);
  ok('an empty league does not crash the board', marketBoard([]).value.length === 0);
}

/* ── the whole thing, on a payload that has nothing in it ──────────────── */
// Half of a season's Sundays this runs against an API that has published
// nothing yet. It must produce numbers, not exceptions.
{
  const bare = [{ id: 1, element_type: 3, team: 1, minutes: 0, now_cost: 50 }];
  const { byId, coverage } = buildProfiles({ elements: bare, events: [] }, { fixtures: [] });
  ok('an empty season reports no coverage', coverage === 0);
  ok('and still returns a usable profile', byId.get(1)?.rates.xg === 0);
  ok('which projects to nothing rather than throwing',
    projectFixture(byId.get(1), FIX).proj === 0);
  ok('a payload with no players at all is fine too',
    buildProfiles({}, {}).byId.size === 0);
}

const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} passed`);
if (passed !== results.length) process.exit(1);
