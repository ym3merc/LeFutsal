import {
  FORMATIONS, POSITIONS, POSITION_CODES, GROUPS, GROUP_LABEL,
  formationOf, groupOf, labelOf, inferClosestPosition, anchorCounts,
  clampX, clampY, SNAP_RADIUS,
} from './formations.js';
import { TEAM_COLORS, textOn, outlineOn, isLight, colorName } from './teams.js';
import { factForToday } from './facts.js';

/* ═══════════════════════════════════════════════════════════════ helpers */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const el = (tag, cls, html) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (html != null) n.innerHTML = html;
  return n;
};
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function initials(name) {
  const parts = String(name).trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function toast(msg, isError = false) {
  const t = el('div', `toast${isError ? ' err' : ''}`, esc(msg));
  $('#toasts').appendChild(t);
  setTimeout(() => t.remove(), 3200);
  return t;
}

/** A toast that offers to put something back. Used so deletes need no confirm dialog. */
function toastWithUndo(msg, onUndo) {
  const t = el('div', 'toast', `<span>${esc(msg)}</span>`);
  const btn = el('button', 'toast-undo', 'Undo');
  let done = false;
  btn.addEventListener('click', () => {
    if (done) return;
    done = true;
    t.remove();
    onUndo();
  });
  t.appendChild(btn);
  $('#toasts').appendChild(t);
  setTimeout(() => { done = true; t.remove(); }, 6000);
}

/* ══════════════════════════════════════════════════════════════════ state */
let state = null;
let me = null;
let socket = null;
let sweepTimer = null;              // clears stale cursors and abandoned drags
let selectedId = null;              // tap-to-select-then-tap-to-place
const remoteGrabs = new Map();      // uid -> { playerId, colour, name }
const remoteDrags = new Map();      // playerId -> { x, y, team, at }  (ephemeral preview)
const remoteCursors = new Map();

const playerById = (id) => state?.players.find((p) => p.id === id) || null;

/* ═══════════════════════════════════════════════════════════════════ auth */
async function boot() {
  const res = await fetch('/api/session').then((r) => r.json());
  $('#gateMax').textContent = res.maxUsers ?? 16;
  if (res.ok) {
    me = res.user;
    startApp();
  } else {
    $('#gate').hidden = false;
    $('#loginName').focus();
  }
}

$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const errBox = $('#loginError');
  errBox.hidden = true;
  const res = await fetch('/api/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: $('#loginName').value, code: $('#loginCode').value }),
  });
  const data = await res.json();
  if (!res.ok) {
    errBox.textContent = data.error || 'Could not sign in.';
    errBox.hidden = false;
    return;
  }
  me = data.user;
  $('#gate').hidden = true;
  startApp();
});

function startApp() {
  $('#app').hidden = false;
  buildStaticUI();
  connect();
}

/* ═════════════════════════════════════════════════════════════════ socket */
function connect() {
  socket = io({ path: '/socket.io' });

  socket.on('welcome', (d) => { me = d.user; });
  socket.on('state', (s) => { state = s; render(); });
  socket.on('presence', renderPresence);
  socket.on('full', (d) => {
    // Tear the live wiring down first — this screen throws the app's DOM away, and
    // any handler still running would be reaching for elements that no longer exist.
    clearInterval(sweepTimer);
    socket.off();
    socket.disconnect();
    socket = null;
    document.body.innerHTML =
      `<div class="gate"><div class="gate-card"><div class="gate-badge">⚽</div>
       <h1>Board is full</h1><p class="gate-sub">${d.max} people are already editing.
       Ask someone to close their tab, then reload.</p></div></div>`;
  });
  socket.on('connect_error', () => {
    toast('Session expired — reloading…', true);
    setTimeout(() => location.reload(), 1200);
  });
  socket.on('disconnect', () => toast('Disconnected — trying to reconnect…', true));

  socket.on('grab', (g) => {
    if (g.playerId) remoteGrabs.set(g.id, g);
    else {
      const prev = remoteGrabs.get(g.id);
      if (prev) remoteDrags.delete(prev.playerId);
      remoteGrabs.delete(g.id);
    }
    paintGrabs();
  });

  // Someone else is mid-drag: move their marker locally until the real state lands.
  socket.on('drag', (d) => {
    if (!d?.playerId) return;
    remoteDrags.set(d.playerId, { ...d, at: Date.now() });
    applyRemoteDrag(d);
  });

  socket.on('cursor', (c) => {
    remoteCursors.set(c.id, { ...c, at: Date.now() });
    paintCursors();
  });

  sweepTimer = setInterval(() => {
    const now = Date.now();
    let changed = false;
    for (const [id, c] of remoteCursors) {
      if (now - c.at > 6000) { remoteCursors.delete(id); changed = true; }
    }
    // A collaborator who vanished mid-drag shouldn't leave a marker stuck.
    for (const [id, d] of remoteDrags) if (now - d.at > 5000) remoteDrags.delete(id);
    if (changed) paintCursors();
  }, 2000);
}

function send(op) {
  return new Promise((resolve) => {
    if (!socket?.connected) { toast('No live connection — try again in a moment.', true); return resolve({ error: 'offline' }); }
    socket.emit('op', op, (res) => {
      if (res?.error && res.error !== 'offline') toast(res.error, true);
      resolve(res);
    });
  });
}

/* ════════════════════════════════════════════════════════ static UI wiring */
function buildStaticUI() {
  const sel = $('#addPos');
  sel.innerHTML = `<option value="">Any position</option>` +
    POSITION_CODES.map((c) => `<option value="${c}">${c} · ${POSITIONS[c].label}</option>`).join('');

  $('#addForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = $('#addName');
    const name = input.value.trim();
    if (!name) return;
    const err = $('#addError');
    err.hidden = true;
    const res = await send({ type: 'player:add', name, preferred: sel.value || null });
    if (res?.error) { err.textContent = res.error; err.hidden = false; return; }
    input.value = '';
    input.focus();
  });

  for (const [id, key] of [['#metaTitle', 'title'], ['#metaDate', 'date'], ['#metaTime', 'time'], ['#metaVenue', 'venue']]) {
    $(id).addEventListener('change', (e) => send({ type: 'meta:set', [key]: e.target.value }));
  }

  $('#btnAuto').addEventListener('click', () => send({ type: 'lineup:auto' }));

  const menu = $('#menuSheet');
  $('#btnMenu').addEventListener('click', (e) => { e.stopPropagation(); menu.hidden = !menu.hidden; });
  document.addEventListener('click', () => { menu.hidden = true; closeCtxMenu(); });
  menu.addEventListener('click', async (e) => {
    const action = e.target.closest('[data-menu]')?.dataset.menu;
    menu.hidden = true;
    if (action === 'clear' && confirm('Take everyone off both pitches? The squad list stays.')) send({ type: 'lineup:clear' });
    if (action === 'reset' && confirm('Reset the whole week — every player is removed. Continue?')) send({ type: 'board:reset' });
    if (action === 'png') downloadPng();
    if (action === 'logout') { await fetch('/api/logout', { method: 'POST' }); location.reload(); }
  });

  $$('.vs-btn').forEach((b) => b.addEventListener('click', () => {
    $$('.vs-btn').forEach((o) => o.classList.toggle('is-active', o === b));
    $('#pitches').dataset.view = b.dataset.view;
  }));

  $('#btnShare').addEventListener('click', openShare);
  $('#btnCloseShare').addEventListener('click', () => $('#shareDialog').close());
  $('#btnCopy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText($('#shareText').value);
    } catch {
      $('#shareText').select();
      document.execCommand('copy');
    }
    toast('Team sheet copied.');
  });
  $('#btnPng').addEventListener('click', downloadPng);

  renderMusing();
  $('#musingNext').addEventListener('click', () => renderMusing(++musingOffset));

  installDragEngine();
  installCursorTracking();

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { selectedId = null; closeCtxMenu(); render(); }
  });
}

/* ══════════════════════════════════════════════════════════════ presence */
function renderPresence(p) {
  const box = $('#presence');
  box.innerHTML = '';
  const show = p.users.slice(0, 6);
  for (const u of show) {
    const a = el('div', 'avatar', esc(initials(u.name)));
    a.style.background = u.color;
    a.title = u.id === me?.id ? `${u.name} (you)` : u.name;
    box.appendChild(a);
  }
  if (p.users.length > show.length) box.appendChild(el('div', 'avatar more', `+${p.users.length - show.length}`));
  box.title = `${p.users.length} of ${p.max} editing now: ${p.users.map((u) => u.name).join(', ')}`;
}

/* ═══════════════════════════════════════════════════════════════ analysis */
/**
 * Everything the balance panel needs. Positions come from where players are
 * actually standing, so this recomputes after every drop.
 */
function analyse() {
  const out = {
    teams: {},
    warnings: [],
    dupePlayerIds: new Set(),
    preferClashIds: new Set(),
    unassigned: state.players.filter((p) => !p.team),
  };

  for (const id of ['A', 'B']) {
    const team = state.teams[id];
    const formation = formationOf(team.formation);
    const squad = state.players.filter((p) => p.team === id);
    const placed = squad.filter((p) => p.x != null);
    const bench = squad.filter((p) => p.x == null);

    const expected = anchorCounts(formation);
    const actual = {};
    for (const p of placed) actual[p.pos] = (actual[p.pos] ?? 0) + 1;

    const duplicates = [];
    const missing = [];
    for (const pos of new Set([...Object.keys(expected), ...Object.keys(actual)])) {
      const have = actual[pos] ?? 0;
      const want = expected[pos] ?? 0;
      if (have > want) duplicates.push({ pos, players: placed.filter((p) => p.pos === pos) });
      if (have < want) missing.push({ pos, count: want - have });
    }
    for (const d of duplicates) for (const p of d.players) out.dupePlayerIds.add(p.id);

    const groupCount = Object.fromEntries(GROUPS.map((g) => [g, 0]));
    for (const p of placed) groupCount[groupOf(p.pos)] += 1;

    // Players who WANT the same job, which is a different problem from two people
    // standing in the same place. Two centre backs on one side clash even when the
    // formation has no centre back and quietly spreads them to LD and RD.
    const wanted = new Map();
    for (const p of squad) {
      if (!p.preferred) continue;
      if (!wanted.has(p.preferred)) wanted.set(p.preferred, []);
      wanted.get(p.preferred).push(p);
    }
    const preferClashes = [...wanted.entries()]
      .filter(([pos, list]) => list.length > 1 && list.length > (expected[pos] ?? 0))
      .map(([pos, list]) => ({ pos, players: list, room: expected[pos] ?? 0 }));
    for (const c of preferClashes) for (const p of c.players) out.preferClashIds.add(p.id);

    out.teams[id] = {
      id, team, formation, squad, placed, bench, duplicates, missing, groupCount, preferClashes,
      free: formation.size - placed.length,
      balanced: duplicates.length === 0 && missing.length === 0 && placed.length === formation.size,
    };
  }

  const A = out.teams.A;
  const B = out.teams.B;
  const W = (sev, ic, text) => out.warnings.push({ sev, ic, text });
  const posName = (pos, n = 1) => `${labelOf(pos)}${n > 1 ? 's' : ''}`;

  // 1 — two people standing in the same position
  for (const t of [A, B]) {
    for (const d of t.duplicates) {
      const names = d.players.map((p) => esc(p.name)).join(' and ');
      // Deterministic suggestion: point them at a position nobody is covering.
      const fix = t.missing.length ? ` Move one to <strong>${esc(labelOf(t.missing[0].pos))}</strong>.` : '';
      W('med', '⚠️',
        `<strong>${esc(t.team.name)}</strong> has ${d.players.length} ${esc(posName(d.pos, d.players.length))} ` +
        `(${names}).${fix}`);
    }
  }

  // 2 — players who play the same position in real life, on the same side.
  // The formation may have quietly spread them elsewhere, which hides the clash.
  const conflictWord = {
    goalkeeper: 'both want the gloves',
    defender: 'expect them to compete for the same defensive space',
    midfielder: 'expect them to occupy the same midfield space',
    forward: 'expect them to run into the same channels',
  };
  for (const t of [A, B]) {
    for (const c of t.preferClashes) {
      const label = labelOf(c.pos);
      const names = c.players.map((p) => esc(p.name)).join(' and ');
      const standing = c.players
        .filter((p) => p.pos && p.pos !== c.pos)
        .map((p) => `${esc(p.name)} at ${esc(labelOf(p.pos))}`);

      const room = c.room === 0
        ? `${esc(t.formation.name)} has no ${esc(label)}`
        : `there ${c.room === 1 ? 'is only 1 spot' : `are only ${c.room} spots`}`;
      const spread = standing.length ? ` — ${standing.join(', ')}.` : '.';

      W('med', '🛡️',
        `<strong>${esc(t.team.name)}</strong> has ${c.players.length} players who play ` +
        `<strong>${esc(label)}</strong> (${names}), but ${room}${spread} ` +
        `They are covering different roles, so ${conflictWord[groupOf(c.pos)]}.`);
    }
  }

  // 3 — a position in the formation nobody is covering
  for (const t of [A, B]) {
    const gaps = t.missing.filter((m) => m.pos !== 'GK');
    if (gaps.length && t.placed.length) {
      W('low', '🕳️',
        `<strong>${esc(t.team.name)}</strong> has nobody at ` +
        `${gaps.map((m) => `<strong>${esc(labelOf(m.pos))}</strong>`).join(', ')}.`);
    }
  }

  // 4 — no keeper is the one gap worth shouting about
  for (const t of [A, B]) {
    if (t.placed.length && !t.placed.some((p) => p.pos === 'GK')) {
      W('high', '🧤', `<strong>${esc(t.team.name)}</strong> has no goalkeeper.`);
    }
  }

  // 5 — uneven sides
  const diff = Math.abs(A.squad.length - B.squad.length);
  if (A.squad.length && B.squad.length && diff >= 1) {
    const big = A.squad.length > B.squad.length ? A : B;
    const small = big === A ? B : A;
    W(diff >= 2 ? 'high' : 'med', '⚖️',
      `Teams differ by ${diff} player${diff > 1 ? 's' : ''} — ` +
      `<strong>${esc(big.team.name)}</strong> ${big.squad.length} v ${small.squad.length} <strong>${esc(small.team.name)}</strong>.`);
  }

  // 6 — still to place
  for (const t of [A, B]) {
    if (t.bench.length) W('low', '🪑', `${t.bench.length} on <strong>${esc(t.team.name)}</strong>'s bench.`);
  }
  if (out.unassigned.length) {
    W('low', '🪑', `${out.unassigned.length} player${out.unassigned.length > 1 ? 's still need' : ' still needs'} a team.`);
  }

  if (!out.warnings.length) {
    W('ok', '✅', state.players.length ? 'Both formations balanced.' : 'Add some players to get started.');
  }
  return out;
}

/* ════════════════════════════════════════════════════════════════ render */
const teamNodes = {};
let lastAnalysis = null;

function render() {
  if (!state) return;
  const a = analyse();
  lastAnalysis = a;

  setVal($('#metaTitle'), state.meta.title);
  setVal($('#metaDate'), state.meta.date);
  setVal($('#metaTime'), state.meta.time);
  setVal($('#metaVenue'), state.meta.venue);

  renderPool(a);
  renderPitches(a);
  renderBalance(a);
  paintGrabs();

  $('#squadCount').textContent = state.players.length;
  const warnCount = a.warnings.filter((w) => w.sev === 'high' || w.sev === 'med').length;
  const chip = $('#warnCount');
  chip.textContent = warnCount;
  chip.classList.toggle('alert', warnCount > 0);

  $('#activity').textContent = state.updatedBy
    ? `Last change by ${state.updatedBy} · ${new Date(state.updatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
    : '';
}

function setVal(node, v) {
  if (document.activeElement === node) return;
  if (node.value !== (v ?? '')) node.value = v ?? '';
}

function renderPool(a) {
  const pool = $('#pool');
  pool.innerHTML = '';
  if (!a.unassigned.length) {
    pool.appendChild(el('p', 'empty', state.players.length
      ? 'Nobody waiting — everyone has a team.'
      : 'No players added yet. Add this week\'s players to begin building the teams.'));
    return;
  }
  for (const p of a.unassigned) pool.appendChild(poolItem(p));
}

function poolItem(p) {
  const node = el('div', `pool-item${selectedId === p.id ? ' selected' : ''}`);
  node.dataset.player = p.id;
  node.tabIndex = 0;
  const pref = p.preferred
    ? `<span class="dot role-${groupOf(p.preferred)}">${esc(p.preferred)}</span>`
    : `<span class="dot role-any" title="No preferred position">–</span>`;
  node.innerHTML =
    pref +
    `<span class="nm">${esc(p.name)}</span>` +
    `<button class="x" title="Remove ${esc(p.name)} from the game" aria-label="Remove ${esc(p.name)}">✕</button>`;
  node.querySelector('.x').addEventListener('click', (e) => { e.stopPropagation(); removePlayer(p); });
  return node;
}

function renderPitches(a) {
  const wrap = $('#pitches');
  for (const id of ['A', 'B']) {
    if (!teamNodes[id]) {
      teamNodes[id] = buildTeamCard(id);
      wrap.appendChild(teamNodes[id].root);
    }
    updateTeamCard(teamNodes[id], a.teams[id], a);
  }
}

function buildTeamCard(id) {
  const root = el('section', 'team-card');
  root.dataset.team = id;

  const head = el('div', 'team-head');

  // The swatch doubles as the kit picker.
  const swatch = el('button', 'team-swatch');
  swatch.type = 'button';
  swatch.setAttribute('aria-haspopup', 'true');
  swatch.addEventListener('click', (e) => {
    e.stopPropagation();
    openColorPicker(id, swatch);
  });

  const name = el('input', 'team-name');
  name.maxLength = 24;
  name.setAttribute('aria-label', 'Team name');
  name.addEventListener('change', () => send({ type: 'team:set', team: id, name: name.value }));

  const count = el('span', 'team-count');
  const formation = el('select', 'formation-sel');
  formation.setAttribute('aria-label', 'Formation');
  formation.innerHTML = Object.entries(FORMATIONS)
    .map(([key, f]) => `<option value="${key}">${f.sideLabel} · ${f.name}</option>`).join('');
  formation.addEventListener('change', () => send({ type: 'team:set', team: id, formation: formation.value }));
  head.append(swatch, name, count, formation);

  const status = el('div', 'team-status');

  const pitch = el('div', 'pitch');
  pitch.dataset.drop = 'pitch';
  pitch.dataset.team = id;
  pitch.innerHTML = pitchMarkings();

  const bench = el('div', 'bench');
  bench.dataset.drop = 'bench';
  bench.dataset.team = id;
  bench.innerHTML = '<div class="bench-label">Bench</div>';
  const benchRow = el('div', 'bench-row');
  bench.appendChild(benchRow);

  root.append(head, status, pitch, bench);
  return { root, swatch, name, count, formation, status, pitch, benchRow };
}

function pitchMarkings() {
  // viewBox matches the .pitch aspect ratio; own goal at the bottom, attacking up.
  return `<svg class="markings" viewBox="0 0 68 88" preserveAspectRatio="none" aria-hidden="true">
    <g fill="none" stroke="var(--pitch-line)" stroke-width=".4">
      <rect x="1.2" y="1.2" width="65.6" height="85.6" />
      <line x1="1.2" y1="44" x2="66.8" y2="44" />
      <circle cx="34" cy="44" r="8.5" />
      <circle cx="34" cy="44" r=".7" fill="var(--pitch-line)" stroke="none" />
      <rect x="14" y="1.2" width="40" height="13" />
      <rect x="24.5" y="1.2" width="19" height="5" />
      <circle cx="34" cy="9.5" r=".6" fill="var(--pitch-line)" stroke="none" />
      <path d="M23.5 14 A 8.5 8.5 0 0 0 44.5 14" />
      <rect x="14" y="73.8" width="40" height="13" />
      <rect x="24.5" y="81.8" width="19" height="5" />
      <circle cx="34" cy="78.5" r=".6" fill="var(--pitch-line)" stroke="none" />
      <path d="M23.5 73.8 A 8.5 8.5 0 0 1 44.5 73.8" />
    </g>
  </svg>`;
}

function shirtSVG(color, label) {
  // A white shirt needs dark initials and a firmer outline; a black one the reverse.
  const ink = textOn(color);
  const edge = outlineOn(color);
  const collar = isLight(color) ? 'rgba(15,23,42,.18)' : 'rgba(0,0,0,.30)';
  const halo = isLight(color) ? 'rgba(255,255,255,.75)' : 'rgba(0,0,0,.35)';
  return `<svg viewBox="0 0 48 48" width="44" height="44" aria-hidden="true">
    <path d="M12 7 L18.5 4 Q24 8.5 29.5 4 L36 7 L45 13.5 L39.5 20.5 L36.5 18 V44 H11.5 V18 L8.5 20.5 L3 13.5 Z"
          fill="${color}" stroke="${edge}" stroke-width="1.2" stroke-linejoin="round"/>
    <path d="M18.5 4 Q24 8.5 29.5 4 L27.5 8.5 Q24 11 20.5 8.5 Z" fill="${collar}"/>
    <text x="24" y="34" text-anchor="middle" font-size="13" font-weight="800"
          fill="${ink}" style="paint-order:stroke" stroke="${halo}" stroke-width="2.5">${esc(label)}</text>
  </svg>`;
}

function updateTeamCard(node, t, a) {
  node.swatch.style.background = t.team.color;
  node.swatch.title = `${t.team.name} kit: ${colorName(t.team.color)} — click to change`;
  node.swatch.setAttribute('aria-label', `${t.team.name} kit colour, ${colorName(t.team.color)}. Click to change.`);
  setVal(node.name, t.team.name);
  if (document.activeElement !== node.formation) node.formation.value = t.team.formation;

  node.count.textContent = `${t.placed.length}/${t.formation.size}`;
  node.count.classList.toggle('over', t.placed.length !== t.formation.size);

  const issues = t.duplicates.length + t.missing.filter((m) => m.pos !== 'GK').length;
  const clashes = t.preferClashes.length;
  // Position coverage and squad make-up are different questions, so a side can be
  // shaped correctly and still have two players who want the same job.
  const clashNote = clashes ? ` · ${clashes} role clash${clashes > 1 ? 'es' : ''}` : '';
  node.status.className = `team-status ${issues ? 'warn' : t.balanced && !clashes ? 'good' : clashes ? 'warn' : ''}`;
  node.status.textContent = !t.placed.length ? 'Drag players onto the pitch to start.'
    : issues ? `⚠ ${issues} position issue${issues > 1 ? 's' : ''}${clashNote}`
    : t.balanced ? `✓ Formation balanced${clashNote}`
    : `${t.free} spot${t.free > 1 ? 's' : ''} still open${clashNote}`;

  // empty anchors — one ghost per position the formation wants but nobody covers
  $$('.slot, .anchor-ghost', node.pitch).forEach((n) => n.remove());
  const remaining = {};
  for (const p of t.placed) remaining[p.pos] = (remaining[p.pos] ?? 0) + 1;
  for (const anchor of t.formation.anchors) {
    if (remaining[anchor.pos] > 0) { remaining[anchor.pos] -= 1; continue; }
    const ghost = el('div', 'anchor-ghost', `<span>${esc(anchor.pos)}</span>`);
    ghost.style.left = `${anchor.x}%`;
    ghost.style.top = `${anchor.y}%`;
    ghost.dataset.anchor = anchor.pos;
    node.pitch.appendChild(ghost);
  }

  for (const p of t.placed) node.pitch.appendChild(markerNode(t, p, a));

  node.benchRow.innerHTML = '';
  if (!t.bench.length) {
    node.benchRow.appendChild(el('span', 'bench-empty', 'Drop a player here to bench them.'));
  } else {
    for (const p of t.bench) {
      const b = el('div', `bench-item${selectedId === p.id ? ' selected' : ''}`);
      b.dataset.player = p.id;
      b.tabIndex = 0;
      b.innerHTML = `<span class="mini role-${p.preferred ? groupOf(p.preferred) : 'any'}">${esc(p.preferred ?? '–')}</span>${esc(p.name)}`;
      node.benchRow.appendChild(b);
    }
  }
}

/** A player standing on the pitch. Name on top, the position they're in below it. */
function markerNode(t, p, a) {
  const node = el('div', 'slot filled');
  node.style.left = `${p.x}%`;
  node.style.top = `${p.y}%`;
  node.dataset.player = p.id;
  node.dataset.team = t.id;
  node.tabIndex = 0;

  const duped = a.dupePlayerIds.has(p.id);
  const clash = a.preferClashIds.has(p.id);
  if (duped) node.classList.add('dupe');
  if (clash) node.classList.add('pref-clash');

  const flag = duped
    ? `<span class="flag" title="Another ${esc(labelOf(p.pos))} is on this team">⚠</span>` : '';
  const clashDot = clash
    ? `<span class="clash-dot" title="Another ${esc(labelOf(p.preferred))} is on this team">🛡</span>` : '';

  node.innerHTML =
    `<div class="shirt-box">${shirtSVG(t.team.color, initials(p.name))}${flag}` +
    `<button class="x" title="Send ${esc(p.name)} back to the squad" aria-label="Send ${esc(p.name)} back to the squad">✕</button></div>` +
    `<div class="plate"><div class="nm">${esc(p.name)}</div><div class="ps">${esc(p.pos)}${clashDot}</div></div>`;

  node.setAttribute('aria-label',
    `${p.name}, ${labelOf(p.pos)}, ${t.team.name}. Press Enter for options.`);
  node.title = `${p.name}\n${labelOf(p.pos)} · ${t.team.name}` +
    (p.preferred ? `\nPlays ${labelOf(p.preferred)}` : '') +
    (duped ? `\n⚠ Another ${labelOf(p.pos)} is on this team` : '') +
    (clash ? `\n🛡 Another ${labelOf(p.preferred)} is on this team` : '');

  node.querySelector('.x').addEventListener('click', (e) => {
    e.stopPropagation();
    send({ type: 'player:assign', id: p.id, team: t.id });
  });
  return node;
}

function renderBalance(a) {
  const box = $('#warnings');
  box.innerHTML = '';
  const order = { high: 0, med: 1, low: 2, ok: 3 };
  for (const w of [...a.warnings].sort((x, y) => order[x.sev] - order[y.sev])) {
    const cls = w.sev === 'high' ? 'sev-high' : w.sev === 'ok' ? 'sev-ok' : '';
    box.appendChild(el('div', `warn-item ${cls}`, `<span class="ic">${w.ic}</span><span>${w.text}</span>`));
  }

  const table = $('#roleTable');
  table.innerHTML = '';
  const head = el('div', 'role-row head');
  head.innerHTML = `<span></span><span>${esc(state.teams.A.name)}</span><span>${esc(state.teams.B.name)}</span>`;
  table.appendChild(head);

  for (const g of GROUPS) {
    const ca = a.teams.A.groupCount[g];
    const cb = a.teams.B.groupCount[g];
    const max = Math.max(ca, cb, 1);
    const row = el('div', `role-row${Math.abs(ca - cb) >= 2 ? ' uneven' : ''}`);
    row.innerHTML =
      `<span class="role-key" title="${esc(GROUP_LABEL[g])}">${esc(g.slice(0, 3).toUpperCase())}</span>` +
      `<span class="bar"><i class="role-${g}" style="width:${(ca / max) * 100}%"></i><span>${ca}</span></span>` +
      `<span class="bar"><i class="role-${g}" style="width:${(cb / max) * 100}%"></i><span>${cb}</span></span>`;
    table.appendChild(row);
  }
}

/* ═══════════════════════════════════════════════════════════ daily musing */
let musingOffset = 0;

function renderMusing(offset = 0) {
  const { text, index, total } = factForToday(offset);
  $('#musingText').textContent = text;
  $('#musingCount').textContent = offset === 0 ? 'Today' : `${(index % total) + 1} of ${total}`;
}

function paintGrabs() {
  $$('.grabbed-by').forEach((n) => n.remove());
  for (const g of remoteGrabs.values()) {
    if (!g.playerId) continue;
    const target = document.querySelector(`[data-player="${g.playerId}"]`);
    if (!target) continue;
    const ring = el('div', 'grabbed-by');
    ring.style.borderColor = g.color;
    ring.innerHTML = `<b style="background:${g.color}">${esc(g.name)}</b>`;
    if (getComputedStyle(target).position === 'static') target.style.position = 'relative';
    target.appendChild(ring);
  }
}

/** Move someone else's marker while they drag, without waiting for a save. */
function applyRemoteDrag(d) {
  const node = document.querySelector(`.slot[data-player="${d.playerId}"]`);
  if (!node) return;
  node.style.left = `${d.x}%`;
  node.style.top = `${d.y}%`;
  const ps = node.querySelector('.ps');
  if (ps && d.pos) ps.textContent = d.pos;
}

/* ═══════════════════════════════════════════════════════ player removal */
/**
 * No confirm dialog: remove straight away and offer an undo. A confirm made
 * every delete feel slow, and the undo is safer anyway.
 */
async function removePlayer(p) {
  const node = document.querySelector(`[data-player="${p.id}"]`);
  if (node) node.classList.add('vanishing');       // optimistic, so it feels instant
  const res = await send({ type: 'player:remove', id: p.id });
  if (res?.error) { node?.classList.remove('vanishing'); return; }
  if (res?.removed) {
    toastWithUndo(`Removed ${p.name}.`, () => send({ type: 'player:restore', player: res.removed }));
  }
}

/* ═══════════════════════════════════════════════════════════ kit picker */
function openColorPicker(teamId, anchorEl) {
  const menu = $('#ctxMenu');
  const team = state.teams[teamId];
  const otherColor = state.teams[teamId === 'A' ? 'B' : 'A'].color.toLowerCase();

  menu.innerHTML = `<div class="ctx-head">${esc(team.name)} kit</div>` +
    `<div class="kit-row">${TEAM_COLORS.map((c) => {
      const taken = c.hex.toLowerCase() === otherColor;
      const current = c.hex.toLowerCase() === team.color.toLowerCase();
      return `<button class="kit-swatch${current ? ' current' : ''}${taken ? ' taken' : ''}"
        data-hex="${c.hex}" style="background:${c.hex}" ${taken ? 'disabled' : ''}
        title="${taken ? `${c.name} — worn by the other team` : c.name}"
        aria-label="${c.name}${current ? ', current' : ''}">${current ? '✓' : ''}</button>`;
    }).join('')}</div>`;

  menu.hidden = false;
  const r = anchorEl.getBoundingClientRect();
  const m = menu.getBoundingClientRect();
  menu.style.left = `${Math.min(r.left, window.innerWidth - m.width - 8)}px`;
  menu.style.top = `${Math.min(r.bottom + 6, window.innerHeight - m.height - 8)}px`;

  // Keep the checkmark black-on-white / white-on-black rather than always white.
  for (const btn of menu.querySelectorAll('.kit-swatch')) btn.style.color = textOn(btn.dataset.hex);

  menu.onclick = (e) => {
    const hex = e.target.closest('[data-hex]')?.dataset.hex;
    if (!hex) return;
    e.stopPropagation();
    closeCtxMenu();
    send({ type: 'team:set', team: teamId, color: hex });
  };
}

/* ══════════════════════════════════════════════════ player context menu */
function closeCtxMenu() { $('#ctxMenu').hidden = true; }

function openCtxMenu(playerId, x, y) {
  const p = playerById(playerId);
  if (!p) return;
  const menu = $('#ctxMenu');
  const items = [];
  if (p.team !== 'A') items.push(['assignA', `Move to ${state.teams.A.name}`]);
  if (p.team !== 'B') items.push(['assignB', `Move to ${state.teams.B.name}`]);
  if (p.x != null) items.push(['bench', 'Send to bench']);
  if (p.team) items.push(['pool', 'Back to squad list']);
  items.push(['remove', 'Remove from game']);

  menu.innerHTML = `<div class="ctx-head">${esc(p.name)}${p.pos ? ` · ${esc(labelOf(p.pos))}` : ''}</div>` +
    items.map(([act, label]) =>
      `<button class="ctx-item${act === 'remove' ? ' danger' : ''}" data-act="${act}">${esc(label)}</button>`).join('');

  menu.hidden = false;
  const r = menu.getBoundingClientRect();
  menu.style.left = `${Math.min(x, window.innerWidth - r.width - 8)}px`;
  menu.style.top = `${Math.min(y, window.innerHeight - r.height - 8)}px`;

  menu.onclick = (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (!act) return;
    e.stopPropagation();
    closeCtxMenu();
    if (act === 'assignA') send({ type: 'player:assign', id: p.id, team: 'A' });
    if (act === 'assignB') send({ type: 'player:assign', id: p.id, team: 'B' });
    if (act === 'bench') send({ type: 'player:assign', id: p.id, team: p.team });
    if (act === 'pool') send({ type: 'player:assign', id: p.id, team: null });
    if (act === 'remove') removePlayer(p);
  };
}

/* ═══════════════════════════════════════════════════════════ drag & drop */
function installDragEngine() {
  let drag = null;
  let handledUpAt = -1e9;
  let lastBroadcast = 0;

  const clearHot = () => {
    $$('.drop-hot').forEach((n) => n.classList.remove('drop-hot'));
    $$('.anchor-target').forEach((n) => n.classList.remove('anchor-target'));
  };

  const hitTest = (x, y) => {
    if (drag?.ghost) drag.ghost.style.display = 'none';
    const node = document.elementFromPoint(x, y);
    if (drag?.ghost) drag.ghost.style.display = '';
    return node?.closest?.('[data-drop]') ?? null;
  };

  /** Turn a screen point over a pitch into pitch percentages + the position it implies. */
  const pitchPoint = (pitchEl, clientX, clientY) => {
    const r = pitchEl.getBoundingClientRect();
    const x = clampX(((clientX - r.left) / r.width) * 100);
    const y = clampY(((clientY - r.top) / r.height) * 100);
    const formation = formationOf(state.teams[pitchEl.dataset.team].formation);
    return { x, y, ...inferClosestPosition(formation, x, y) };
  };

  document.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const src = e.target?.closest?.('[data-player]');
    if (!src || e.target.closest('button, input, select')) return;
    drag = { id: src.dataset.player, x0: e.clientX, y0: e.clientY, moved: false, ghost: null, src };
  });

  document.addEventListener('pointermove', (e) => {
    if (!drag) return;

    if (!drag.moved) {
      if (Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < 6) return;
      drag.moved = true;
      const p = playerById(drag.id);
      if (!p) { drag = null; return; }
      drag.player = p;
      const colour = p.team ? state.teams[p.team].color : '#64748b';
      drag.ghost = el('div', 'drag-ghost',
        `<div class="shirt-box">${shirtSVG(colour, initials(p.name))}</div>` +
        `<div class="plate"><div class="nm">${esc(p.name)}</div><div class="ps"></div></div>`);
      document.body.appendChild(drag.ghost);
      drag.src.classList.add('dragging');
      socket.emit('grab', { playerId: drag.id });
      document.body.style.cursor = 'grabbing';
    }

    e.preventDefault();
    drag.ghost.style.left = `${e.clientX}px`;
    drag.ghost.style.top = `${e.clientY}px`;

    clearHot();
    const target = hitTest(e.clientX, e.clientY);
    if (!target) { drag.ghost.querySelector('.ps').textContent = ''; return; }
    target.classList.add('drop-hot');

    if (target.dataset.drop === 'pitch') {
      // Show the position this drop would produce, before they let go.
      const hit = pitchPoint(target, e.clientX, e.clientY);
      drag.ghost.querySelector('.ps').textContent = hit.pos;
      drag.hit = { team: target.dataset.team, ...hit };

      if (hit.distance <= SNAP_RADIUS) {
        const ghostAnchor = target.querySelector(`.anchor-ghost[data-anchor="${hit.pos}"]`);
        ghostAnchor?.classList.add('anchor-target');
      }
      const now = performance.now();
      if (now - lastBroadcast > 90) {
        lastBroadcast = now;
        socket.emit('drag', { playerId: drag.id, team: target.dataset.team, x: hit.x, y: hit.y, pos: hit.pos });
      }
    } else {
      drag.ghost.querySelector('.ps').textContent = target.dataset.drop === 'bench' ? 'Bench' : 'Squad';
      drag.hit = null;
    }
  }, { passive: false });

  document.addEventListener('pointerup', (e) => {
    if (!drag) return;
    const d = drag;
    drag = null;
    handledUpAt = performance.now();
    document.body.style.cursor = '';
    clearHot();
    d.src.classList.remove('dragging');

    if (!d.moved) {                       // a tap: select, or place the current selection
      const target = e.target?.closest?.('[data-drop]') ?? null;
      if (selectedId && selectedId !== d.id && target) {
        dropOn(selectedId, target, e.clientX, e.clientY);
        selectedId = null;
      } else {
        selectedId = selectedId === d.id ? null : d.id;
      }
      render();
      return;
    }

    d.ghost?.remove();
    socket.emit('grab', { playerId: null });
    const target = hitTest(e.clientX, e.clientY);
    if (target) dropOn(d.id, target, e.clientX, e.clientY);
    else render();                        // dropped nowhere: snap the marker back
  });

  document.addEventListener('pointercancel', () => {
    if (!drag) return;
    drag.ghost?.remove();
    drag.src.classList.remove('dragging');
    socket.emit('grab', { playerId: null });
    document.body.style.cursor = '';
    clearHot();
    drag = null;
    render();
  });

  // Tapping an empty spot while a player is selected places them there.
  document.addEventListener('click', (e) => {
    if (!selectedId || performance.now() - handledUpAt < 400) return;
    const target = e.target?.closest?.('[data-drop]') ?? null;
    if (!target || target.dataset.player) return;
    dropOn(selectedId, target, e.clientX, e.clientY);
    selectedId = null;
    render();
  });

  // Right-click / long-press / Enter open the same menu — dragging is never the only way.
  document.addEventListener('contextmenu', (e) => {
    const src = e.target?.closest?.('[data-player]');
    if (!src) return;
    e.preventDefault();
    openCtxMenu(src.dataset.player, e.clientX, e.clientY);
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const src = e.target?.closest?.('[data-player]');
    if (!src) return;
    e.preventDefault();
    const r = src.getBoundingClientRect();
    openCtxMenu(src.dataset.player, r.left, r.bottom + 4);
  });

  let pressTimer = null;
  document.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse') return;
    const src = e.target?.closest?.('[data-player]');
    if (!src) return;
    pressTimer = setTimeout(() => openCtxMenu(src.dataset.player, e.clientX, e.clientY), 550);
  });
  for (const ev of ['pointerup', 'pointermove', 'pointercancel']) {
    document.addEventListener(ev, () => { clearTimeout(pressTimer); });
  }
}

function dropOn(playerId, target, clientX, clientY) {
  const kind = target.dataset.drop;
  if (kind === 'pool') return send({ type: 'player:assign', id: playerId, team: null });
  if (kind === 'bench') return send({ type: 'player:assign', id: playerId, team: target.dataset.team });
  if (kind === 'pitch') {
    const r = target.getBoundingClientRect();
    // A keyboard/tap placement with no pointer position lands in the middle.
    const x = clampX(Number.isFinite(clientX) ? ((clientX - r.left) / r.width) * 100 : 50);
    const y = clampY(Number.isFinite(clientY) ? ((clientY - r.top) / r.height) * 100 : 50);
    return send({ type: 'player:place', id: playerId, team: target.dataset.team, x, y });
  }
}

/* ═════════════════════════════════════════════════════════ remote cursors */
function installCursorTracking() {
  const pane = $('#pitches');
  let last = 0;
  document.addEventListener('pointermove', (e) => {
    const now = performance.now();
    if (now - last < 50 || !socket?.connected) return;
    last = now;
    const r = pane.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) return;
    socket.emit('cursor', { pane: 'pitch', x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height });
  });
}

function paintCursors() {
  const layer = $('#cursors');
  const r = $('#pitches').getBoundingClientRect();
  layer.innerHTML = '';
  for (const c of remoteCursors.values()) {
    const n = el('div', 'remote-cursor',
      `<svg width="16" height="20" viewBox="0 0 16 20"><path d="M1 1 L1 16 L5 12.5 L7.5 18.5 L10 17.4 L7.6 11.7 L13 11.5 Z"
        fill="${c.color}" stroke="#fff" stroke-width="1.2"/></svg><b style="background:${c.color}">${esc(c.name)}</b>`);
    n.style.left = `${r.left + c.x * r.width}px`;
    n.style.top = `${r.top + c.y * r.height}px`;
    layer.appendChild(n);
  }
}

/* ══════════════════════════════════════════════════════════ WhatsApp share */
function prettyDate(iso) {
  if (!iso) return '';
  const d = new Date(`${iso}T00:00:00`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
}

function prettyTime(t) {
  if (!t) return '';
  const [h, m] = t.split(':').map(Number);
  if (Number.isNaN(h)) return t;
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
}

/** Players in football order — keeper first, then out from the back. */
function inFormationOrder(t) {
  const left = [...t.placed];
  const ordered = [];
  for (const anchor of t.formation.anchors) {
    const i = left.findIndex((p) => p.pos === anchor.pos);
    if (i >= 0) ordered.push(left.splice(i, 1)[0]);
  }
  return [...ordered, ...left];       // anyone doubled up trails the main eleven
}

function buildShareText() {
  const a = analyse();
  const L = [];
  const when = [prettyDate(state.meta.date), prettyTime(state.meta.time)].filter(Boolean).join(', ');
  L.push(`⚽ *${state.meta.title}*`);
  if (when) L.push(`🗓️ ${when}`);
  if (state.meta.venue) L.push(`📍 ${state.meta.venue}`);
  L.push('');

  for (const id of ['A', 'B']) {
    const t = a.teams[id];
    L.push(`*${t.team.name}* — ${t.formation.name} (${t.squad.length})`);
    for (const p of inFormationOrder(t)) L.push(`${p.pos.padEnd(3)} – ${p.name}`);
    if (t.bench.length) L.push(`Bench: ${t.bench.map((p) => p.name).join(', ')}`);
    L.push('');
  }

  if (a.unassigned.length) {
    L.push(`*Not placed yet:* ${a.unassigned.map((p) => p.name).join(', ')}`);
    L.push('');
  }

  const issues = a.warnings.filter((w) => w.sev === 'high' || w.sev === 'med');
  if (issues.length) {
    L.push('*Heads up*');
    for (const w of issues) L.push(`• ${w.text.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&')}`);
    L.push('');
  }

  L.push(`Edit the sheet: ${location.origin}`);
  return L.join('\n');
}

function openShare() {
  const text = buildShareText();
  $('#shareText').value = text;
  $('#btnWa').href = `https://wa.me/?text=${encodeURIComponent(text)}`;
  $('#shareDialog').showModal();
}

/* ═══════════════════════════════════════════════════════════ PNG for chat */
function downloadPng() {
  const a = analyse();
  const W = 1180;
  const H = 900;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d');

  g.fillStyle = '#0b1220';
  g.fillRect(0, 0, W, H);
  g.fillStyle = '#e8eefc';
  g.font = '700 28px "Segoe UI", system-ui, sans-serif';
  g.fillText(state.meta.title || 'Weekly Football', 30, 44);
  g.fillStyle = '#93a2c4';
  g.font = '400 16px "Segoe UI", system-ui, sans-serif';
  g.fillText([prettyDate(state.meta.date), prettyTime(state.meta.time), state.meta.venue].filter(Boolean).join('  ·  '), 30, 70);

  const pad = 30;
  const gap = 20;
  const pw = (W - pad * 2 - gap) / 2;
  const ph = H - 110 - pad;
  drawTeam(g, a.teams.A, pad, 100, pw, ph);
  drawTeam(g, a.teams.B, pad + pw + gap, 100, pw, ph);

  c.toBlob((blob) => {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${(state.meta.title || 'lineup').replace(/[^\w-]+/g, '-').toLowerCase()}-${state.meta.date || ''}.png`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    toast('Image saved — attach it in WhatsApp.');
  }, 'image/png');
}

function drawTeam(g, t, x, y, w, h) {
  const headH = 38;
  g.fillStyle = '#162034';
  roundRect(g, x, y, w, h, 12);
  g.fill();

  g.fillStyle = t.team.color;
  roundRect(g, x + 12, y + 13, 12, 12, 3);
  g.fill();
  g.fillStyle = '#e8eefc';
  g.font = '700 17px "Segoe UI", system-ui, sans-serif';
  g.fillText(t.team.name, x + 32, y + 25);
  g.fillStyle = '#93a2c4';
  g.font = '600 14px "Segoe UI", system-ui, sans-serif';
  g.fillText(`${t.formation.name} · ${t.squad.length} players`, x + 32 + g.measureText(t.team.name).width + 40, y + 25);

  const px = x + 10;
  const py = y + headH;
  const pw = w - 20;
  const benchH = t.bench.length ? 44 : 16;
  const phh = h - headH - benchH - 10;

  const stripes = 9;
  for (let i = 0; i < stripes; i++) {
    g.fillStyle = i % 2 ? '#1c9145' : '#1f9c4a';
    g.fillRect(px, py + (phh / stripes) * i, pw, phh / stripes + 1);
  }
  g.strokeStyle = 'rgba(255,255,255,.5)';
  g.lineWidth = 2;
  g.strokeRect(px + 6, py + 6, pw - 12, phh - 12);
  g.beginPath();
  g.moveTo(px + 6, py + phh / 2);
  g.lineTo(px + pw - 6, py + phh / 2);
  g.stroke();
  g.beginPath();
  g.arc(px + pw / 2, py + phh / 2, pw * 0.13, 0, Math.PI * 2);
  g.stroke();
  g.strokeRect(px + pw * 0.2, py + 6, pw * 0.6, phh * 0.14);
  g.strokeRect(px + pw * 0.2, py + phh - 6 - phh * 0.14, pw * 0.6, phh * 0.14);

  for (const p of t.placed) {
    const cx = px + (p.x / 100) * pw;
    const cy = py + (p.y / 100) * phh;

    g.beginPath();
    g.arc(cx, cy - 6, 17, 0, Math.PI * 2);
    g.fillStyle = t.team.color;
    g.fill();
    g.strokeStyle = outlineOn(t.team.color);
    g.lineWidth = 1.5;
    g.stroke();

    g.fillStyle = textOn(t.team.color);
    g.font = '800 12px "Segoe UI", system-ui, sans-serif';
    g.textAlign = 'center';
    g.fillText(initials(p.name), cx, cy - 2);

    g.font = '700 12px "Segoe UI", system-ui, sans-serif';
    const tw = Math.min(g.measureText(p.name).width + 12, 96);
    g.fillStyle = '#fff';
    roundRect(g, cx - tw / 2, cy + 14, tw, 30, 4);
    g.fill();
    g.fillStyle = '#0d1526';
    g.fillText(clip(g, p.name, tw - 8), cx, cy + 27);
    g.font = '600 10px "Segoe UI", system-ui, sans-serif';
    g.fillStyle = '#5b678a';
    g.fillText(p.pos, cx, cy + 40);
    g.textAlign = 'left';
  }

  if (t.bench.length) {
    g.fillStyle = '#93a2c4';
    g.font = '600 12px "Segoe UI", system-ui, sans-serif';
    g.fillText(`Bench: ${t.bench.map((p) => p.name).join(', ')}`, x + 14, y + h - 16);
  }
}

function clip(g, text, maxW) {
  if (g.measureText(text).width <= maxW) return text;
  let s = text;
  while (s.length > 1 && g.measureText(`${s}…`).width > maxW) s = s.slice(0, -1);
  return `${s}…`;
}

function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

boot();
