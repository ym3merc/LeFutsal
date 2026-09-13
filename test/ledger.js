// Marking the advice, keeping the record, and re-fitting on what happened.
// No network — a synthetic league played out over several gameweeks:
//
//   node test/ledger.js

import {
  DEFAULT_BLEND, MIN_TUNING_SAMPLE, accuracyOf, appendEntry, emptyLedger,
  gradeGameweek, normaliseLedger, seasonSummary, spearman, tuneBlend,
} from '../ledger.js';
import { bestXIOf, createFplBoard } from '../fpl.js';

const results = [];
const ok = (label, pass, extra = '') => {
  results.push(pass);
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${label}${extra ? `  — ${extra}` : ''}`);
};

/* ── rank correlation ──────────────────────────────────────────────────── */

ok('a projection in exactly the right order scores 1',
  spearman([1, 2, 3, 4, 5], [2, 4, 6, 8, 10]) === 1);
ok('exactly the wrong order scores -1',
  spearman([1, 2, 3, 4, 5], [10, 8, 6, 4, 2]) === -1);
ok('a projection that says nothing scores nothing',
  spearman([3, 3, 3, 3], [1, 2, 3, 4]) === null);
ok('ties are shared rather than broken arbitrarily',
  spearman([1, 1, 2, 3], [1, 1, 2, 3]) === 1);
ok('too small a sample is honestly reported as no answer', spearman([1, 2], [2, 1]) === null);

/* ── error measures ────────────────────────────────────────────────────── */
{
  const graded = [
    { baseline: 2, moneyball: 4, blended: 3, actual: 4 },
    { baseline: 3, moneyball: 6, blended: 4.5, actual: 6 },
    { baseline: 8, moneyball: 2, blended: 5, actual: 2 },
    { baseline: 1, moneyball: 9, blended: 5, actual: 9 },
  ];
  const acc = accuracyOf(graded);
  ok('a model that nailed every score has no error', acc.moneyball.mae === 0);
  ok('and perfect rank correlation', acc.moneyball.spearman === 1);
  ok('a model that got them wrong carries the error', acc.baseline.mae > 2, acc.baseline.mae);
  ok('root-mean-square punishes the big miss harder than the mean does',
    acc.baseline.rmse > acc.baseline.mae, `${acc.baseline.rmse} vs ${acc.baseline.mae}`);
  ok('every model reports how many players it was judged on', acc.blended.n === 4);
  ok('nothing graded is an empty answer, not a crash',
    Object.keys(accuracyOf([])).length === 0);
}

/* ── marking one gameweek ──────────────────────────────────────────────── */
{
  // Twenty-two players, four clubs, priced so the budget genuinely binds.
  const pool = [];
  let id = 1;
  for (const [pos, n] of [['GKP', 3], ['DEF', 8], ['MID', 8], ['FWD', 6]]) {
    for (let i = 0; i < n; i++) {
      pool.push({ id, name: `P${id}`, team: `T${(id % 4) + 1}`, pos, price: 4.5 + (id % 5) });
      id++;
    }
  }
  const actuals = new Map(pool.map((p) => [p.id, { points: (p.id * 7) % 13, minutes: p.id % 9 ? 90 : 0 }]));
  const board = pool.map((p) => ({
    ...p, baseline: (p.id * 3) % 11, moneyball: (p.id * 7) % 13, blended: ((p.id * 3) % 11 + (p.id * 7) % 13) / 2,
  }));

  const xiOf = (key) => {
    const xi = bestXIOf(board.map((p) => ({ ...p, gwProj: p[key] })));
    return { shape: xi.shape, ids: xi.players.map((p) => p.id), projected: xi.totalProj };
  };
  const snapshot = {
    gw: 9, capturedAt: Date.now(), blend: { w: 0.5 }, recommended: 'blended',
    shape: xiOf('blended').shape,
    xi: bestXIOf(board.map((p) => ({ ...p, gwProj: p.blended })))
      .players.map((p) => ({ ...p, proj: p.blended })),
    models: { baseline: xiOf('baseline'), moneyball: xiOf('moneyball'), blended: xiOf('blended') },
    board,
  };

  const entry = gradeGameweek({
    snapshot, actuals, event: { id: 9, name: 'Gameweek 9' }, pickXI: bestXIOf, pool,
  });

  ok('a gameweek with a snapshot and results can be marked', Boolean(entry));
  ok('the ceiling is a legal XI', entry.best.players.length === 11);
  ok('the moneyball model, which here is exactly right, reaches the ceiling',
    entry.models.moneyball.points === entry.best.points,
    `${entry.models.moneyball.points} vs ${entry.best.points}`);
  ok('and so names every player in it', entry.models.moneyball.hits === 11);
  ok('the form model, which here is noise, falls short',
    entry.models.baseline.points < entry.best.points,
    `${entry.models.baseline.points} vs ${entry.best.points}`);
  ok('the recommendation is marked as a share of what was available',
    entry.pctOfMax > 0 && entry.pctOfMax <= 100, `${entry.pctOfMax}%`);
  ok('the gap is recommended minus the ceiling, and never positive',
    entry.delta === Math.round((entry.recommended.points - entry.best.points) * 10) / 10 && entry.delta <= 0,
    String(entry.delta));
  ok('a player who never came on is recorded as such, not as a bad pick',
    entry.best.players.concat(entry.recommended.players).some((p) => p.minutes === 0));
  ok('the per-player detail rides along for the re-fit', entry.detail.length === board.length);
  ok('with no results there is nothing to mark',
    gradeGameweek({ snapshot, actuals: new Map(), event: { id: 9 }, pickXI: bestXIOf }) === null);

  // The ceiling is drawn from the whole league, not the model's own shortlist:
  // a player nobody considered still counts against the recommendation.
  const missed = [...pool, { id: 999, name: 'Missed', team: 'T9', pos: 'FWD', price: 4.5 }];
  const richer = new Map(actuals).set(999, { points: 40, minutes: 90 });
  const wider = gradeGameweek({
    snapshot, actuals: richer, event: { id: 9, name: 'Gameweek 9' }, pickXI: bestXIOf, pool: missed,
  });
  ok('a player the model never looked at still raises the ceiling',
    wider.best.points > entry.best.points, `${wider.best.points} vs ${entry.best.points}`);

  /* ── filing it ───────────────────────────────────────────────────────── */
  let ledger = emptyLedger();
  for (let gw = 1; gw <= 12; gw++) ledger = appendEntry(ledger, { ...entry, gw, name: `Gameweek ${gw}` });
  ok('every marked gameweek is kept as a summary', ledger.entries.length === 12);
  ok('the per-player detail is kept only for a rolling window',
    Object.keys(ledger.detail).length === 8, Object.keys(ledger.detail).length);
  ok('and it is the most recent weeks that are kept',
    Object.keys(ledger.detail).map(Number).sort((a, b) => a - b).join(',') === '5,6,7,8,9,10,11,12');
  ok('the detail is not duplicated into the summary', ledger.entries[0].detail === undefined);
  ok('marking the same gameweek twice replaces it rather than doubling it',
    appendEntry(ledger, { ...entry, gw: 12 }).entries.filter((e) => e.gw === 12).length === 1);

  const summary = seasonSummary(ledger);
  ok('the season summary counts every marked gameweek', summary.graded === 12);
  ok('and reports each model over the whole run', summary.models.moneyball.gameweeks === 12);
  ok('the model that reached the ceiling every week captured all of it',
    summary.models.moneyball.pctOfMax === 100, `${summary.models.moneyball.pctOfMax}%`);
  ok('and won every week it played', summary.models.moneyball.wins === 12);
  ok('an empty ledger summarises to nothing rather than dividing by zero',
    seasonSummary(emptyLedger()).graded === 0);
}

/* ── re-fitting the blend ──────────────────────────────────────────────── */
{
  const rows = (gw) => Array.from({ length: 40 }, (_, i) => ({
    id: i + 1, name: `P${i}`, team: `T${(i % 6) + 1}`, price: 4.5 + (i % 6),
    pos: ['GKP', 'DEF', 'MID', 'FWD'][i % 4],
    // One model is the truth with a little noise on it, the other is nonsense.
    moneyball: (i * 3 + gw) % 17,
    baseline: (i * 11 + gw * 5) % 17,
    actual: (i * 3 + gw) % 17,
  }));

  const thin = { ...emptyLedger(), detail: { 1: rows(1), 2: rows(2) } };
  ok('nothing is re-fitted on two gameweeks',
    tuneBlend(thin, bestXIOf).w === DEFAULT_BLEND);
  ok('and it says so rather than pretending to have fitted',
    /\d\/\d marked gameweeks/.test(tuneBlend(thin, bestXIOf).note), tuneBlend(thin, bestXIOf).note);

  const detail = {};
  for (let gw = 1; gw <= MIN_TUNING_SAMPLE + 2; gw++) detail[gw] = rows(gw);
  const fitted = tuneBlend({ ...emptyLedger(), detail }, bestXIOf);
  ok('once there is a run of gameweeks the weight is fitted to them',
    fitted.tunedAt !== null && fitted.sample === MIN_TUNING_SAMPLE + 2, `w=${fitted.w}, n=${fitted.sample}`);
  // Not all the way to 1: several weights pick the same eleven, and ties go to
  // the weight nearest the one already in force, so the blend does not lurch.
  ok('and it lands on the side of the model that was actually predicting results',
    fitted.w > DEFAULT_BLEND, `w=${fitted.w}`);
  ok('the fit reports the points the chosen weight would have picked up',
    fitted.meanPoints > 0, fitted.meanPoints);

  // Early in a season the metrics model is switched off entirely and its column
  // is all zeroes. Fitting against that would teach the tuner that metrics are
  // worthless, when the truth is that they were not consulted.
  const oneSided = {};
  for (let gw = 1; gw <= MIN_TUNING_SAMPLE + 2; gw++) {
    oneSided[gw] = rows(gw).map((r) => (gw <= 3 ? { ...r, moneyball: 0 } : r));
  }
  const guarded = tuneBlend({ ...emptyLedger(), detail: oneSided }, bestXIOf);
  ok('gameweeks where a model was switched off are left out of the fit',
    guarded.sample === MIN_TUNING_SAMPLE + 2 - 3, `${guarded.sample} weeks used`);

  // Same data, models swapped: the answer must swap with it, or the "fit" is
  // just a constant wearing a hat.
  const mirrored = {};
  for (const [gw, list] of Object.entries(detail)) {
    mirrored[gw] = list.map((r) => ({ ...r, baseline: r.moneyball, moneyball: r.baseline }));
  }
  ok('with the models swapped it fits the other way',
    tuneBlend({ ...emptyLedger(), detail: mirrored }, bestXIOf).w < DEFAULT_BLEND,
    `w=${tuneBlend({ ...emptyLedger(), detail: mirrored }, bestXIOf).w}`);
}

/* ── surviving whatever is in storage ──────────────────────────────────── */

ok('a missing ledger reads as a fresh one', normaliseLedger(null).entries.length === 0);
ok('a ledger from the future is not trusted blindly',
  normaliseLedger({ entries: 'not a list' }).entries.length === 0);
ok('a nonsense blend weight is replaced with the default',
  normaliseLedger({ blend: { w: 12 } }).blend.w === 1 &&
  normaliseLedger({ blend: { w: 'x' } }).blend.w === DEFAULT_BLEND);
ok('entries without a gameweek number are dropped',
  normaliseLedger({ entries: [{ gw: 3 }, { name: 'nowhere' }] }).entries.length === 1);

/* ── the whole loop, week after week ───────────────────────────────────── */
// The point of the exercise: advise, mark, re-fit, advise again — across
// restarts, with nothing but the store carried between them.
{
  const HOUR = 3600000;
  const CLUBS = [[1, 'AAA'], [2, 'BBB'], [3, 'CCC'], [4, 'DDD'], [5, 'EEE'], [6, 'FFF']];
  const LAST_GW = 9;
  // A repeatable pseudo-random sequence, so a failure here is a real failure.
  const rand = (() => { let s = 12345; return () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648; })();

  // Each player has a hidden quality. Their underlying metrics reflect it and
  // their scoring form does not — so the metrics model can be right about them
  // and the form model cannot, and the re-fit has something to find.
  const players = [];
  let pid = 1;
  for (const [team] of CLUBS) {
    for (const [type, n] of [[1, 2], [2, 6], [3, 6], [4, 4]]) {
      for (let i = 0; i < n; i++) {
        const skill = rand();
        players.push({
          id: pid, skill, web_name: `P${pid}`, team, element_type: type,
          now_cost: 40 + Math.round(rand() * 60), status: 'a', news: '',
          chance_of_playing_next_round: null, minutes: 810, starts: 9,
          form: (rand() * 7).toFixed(1), points_per_game: (rand() * 6).toFixed(1),
          selected_by_percent: (rand() * 30).toFixed(1),
          expected_goals: (skill * 7).toFixed(2), expected_assists: (skill * 4).toFixed(2),
          expected_goals_conceded: ((1 - skill) * 18).toFixed(2),
          saves: type === 1 ? Math.round(skill * 60) : 0,
          bonus: Math.round(skill * 10), yellow_cards: 1, red_cards: 0,
          defensive_contribution: Math.round(skill * 100),
        });
        pid++;
      }
    }
  }
  // What each player actually scores in each gameweek: their quality, plus the
  // noise that makes football worth watching.
  const scored = new Map();
  for (let gw = 2; gw <= LAST_GW; gw++) {
    scored.set(gw, new Map(players.map((p) => [p.id, Math.max(0, Math.round(p.skill * 14 + rand() * 4 - 2))])));
  }

  const teams = CLUBS.map(([id, short]) => ({
    id, name: short, short_name: short,
    strength_overall_home: 1000 + id * 30, strength_overall_away: 990 + id * 30,
  }));
  const fixtures = [];
  for (let gw = 1; gw <= LAST_GW + 1; gw++) {
    for (let i = 0; i < CLUBS.length; i += 2) {
      fixtures.push({
        event: gw, finished: false, team_h: CLUBS[(i + gw) % 6][0], team_a: CLUBS[(i + gw + 3) % 6][0],
        team_h_difficulty: 2 + (i % 3), team_a_difficulty: 2 + ((i + 1) % 3),
      });
    }
  }

  /** The API as it would look in the week before `upcoming` kicks off. */
  const worldAt = (upcoming) => {
    const events = [];
    for (let gw = 1; gw <= LAST_GW + 1; gw++) {
      events.push({
        id: gw, name: `Gameweek ${gw}`,
        finished: gw < upcoming, data_checked: gw < upcoming, is_current: gw === upcoming - 1,
        deadline_time: new Date(Date.now() + (gw - upcoming) * 7 * 24 * HOUR + 2 * HOUR).toISOString(),
      });
    }
    for (const f of fixtures) f.finished = f.event < upcoming;
    return { events, teams, elements: players };
  };

  let saved = null;
  const store = { load: async () => saved, save: async (s) => { saved = s; } };
  const blends = [];
  let lastSnapshot = null;

  for (let upcoming = 2; upcoming <= LAST_GW; upcoming++) {
    const bootstrap = worldAt(upcoming);
    const fetchImpl = async (url) => {
      const gw = Number(url.match(/event\/(\d+)\/live/)?.[1]);
      const body = url.includes('bootstrap-static') ? bootstrap
        : url.includes('/fixtures') ? fixtures
        : Number.isFinite(gw) && scored.has(gw)
          ? { elements: players.map((p) => ({ id: p.id, stats: { total_points: scored.get(gw).get(p.id), minutes: 90 } })) }
          : null;
      if (!body) return { ok: false, status: 404, statusText: 'not found', text: async () => '' };
      return { ok: true, json: async () => body, text: async () => '' };
    };
    // A fresh board each week, exactly as a redeploy would give: everything it
    // knows comes back out of the store.
    const board = createFplBoard({ fetchImpl, store, ratings: { get: async () => new Map() } });
    await board.start();
    board.stop();
    blends.push(board.ledger().blend.w);
    lastSnapshot = board.snapshot();
  }

  const ledger = saved.ledger;
  ok('every gameweek that finished was marked, unattended',
    ledger.entries.length === LAST_GW - 2, `${ledger.entries.length} of ${LAST_GW - 2}`);
  ok('each marked gameweek knows what was advised and what was available',
    ledger.entries.every((e) => e.recommended?.points >= 0 && e.best.points > 0));
  ok('the recommendation never beats the ceiling',
    ledger.entries.every((e) => e.recommended.points <= e.best.points));
  ok('every player that was picked is on the record by name, not as a bare id',
    ledger.entries.every((e) => Object.values(e.models)
      .every((m) => m.players.every((p) => p.pos !== '?' && Number.isFinite(p.price)))));
  ok('the recommendation is a respectable share of it, not a coin toss',
    ledger.entries.every((e) => e.pctOfMax >= 40),
    ledger.entries.map((e) => `${e.pctOfMax}%`).join(' '));
  ok('the blend stays at its default until there is enough to fit',
    blends.slice(0, MIN_TUNING_SAMPLE).every((w) => w === DEFAULT_BLEND), blends.join(' '));
  ok('and then moves toward the model that was actually predicting results',
    blends[blends.length - 1] > DEFAULT_BLEND, blends.join(' '));
  ok('snapshots are dropped once their gameweek has been marked',
    Object.keys(saved.snapshots).length <= 2, Object.keys(saved.snapshots).join(','));
  ok('a season of record stays small enough to live in one row',
    JSON.stringify(saved).length < 900_000, `${Math.round(JSON.stringify(saved).length / 1024)}kB`);
  ok('the dashboard is handed the season scorecard',
    lastSnapshot.season.graded === LAST_GW - 2 && lastSnapshot.season.gameweeks.length === LAST_GW - 2);
  ok('the shortlist is kept out of what goes over the socket',
    !('shortlist' in lastSnapshot));
  ok('the metrics model is switched on once a season is under way',
    lastSnapshot.moneyball.coverage > 0.9 && lastSnapshot.moneyball.blend > 0,
    `coverage ${lastSnapshot.moneyball.coverage}, blend ${lastSnapshot.moneyball.blend}`);

  // A season ends with a gameweek that has no gameweek after it. There is
  // nothing to advise that week, which must not stop the week just played from
  // being marked — the last gameweek of every season depends on it.
  {
    const finale = worldAt(LAST_GW + 2);            // every deadline in the past
    const board = createFplBoard({
      ratings: { get: async () => new Map() },
      store: { load: async () => saved, save: async (s) => { saved = s; } },
      fetchImpl: async (url) => {
        const gw = Number(url.match(/event\/(\d+)\/live/)?.[1]);
        const body = url.includes('bootstrap-static') ? finale
          : url.includes('/fixtures') ? fixtures
          : Number.isFinite(gw) && scored.has(gw)
            ? { elements: players.map((p) => ({ id: p.id, stats: { total_points: scored.get(gw).get(p.id), minutes: 90 } })) }
            : null;
        if (!body) return { ok: false, status: 404, statusText: 'not found', text: async () => '' };
        return { ok: true, json: async () => body, text: async () => '' };
      },
    });
    await board.start();
    board.stop();
    ok('the last gameweek of a season is marked even with nothing left to advise',
      board.ledger().entries.some((e) => e.gw === LAST_GW),
      board.ledger().entries.map((e) => e.gw).join(','));
  }

  // Restarting one more time must not re-mark anything or move the weight.
  const before = JSON.stringify(saved.ledger);
  const again = createFplBoard({
    ratings: { get: async () => new Map() },
    store,
    fetchImpl: async (url) => {
      const bootstrap = worldAt(LAST_GW);
      const body = url.includes('bootstrap-static') ? bootstrap : url.includes('/fixtures') ? fixtures : null;
      if (!body) return { ok: false, status: 404, statusText: 'not found', text: async () => '' };
      return { ok: true, json: async () => body, text: async () => '' };
    },
  });
  await again.start();
  again.stop();
  ok('a restart re-reads the record rather than starting the season again',
    JSON.stringify(again.ledger().entries) === JSON.stringify(JSON.parse(before).entries));
}

const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} passed`);
if (passed !== results.length) process.exit(1);
