// The part that makes this a data-science project rather than a tip sheet.
//
// Every gameweek, before the deadline, the board writes down what it thinks
// will happen: an XI from each model, and the projection behind every player
// it seriously considered. Every gameweek, after the results are final, this
// file marks that homework — against the best XI that could have been picked
// with hindsight, which is the only honest ceiling — and files the result
// permanently.
//
// Two things come out of the pile of marked homework:
//
//   A record.  Not "the model likes Salah", but "over fourteen gameweeks the
//   recommendation has captured 78% of the maximum available, and the metrics
//   model has beaten the form model in nine of them". That is a claim that can
//   be checked, and it is the only kind worth making.
//
//   A correction.  The two models are blended, and the weight between them is
//   re-fitted every week against what actually happened in the recent past —
//   chosen to maximise the points the blended XI would really have scored, not
//   an abstract error measure. The loop closes: the recommendation is graded,
//   the grade changes the next recommendation.
//
// The tuning is deliberately timid. One free parameter, a coarse grid, a
// rolling window, and a refusal to move off the default until several
// gameweeks have been seen. With one football season a year there is barely
// enough data to fit a single number honestly, and a model that re-fits
// aggressively on eight data points is not learning, it is chasing noise.

export const LEDGER_VERSION = 1;

/** How many gameweeks of per-player detail are kept for re-fitting. */
export const DETAIL_WINDOW = 8;
/** Nothing is re-fitted until this many gameweeks have been marked. */
export const MIN_TUNING_SAMPLE = 4;
/** Where the blend sits before there is any evidence: both models, equally. */
export const DEFAULT_BLEND = 0.5;

const MODELS = ['baseline', 'moneyball', 'blended'];

const round1 = (n) => Math.round(n * 10) / 10;
const round2 = (n) => Math.round(n * 100) / 100;
const round3 = (n) => Math.round(n * 1000) / 1000;

export function emptyLedger() {
  return {
    version: LEDGER_VERSION,
    entries: [],
    detail: {},
    blend: { w: DEFAULT_BLEND, tunedAt: null, sample: 0, note: 'default — not enough marked gameweeks to fit' },
  };
}

/**
 * Read whatever was in storage and make it safe to use.
 *
 * Storage holds a season's work and outlives several versions of this code, so
 * everything here is defensive: a missing field is a fresh ledger, not a crash
 * on start-up with the dashboard dark.
 */
export function normaliseLedger(raw) {
  const base = emptyLedger();
  if (!raw || typeof raw !== 'object') return base;
  return {
    version: LEDGER_VERSION,
    entries: Array.isArray(raw.entries) ? raw.entries.filter((e) => Number.isFinite(e?.gw)) : [],
    detail: raw.detail && typeof raw.detail === 'object' ? raw.detail : {},
    blend: {
      w: Number.isFinite(raw.blend?.w) ? Math.min(1, Math.max(0, raw.blend.w)) : DEFAULT_BLEND,
      tunedAt: raw.blend?.tunedAt ?? null,
      sample: Number(raw.blend?.sample) || 0,
      note: typeof raw.blend?.note === 'string' ? raw.blend.note : base.blend.note,
    },
  };
}

/* ── marking one gameweek ───────────────────────────────────────────────── */

/**
 * Mark one gameweek's snapshot against what actually happened.
 *
 * @param {object} args
 * @param {object} args.snapshot  what was written down before the deadline.
 * @param {Map<number, {points:number, minutes:number}>} args.actuals
 * @param {{id:number, name:string}} args.event  the gameweek being marked.
 * @param {(scored: object[]) => object|null} args.pickXI  the same optimiser
 *   the recommendation was built with, so the ceiling is chosen under the same
 *   rules — budget, formation and three-per-club. Marking a constrained pick
 *   against an unconstrained ideal would flatter nothing and teach nothing.
 * @param {object[]} [args.pool]  every player who could have been picked. The
 *   ceiling is drawn from the whole league, not from the model's own shortlist:
 *   leaving a player out of consideration is exactly the kind of miss this is
 *   meant to catch, so it should cost the model points.
 * @returns {object|null} a ledger entry, or null if there is nothing to mark.
 */
export function gradeGameweek({ snapshot, actuals, event, pickXI, pool = null }) {
  if (!snapshot || !actuals?.size || !event) return null;
  const got = (id) => actuals.get(id)?.points ?? 0;
  const mins = (id) => actuals.get(id)?.minutes ?? 0;

  const board = Array.isArray(snapshot.board) ? snapshot.board : [];
  const candidates = pool?.length ? pool : (board.length ? board : (snapshot.xi ?? []));
  const best = pickXI(candidates.map((p) => ({ ...p, gwProj: got(p.id) })));
  if (!best) return null;

  const dress = (players) => players.map((p) => ({
    id: p.id, name: p.name, team: p.team, pos: p.pos, price: p.price,
    pts: got(p.id), minutes: mins(p.id),
  }));
  const sum = (players) => round1(players.reduce((s, p) => s + got(p.id), 0));

  const bestIds = new Set(best.players.map((p) => p.id));
  const models = {};
  for (const name of MODELS) {
    const xi = snapshot.models?.[name];
    if (!xi?.ids?.length) continue;
    const players = xi.ids.map((id) => board.find((b) => b.id === id) ?? { id, pos: '?', name: `#${id}` });
    models[name] = {
      points: sum(players),
      projected: round1(Number(xi.projected) || 0),
      shape: xi.shape ?? null,
      // How many of the eleven the model named were genuinely in the best XI.
      hits: players.filter((p) => bestIds.has(p.id)).length,
      players: dress(players),
    };
  }

  // The headline recommendation. Older snapshots carry only `xi`, from before
  // there was more than one model, and are marked on that.
  const recName = snapshot.recommended ?? 'blended';
  const recommended = models[recName] ?? (Array.isArray(snapshot.xi) && snapshot.xi.length
    ? {
        points: sum(snapshot.xi),
        projected: round1(snapshot.xi.reduce((s, p) => s + (Number(p.proj) || 0), 0)),
        shape: snapshot.shape ?? null,
        hits: snapshot.xi.filter((p) => bestIds.has(p.id)).length,
        players: dress(snapshot.xi),
      }
    : null);

  const bestPoints = sum(best.players);
  const graded = board
    .filter((p) => actuals.has(p.id))
    .map((p) => ({
      id: p.id, name: p.name, team: p.team, pos: p.pos, price: p.price,
      baseline: Number(p.baseline) || 0,
      moneyball: Number(p.moneyball) || 0,
      blended: Number(p.blended) || 0,
      actual: got(p.id),
      minutes: mins(p.id),
    }));

  return {
    gw: event.id,
    name: event.name ?? `Gameweek ${event.id}`,
    gradedAt: Date.now(),
    capturedAt: snapshot.capturedAt ?? null,
    blend: Number.isFinite(snapshot.blend?.w) ? snapshot.blend.w : null,
    best: { points: bestPoints, shape: best.shape, players: dress(best.players) },
    recommended: recommended && { model: models[recName] ? recName : 'legacy', ...recommended },
    models,
    pctOfMax: bestPoints > 0 && recommended ? Math.round((recommended.points / bestPoints) * 100) : null,
    delta: recommended ? round1(recommended.points - bestPoints) : null,
    accuracy: accuracyOf(graded),
    sample: graded.length,
    detail: graded,
  };
}

/* ── how well the numbers predicted anything ────────────────────────────── */

/** Ranks with ties averaged, so a field full of identical projections is flat, not arbitrary. */
function ranks(values) {
  const order = values.map((v, i) => [v, i]).sort((a, b) => b[0] - a[0]);
  const out = new Array(values.length);
  let i = 0;
  while (i < order.length) {
    let j = i;
    while (j + 1 < order.length && order[j + 1][0] === order[i][0]) j++;
    const mean = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) out[order[k][1]] = mean;
    i = j + 1;
  }
  return out;
}

/** Spearman's rank correlation: does the model put players in the right order? */
export function spearman(xs, ys) {
  if (xs.length < 3) return null;
  const rx = ranks(xs);
  const ry = ranks(ys);
  const n = rx.length;
  const mx = rx.reduce((s, v) => s + v, 0) / n;
  const my = ry.reduce((s, v) => s + v, 0) / n;
  let num = 0; let dx = 0; let dy = 0;
  for (let i = 0; i < n; i++) {
    num += (rx[i] - mx) * (ry[i] - my);
    dx += (rx[i] - mx) ** 2;
    dy += (ry[i] - my) ** 2;
  }
  const den = Math.sqrt(dx * dy);
  return den > 0 ? round3(num / den) : null;
}

/**
 * Error and rank correlation for each model over one gameweek's graded board.
 *
 * Both are reported because they answer different questions. Mean absolute
 * error asks whether the projections are on the right scale — a model that
 * says fourteen points where six happened is wrong even if it picked the right
 * player. Rank correlation asks whether the ORDER is right, which is what
 * actually decides a team sheet, since only the top eleven are ever picked.
 * A model can be excellent at one and poor at the other, and knowing which is
 * the difference between recalibrating and rebuilding.
 */
export function accuracyOf(graded) {
  const out = {};
  if (!graded?.length) return out;
  const actual = graded.map((g) => g.actual);
  for (const name of MODELS) {
    const pred = graded.map((g) => Number(g[name]) || 0);
    if (!pred.some((v) => v > 0)) continue;
    const n = pred.length;
    const mae = pred.reduce((s, v, i) => s + Math.abs(v - actual[i]), 0) / n;
    const rmse = Math.sqrt(pred.reduce((s, v, i) => s + (v - actual[i]) ** 2, 0) / n);
    out[name] = { mae: round2(mae), rmse: round2(rmse), spearman: spearman(pred, actual), n };
  }
  return out;
}

/* ── the season's record ────────────────────────────────────────────────── */

/**
 * Everything the scorecard shows: the run of marked gameweeks, and the
 * aggregate each model has earned over them.
 *
 * Aggregates are means over gameweeks rather than over players, because a
 * gameweek is the unit of decision. Getting one week very right does not
 * excuse three ordinary ones, and averaging over players would let a blank
 * gameweek with few fixtures count for as much as a full one.
 */
export function seasonSummary(ledger) {
  const entries = [...(ledger?.entries ?? [])].sort((a, b) => a.gw - b.gw);
  if (!entries.length) return { graded: 0, gameweeks: [], models: {}, blend: ledger?.blend ?? null };

  const models = {};
  for (const name of MODELS) {
    const rows = entries.filter((e) => e.models?.[name]);
    if (!rows.length) continue;
    const pts = rows.map((e) => e.models[name].points);
    const ceiling = rows.map((e) => e.best?.points ?? 0);
    const totalCeiling = ceiling.reduce((s, v) => s + v, 0);
    const spears = rows.map((e) => e.accuracy?.[name]?.spearman).filter((v) => Number.isFinite(v));
    const maes = rows.map((e) => e.accuracy?.[name]?.mae).filter((v) => Number.isFinite(v));
    models[name] = {
      gameweeks: rows.length,
      points: round1(pts.reduce((s, v) => s + v, 0)),
      perGw: round1(pts.reduce((s, v) => s + v, 0) / rows.length),
      pctOfMax: totalCeiling > 0 ? Math.round((pts.reduce((s, v) => s + v, 0) / totalCeiling) * 100) : null,
      hits: round1(rows.reduce((s, e) => s + (e.models[name].hits ?? 0), 0) / rows.length),
      spearman: spears.length ? round3(spears.reduce((s, v) => s + v, 0) / spears.length) : null,
      mae: maes.length ? round2(maes.reduce((s, v) => s + v, 0) / maes.length) : null,
      // Gameweeks in which no other model's XI beat this one — the only
      // comparison that is like for like, since all three faced the same week.
      wins: rows.filter((e) => MODELS.every((other) =>
        other === name || !e.models[other] || e.models[name].points >= e.models[other].points)).length,
    };
  }

  return {
    graded: entries.length,
    gameweeks: entries.map((e) => ({
      gw: e.gw,
      name: e.name,
      best: e.best?.points ?? null,
      recommended: e.recommended?.points ?? null,
      projected: e.recommended?.projected ?? null,
      pctOfMax: e.pctOfMax,
      delta: e.delta,
      hits: e.recommended?.hits ?? null,
      models: Object.fromEntries(Object.entries(e.models ?? {})
        .map(([k, v]) => [k, { points: v.points, hits: v.hits }])),
      spearman: e.accuracy?.[e.recommended?.model ?? 'blended']?.spearman ?? null,
      blend: e.blend,
    })),
    models,
    blend: ledger?.blend ?? null,
  };
}

/* ── re-fitting the blend ───────────────────────────────────────────────── */

/**
 * Find the weight between the two models that would have picked the best teams.
 *
 * The objective is the points the blended XI would ACTUALLY have scored,
 * averaged over the window — not the error of the projections. Those are not
 * the same target. A model can be systematically two points low on everybody
 * and still pick a perfect team, and a model with excellent average error can
 * be hopeless at the top of the range, which is the only part anyone picks
 * from. What is being optimised should be what is being asked for.
 *
 * The grid is coarse (steps of 0.05) and the window short, which is the point:
 * with a handful of gameweeks the difference between 0.35 and 0.37 is noise,
 * and pretending otherwise would dress up a coin toss as a fit. Ties go to the
 * weight nearest the current one, so the blend does not wander between two
 * equally good answers week to week.
 */
export function tuneBlend(ledger, pickXI, { current = DEFAULT_BLEND, step = 0.05 } = {}) {
  const gws = Object.keys(ledger?.detail ?? {})
    .map(Number).filter(Number.isFinite).sort((a, b) => a - b)
    .slice(-DETAIL_WINDOW);
  const windows = gws
    .map((gw) => (ledger.detail[gw] ?? []).filter((r) => Number.isFinite(r?.actual)))
    .filter((rows) => rows.length >= 11)
    // A gameweek where one model produced nothing at all — the metrics model
    // early in a season, before there is a season to read — cannot say
    // anything about the weight between them, and would drag the fit toward
    // whichever model happened to be switched on that week.
    .filter((rows) => rows.some((r) => r.baseline > 0) && rows.some((r) => r.moneyball > 0));

  if (windows.length < MIN_TUNING_SAMPLE) {
    return {
      w: DEFAULT_BLEND,
      tunedAt: null,
      sample: windows.length,
      note: `default — ${windows.length}/${MIN_TUNING_SAMPLE} marked gameweeks so far`,
    };
  }

  let best = null;
  for (let w = 0; w <= 1.0001; w += step) {
    const weight = Math.round(w * 100) / 100;
    let total = 0;
    let usable = 0;
    for (const rows of windows) {
      const scored = rows.map((r) => ({
        ...r, gwProj: (1 - weight) * (r.baseline ?? 0) + weight * (r.moneyball ?? 0),
      }));
      const xi = pickXI(scored);
      if (!xi) continue;
      usable++;
      total += xi.players.reduce((s, p) => s + (p.actual ?? 0), 0);
    }
    if (!usable) continue;
    const mean = total / usable;
    const nearer = best && Math.abs(weight - current) < Math.abs(best.w - current);
    if (!best || mean > best.mean + 1e-9 || (Math.abs(mean - best.mean) <= 1e-9 && nearer)) {
      best = { w: weight, mean, usable };
    }
  }

  if (!best) return { w: current, tunedAt: null, sample: windows.length, note: 'nothing to fit against' };
  return {
    w: best.w,
    tunedAt: Date.now(),
    sample: windows.length,
    meanPoints: round1(best.mean),
    note: `fitted over the last ${windows.length} marked gameweeks`,
  };
}

/* ── keeping the file a sensible size ───────────────────────────────────── */

/**
 * File a marked gameweek, and forget the parts that have done their job.
 *
 * The summary of every gameweek is kept for the whole season — that is the
 * record, and it is small. The per-player detail behind it is only needed for
 * re-fitting, so it is kept for a rolling window and dropped after that. A
 * season of full detail would be megabytes of JSON in a single database row
 * for the sake of a number nobody looks at twice.
 */
export function appendEntry(ledger, entry, { window = DETAIL_WINDOW } = {}) {
  const next = normaliseLedger(ledger);
  const { detail, ...summary } = entry;
  next.entries = [...next.entries.filter((e) => e.gw !== entry.gw), summary].sort((a, b) => a.gw - b.gw);
  next.detail = { ...next.detail, [entry.gw]: detail ?? [] };

  const keep = Object.keys(next.detail).map(Number).filter(Number.isFinite)
    .sort((a, b) => b - a).slice(0, window);
  next.detail = Object.fromEntries(keep.map((gw) => [gw, next.detail[gw]]));
  return next;
}
