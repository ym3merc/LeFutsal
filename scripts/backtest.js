// Replay a past season through the live code and see what it would have done.
//
//   npm run backtest -- --season 2023-24 --from 8
//   npm run backtest -- --selftest              (no network; checks the plumbing)
//   npm run backtest -- --data ../Fantasy-Premier-League/data --season 2022-23
//
// The dashboard grades itself a week at a time, which is the right way round
// but slow: a single season is 38 data points and they arrive one a week. A
// backtest is the same question asked of a season that has already happened —
// and the answer arrives in about a minute.
//
// Two rules make it honest, and both are easy to break by accident:
//
//   Nothing from the future.  For gameweek N the payload is rebuilt from
//   gameweeks 1..N-1 only: cumulative minutes, cumulative expected goals, the
//   price as it was that week. Feeding a model season-end totals and asking it
//   to predict week six is how a backtest comes back saying 94% and a season
//   comes back saying 61%.
//
//   The same code.  This drives computeDashboard and bestXIOf, the functions
//   the live board runs on, rather than a copy of the maths written for the
//   experiment. A backtest of code that is not the code being shipped measures
//   nothing anybody can act on.
//
// DATA
//
// vaastav/Fantasy-Premier-League on GitHub mirrors every FPL season as
// per-gameweek CSVs, which is the only complete archive of this data that is
// freely available — FPL's own API keeps no history. Files are cached under
// .cache/backtest after the first run. If the machine has no network, clone
// that repository and point --data at its `data` directory.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { computeDashboard, bestXIOf } from '../fpl.js';
import { accuracyOf, gradeGameweek, spearman } from '../ledger.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = path.join(ROOT, '.cache', 'backtest');
const SOURCE = 'https://raw.githubusercontent.com/vaastav/Fantasy-Premier-League/master/data';

/* ── arguments ─────────────────────────────────────────────────────────── */

function parseArgs(argv) {
  const args = { season: '2023-24', from: 6, to: 38, blends: null, data: null, out: null, selftest: false };
  for (let i = 0; i < argv.length; i++) {
    const [flag, inline] = argv[i].split('=');
    const value = inline ?? argv[i + 1];
    const take = () => { if (inline === undefined) i++; return value; };
    switch (flag) {
      case '--season': args.season = take(); break;
      case '--from': args.from = Number(take()); break;
      case '--to': args.to = Number(take()); break;
      case '--data': args.data = take(); break;
      case '--out': args.out = take(); break;
      case '--selftest': args.selftest = true; break;
      case '--help': case '-h': args.help = true; break;
      default: break;
    }
  }
  return args;
}

/* ── CSV ───────────────────────────────────────────────────────────────── */

/**
 * A CSV reader that survives player names.
 *
 * "Heung-Min Son" is fine; "Solanke, Dominic" is not, and neither is a news
 * line with a quote in it. Small enough to keep here rather than take a
 * dependency for one script.
 */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  const push = () => { row.push(field); field = ''; };
  const endRow = () => { push(); if (row.length > 1 || row[0] !== '') rows.push(row); row = []; };

  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
      continue;
    }
    if (c === '"') quoted = true;
    else if (c === ',') push();
    else if (c === '\n') endRow();
    else if (c !== '\r') field += c;
  }
  if (field !== '' || row.length) endRow();

  if (!rows.length) return [];
  const header = rows[0];
  return rows.slice(1).map((cells) =>
    Object.fromEntries(header.map((h, i) => [h, cells[i] ?? ''])));
}

const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };

async function readSource(args, relative) {
  if (args.data) return fs.readFileSync(path.join(args.data, relative), 'utf8');
  const cached = path.join(CACHE, relative);
  if (fs.existsSync(cached)) return fs.readFileSync(cached, 'utf8');
  const url = `${SOURCE}/${relative}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} for ${url}`);
  const text = await res.text();
  fs.mkdirSync(path.dirname(cached), { recursive: true });
  fs.writeFileSync(cached, text);
  return text;
}

/* ── rebuilding the API from a finished season ─────────────────────────── */

/**
 * Everything one season holds, in the shape the live code expects.
 *
 * The per-gameweek files are the whole archive: one row per player per
 * gameweek, with what they did and what it was worth. Everything else —
 * cumulative totals, prices, the fixture list — is derived from them, so the
 * only thing trusted is the record of what happened.
 */
async function loadSeason(args) {
  const raw = parseCsv(await readSource(args, `${args.season}/players_raw.csv`));
  const meta = new Map(raw.map((r) => [num(r.id), {
    id: num(r.id), web_name: r.web_name, team: num(r.team), element_type: num(r.element_type),
  }]));

  const fixtures = parseCsv(await readSource(args, `${args.season}/fixtures.csv`))
    .filter((f) => f.event !== '')
    .map((f) => ({
      event: num(f.event), finished: String(f.finished).toLowerCase() === 'true',
      team_h: num(f.team_h), team_a: num(f.team_a),
      team_h_difficulty: num(f.team_h_difficulty), team_a_difficulty: num(f.team_a_difficulty),
    }));

  const gameweeks = new Map();
  for (let gw = 1; gw <= 38; gw++) {
    let text;
    try {
      text = await readSource(args, `${args.season}/gws/gw${gw}.csv`);
    } catch {
      break;                                       // season shorter than 38, or partway through
    }
    gameweeks.set(gw, parseCsv(text).map((r) => ({
      id: num(r.element),
      points: num(r.total_points),
      minutes: num(r.minutes),
      starts: num(r.starts),
      value: num(r.value),
      xg: num(r.expected_goals),
      xa: num(r.expected_assists),
      xgc: num(r.expected_goals_conceded),
      saves: num(r.saves),
      bonus: num(r.bonus),
      yellow: num(r.yellow_cards),
      red: num(r.red_cards),
      // The defensive-contribution counters only exist in recent seasons.
      defcon: r.defensive_contribution !== undefined ? num(r.defensive_contribution)
        : num(r.clearances_blocks_interceptions) + num(r.tackles) + num(r.recoveries),
    })));
  }

  const teamIds = [...new Set(fixtures.flatMap((f) => [f.team_h, f.team_a]))].sort((a, b) => a - b);
  const teams = teamIds.map((id) => ({
    id, name: `Team ${id}`, short_name: `T${id}`,
    strength_overall_home: 1050, strength_overall_away: 1050,
  }));

  return { meta, fixtures, gameweeks, teams };
}

const HOUR = 3600000;

/**
 * The bootstrap-static payload as it would have looked the day before
 * gameweek `target` — and not one minute later.
 */
function bootstrapBefore(season, target) {
  const totals = new Map();
  for (const [gw, rows] of season.gameweeks) {
    if (gw >= target) continue;
    for (const r of rows) {
      const acc = totals.get(r.id) ?? {
        minutes: 0, starts: 0, xg: 0, xa: 0, xgc: 0, saves: 0, bonus: 0,
        yellow: 0, red: 0, defcon: 0, points: [], value: r.value,
      };
      acc.minutes += r.minutes; acc.starts += r.starts;
      acc.xg += r.xg; acc.xa += r.xa; acc.xgc += r.xgc;
      acc.saves += r.saves; acc.bonus += r.bonus;
      acc.yellow += r.yellow; acc.red += r.red; acc.defcon += r.defcon;
      acc.points.push(r.points);
      acc.value = r.value;                         // the price as it was that week
      totals.set(r.id, acc);
    }
  }

  const elements = [];
  for (const [id, acc] of totals) {
    const m = season.meta.get(id);
    if (!m) continue;
    const played = acc.points.length || 1;
    // FPL's `form` is the average points over the last thirty days, which is
    // four gameweeks in an ordinary month.
    const recent = acc.points.slice(-4);
    elements.push({
      id, web_name: m.web_name, team: m.team, element_type: m.element_type,
      now_cost: acc.value || 45,
      form: (recent.reduce((s, v) => s + v, 0) / (recent.length || 1)).toFixed(1),
      points_per_game: (acc.points.reduce((s, v) => s + v, 0) / played).toFixed(1),
      selected_by_percent: '5.0',
      // Historic injury flags are not in the archive. Everybody is treated as
      // fit, which flatters both models equally and neither of them much: the
      // minutes model still sees a player who has not been starting.
      status: 'a', chance_of_playing_next_round: null, news: '',
      minutes: acc.minutes, starts: acc.starts,
      expected_goals: acc.xg.toFixed(2),
      expected_assists: acc.xa.toFixed(2),
      expected_goals_conceded: acc.xgc.toFixed(2),
      saves: acc.saves, bonus: acc.bonus,
      yellow_cards: acc.yellow, red_cards: acc.red,
      defensive_contribution: acc.defcon,
    });
  }

  const events = [];
  for (let gw = 1; gw <= 38; gw++) {
    events.push({
      id: gw, name: `Gameweek ${gw}`,
      finished: gw < target, data_checked: gw < target, is_current: gw === target - 1,
      deadline_time: new Date(Date.now() + (gw - target) * 7 * 24 * HOUR + HOUR).toISOString(),
    });
  }

  const fixtures = season.fixtures.map((f) => ({ ...f, finished: f.event < target }));
  return { bootstrap: { events, teams: season.teams, elements }, fixtures };
}

/* ── the run ───────────────────────────────────────────────────────────── */

const round1 = (n) => Math.round(n * 10) / 10;
const round2 = (n) => Math.round(n * 100) / 100;
const MODELS = ['baseline', 'moneyball', 'blended'];

/**
 * Play a season through, one gameweek at a time, at a fixed blend weight.
 *
 * @returns {{ weeks: object[], summary: object }}
 */
export function runBacktest(season, { from, to, blend = 0.5 }) {
  const weeks = [];
  for (let gw = from; gw <= to; gw++) {
    const actualRows = season.gameweeks.get(gw);
    if (!actualRows?.length) continue;

    let dashboard;
    const { bootstrap, fixtures } = bootstrapBefore(season, gw);
    try {
      dashboard = computeDashboard(bootstrap, fixtures, { blend });
    } catch {
      continue;                                    // no upcoming deadline: nothing to advise
    }
    const upcoming = dashboard.gameweeks[0];
    if (upcoming?.gw !== gw || !upcoming.bestXI) continue;

    const actuals = new Map(actualRows.map((r) => [r.id, { points: r.points, minutes: r.minutes }]));
    const snapshot = {
      gw, blend: { w: blend }, recommended: 'blended',
      shape: upcoming.bestXI.shape,
      xi: upcoming.bestXI.players.map((p) => ({ ...p, proj: p.gwProj })),
      models: Object.fromEntries(MODELS.map((name) => {
        const xi = name === 'blended' ? upcoming.bestXI : upcoming.models?.[name];
        return [name, xi ? { shape: xi.shape, ids: xi.players.map((p) => p.id), projected: xi.totalProj } : null];
      }).filter(([, v]) => v)),
      board: dashboard.shortlist,
    };

    const entry = gradeGameweek({
      snapshot, actuals, event: { id: gw, name: `Gameweek ${gw}` }, pickXI: bestXIOf,
      pool: bootstrap.elements.map((e) => ({
        id: e.id, name: e.web_name, team: `T${e.team}`,
        pos: { 1: 'GKP', 2: 'DEF', 3: 'MID', 4: 'FWD' }[e.element_type], price: e.now_cost / 10,
      })),
    });
    if (entry) weeks.push(entry);
  }

  const summary = { blend, gameweeks: weeks.length, models: {} };
  for (const name of MODELS) {
    const rows = weeks.filter((w) => w.models?.[name]);
    if (!rows.length) continue;
    const points = rows.reduce((s, w) => s + w.models[name].points, 0);
    const ceiling = rows.reduce((s, w) => s + w.best.points, 0);
    const spears = rows.map((w) => w.accuracy?.[name]?.spearman).filter(Number.isFinite);
    const maes = rows.map((w) => w.accuracy?.[name]?.mae).filter(Number.isFinite);
    summary.models[name] = {
      perGw: round1(points / rows.length),
      pctOfMax: ceiling > 0 ? Math.round((points / ceiling) * 100) : null,
      hits: round1(rows.reduce((s, w) => s + w.models[name].hits, 0) / rows.length),
      spearman: spears.length ? round2(spears.reduce((s, v) => s + v, 0) / spears.length) : null,
      mae: maes.length ? round2(maes.reduce((s, v) => s + v, 0) / maes.length) : null,
    };
  }
  return { weeks, summary };
}

/* ── reporting ─────────────────────────────────────────────────────────── */

const pad = (s, n) => String(s).padEnd(n);
const padL = (s, n) => String(s).padStart(n);

function report(label, summary) {
  console.log(`\n${label}  (${summary.gameweeks} gameweeks)`);
  console.log(`  ${pad('model', 12)}${padL('pts/gw', 9)}${padL('% of max', 10)}${padL('in best XI', 12)}${padL('rank corr', 11)}${padL('MAE', 7)}`);
  for (const [name, m] of Object.entries(summary.models)) {
    console.log(`  ${pad(name, 12)}${padL(m.perGw, 9)}${padL(`${m.pctOfMax}%`, 10)}${padL(`${m.hits}/11`, 12)}${padL(m.spearman ?? '—', 11)}${padL(m.mae ?? '—', 7)}`);
  }
}

/**
 * The weight sweep: what the blend would have been worth at every setting.
 *
 * The number that matters is not the peak — it is how flat the curve is around
 * it. A sweep with a sharp peak at 0.55 and a cliff either side is a model
 * that has found a coincidence. A broad plateau means the blend is doing
 * something real and the exact weight hardly matters, which is also a licence
 * for the live tuner to be as timid as it is.
 */
function sweep(season, args) {
  console.log('\nblend sweep — points per gameweek by weight (0 = form, 1 = metrics)');
  const out = [];
  for (let w = 0; w <= 1.0001; w += 0.1) {
    const weight = Math.round(w * 10) / 10;
    const { summary } = runBacktest(season, { from: args.from, to: args.to, blend: weight });
    const m = summary.models.blended;
    if (!m) continue;
    out.push({ w: weight, ...m });
    const bar = '█'.repeat(Math.max(0, Math.round((m.pctOfMax ?? 0) / 2)));
    console.log(`  ${padL(weight.toFixed(1), 4)}  ${padL(m.perGw, 7)}  ${padL(`${m.pctOfMax}%`, 5)}  ${bar}`);
  }
  const best = out.reduce((a, b) => (b.perGw > a.perGw ? b : a), out[0]);
  if (best) console.log(`\n  best in hindsight: w = ${best.w} at ${best.perGw} points a gameweek`);
  return out;
}

/* ── a season nobody played, for checking the plumbing ─────────────────── */

/**
 * A synthetic season with a known answer.
 *
 * Built to reproduce the one fact the whole metrics argument rests on: goals
 * are lumpy and chances are not. Every player has a hidden quality. Their
 * points arrive as a striker's points really do — nothing for three weeks and
 * then a brace — so four weeks of form is a noisy read on them. Their expected
 * goals arrive smoothly, so twenty weeks of it is a precise one.
 *
 * A correct backtest must therefore end with the metrics model ahead. One that
 * reports the opposite has a bug in it, not an insight — which is what makes
 * this worth running before trusting a number from a real season.
 */
function syntheticSeason() {
  const rand = (() => { let s = 4242; return () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648; })();
  const teamIds = [1, 2, 3, 4, 5, 6];
  const meta = new Map();
  const skills = new Map();
  let id = 1;
  for (const team of teamIds) {
    for (const [element_type, n] of [[1, 2], [2, 6], [3, 6], [4, 4]]) {
      for (let i = 0; i < n; i++) {
        meta.set(id, { id, web_name: `P${id}`, team, element_type });
        skills.set(id, rand());
        id++;
      }
    }
  }
  const fixtures = [];
  for (let gw = 1; gw <= 38; gw++) {
    for (let i = 0; i < 6; i += 2) {
      fixtures.push({
        event: gw, finished: true,
        team_h: teamIds[(i + gw) % 6], team_a: teamIds[(i + gw + 3) % 6],
        team_h_difficulty: 2 + (i % 3), team_a_difficulty: 2 + ((i + 1) % 3),
      });
    }
  }
  const price = new Map([...meta.keys()].map((pid) => [pid, 40 + Math.round(rand() * 60)]));
  const gameweeks = new Map();
  for (let gw = 1; gw <= 38; gw++) {
    gameweeks.set(gw, [...meta.keys()].map((pid) => {
      const skill = skills.get(pid);
      // Lumpy returns: a goal or none, an assist or none, plus the two points
      // for playing. Mean rises with quality; any four-week window does not.
      const goals = rand() < skill * 0.5 ? 1 : 0;
      const assists = rand() < skill * 0.35 ? 1 : 0;
      const bonus = goals && rand() < 0.5 ? 2 : 0;
      return {
        id: pid, points: 2 + goals * 5 + assists * 3 + bonus,
        minutes: 90, starts: 1, value: price.get(pid),
        // Chances, by contrast, turn up every week: noisy, but not lumpy.
        xg: skill * 0.7 * (0.5 + rand()), xa: skill * 0.4 * (0.5 + rand()),
        xgc: (1 - skill) * 1.8, bonus,
        saves: meta.get(pid).element_type === 1 ? Math.round(skill * 6) : 0,
        yellow: 0, red: 0, defcon: Math.round(skill * 11),
      };
    }));
  }
  const teams = teamIds.map((tid) => ({
    id: tid, name: `Team ${tid}`, short_name: `T${tid}`,
    strength_overall_home: 1050, strength_overall_away: 1050,
  }));
  return { meta, fixtures, gameweeks, teams };
}

/* ── main ──────────────────────────────────────────────────────────────── */

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8')
      .split('\n').filter((l) => l.startsWith('//')).map((l) => l.slice(3)).join('\n'));
    return;
  }

  let season;
  let label;
  if (args.selftest) {
    season = syntheticSeason();
    label = 'synthetic season';
    args.from = Math.max(args.from, 6);
    args.to = Math.min(args.to, 20);
  } else {
    try {
      season = await loadSeason(args);
    } catch (err) {
      console.error(`\nCould not read ${args.season}: ${err.message}\n`);
      console.error('Either this machine has no route to raw.githubusercontent.com, or that season');
      console.error('is not in the archive. To run it offline:\n');
      console.error('  git clone --depth 1 https://github.com/vaastav/Fantasy-Premier-League');
      console.error('  npm run backtest -- --data Fantasy-Premier-League/data --season 2023-24\n');
      process.exitCode = 1;
      return;
    }
    label = args.season;
  }

  const played = [...season.gameweeks.keys()];
  if (!played.length) {
    console.error(`No gameweek data found for ${label}.`);
    process.exitCode = 1;
    return;
  }
  args.to = Math.min(args.to, Math.max(...played));

  console.log(`\nBacktest — ${label}, gameweeks ${args.from}–${args.to}, ` +
    `${season.meta.size} players`);
  console.log('Each gameweek is projected from the gameweeks before it only.');

  const { weeks, summary } = runBacktest(season, { from: args.from, to: args.to, blend: 0.5 });
  report('at the default blend (0.5)', summary);

  const curve = sweep(season, args);

  // Does the projection order players correctly across the whole season, not
  // just inside one week? A model can look fine week by week and still be
  // systematically wrong about who is good.
  const pooled = weeks.flatMap((w) => w.detail ?? []);
  if (pooled.length > 30) {
    console.log('\nover every player-gameweek pooled together:');
    for (const name of MODELS) {
      const rho = spearman(pooled.map((r) => r[name]), pooled.map((r) => r.actual));
      console.log(`  ${pad(name, 12)}rank correlation ${rho ?? '—'}  (n = ${pooled.length})`);
    }
    const acc = accuracyOf(pooled);
    for (const name of MODELS) {
      if (acc[name]) console.log(`  ${pad(name, 12)}MAE ${acc[name].mae}, RMSE ${acc[name].rmse}`);
    }
  }

  // The synthetic season has a right answer, so check it rather than printing
  // it and hoping somebody reads carefully.
  if (args.selftest) {
    const { baseline, moneyball } = summary.models;
    const ok = moneyball && baseline && moneyball.pctOfMax >= baseline.pctOfMax;
    console.log(`\nself-test: metrics ${moneyball?.pctOfMax}% vs form ${baseline?.pctOfMax}% of the ` +
      `maximum — ${ok ? 'as expected' : 'WRONG WAY ROUND, something is broken'}`);
    if (!ok) process.exitCode = 1;
  }

  if (args.out) {
    const payload = {
      season: label, from: args.from, to: args.to, generatedAt: new Date().toISOString(),
      summary, curve, weeks: weeks.map(({ detail, ...w }) => w),
    };
    fs.mkdirSync(path.dirname(path.resolve(args.out)), { recursive: true });
    fs.writeFileSync(args.out, JSON.stringify(payload, null, 2));
    console.log(`\nwritten to ${args.out}`);
  }
  console.log('');
}

if (process.argv[1] && import.meta.url === `file://${path.resolve(process.argv[1])}`) {
  await main();
}
