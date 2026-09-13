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

function pickRow(p) {
  const badge = p.status !== 'a'
    ? `<span class="fpl-status fpl-status-${p.status}" title="${esc(p.news || STATUS_LABEL[p.status] || '')}">${STATUS_LABEL[p.status] ?? p.status}</span>`
    : '';
  return `<tr>
    <td class="fpl-pl">${esc(p.name)} ${badge}</td>
    <td class="fpl-tm">${esc(p.team)}</td>
    <td class="n">£${p.price.toFixed(1)}</td>
    ${p.byGw.map((g) => `<td class="n" title="${esc(g.opponents.join(', ') || 'no fixture')}">${g.proj || '—'}</td>`).join('')}
    <td class="n fpl-total">${p.projTotal}</td>
    <td><span class="fpl-conf fpl-conf-${confClass(p.confidence)}">${p.confidence}%</span></td>
  </tr>`;
}

function posTable(pos, players, gwLabels) {
  if (!players.length) return '';
  return `<div class="fpl-pos-card">
    <h4>${POS_LABEL[pos]}</h4>
    <div class="scrollx"><table class="fpl-table">
      <thead><tr>
        <th>Player</th><th>Club</th><th class="n">Price</th>
        ${gwLabels.map((g) => `<th class="n">${esc(g)}</th>`).join('')}
        <th class="n">Total</th><th>Confidence</th>
      </tr></thead>
      <tbody>${players.map(pickRow).join('')}</tbody>
    </table></div>
  </div>`;
}

function miniTable(title, players, valueKey, valueLabel) {
  if (!players.length) return '';
  return `<div class="fpl-pos-card">
    <h4>${esc(title)}</h4>
    <div class="scrollx"><table class="fpl-table">
      <thead><tr><th>Player</th><th>Club</th><th class="n">Price</th><th class="n">${esc(valueLabel)}</th><th>Own%</th></tr></thead>
      <tbody>${players.map((p) => `<tr>
        <td class="fpl-pl">${esc(p.name)}</td><td class="fpl-tm">${esc(p.team)}</td>
        <td class="n">£${p.price.toFixed(1)}</td><td class="n fpl-total">${p[valueKey]}</td>
        <td class="n">${p.ownership.toFixed(1)}%</td>
      </tr>`).join('')}</tbody>
    </table></div>
  </div>`;
}

/* ────────────────────────────────────────────────── the season's scorecard */

const MODEL_LABEL = {
  baseline: 'Form model',
  moneyball: 'Metrics model',
  blended: 'Recommendation',
};
const MODEL_NOTE = {
  baseline: 'recent points against fixture difficulty',
  moneyball: 'expected goals, assists, clean sheets and defensive work',
  blended: 'the two, weighted by what has been working',
};

const pct = (n) => (Number.isFinite(n) ? `${n}%` : '—');
const signed = (n) => (Number.isFinite(n) ? `${n > 0 ? '+' : ''}${n}` : '—');

/**
 * Where the blend currently sits between the two models.
 *
 * Drawn as a dial rather than printed as a number because the number on its
 * own ("0.65") says nothing, and the thing worth seeing at a glance is which
 * way it has been pulled by the results.
 */
function blendDial(blend) {
  if (!blend) return '';
  const at = Math.round((Number(blend.w) || 0) * 100);
  return `<div class="fpl-blend">
    <span class="fpl-blend-end">Form</span>
    <span class="fpl-blend-track" title="${esc(blend.note ?? '')}">
      <i style="left:${at}%"></i>
      <b style="left:50%"></b>
    </span>
    <span class="fpl-blend-end">Metrics</span>
    <span class="fpl-blend-read">${at}% metrics<em>${esc(blend.note ?? '')}</em></span>
  </div>`;
}

/** One gameweek of the season's run: what was advised against what was there. */
function trendRow(g, ceiling) {
  const share = ceiling > 0 ? Math.min(100, Math.round(((g.best ?? 0) / ceiling) * 100)) : 0;
  const got = g.best > 0 ? Math.round(((g.recommended ?? 0) / g.best) * 100) : 0;
  return `<div class="fpl-trend-row" title="${esc(`${g.name}: ${g.recommended} of a possible ${g.best}`)}">
    <span class="fpl-trend-gw">GW${g.gw}</span>
    <span class="fpl-trend-bar" style="width:${share}%">
      <i style="width:${got}%"></i>
      <b>${g.recommended ?? '—'}</b>
      <u>${g.best ?? '—'}</u>
    </span>
    <span class="fpl-trend-pct ${got >= 80 ? 'good' : got >= 60 ? 'fair' : 'poor'}">${pct(g.pctOfMax)}</span>
  </div>`;
}

/**
 * The season's record: how the advice has actually done, week after week.
 *
 * This is the section the whole exercise exists for. A projection nobody marks
 * is a horoscope, and the honest way to present one is next to its own report
 * card — including the weeks it got it wrong.
 */
function scorecardSection(season, moneyball) {
  if (!season) return '';

  if (!season.graded) {
    return `<section class="fpl-section fpl-score">
      <h3>Model scorecard</h3>
      <p class="fpl-sub">Every gameweek, the board writes down its XI before the deadline and marks it
        against the best XI that was actually available once the results are final. Nothing has been
        marked yet — the record starts with the first gameweek this board sees all the way through.</p>
      ${blendDial(season.blend)}
    </section>`;
  }

  const ceiling = Math.max(...season.gameweeks.map((g) => g.best ?? 0), 1);
  const rows = Object.entries(season.models).map(([name, m]) => `<tr class="${name === 'blended' ? 'lead' : ''}">
    <th scope="row">${esc(MODEL_LABEL[name] ?? name)}<em>${esc(MODEL_NOTE[name] ?? '')}</em></th>
    <td class="num">${m.perGw}</td>
    <td class="num">${pct(m.pctOfMax)}</td>
    <td class="num">${m.hits}<span class="of">/11</span></td>
    <td class="num">${m.spearman ?? '—'}</td>
    <td class="num">${m.wins}<span class="of">/${m.gameweeks}</span></td>
  </tr>`).join('');

  const best = season.models.blended ?? Object.values(season.models)[0];
  return `<section class="fpl-section fpl-score">
    <h3>Model scorecard</h3>
    <p class="fpl-sub">The XI is written down before each deadline and marked against the best XI that was
      available, once the results are final. ${season.graded} gameweek${season.graded === 1 ? '' : 's'} marked
      so far. The ceiling is chosen with hindsight from the whole league, so nothing ever reaches it — the
      question is how close, and whether that is improving.</p>

    <div class="fpl-score-top">
      <div class="fpl-stat"><span class="v">${pct(best?.pctOfMax)}</span><span class="k">of the maximum captured</span></div>
      <div class="fpl-stat"><span class="v">${best?.perGw ?? '—'}</span><span class="k">points a gameweek</span></div>
      <div class="fpl-stat"><span class="v">${best?.hits ?? '—'}<em>/11</em></span><span class="k">players also in the best XI</span></div>
      <div class="fpl-stat"><span class="v">${best?.spearman ?? '—'}</span><span class="k">rank correlation with reality</span></div>
    </div>

    ${blendDial(season.blend)}

    <div class="scrollx"><table class="fpl-table fpl-models">
      <thead><tr>
        <th>Model</th><th class="n">Pts / GW</th><th class="n">% of max</th>
        <th class="n">In the best XI</th><th class="n">Rank corr.</th><th class="n">Weeks on top</th>
      </tr></thead>
      <tbody>${rows}</tbody>
    </table></div>

    <div class="fpl-trend">
      <div class="fpl-trend-head"><span>Week by week</span><span>advised / available</span></div>
      ${season.gameweeks.map((g) => trendRow(g, ceiling)).join('')}
    </div>
    ${moneyball ? `<p class="fpl-note fpl-prov">Metrics model running on ${Math.round((moneyball.coverage ?? 0) * 100)}%
      of league minutes${moneyball.ratedClubs ? `, fixtures sharpened by club ratings for ${moneyball.ratedClubs} clubs` : ''}.</p>` : ''}
  </section>`;
}

/* ────────────────────────────────────────────────────── the moneyball board */

/**
 * The two per-90 rates that actually decide a player's projection, which are
 * not the same two for every position.
 *
 * A goalkeeper is paid for saves and clean sheets, a defender for clean sheets
 * and defensive work, everyone further forward for goal involvement. Showing
 * all of them for all of them would be six mostly-empty columns; showing the
 * relevant pair, labelled, is the same information in a column anyone can read.
 */
function keyRates(p) {
  const m = p.metrics;
  if (!m) return '<td class="n">—</td><td class="n">—</td>';
  const pair = p.pos === 'GKP'
    ? [['saves', m.saves90], ['xGC', m.xgc90]]
    : p.pos === 'DEF'
      ? [['xGC', m.xgc90], ['DefCon', m.defcon90]]
      : [['xGI', m.xgi90], ['DefCon', m.defcon90]];
  return `<td class="n fpl-rates" title="per 90 minutes, shrunk toward the positional average">
      ${pair.map(([k, v]) => `<span>${v}<em>${esc(k)}</em></span>`).join('')}
    </td>
    <td class="n" title="expected minutes in this gameweek">${m.expMinutes}'</td>`;
}

function moneyballTable(title, blurb, players, valueKey, valueLabel, extra) {
  if (!players?.length) return '';
  return `<div class="fpl-pos-card">
    <h4>${esc(title)}</h4>
    <p class="fpl-sub">${blurb}</p>
    <div class="scrollx"><table class="fpl-table fpl-mb">
      <thead><tr>
        <th>Player</th><th>Club</th><th class="n">Price</th>
        <th class="n">${esc(valueLabel)}</th>
        <th class="n">Key rates / 90</th><th class="n">Mins</th>
        <th class="n">${esc(extra.label)}</th>
      </tr></thead>
      <tbody>${players.map((p) => `<tr>
        <td class="fpl-pl">${esc(p.name)}<span class="fpl-pos-tag">${esc(p.pos)}</span></td>
        <td class="fpl-tm">${esc(p.team)}</td>
        <td class="n">£${p.price.toFixed(1)}</td>
        <td class="n fpl-total">${p[valueKey]}</td>
        ${keyRates(p)}
        <td class="n">${extra.cell(p)}</td>
      </tr>`).join('')}</tbody>
    </table></div>
  </div>`;
}

/**
 * Two tables, one idea: what are the numbers saying that the price and the
 * crowd are not?
 *
 * Points above replacement is the honest unit — a midfielder projected at six
 * is only worth six minus whatever the £4.5m midfielder you would otherwise
 * have played was going to get. Per million, it is what the budget actually
 * buys. And the rank gap is the inefficiency itself: a player the numbers rate
 * fiftieth and the market rates four-hundredth.
 */
function moneyballSection(mb) {
  if (!mb || (!mb.value?.length && !mb.inefficiency?.length)) return '';
  const off = mb.blend === 0;
  return `<section class="fpl-section">
    <h3>Moneyball board</h3>
    <p class="fpl-sub">Value by the underlying game metrics rather than by name or by recent points.
      The key rates are the two per-90 numbers that decide the projection for that position, and they are
      shrunk toward the positional average — hard for a player with a small sample — so a hot fortnight does
      not become a projection.${off ? ' <b>Not in use yet: too little of the season has been played for the metrics to mean anything.</b>' : ''}</p>
    <div class="fpl-cols">
      ${moneyballTable('Best value for the money',
        'Projected points above a replacement-level player at the same position, per £m spent.',
        mb.value, 'vorPerM', 'Pts/£m over repl.',
        { label: 'Over repl.', cell: (p) => signed(p.vor) })}
      ${moneyballTable('Where the market is behind the numbers',
        'The gap between where the projection ranks a player and where ownership does.',
        mb.inefficiency, 'projTotal', 'Proj. pts',
        { label: 'Rank gap', cell: (p) => `${signed(p.edge)}<span class="of"> (${p.ownership.toFixed(1)}%)</span>` })}
    </div>
  </section>`;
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

  // While the gameweek is still being played this is the live comparison; once
  // it is final the same numbers are filed in the scorecard above and this
  // section moves on to the next week.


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

  return `<section class="fpl-section">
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
/** "2.5 goals, 1.1 clean sheet, 2 appearance" — where a projection comes from. */
function partsNote(parts) {
  if (!parts) return '';
  return Object.entries(parts)
    .filter(([, v]) => Math.abs(v) >= 0.1)
    .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
    .slice(0, 4)
    .map(([k, v]) => `${v} ${k.replace(/([A-Z])/g, ' $1').toLowerCase()}`)
    .join(', ');
}

function xiMarker(p) {
  const zNote = p.gwZ ? `${p.gwZ > 0 ? '+' : ''}${p.gwZ}σ vs position avg` : '';
  const title = [`${p.number}. ${p.name} (${p.team})`, `${p.gwProj} xPts`,
                 `${p.confidence}% availability`, zNote, partsNote(p.gwParts)]
    .filter(Boolean).join(' · ');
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

export function renderFplDashboard(data) {
  const box = $('#fplView');
  if (!box) return;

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

    ${scorecardSection(data.season, data.moneyball)}

    ${reviewSection(data.review)}

    <section class="fpl-section fpl-xi-section">
      <h3>Statistical best XI</h3>
      <p class="fpl-sub">The highest-projected valid squad per gameweek — a real FPL formation, the £100m budget and the
        3-per-club rule all enforced by a constrained optimiser (a greedy heuristic, not an exhaustive search — it lands on
        the optimum or very close to it). Projections blend recent form with the underlying metrics, at whichever weight the
        scorecard above has fitted. Hover a player for where their points are expected to come from.</p>
      <div class="fpl-xi-grid">${data.gameweeks.map(xiCard).join('')}</div>
    </section>

    <section class="fpl-section">
      <h3>Team form</h3>
      <p class="fpl-sub">FPL's own home/away strength rating, ranked, with each side's next two fixtures</p>
      <div class="fpl-teams-head">
        <span></span><span>Team</span><span>Strength</span><span>${esc(gwLabels[0] ?? '')}</span><span>${esc(gwLabels[1] ?? '')}</span>
      </div>
      <div class="fpl-teams">${data.teamForm.map((t) => teamRow(t, data.maxOverall)).join('')}</div>
    </section>

    <section class="fpl-section">
      <h3>Full rankings by position</h3>
      <p class="fpl-sub">Projected points from recent form, fixture difficulty and chance of playing</p>
      <div class="fpl-pos-grid">
        ${Object.entries(data.topPicks).map(([pos, players]) => posTable(pos, players, gwLabels)).join('')}
      </div>
    </section>

    ${moneyballSection(data.moneyball)}

    <section class="fpl-section fpl-cols">
      ${miniTable('Best value', data.bestValue, 'ptsPerM', 'Pts/£m')}
      ${miniTable('Differentials (under 10% owned)', data.differentials, 'projTotal', 'Proj. pts')}
    </section>

    <section class="fpl-section">
      <h3>Injury &amp; fitness watch</h3>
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

    <p class="fpl-note">Player data, prices, ownership, expected goals and assists, fixture difficulty and team strength from
      the official <a href="https://fantasy.premierleague.com/" target="_blank" rel="noopener noreferrer">Fantasy Premier League
      API</a>${data.ratings ? `, club ratings from <a href="http://clubelo.com/" target="_blank" rel="noopener noreferrer">ClubElo</a>
      (${esc(String(data.ratings.clubs))} clubs, ${esc(String(data.ratings.asOf ?? ''))})` : ''}.
      Projections, the best-XI optimiser, the z-scores and everything on the scorecard are this board's own reading of those
      numbers — not FPL's figures, and not advice anyone is obliged to take.</p>
  </div>`;
}
