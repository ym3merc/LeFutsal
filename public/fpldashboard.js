// Renders the FPL dashboard tab: general gameweek advice built from the
// public Fantasy Premier League API, kept well away from the team sheet.
// One function, one job — fill #fplView from whatever the server last sent.

const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const POS_LABEL = { GKP: 'Goalkeepers', DEF: 'Defenders', MID: 'Midfielders', FWD: 'Forwards' };
const STATUS_LABEL = { d: 'Doubtful', i: 'Injured', s: 'Suspended', u: 'Unavailable', n: 'Not in squad' };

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

    <section class="fpl-section">
      <h3>Team form</h3>
      <p class="fpl-sub">FPL's own attack/defence strength rating, ranked, with each side's next two fixtures</p>
      <div class="fpl-teams-head">
        <span></span><span>Team</span><span>Strength</span><span>${esc(gwLabels[0] ?? '')}</span><span>${esc(gwLabels[1] ?? '')}</span>
      </div>
      <div class="fpl-teams">${data.teamForm.map((t) => teamRow(t, data.maxOverall)).join('')}</div>
    </section>

    <section class="fpl-section">
      <h3>Top picks by position</h3>
      <p class="fpl-sub">Projected points from recent form, fixture difficulty and chance of playing</p>
      <div class="fpl-pos-grid">
        ${Object.entries(data.topPicks).map(([pos, players]) => posTable(pos, players, gwLabels)).join('')}
      </div>
    </section>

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

    <p class="fpl-note">Player data, prices, ownership, fixture difficulty and team strength from the official
      <a href="https://fantasy.premierleague.com/" target="_blank" rel="noopener noreferrer">Fantasy Premier League API</a>.
      Projections are a simple read of FPL's own form, fixture-difficulty and availability numbers — not FPL's figures.</p>
  </div>`;
}
