// Renders the FPL dashboard tab: general gameweek advice built from the
// public Fantasy Premier League API, kept well away from the team sheet.
// One function, one job — fill #fplView from whatever the server last sent.

import { pitchMarkings } from './formations.js';
import { shirtSVG } from './kits.js';

const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const POS_LABEL = { GKP: 'Goalkeepers', DEF: 'Defenders', MID: 'Midfielders', FWD: 'Forwards' };
const STATUS_LABEL = { d: 'Doubtful', i: 'Injured', s: 'Suspended', u: 'Unavailable', n: 'Not in squad' };
// The same position palette as the squad list's own badges (styles.css .role-*),
// so a player reads the same way whether they're in the squad pool or on this pitch.

const timeAgo = (ts) => {
  if (!ts) return '';
  const mins = Math.round((Date.now() - ts) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  return `${Math.round(mins / 60)}h ago`;
};

const confClass = (pct) => (pct >= 85 ? 'high' : pct >= 50 ? 'mid' : 'low');

function deadlineLine(deadline) {
  if (!deadline?.isoUtc) return '';
  const d = new Date(deadline.isoUtc);
  const ist = d.toLocaleString('en-GB', {
    timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short',
    hour: '2-digit', minute: '2-digit',
  });
  const ms = d.getTime() - Date.now();
  const hours = ms / 3600000;
  const until = ms <= 0 ? 'deadline has passed'
    : hours < 48 ? `in ${Math.round(hours)}h`
    : `in ${Math.round(hours / 24)}d`;
  return `${deadline.name} deadline — ${ist} IST (${until})`;
}

function fixtureChip(fx) {
  if (!fx) return '<span class="fpl-fx fpl-fx-blank">—</span>';
  return `<span class="fpl-fx fpl-fx-${fx.difficulty ?? 3}">${esc(fx.opponent)}${fx.home ? '' : '<i>(a)</i>'}</span>`;
}

/** How hard the next two gameweeks are: FPL's own difficulty, summed. A blank
 *  gameweek is the hardest run there is — no fixture, no points. */
const runOf = (t) => (t.fixtures.length
  ? t.fixtures.reduce((n, f) => n + (f.difficulty ?? 3), 0) / t.fixtures.length
  : 9);

function teamRow(t, maxOverall) {
  // Group this team's fixtures by gameweek, in order.
  const byGw = new Map();
  for (const f of t.fixtures) {
    if (!byGw.has(f.gw)) byGw.set(f.gw, []);
    byGw.get(f.gw).push(f);
  }
  const gwCells = [...byGw.entries()].sort((a, b) => a[0] - b[0]).slice(0, 2)
    .map(([, fx]) => fx.map(fixtureChip).join(' + '));
  while (gwCells.length < 2) gwCells.push(fixtureChip(null));

  return `<div class="fpl-team-row">
    <span class="fpl-team-rank">${t.rank}</span>
    <span class="fpl-team-name">${esc(t.name)}</span>
    <span class="bar"><i style="width:${Math.round((t.overall / maxOverall) * 100)}%"></i><span>${t.overall}</span></span>
    <span class="fpl-team-fx">${gwCells[0]}</span>
    <span class="fpl-team-fx">${gwCells[1]}</span>
  </div>`;
}

/* ════════════════════════════════════════════════════ the player finder */
/**
 * One ranked list with facets over it, in place of six tables.
 *
 * "Top by position", "best value" and "differentials" were three tables
 * answering three fixed questions, two of them scrolling sideways on a phone
 * to reach the column that mattered. They are all the same list under
 * different filters — so keep the list and move the filters into the open,
 * where a fourth question can be asked without a fourth table.
 */
const SORTS = {
  total: ['Projected total', (a, b) => b.projTotal - a.projTotal],
  perM: ['Points per £m', (a, b) => b.ptsPerM - a.ptsPerM],
  price: ['Cheapest first', (a, b) => a.price - b.price],
  owned: ['Least owned', (a, b) => a.ownership - b.ownership],
};

/** What the finder is currently showing. Outlives a re-render, so a poll
 *  arriving mid-browse does not throw away the filters someone set. */
const finder = { pos: 'ALL', maxPrice: null, diffOnly: false, hideDoubtful: false, sort: 'total', limit: 15 };

const matches = (p) => (finder.pos === 'ALL' || p.pos === finder.pos)
  && (finder.maxPrice == null || p.price <= finder.maxPrice)
  && (!finder.diffOnly || p.ownership < 10)
  && (!finder.hideDoubtful || p.status === 'a');

/** The three lists this replaces, as three headlines over the top of it. */
function finderLeads(players) {
  const sorted = (fn) => [...players].sort(fn);
  const picks = [
    ['Top projected', sorted((a, b) => b.projTotal - a.projTotal), (p) => `${p.projTotal} over two gameweeks · £${p.price.toFixed(1)}m`],
    ['Best value', sorted((a, b) => b.ptsPerM - a.ptsPerM), (p) => `${p.ptsPerM} pts per £m · £${p.price.toFixed(1)}m`],
    ['Biggest differential', players.filter((p) => p.ownership < 10)
      .sort((a, b) => b.projTotal - a.projTotal), (p) => `${p.projTotal} projected · ${p.ownership.toFixed(1)}% owned`],
  ];
  // Three cards naming the same player is one card. Each takes the best
  // candidate the ones before it have not already claimed.
  const taken = new Set();
  const cards = [];
  for (const [label, who, line] of picks) {
    const p = who.find((q) => !taken.has(q.id));
    if (!p) continue;
    taken.add(p.id);
    cards.push([label, p, line]);
  }
  return `<div class="finder-leads">${cards.map(([label, p, line]) => `<button type="button"
    class="finder-lead" data-drill="player:${p.id}">
    <span class="fl-label">${esc(label)}</span>
    <span class="fl-name">${esc(p.name)} <i>${esc(p.team)}</i></span>
    <span class="fl-line">${esc(line(p))}</span>
  </button>`).join('')}</div>`;
}

function finderTable(players, gwLabels) {
  const shown = [...players].filter(matches).sort(SORTS[finder.sort][1]);
  const rows = shown.slice(0, finder.limit);
  if (!rows.length) return '<p class="fpl-empty">Nobody matches those filters — widen the price or clear a toggle.</p>';
  return `<div class="scrollx"><table class="fpl-table finder-table">
      <thead><tr>
        <th class="n">#</th><th>Player</th><th>Club</th><th class="n">Price</th>
        ${gwLabels.map((g) => `<th class="n">${esc(g)}</th>`).join('')}
        <th class="n">Total</th><th class="n">Pts/£m</th><th class="n">Own</th>
      </tr></thead>
      <tbody>${rows.map((p, i) => `<tr class="fpl-tap" data-drill="player:${p.id}">
        <td class="n fpl-rank">${i + 1}</td>
        <td class="fpl-pl">${esc(p.name)}
          <span class="fpl-pos-tag ch-ink-${p.pos}">${p.pos === 'GKP' ? 'GK' : p.pos}</span>
          ${p.status !== 'a' ? `<span class="fpl-status fpl-status-${p.status}" title="${esc(p.news || '')}">${STATUS_LABEL[p.status] ?? p.status}</span>` : ''}
        </td>
        <td class="fpl-tm">${esc(p.team)}</td>
        <td class="n">£${p.price.toFixed(1)}</td>
        ${p.byGw.map((g) => `<td class="n" title="${esc(g.opponents.join(', ') || 'no fixture')}">${g.proj ? g.proj.toFixed(1) : '—'}</td>`).join('')}
        <td class="n fpl-total">${p.projTotal.toFixed(1)}</td>
        <td class="n">${p.ptsPerM.toFixed(1)}</td>
        <td class="n">${p.ownership.toFixed(1)}%</td>
      </tr>`).join('')}</tbody>
    </table></div>
    <div class="finder-foot">
      <span>Showing ${rows.length} of ${shown.length} matching · ${players.length} ranked</span>
      ${shown.length > rows.length ? '<button type="button" class="btn btn-ghost" data-facet="more">Show more</button>' : ''}
    </div>`;
}

function finderBody(data) {
  const players = data.players ?? [];
  if (!players.length) return '<p class="fpl-empty">No projections yet.</p>';
  const gwLabels = (data.gameweeks ?? []).map((g) => `GW${g.gw}`);
  const top = Math.ceil(Math.max(...players.map((p) => p.price)));
  const floor = Math.floor(Math.min(...players.map((p) => p.price)));
  const cap = finder.maxPrice ?? top;
  return `${finderLeads(players)}
    <div class="finder-facets">
      <div class="seg" role="group" aria-label="Position">
        ${['ALL', 'GKP', 'DEF', 'MID', 'FWD'].map((p) => `<button type="button" class="${finder.pos === p ? 'on' : ''}"
          data-facet="pos" data-val="${p}">${p === 'ALL' ? 'All' : (p === 'GKP' ? 'GK' : p)}</button>`).join('')}
      </div>
      <label class="facet-price">Max price
        <input type="range" min="${floor}" max="${top}" step="0.1" value="${cap}" data-facet="price">
        <b>£${cap.toFixed(1)}m</b>
      </label>
      <label class="facet-check"><input type="checkbox" data-facet="diff"${finder.diffOnly ? ' checked' : ''}> Under 10% owned</label>
      <label class="facet-check"><input type="checkbox" data-facet="doubt"${finder.hideDoubtful ? ' checked' : ''}> Hide doubtful</label>
      <label class="facet-sort">Sort
        <select data-facet="sort">${Object.entries(SORTS).map(([k, [label]]) => `<option value="${k}"${finder.sort === k ? ' selected' : ''}>${esc(label)}</option>`).join('')}</select>
      </label>
    </div>
    ${finderTable(players, gwLabels)}`;
}

/**
 * Redraw the finder alone, so a filter does not cost the page its scroll
 * position — and hand focus back to the control that was just used, which
 * replacing the markup would otherwise drop on the floor.
 */
function redrawFinder(focus) {
  const box = $('#fplFinder');
  if (!box || !current) return;
  box.innerHTML = finderBody(current);
  if (focus) box.querySelector(focus)?.focus();
}

/** Facet changes, from anywhere inside the finder. */
function onFacet(e) {
  const el = e.target.closest('[data-facet]');
  if (!el) return;
  const kind = el.dataset.facet;

  if (el.tagName === 'BUTTON') {
    if (e.type !== 'click') return;
    if (kind === 'more') { finder.limit += 15; redrawFinder('[data-facet="more"]'); return; }
    if (kind !== 'pos') return;
    finder.pos = el.dataset.val;
  } else {
    // The slider reports itself continuously while it is being dragged.
    // Rebuilding the panel on every one of those would replace the slider
    // under the thumb, so only the reading moves until the drag settles.
    if (kind === 'price' && e.type === 'input') {
      const out = el.parentElement.querySelector('b');
      if (out) out.textContent = `£${Number(el.value).toFixed(1)}m`;
      return;
    }
    if (e.type !== 'change') return;
    if (kind === 'price') finder.maxPrice = Number(el.value);
    else if (kind === 'diff') finder.diffOnly = el.checked;
    else if (kind === 'doubt') finder.hideDoubtful = el.checked;
    else if (kind === 'sort') finder.sort = el.value;
    else return;
  }
  finder.limit = 15;
  redrawFinder(kind === 'pos' ? `[data-facet="pos"][data-val="${finder.pos}"]` : `[data-facet="${kind}"]`);
}

/* ══════════════════════════════════ above the fold: five numbers, three charts */
/**
 * The header exists to be read in five seconds, standing up.
 *
 * Five KPIs, each carrying its own reference point — a delta, a target or a
 * sparkline, because a number with nothing to compare it against is trivia —
 * then three charts answering one question each: am I getting better, where
 * did I lose the points, and who is worth buying. Everything below (the
 * pitches, the rankings, the injury list) is reference material and stays
 * below the fold.
 *
 * Drawn by hand in SVG. Three charts rendered once a poll do not need a
 * charting library, and a dependency here would be the largest thing the page
 * downloads.
 */

/** What share of the available points the advice actually collected. */
const accuracyOf = (row) => (row?.best ? Math.round((row.recommended / row.best) * 100) : null);

/** A polyline through [x, y] pairs. */
const linePath = (pts) => pts.map(([x, y], i) => `${i ? 'L' : 'M'}${round1(x)} ${round1(y)}`).join(' ');

/** n evenly spaced positions between x0 and x1 — a single point sits centred. */
const spread = (n, x0, x1) => (n < 2
  ? [(x0 + x1) / 2]
  : Array.from({ length: n }, (_, i) => x0 + ((x1 - x0) / (n - 1)) * i));

/**
 * A movement chip: arrow, number, unit.
 *
 * The arrow and the number carry the meaning on their own, so the red/green is
 * reinforcement rather than the only thing saying which way this went.
 */
function deltaChip(n, unit, goodWhenUp = true) {
  if (n == null || !Number.isFinite(n) || Math.round(n) === 0) return '';
  const up = n > 0;
  return `<span class="k-delta ${up === goodWhenUp ? 'up' : 'down'}">${up ? '▲' : '▼'} ${Math.abs(round1(n))} ${esc(unit)}</span>`;
}

/** Accuracy over every marked gameweek, as a filled sparkline with its own axis. */
function sparkline(history) {
  if (history.length < 2) return '';
  const pts = history.map(accuracyOf);
  const lo = Math.min(...pts, 0);
  const hi = Math.max(...pts, 1);
  const xs = spread(pts.length, 10, 306);
  const y = (v) => 52 - ((v - lo) / (hi - lo || 1)) * 40;
  const coords = pts.map((v, i) => [xs[i], y(v)]);
  const end = coords[coords.length - 1];
  return `<svg class="k-spark" viewBox="0 0 316 62" preserveAspectRatio="none" aria-hidden="true">
    <path d="${linePath(coords)} L${round1(end[0])} 62 L${round1(coords[0][0])} 62 Z" class="sp-fill"/>
    <path d="${linePath(coords)}" class="sp-line"/>
    ${coords.map(([x, yy], i) => `<circle cx="${round1(x)}" cy="${round1(yy)}" r="${i === coords.length - 1 ? 5 : 3}" class="sp-dot"/>`).join('')}
  </svg>
  <div class="k-axis">${history.map((r, i) => `<span${i === history.length - 1 ? ' class="now"' : ''}>GW${r.gw} ${accuracyOf(r)}%</span>`).join('')}</div>`;
}

/** A filled bar with its reading underneath — the reference point for a bare number. */
const meter = (filled, note) => `<div class="k-meter"><i style="width:${Math.max(0, Math.min(100, round1(filled)))}%"></i></div>
  <div class="k-note">${esc(note)}</div>`;

/** Row 1: five numbers, accuracy first because it is the only one that judges the board itself. */
function kpiStrip(data) {
  const history = data.history ?? [];
  const last = history[history.length - 1] ?? null;
  const prev = history[history.length - 2] ?? null;
  const next = data.gameweeks?.[0];
  const after = data.gameweeks?.[1];
  const xi = next?.bestXI;
  const flagged = (xi?.players ?? []).filter((p) => p.status !== 'a' || p.confidence < 100);
  const recent = history.slice(-4).map(accuracyOf).filter((n) => n != null);
  const avg = recent.length ? Math.round(recent.reduce((a, b) => a + b, 0) / recent.length) : null;
  const acc = accuracyOf(last);
  const gap = last ? round1(last.best - last.recommended) : null;
  const widest = history.length > 1
    ? history.slice(0, -1).reduce((w, r) => (r.best - r.recommended > w.best - w.recommended ? r : w))
    : null;
  const barMax = Math.max(...history.slice(-8).map((r) => r.best - r.recommended), 1);

  // Each card is a button, because each one opens the sheet that explains it.
  // The chevron says so before it is tapped rather than leaving it to be found.
  const go = '<span class="k-go" aria-hidden="true">›</span>';

  // 1 — accuracy: the share of what was actually there that the advice took.
  const accuracy = `<button type="button" class="fpl-kpi fpl-kpi-lead" data-drill="post">
    <div class="k-head"><span class="k-label">Recommendation accuracy</span>${last ? `<span class="k-when">GW${last.gw}</span>` : ''}${go}</div>
    ${acc == null
      ? `<div class="k-val">—</div>
         <div class="k-sub">Nothing marked yet. The board writes a recommendation down before each deadline
           and scores it afterwards, so this fills in from the first gameweek it sees through.</div>`
      : `<div class="k-val">${acc}<span class="k-unit">%</span>${deltaChip(acc - accuracyOf(prev), 'pts')}</div>
         <div class="k-sub">${last.recommended} of a possible ${last.best}${recent.length > 1 ? ` · ${recent.length}-week average ${avg}%` : ''}</div>
         ${sparkline(history)}`}
  </button>`;

  // 2 — the same gap in points rather than as a share.
  const left = `<button type="button" class="fpl-kpi" data-drill="post">
    <div class="k-head"><span class="k-label">Points left on table</span>${go}</div>
    <div class="k-val small${gap == null ? '' : ' bad'}">${gap == null ? '—' : gap}</div>
    <div class="k-sub">vs the hindsight XI${widest && gap != null
      ? (gap >= widest.best - widest.recommended ? ' · the widest yet' : ` · narrower than GW${widest.gw}`) : ''}</div>
    ${history.length > 1 ? `<div class="k-bars">${history.slice(-8).map((r) => `<span title="GW${r.gw}: ${round1(r.best - r.recommended)} behind"><i style="height:${Math.max(10, ((r.best - r.recommended) / barMax) * 100)}%"></i></span>`).join('')}</div>` : ''}
  </button>`;

  // 3 — what the coming week is projected to be worth. Compared against last
  // week's projection, never against last week's actual points: a projection
  // and a result are different units, and putting them on one bar would invent
  // a reading that means nothing.
  const proj = `<button type="button" class="fpl-kpi" data-drill="xi">
    <div class="k-head"><span class="k-label">GW${next?.gw ?? ''} best XI projection</span>${go}</div>
    <div class="k-val small good">${xi ? xi.totalProj : '—'}${xi && last?.projected ? deltaChip(xi.totalProj - last.projected, 'xPts') : ''}</div>
    <div class="k-sub">xPts${after?.bestXI ? ` · GW${after.gw} sits at ${after.bestXI.totalProj}` : ''}</div>
    ${xi && last?.projected ? `<div class="k-note k-foot">GW${last.gw} was projected at ${last.projected} and returned ${last.recommended}</div>` : ''}
  </button>`;

  // 4 — what that projection costs, and what it buys per million.
  const budget = `<button type="button" class="fpl-kpi" data-drill="xi">
    <div class="k-head"><span class="k-label">Budget used</span>${go}</div>
    <div class="k-val small">${xi ? `£${xi.totalCost.toFixed(1)}` : '—'}<span class="k-unit">m</span></div>
    <div class="k-sub">of £100m${xi ? ` · £${(100 - xi.totalCost).toFixed(1)}m spare` : ''}</div>
    ${xi ? meter(xi.totalCost, `${round1(xi.totalProj / xi.totalCost)} xPts per £m`) : ''}
  </button>`;

  // 5 — how much of that XI might not take the pitch at all.
  const risk = `<button type="button" class="fpl-kpi${flagged.length ? ' warn' : ''}" data-drill="risk">
    <div class="k-head"><span class="k-label">Squad at risk</span>${go}</div>
    <div class="k-val small ${flagged.length ? 'warn' : 'good'}">${xi ? flagged.length : '—'}</div>
    <div class="k-sub">flagged player${flagged.length === 1 ? '' : 's'} in the best XI</div>
    ${flagged.length ? `<div class="k-chips">${flagged.slice(0, 3).map((p) => `<span class="fpl-status fpl-status-${p.status}" title="${esc(p.news || STATUS_LABEL[p.status] || '')}">${p.status === 'a' ? `${p.confidence}%` : (STATUS_LABEL[p.status] ?? p.status)} ${esc(p.name)}</span>`).join('')}</div>` : ''}
  </button>`;

  return `<section class="fpl-kpis">${accuracy}${left}${proj}${budget}${risk}</section>`;
}

/* ─────────────────────────────────────────────── row 2: three charts, three questions */

const chartCard = (title, sub, body) => `<article class="fpl-chart">
  <h4>${esc(title)}</h4>
  <p class="fpl-sub">${esc(sub)}</p>
  ${body}
</article>`;

/** Am I getting better? Three series over the marked gameweeks. */
function trendChart(history) {
  const title = 'Projected vs actual, by gameweek';
  const sub = 'Is the model getting closer to reality?';
  if (history.length < 2) {
    return chartCard(title, sub,
      '<p class="fpl-empty">Two marked gameweeks are needed before a trend means anything.</p>');
  }
  const W = 320;
  const H = 168;
  const xs = spread(history.length, 34, W - 10);
  const top = Math.ceil(Math.max(...history.map((r) => Math.max(r.best, r.projected ?? 0, r.recommended)), 1) / 50) * 50;
  const y = (v) => 128 - (v / top) * 112;
  const series = (key) => linePath(history.map((r, i) => [xs[i], y(r[key] ?? 0)]));

  const body = `<svg class="ch-svg" viewBox="0 0 ${W} ${H}" role="img"
      aria-label="Projected, actual and best-possible points for each marked gameweek">
    ${[0, top / 2, top].map((t) => `<line x1="34" x2="${W - 10}" y1="${round1(y(t))}" y2="${round1(y(t))}" class="ch-grid"/><text x="28" y="${round1(y(t)) + 4}" class="ch-tick end">${t}</text>`).join('')}
    <path d="${series('best')}" class="ch-line ceiling"/>
    <path d="${series('projected')}" class="ch-line projected"/>
    <path d="${series('recommended')}" class="ch-line actual"/>
    ${history.map((r, i) => `<circle cx="${round1(xs[i])}" cy="${round1(y(r.best))}" r="3" class="ch-dot ceiling"/><circle cx="${round1(xs[i])}" cy="${round1(y(r.recommended))}" r="3.5" class="ch-dot actual"><title>GW${r.gw}: ${r.recommended} of ${r.best}</title></circle>`).join('')}
    ${history.map((r, i) => `<text x="${round1(xs[i])}" y="${H - 6}" class="ch-xlab">GW${r.gw}</text>`).join('')}
  </svg>
  <div class="ch-legend">
    <span class="lg projected">projected</span>
    <span class="lg actual">actual</span>
    <span class="lg ceiling">hindsight ceiling</span>
  </div>`;
  return chartCard(title, sub, body);
}

/**
 * Where did the points go? The gap, split by line.
 *
 * Bars from a shared baseline rather than anything radial: the eye compares
 * lengths far better than areas, and the comparison is the whole point.
 */
function gapByLine(review) {
  if (!review?.recommended) return '';
  const sumBy = (xi, pos) => round1((xi.players ?? [])
    .filter((p) => p.pos === pos).reduce((n, p) => n + (p.gwProj ?? 0), 0));
  const lines = ['DEF', 'MID', 'GKP', 'FWD']
    .map((pos) => ({ pos, got: sumBy(review.recommended, pos), could: sumBy(review.best, pos) }))
    .sort((a, b) => (a.got - a.could) - (b.got - b.could));
  const max = Math.max(...lines.map((l) => Math.max(l.got, l.could)), 1);
  const worst = lines[0];

  const body = `<div class="ch-bars">${lines.map((l) => `<button type="button" class="ch-bar-row" data-drill="line:${l.pos}">
      <div class="ch-bar-head">
        <span class="ch-pos ch-ink-${l.pos}">${l.pos === 'GKP' ? 'GK' : l.pos}</span>
        <span class="ch-bar-read">${l.got} → ${l.could}</span>
        <span class="ch-bar-gap${l.could - l.got ? '' : ' level'}">${l.could - l.got ? `−${round1(l.could - l.got)}` : 'level'}</span>
      </div>
      <div class="ch-track"><i class="got" style="width:${(l.got / max) * 100}%"></i></div>
      <div class="ch-track"><i class="could" style="width:${(l.could / max) * 100}%"></i></div>
    </button>`).join('')}</div>
    <div class="ch-legend"><span class="lg recommended">recommended</span><span class="lg hindsight">hindsight best</span></div>
    <p class="ch-takeaway">The biggest hole is <strong>${worst.pos === 'GKP' ? 'in goal' : `at ${esc(worst.pos.toLowerCase())}`}</strong>
      — ${round1(worst.could - worst.got)} of the ${round1(Math.abs(review.delta))}-point gap.</p>`;
  return chartCard(`Where the ${round1(Math.abs(review.delta))} points went`,
    'Recommended XI against the hindsight XI, by line', body);
}

/** Who is worth buying? Price against projection, bubble size for ownership. */
function valueScatter(players) {
  // The whole ranking would be a cloud; the top of it is where the decision is.
  const all = (players ?? []).slice(0, 40);
  if (all.length < 4) return '';
  const W = 320;
  const H = 182;
  const xLo = Math.floor(Math.min(...all.map((p) => p.price)));
  const xHi = Math.ceil(Math.max(...all.map((p) => p.price)));
  // Both axes span only the range the ranked players actually occupy. A zero
  // baseline would squash every dot into the top third and waste the plot —
  // and on a scatter, unlike a bar, a zero baseline carries no meaning anyway.
  const yLo = Math.floor(Math.min(...all.map((p) => p.projTotal)));
  const yHi = Math.ceil(Math.max(...all.map((p) => p.projTotal), yLo + 1));
  const x = (v) => 30 + ((v - xLo) / (xHi - xLo || 1)) * (W - 44);
  const y = (v) => 140 - ((v - yLo) / (yHi - yLo)) * 122;
  // Up and to the left is the buy: cheap, and projected to score anyway. Only
  // the outliers are worth naming, and only where a name will not land on top
  // of one already placed — an unreadable label is worse than no label.
  const ranked = [...all].sort((a, b) => (b.projTotal / b.price) - (a.projTotal / a.price));
  const pick = ranked[0];
  const named = [];
  for (const p of [pick, ...[...all].sort((a, b) => b.projTotal - a.projTotal), ...ranked]) {
    if (named.length >= 4) break;
    if (named.some((q) => q.id === p.id
      || (Math.abs(x(q.price) - x(p.price)) < 46 && Math.abs(y(q.projTotal) - y(p.projTotal)) < 13))) continue;
    named.push(p);
  }

  const body = `<svg class="ch-svg" viewBox="0 0 ${W} ${H}" role="img"
      aria-label="Every ranked player's price against their projected points">
    <rect x="30" y="18" width="${round1(x((xLo + xHi) / 2) - 30)}" height="${round1(y((yLo + yHi) / 2) - 18)}" class="ch-zone"/>
    ${all.map((p) => `<circle cx="${round1(x(p.price))}" cy="${round1(y(p.projTotal))}" r="${round1(2.5 + Math.min(p.ownership, 60) / 14)}" class="ch-pt ch-fill-${p.pos}" data-drill="player:${p.id}"><title>${esc(p.name)} (${esc(p.team)}) · £${p.price.toFixed(1)}m · ${p.projTotal} xPts · ${p.ownership.toFixed(1)}% owned</title></circle>`).join('')}
    ${named.map((p) => {
      // A name near the right edge is written back towards the middle, or it
      // would be cut off by the viewBox.
      const flip = x(p.price) > W - 62;
      return `<text x="${round1(x(p.price)) + (flip ? -7 : 7)}" y="${round1(y(p.projTotal)) - 6}" class="ch-plab${flip ? ' end' : ''}">${esc(p.name)}</text>`;
    }).join('')}
    <text x="30" y="${H - 6}" class="ch-xlab start">£${xLo}m</text>
    <text x="${W - 12}" y="${H - 6}" class="ch-xlab end">£${xHi}m</text>
    <text x="6" y="26" class="ch-tick start">xPts</text>
  </svg>
  <div class="ch-legend">
    ${['GKP', 'DEF', 'MID', 'FWD'].map((p) => `<span class="lg dot ch-ink-${p}">${p === 'GKP' ? 'GK' : p}</span>`).join('')}
    <span class="lg bubble">bubble = ownership</span>
    <span class="lg zone">value zone</span>
  </div>
  <p class="ch-takeaway"><strong>${esc(pick.name)}</strong> returns ${round1(pick.projTotal / pick.price)} xPts per £m
    — the most on the board at £${pick.price.toFixed(1)}m.</p>`;
  return chartCard('Price against projection', 'Anything up and to the left is a buy', body);
}

/** Rows 1 and 2 together: the part of the page meant to be read standing up. */
function analyticsHeader(data) {
  const charts = [trendChart(data.history ?? []), gapByLine(data.review), valueScatter(data.players)]
    .filter(Boolean).join('');
  return `${kpiStrip(data)}${charts ? `<section class="fpl-charts">${charts}</section>` : ''}`;
}

/* ─────────────────────────────────────── how last week's advice actually did */

/** "4-4-2" from a shape, matching how the projection cards label theirs. */
const shapeLabel = (shape) => (shape ? `${shape.def}-${shape.mid}-${shape.fwd}` : '');
/** A pitch drawn from a plain list of players, scored on whatever gwProj holds. */
function reviewPitch(xi) {
  const byPos = { GKP: [], DEF: [], MID: [], FWD: [] };
  for (const p of xi.players) byPos[p.pos]?.push(p);
  const markers = [];
  let shirt = 1;
  const busiest = Math.max(...Object.values(byPos).map((r) => r.length));
  for (const pos of ['GKP', 'DEF', 'MID', 'FWD']) {
    const row = [...byPos[pos]].sort((a, b) => b.gwProj - a.gwProj);
    const xs = rowX(row.length);
    row.forEach((p, i) => markers.push(reviewMarker({
      ...p, x: xs[i], y: ROW_Y[pos], number: shirt++,
    })));
  }
  return `<div class="pitch fpl-pitch" data-view="vertical" style="--fpl-card:${CARD_W[busiest] ?? 58}px">
    ${pitchMarkings('vertical', 104 / 68)}
    ${markers.join('')}
  </div>`;
}

/** Actual points on the plate; a player who never came on is greyed. */
function reviewMarker(p) {
  const blank = (p.minutes ?? 0) === 0;
  const said = p.projected == null ? '' : ` · ${p.projected} projected`;
  const title = `${p.number}. ${p.name} (${p.team}) · ${p.gwProj} pts${said}` +
    (blank ? ' · did not play' : '');
  return `<div class="fpl-marker${blank ? ' blank' : ''}" style="left:${p.x}%; top:${p.y}%"
       title="${esc(title)}">
    <div class="fpl-kit">${shirtSVG(p.team, { label: p.number })}</div>
    <div class="fpl-plate">
      <span class="nm">${esc(p.name)}</span>
      <span class="fx">${esc(p.team)}</span>
      <span class="pts">${p.gwProj} pts</span>
    </div>
  </div>`;
}

/**
 * Recommendation against perfect hindsight, for the gameweek just played.
 *
 * The left pitch is the best XI that could have been picked knowing the
 * results; the right is what was actually advised beforehand. The gap is the
 * point of the exercise — and it will never be zero, because the left-hand
 * side is chosen with information nobody had at the deadline.
 */
function reviewSection(review) {
  if (!review) return '';
  const { best, recommended, delta } = review;
  const status = review.dataChecked ? 'final'
    : review.finished ? 'provisional — bonus points still to be confirmed'
    : 'in progress';

  const rows = recommended
    ? [
        ['Recommended XI', recommended.points, `${recommended.projected} projected`],
        ['Best possible XI', best.points, 'chosen with hindsight'],
        ['Difference', delta, `${best.points ? Math.round((recommended.points / best.points) * 100) : 0}% of the maximum`],
      ]
    : [['Best possible XI', best.points, 'chosen with hindsight']];

  const table = `<table class="fpl-delta">
    <thead><tr><th>Team</th><th>Points</th><th>Notes</th></tr></thead>
    <tbody>${rows.map(([label, pts, note], i) => `
      <tr class="${label === 'Difference' ? 'delta-row' : ''}">
        <th scope="row">${esc(label)}</th>
        <td class="num">${label === 'Difference' && pts > 0 ? '+' : ''}${pts}</td>
        <td class="note">${esc(note)}</td>
      </tr>`).join('')}</tbody>
  </table>`;

  const missing = recommended ? '' : `<p class="fpl-sub fpl-note">No recommendation was on record for
    ${esc(review.name)} — the board writes one down before each deadline, so the comparison starts
    from the next gameweek it sees through.</p>`;

  return `<section class="fpl-section" id="fplReview">
    <h3>${esc(review.name)}: advice vs the best that was available</h3>
    <p class="fpl-sub">Scored on what the players actually got (${esc(status)}). Only the gameweek just
      played is kept — this is a scorecard for the week, not a season archive.</p>
    ${table}
    ${missing}
    <div class="fpl-xi-grid">
      <article class="fpl-xi-card">
        <header class="fpl-xi-head">
          <span class="fpl-xi-gw">Best possible</span>
          <span class="fpl-xi-shape">${esc(shapeLabel(best.shape))}</span>
          <span class="fpl-xi-tot">${best.points} pts</span>
        </header>
        ${reviewPitch(best)}
      </article>
      ${recommended ? `<article class="fpl-xi-card">
        <header class="fpl-xi-head">
          <span class="fpl-xi-gw">Recommended</span>
          <span class="fpl-xi-shape">${esc(shapeLabel(recommended.shape))}</span>
          <span class="fpl-xi-tot">${recommended.points} pts</span>
        </header>
        ${reviewPitch(recommended)}
      </article>` : ''}
    </div>
  </section>`;
}
/**
 * The season record: one row per gameweek that has been marked.
 *
 * The weekly card above only ever shows the week just played; this is the
 * series it belongs to, and the column to watch is the last one — the whole
 * point of the exercise is to walk that gap towards zero week on week.
 */
function historySection(rows) {
  if (!rows?.length) return '';
  const totalRec = round1(rows.reduce((n, r) => n + r.recommended, 0));
  const totalBest = round1(rows.reduce((n, r) => n + r.best, 0));

  const body = rows.map((r) => `<tr>
    <th scope="row">GW${r.gw}${r.final ? '' : ' <i class="fpl-prov">provisional</i>'}</th>
    <td class="num">${r.recommended}</td>
    <td class="num">${r.best}</td>
    <td class="num gap">${r.recommended - r.best > 0 ? '+' : ''}${round1(r.recommended - r.best)}</td>
  </tr>`).join('');

  return `<section class="fpl-section">
    <h3>Week on week: advice vs the maximum</h3>
    <p class="fpl-sub">Every gameweek the board has scored itself on, kept so the gap can be tracked
      rather than re-read each Sunday.</p>
    <div class="scrollx"><table class="fpl-delta fpl-history">
      <thead><tr><th>Game week</th><th class="num">Recommended</th><th class="num">Best possible</th><th class="num">Difference</th></tr></thead>
      <tbody>${body}</tbody>
      <tfoot><tr>
        <th scope="row">Season</th>
        <td class="num">${totalRec}</td>
        <td class="num">${totalBest}</td>
        <td class="num gap">${round1(totalRec - totalBest)}</td>
      </tr></tfoot>
    </table></div>
  </section>`;
}

const round1 = (n) => Math.round(n * 10) / 10;

/* ─────────────────────────────────────────────────────── the best-XI pitch */
// Purely visual placement — FPL only tells us DEF/MID/FWD, not a side, so each
// row is just spread evenly left to right. No drag, no clash logic: the
// optimiser always hands back an exact, valid count for the slots it fills.
const ROW_Y = { GKP: 91, DEF: 70, MID: 46, FWD: 18 };

/**
 * Where the players in one row sit across the pitch.
 *
 * A five-man midfield at the margin a back three wants is five markers fighting
 * for the same space, so a fuller row is given more of the width to spread
 * across — and, in CARD_W below, less width each.
 */
function rowX(n) {
  if (n <= 1) return [50];
  const margin = n >= 5 ? 8 : n === 4 ? 11 : 15;
  const step = (100 - margin * 2) / (n - 1);
  return Array.from({ length: n }, (_, i) => margin + step * i);
}

/** How wide a marker may be, given the busiest row on the pitch. */
const CARD_W = { 1: 78, 2: 78, 3: 76, 4: 66, 5: 58 };

/**
 * One player on the best-XI pitch: their club's shirt, their name, and who
 * they are playing — the way a team sheet is read on the FPL site itself.
 * The projection stays as the third line, because it is the reason the player
 * is on this pitch at all.
 */
function xiMarker(p) {
  const zNote = p.gwZ ? `${p.gwZ > 0 ? '+' : ''}${p.gwZ}σ vs position avg` : '';
  const title = [`${p.number}. ${p.name} (${p.team})`, `${p.gwProj} xPts`,
                 `${p.confidence}% availability`, zNote].filter(Boolean).join(' · ');
  // "SUN (A)" — the opponent, and whether it is away.
  const fixture = (p.gwOpponents ?? [])
    .map((o) => o.replace(/ \(a\)$/, ' (A)'))
    .map((o) => (/\(A\)$/.test(o) ? o : `${o} (H)`))
    .join(', ');
  return `<div class="fpl-marker" style="left:${p.x}%; top:${p.y}%" title="${esc(title)}">
    <div class="fpl-kit">${shirtSVG(p.team, { label: p.number })}</div>
    <div class="fpl-plate">
      <span class="nm">${esc(p.name)}</span>
      <span class="fx">${esc(fixture || p.team)}</span>
      <span class="pts">${p.gwProj} xPts</span>
    </div>
  </div>`;
}

function xiPitch(bestXI) {
  const byPos = { GKP: [], DEF: [], MID: [], FWD: [] };
  for (const p of bestXI.players) byPos[p.pos]?.push(p);
  const markers = [];
  // Numbered the way a team sheet is, from the back: the keeper is 1, then out
  // through the defence to the forwards. FPL's own squad_number is null for
  // every player in the API, so there is no real number to print.
  let shirt = 1;
  const busiest = Math.max(...Object.values(byPos).map((r) => r.length));
  for (const pos of ['GKP', 'DEF', 'MID', 'FWD']) {
    const row = [...byPos[pos]].sort((a, b) => b.gwProj - a.gwProj);
    const xs = rowX(row.length);
    row.forEach((p, i) => markers.push(xiMarker({ ...p, x: xs[i], y: ROW_Y[pos], number: shirt++ })));
  }
  const cardW = CARD_W[busiest] ?? 58;
  return `<div class="pitch fpl-pitch" data-view="vertical" style="--fpl-card:${cardW}px">
    ${pitchMarkings('vertical', 104 / 68)}
    ${markers.join('')}
  </div>`;
}

/* ═══════════════════════════════════════════════ the briefing: what to do */
/**
 * Three calls and one sentence about next week.
 *
 * Each call is a rule applied to the ranking, and the rule is printed with
 * it — this board does not have opinions, it has sorts, and saying which sort
 * produced a line is the difference between advice and a horoscope.
 */
function threeCalls(data) {
  const players = data.players ?? [];
  const xi = data.gameweeks?.[0]?.bestXI;
  const span = (data.gameweeks ?? []).map((g) => `GW${g.gw}`).join('–');
  if (!players.length || !xi) return '';

  const buy = [...players].filter((p) => p.ownership < 15 && p.status === 'a')
    .sort((a, b) => b.ptsPerM - a.ptsPerM)[0];
  const drop = [...(data.injuryWatch ?? [])].sort((a, b) => b.ownership - a.ownership)[0];
  const hold = [...xi.players].sort((a, b) => b.projTotal - a.projTotal)[0];

  const calls = [
    buy && ['In', buy, `${buy.ptsPerM} points per £m at £${buy.price.toFixed(1)}m, owned by ${buy.ownership.toFixed(1)}%`,
      'best value under 15% ownership'],
    drop && ['Out', drop, `${STATUS_LABEL[drop.status] ?? drop.status}${drop.news ? ` — ${drop.news}` : ''}, and ${drop.ownership.toFixed(1)}% of squads still hold him`,
      'most-owned flagged player'],
    hold && ['Hold', hold, `${hold.projTotal} projected across ${span}`, `highest two-week total in the GW${data.gameweeks[0].gw} XI`],
  ].filter(Boolean);

  return `<section class="fpl-section">
    <h3>Three calls this week</h3>
    <p class="fpl-sub">Each one is a sort over the ranking, named so you can disagree with the rule rather than the result</p>
    <div class="calls">${calls.map(([verb, p, line, rule]) => `<button type="button" class="call call-${verb.toLowerCase()}" data-drill="player:${p.id}">
      <span class="call-verb">${verb}</span>
      <span class="call-body">
        <b>${esc(p.name)} <i>${esc(p.team)}</i></b>
        <span>${esc(line)}</span>
        <em>${esc(rule)}</em>
      </span>
      <span class="r-go">›</span>
    </button>`).join('')}</div>
    ${nextWeekLine(data)}
  </section>`;
}

/** What changes a week out, in one sentence. */
function nextWeekLine(data) {
  const [a, b] = data.gameweeks ?? [];
  if (!a?.bestXI || !b?.bestXI) return '';
  const dProj = round1(b.bestXI.totalProj - a.bestXI.totalProj);
  const dCost = round1(b.bestXI.totalCost - a.bestXI.totalCost);
  const lead = [...b.bestXI.players].sort((x, y) => y.gwProj - x.gwProj)[0];
  return `<p class="ch-takeaway">GW${b.gw}'s best XI
    ${dProj === 0 ? 'holds at' : `${dProj > 0 ? 'rises to' : 'drops to'}`} <strong>${b.bestXI.totalProj} xPts</strong>
    and is <strong>£${Math.abs(dCost).toFixed(1)}m ${dCost > 0 ? 'dearer' : 'cheaper'}</strong>${lead
      ? ` — ${esc(lead.name)} leads it at ${lead.gwProj}` : ''}.</p>`;
}

function mvpCard(gw) {
  if (!gw.mvp) return '';
  const opp = gw.mvp.gwOpponents?.join(', ') || 'no fixture';
  return `<div class="fpl-mvp">
    <span class="fpl-mvp-label">GW${gw.gw} pick of the week</span>
    <span class="fpl-mvp-name">${esc(gw.mvp.name)}</span>
    <span class="fpl-mvp-team">${esc(gw.mvp.team)} · ${esc(opp)}</span>
    <span class="fpl-mvp-pts">${gw.mvp.gwProj} xPts</span>
    <span class="fpl-mvp-conf fpl-conf fpl-conf-${confClass(gw.mvp.confidence)}">${gw.mvp.confidence}% availability</span>
  </div>`;
}

function xiCard(gw) {
  if (!gw.bestXI) {
    return `<div class="fpl-xi-card">
      <div class="fpl-xi-head"><h4>GW${gw.gw}</h4></div>
      ${mvpCard(gw)}
      <p class="fpl-empty">Not enough projected players yet to build a full XI for this gameweek.</p>
    </div>`;
  }
  const { shape, totalCost, totalProj } = gw.bestXI;
  return `<div class="fpl-xi-card">
    <div class="fpl-xi-head">
      <h4>GW${gw.gw}</h4>
      <span class="fpl-xi-shape">${shape.def}-${shape.mid}-${shape.fwd}</span>
      <span class="fpl-xi-stats">${totalProj} xPts · £${totalCost.toFixed(1)}m</span>
    </div>
    ${mvpCard(gw)}
    ${xiPitch(gw.bestXI)}
  </div>`;
}

/* ═══════════════════════════════════════════════ drill-downs, in a bottom sheet */
/**
 * Every card on this page opens over the top of it, never away from it.
 *
 * A drill-down is a sheet on the same screen: the dashboard stays behind it,
 * so Back always means "close this" and never "lose my place". A native
 * <dialog> already does the hard parts — focus trapping, Esc, a backdrop, and
 * inertness underneath — so the only thing added here is the phone's back
 * button, which a dialog does not cover on its own.
 *
 * A sheet is always three layers, in this order: the headline number restated,
 * the breakdown that explains it, then at most one action. A drill-down that
 * raises new questions has failed.
 */

/** The dashboard last rendered, so a sheet can be built without a round trip. */
let current = null;
/** id -> player, from every list the payload carries. */
let playerIndex = new Map();

function sheetEl() {
  let el = $('#fplSheet');
  if (el) return el;
  el = document.createElement('dialog');
  el.id = 'fplSheet';
  el.className = 'sheet';
  document.body.appendChild(el);
  el.addEventListener('click', (e) => {
    // The backdrop is the dialog itself; anything inside sits in .sheet-body.
    if (e.target === el || e.target.closest('[data-close]')) el.close();
  });
  // A modal dialog is supposed to close itself on Escape. Some embeddings
  // never fire it, and a sheet you cannot dismiss from the keyboard is a trap,
  // so close it here too — close() is idempotent when the platform does fire.
  el.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); el.close(); } });
  el.addEventListener('close', () => { if (history.state?.fplSheet) history.back(); });
  window.addEventListener('popstate', () => { if (el.open) el.close(); });
  wireDrills(el);
  return el;
}

function openSheet(title, sub, body) {
  const el = sheetEl();
  el.innerHTML = `<div class="sheet-grab"></div>
    <header class="sheet-head">
      <div><h3>${esc(title)}</h3>${sub ? `<p>${esc(sub)}</p>` : ''}</div>
      <button type="button" class="sheet-x" data-close aria-label="Close">✕</button>
    </header>
    <div class="sheet-body">${body}</div>`;
  // One history entry for the sheet, however deep the drilling goes: a row
  // inside a sheet swaps what the sheet holds rather than stacking another
  // screen, so one press of Back always lands back on the dashboard.
  const wasOpen = el.open;
  if (!wasOpen) el.showModal();
  el.querySelector('.sheet-body').scrollTop = 0;
  if (!wasOpen) history.pushState({ fplSheet: true }, '');
}

/** The headline number restated, three ways — the first layer of every sheet. */
const tiles = (cells) => `<div class="sheet-tiles">${cells.map(([label, value, cls]) => `<div class="sheet-tile">
  <span class="t-label">${esc(label)}</span><span class="t-val ${cls ?? ''}">${esc(String(value))}</span>
</div>`).join('')}</div>`;

/** One player as a tappable row: how they did, against the best on the row. */
const playerRow = (p, value, max, good) => `<button type="button" class="sheet-row" data-drill="player:${p.id}">
  <span class="r-pos ch-ink-${p.pos}">${p.pos === 'GKP' ? 'GK' : p.pos}</span>
  <span class="r-name">${esc(p.name)} <i>${esc(p.team)}</i></span>
  <span class="r-track"><i class="${good ? 'good' : 'bad'}" style="width:${Math.max(3, (value / (max || 1)) * 100)}%"></i></span>
  <span class="r-val ${good ? 'good' : 'bad'}">${round1(value)}</span>
  <span class="r-go">›</span>
</button>`;

/** Why the week ended where it did: what was returned, and by whom. */
function postMortemSheet() {
  const r = current?.review;
  if (!r?.recommended) return openSheet('Nothing marked yet', '',
    '<p class="fpl-empty">The board scores itself from the first gameweek it sees through.</p>');
  const picks = [...r.recommended.players].sort((a, b) => (a.gwProj ?? 0) - (b.gwProj ?? 0));
  const max = Math.max(...picks.map((p) => p.gwProj ?? 0), 1);
  const blanks = picks.filter((p) => (p.minutes ?? 0) === 0).length;

  openSheet(`${r.name} post-mortem`, `Why accuracy came in at ${accuracyOf({ recommended: r.recommended.points, best: r.best.points })}%`,
    `${tiles([
      ['Returned', r.recommended.points],
      ['Projected', r.recommended.projected, 'blue'],
      ['Ceiling', r.best.points, 'good'],
    ])}
    <section class="sheet-block">
      <h4>Every pick, worst first</h4>
      ${picks.map((p) => playerRow(p, p.gwProj ?? 0, max, (p.gwProj ?? 0) >= max / 2)).join('')}
    </section>
    <p class="ch-takeaway">${blanks
      ? `${blanks} of the eleven never came on. Availability, not the projection, is where this week went.`
      : 'Every pick played. The gap is the projection reading the week wrong, not players missing it.'}</p>`);
}

/** One line of the team, picked against what was available. */
function lineSheet(pos) {
  const r = current?.review;
  if (!r?.recommended) return;
  const of = (xi) => (xi.players ?? []).filter((p) => p.pos === pos)
    .sort((a, b) => (b.gwProj ?? 0) - (a.gwProj ?? 0));
  const got = of(r.recommended);
  const could = of(r.best);
  const sum = (xs) => round1(xs.reduce((n, p) => n + (p.gwProj ?? 0), 0));
  const max = Math.max(...[...got, ...could].map((p) => p.gwProj ?? 0), 1);
  const gap = round1(sum(could) - sum(got));
  const share = r.delta ? Math.round((gap / Math.abs(r.delta)) * 100) : 0;

  openSheet(`${POS_LABEL[pos]}: ${gap ? `−${gap} points` : 'level'}`,
    gap ? `${share}% of the whole ${r.name} gap` : 'Nothing was left here',
    `<nav class="sheet-tabs">${['GKP', 'DEF', 'MID', 'FWD'].map((p) => `<button type="button"
        class="${p === pos ? 'on' : ''}" data-drill="line:${p}">${p === 'GKP' ? 'GK' : p}</button>`).join('')}</nav>
     <section class="sheet-block">
       <h4>Picked — ${sum(got)} pts</h4>
       ${got.map((p) => playerRow(p, p.gwProj ?? 0, max, true)).join('') || '<p class="fpl-empty">Nobody.</p>'}
     </section>
     <section class="sheet-block">
       <h4>What was there — ${sum(could)} pts</h4>
       ${could.map((p) => playerRow(p, p.gwProj ?? 0, max, false)).join('')}
     </section>`);
}

/** One player, from whichever chart or list was tapped. */
function playerSheet(id) {
  const p = playerIndex.get(Number(id));
  if (!p) return;
  const team = (current?.teamForm ?? []).find((t) => t.short === p.team);
  const perM = p.price ? round1((p.projTotal ?? p.gwProj ?? 0) / p.price) : null;
  const gws = p.byGw ?? [];
  const max = Math.max(...gws.map((g) => g.proj), 1);
  const z = gws[0]?.z;

  openSheet(p.name, `${POS_LABEL[p.pos] ?? p.pos} · ${p.team}${p.price ? ` · £${p.price.toFixed(1)}m` : ''}`,
    `${tiles([
      [gws[0] ? `GW${gws[0].gw} xPts` : 'Points', gws[0]?.proj ?? p.gwProj ?? 0, 'good'],
      ['Pts per £m', perM ?? '—'],
      ['Owned', p.ownership == null ? '—' : `${p.ownership.toFixed(1)}%`],
    ])}
    ${gws.length ? `<section class="sheet-block">
      <h4>Projected, by gameweek</h4>
      ${gws.map((g) => `<div class="sheet-gw">
        <span class="g-gw">GW${g.gw}</span>
        <span class="r-track"><i class="good" style="width:${Math.max(3, (g.proj / max) * 100)}%"></i></span>
        <span class="g-fx">${esc(g.opponents.join(', ') || 'no fixture')}</span>
        <span class="r-val good">${g.proj}</span>
      </div>`).join('')}
    </section>` : ''}
    ${team?.next5?.length ? `<section class="sheet-block">
      <h4>Next five fixtures</h4>
      <div class="sheet-fx">${team.next5.map((f) => `<span class="fpl-fx fpl-fx-${f.difficulty ?? 3}">
        ${esc(f.opponent)}<i>${f.home ? '(H)' : '(A)'}</i></span>`).join('')}</div>
    </section>` : ''}
    <section class="sheet-block">
      <h4>Why the board reads him this way</h4>
      <p class="sheet-why">${esc([
        p.confidence != null ? `${p.confidence}% likely to feature` : '',
        p.news ? p.news : (p.status && p.status !== 'a' ? STATUS_LABEL[p.status] : ''),
        z ? `${z > 0 ? '+' : ''}${z}σ against the rest of the ${POS_LABEL[p.pos]?.toLowerCase() ?? 'field'} this week` : '',
        perM ? `${perM} projected points per £m` : '',
      ].filter(Boolean).join(' · '))}</p>
    </section>`);
}

/** The XI the board is recommending next, and what it costs. */
function xiSheet() {
  const gw = current?.gameweeks?.[0];
  const xi = gw?.bestXI;
  if (!xi) return;
  const max = Math.max(...xi.players.map((p) => p.gwProj), 1);
  openSheet(`GW${gw.gw} best XI`, `${xi.shape.def}-${xi.shape.mid}-${xi.shape.fwd} · ${xi.totalProj} xPts · £${xi.totalCost.toFixed(1)}m`,
    `${tiles([
      ['Projection', xi.totalProj, 'good'],
      ['Cost', `£${xi.totalCost.toFixed(1)}m`],
      ['Per £m', round1(xi.totalProj / xi.totalCost)],
    ])}
    <section class="sheet-block">
      <h4>The eleven, best first</h4>
      ${[...xi.players].sort((a, b) => b.gwProj - a.gwProj)
        .map((p) => playerRow({ ...p, name: `${p.name} £${p.price.toFixed(1)}m` }, p.gwProj, max, true)).join('')}
    </section>`);
}

/** Who in that XI might not take the pitch. */
function riskSheet() {
  const xi = current?.gameweeks?.[0]?.bestXI;
  if (!xi) return;
  const flagged = xi.players.filter((p) => p.status !== 'a' || p.confidence < 100);
  openSheet('Squad at risk', `${flagged.length} of the eleven carry a flag`,
    flagged.length
      ? `<section class="sheet-block">${flagged.map((p) => `<button type="button" class="sheet-row" data-drill="player:${p.id}">
          <span class="r-pos ch-ink-${p.pos}">${p.pos === 'GKP' ? 'GK' : p.pos}</span>
          <span class="r-name">${esc(p.name)} <i>${esc(p.team)}</i></span>
          <span class="fpl-conf fpl-conf-${confClass(p.confidence)}">${p.confidence}%</span>
          <span class="r-go">›</span>
        </button><p class="sheet-news">${esc(p.news || STATUS_LABEL[p.status] || 'Flagged by FPL')}</p>`).join('')}</section>`
      : '<p class="fpl-empty">Every one of the eleven is fully fit.</p>');
}

/** One listener per surface; the element tapped says which sheet it opens. */
function onDrill(e) {
  const hit = e.target.closest('[data-drill]');
  if (!hit) return;
  const [kind, arg] = hit.dataset.drill.split(':');
  if (kind === 'post') postMortemSheet();
  else if (kind === 'line') lineSheet(arg);
  else if (kind === 'player') playerSheet(arg);
  else if (kind === 'xi') xiSheet();
  else if (kind === 'risk') riskSheet();
}

/** Both the page and the sheet itself: a sheet's own rows drill further. */
function wireDrills(el) {
  if (el.dataset.drills) return;
  el.dataset.drills = '1';
  el.addEventListener('click', onDrill);
}

/** Every player the payload mentions, by id, so any tap can find its subject. */
function indexPlayers(data) {
  const index = new Map();
  const add = (p) => { if (p?.id != null && !index.has(p.id)) index.set(p.id, p); };
  for (const list of [data.players, data.injuryWatch]) (list ?? []).forEach(add);
  for (const gw of data.gameweeks ?? []) {
    (gw.bestXI?.players ?? []).forEach(add);
    add(gw.mvp);
  }
  // Last, so a fuller record from the lists above wins over a review stub.
  for (const xi of [data.review?.best, data.review?.recommended]) (xi?.players ?? []).forEach(add);
  return index;
}

export function renderFplDashboard(data) {
  const box = $('#fplView');
  if (!box) return;

  current = data;
  playerIndex = data?.ready ? indexPlayers(data) : new Map();
  wireDrills(box);
  if (!box.dataset.facets) {
    box.dataset.facets = '1';
    box.addEventListener('click', onFacet);
    box.addEventListener('input', onFacet);
    box.addEventListener('change', onFacet);
  }

  if (!data?.ready) {
    box.innerHTML = `<div class="fpl-wrap"><p class="fpl-empty">
      ${data?.error ? 'Could not reach the FPL API right now — trying again shortly.' : 'Loading the FPL dashboard…'}
    </p></div>`;
    return;
  }

  const gwLabels = data.gameweeks.map((g) => `GW${g.gw}`);

  box.innerHTML = `<div class="fpl-wrap">
    <div class="fpl-head">
      <div>
        <h2>FPL Dashboard</h2>
        <p class="fpl-sub">${esc(gwLabels.join('–'))} outlook · updated ${esc(timeAgo(data.fetchedAt))} · not tied to any one squad</p>
      </div>
      <div class="fpl-deadline">${esc(deadlineLine(data.deadline))}</div>
    </div>

    ${analyticsHeader(data)}

    <nav class="fpl-below">
      <span>Below the fold</span>
      <a href="#fplReview">Last week's advice</a>
      <a href="#fplXI">Best XI pitches</a>
      <a href="#fplRanks">Player finder</a>
      <a href="#fplInjuries">Avoid this week</a>
    </nav>

    ${reviewSection(data.review)}

    ${historySection(data.history)}

    <section class="fpl-section fpl-xi-section" id="fplXI">
      <h3>Statistical best XI</h3>
      <p class="fpl-sub">The highest-projected valid squad per gameweek — a real FPL formation, the £100m budget and the
        3-per-club rule all enforced by a constrained optimiser (a greedy heuristic, not an exhaustive search — it lands on
        the optimum or very close to it). Hover a player for their confidence and z-score against their position's field.</p>
      <div class="fpl-xi-grid">${data.gameweeks.map(xiCard).join('')}</div>
    </section>

    ${threeCalls(data)}

    <section class="fpl-section">
      <h3>Fixture swing · next two</h3>
      <p class="fpl-sub">FPL's own strength rating with the two gameweeks ahead — easiest run first, because
        that is the order a transfer is decided in. The number in front is the strength rank.</p>
      <div class="fpl-teams-head">
        <span></span><span>Team</span><span>Strength</span><span>${esc(gwLabels[0] ?? '')}</span><span>${esc(gwLabels[1] ?? '')}</span>
      </div>
      <div class="fpl-teams">${[...data.teamForm]
        .sort((x, y) => runOf(x) - runOf(y))
        .map((t) => teamRow(t, data.maxOverall)).join('')}</div>
    </section>

    <section class="fpl-section" id="fplRanks">
      <h3>Player finder</h3>
      <p class="fpl-sub">One ranked list — filter it instead of scrolling four tables sideways.
        Projected points from recent form, fixture difficulty and chance of playing.</p>
      <div id="fplFinder">${finderBody(data)}</div>
    </section>

    <section class="fpl-section" id="fplInjuries">
      <h3>Avoid this week</h3>
      <p class="fpl-sub">Widely owned and carrying a flag</p>
      ${data.injuryWatch.length ? `<div class="fpl-injuries">${data.injuryWatch.map((p) => `
        <div class="fpl-injury">
          <span class="fpl-status fpl-status-${p.status}">${STATUS_LABEL[p.status] ?? p.status}</span>
          <span class="fpl-pl">${esc(p.name)}</span>
          <span class="fpl-tm">${esc(p.team)}</span>
          <span class="fpl-injury-news">${esc(p.news) || '—'}</span>
          <span class="n">${p.ownership.toFixed(1)}% owned</span>
        </div>`).join('')}</div>`
        : '<p class="fpl-empty">No notable fitness flags among widely-owned players right now.</p>'}
    </section>

    <p class="fpl-note">Player data, prices, ownership, fixture difficulty and team strength from the official
      <a href="https://fantasy.premierleague.com/" target="_blank" rel="noopener noreferrer">Fantasy Premier League API</a>.
      Projections, the best-XI optimiser and the z-scores are this board's own reading of FPL's numbers — not FPL's figures.</p>
  </div>`;
}
