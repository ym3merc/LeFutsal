import {
  FORMATIONS, POSITIONS, POSITION_CODES, GROUPS, GROUP_LABEL,
  formationOf, groupOf, labelOf, anchorCounts, layoutTeam, familyOf, FAMILY_LABEL,
} from './formations.js';
import { TEAM_COLORS, textOn, outlineOn, isLight, colorName } from './teams.js';
import { createMusingDeck } from './facts.js';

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
let serverBuild = null;             // shown in the menu so a stale tab is obvious
const remoteGrabs = new Map();      // uid -> { playerId, colour, name }
const remoteCursors = new Map();

const playerById = (id) => state?.players.find((p) => p.id === id) || null;

/* ═══════════════════════════════════════════════════════════════════ auth */
async function boot() {
  const res = await fetch('/api/session').then((r) => r.json());
  $('#gateMax').textContent = res.maxUsers ?? 16;
  serverBuild = res.build ?? null;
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
  socket.on('state', (s) => { state = s; safeRender(); });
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
    else remoteGrabs.delete(g.id);
    paintGrabs();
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
  // The position is what places a player on the pitch, so it is not optional.
  const sel = $('#addPos');
  sel.innerHTML = GROUPS.map((g) => {
    const codes = POSITION_CODES.filter((c) => POSITIONS[c].group === g);
    return `<optgroup label="${GROUP_LABEL[g]}">` +
      codes.map((c) => `<option value="${c}">${c} · ${POSITIONS[c].label}</option>`).join('') +
      `</optgroup>`;
  }).join('');
  sel.value = 'CM';

  $('#addForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = $('#addName');
    const name = input.value.trim();
    if (!name) return;
    const err = $('#addError');
    err.hidden = true;
    const res = await send({ type: 'player:add', name, position: sel.value });
    if (res?.error) { err.textContent = res.error; err.hidden = false; return; }
    input.value = '';
    input.focus();
  });

  // The title reads off the date, so it is displayed rather than typed.
  const title = $('#metaTitle');
  title.readOnly = true;
  title.tabIndex = -1;
  title.title = 'Named after the day you pick in the date box';

  for (const [id, key] of [['#metaDate', 'date'], ['#metaTime', 'time'], ['#metaVenue', 'venue']]) {
    $(id).addEventListener('change', (e) => send({ type: 'meta:set', [key]: e.target.value }));
  }

  $('#btnAuto').addEventListener('click', () => send({ type: 'lineup:auto' }));

  const menu = $('#menuSheet');
  $('#btnMenu').addEventListener('click', (e) => {
    e.stopPropagation();
    if (menu.hidden) buildMenu(menu);
    menu.hidden = !menu.hidden;
  });
  document.addEventListener('click', () => { menu.hidden = true; closeCtxMenu(); });
  menu.addEventListener('click', async (e) => {
    const action = e.target.closest('[data-menu]')?.dataset.menu;
    menu.hidden = true;
    if (action === 'clear' && confirm('Take everyone off both pitches? The squad list stays.')) send({ type: 'lineup:clear' });
    if (action === 'reset' && confirm('Reset the whole week — every player is removed. This cannot be undone. Continue?')) send({ type: 'board:reset' });
    if (action === 'lock') send({ type: 'board:lock' });
    if (action === 'unlock') send({ type: 'board:unlock' });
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
  $('#musingNext').addEventListener('click', renderMusing);

  installDragEngine();
  installCursorTracking();

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { selectedId = null; closeCtxMenu(); render(); }
  });
}

/** The overflow menu depends on who you are and whether the board is frozen. */
function buildMenu(menu) {
  const organiser = me?.role === 'organiser';
  const locked = state?.locked;
  const items = [];

  if (!locked || organiser) {
    items.push(['clear', 'Clear the pitches', 'keep everyone on the squad list']);
  }
  items.push(['png', 'Download pitch image', 'PNG, good for the group chat']);

  if (organiser) {
    items.push(locked
      ? ['unlock', 'Unlock the teams', 'let everyone edit again']
      : ['lock', 'Lock the teams', 'freeze the lineup before kick-off']);
    items.push(['reset', 'Reset the week', 'removes every player — cannot be undone', 'danger']);
  }
  items.push(['logout', 'Sign out', '']);

  // The build this page loaded, next to the one the server is running. If they
  // differ the tab is stale, which is worth being able to see rather than guess.
  const pageBuild = document.querySelector('meta[name="build"]')?.content ?? 'unknown';
  const stale = serverBuild && pageBuild !== serverBuild;

  menu.innerHTML = items.map(([act, label, hint, cls]) =>
    `<button class="menu-item${cls ? ` ${cls}` : ''}" data-menu="${act}">${esc(label)}` +
    (hint ? `<small>${esc(hint)}</small>` : '') + `</button>`).join('') +
    (organiser ? '' : `<div class="menu-note">Locking and resetting need the organiser code.</div>`) +
    `<div class="menu-note">Version <code>${esc(pageBuild)}</code>` +
    (stale ? ` — server has <code>${esc(serverBuild)}</code>. <button class="menu-reload" type="button"
        onclick="location.reload(true)">Reload to update</button>` : ' · up to date') + `</div>`;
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
    conflictIds: new Set(),
    unassigned: state.players.filter((p) => !p.team),
  };

  for (const id of ['A', 'B']) {
    const team = state.teams[id];
    const formation = formationOf(team.formation);
    const squad = state.players.filter((p) => p.team === id);
    const playing = squad.filter((p) => !p.benched);
    const bench = squad.filter((p) => p.benched);

    // Where everyone stands, derived from the position they play.
    const { spots, empty } = layoutTeam(formation, playing);
    const conflicts = spots.filter((s) => s.players.length > 1);
    for (const c of conflicts) for (const p of c.players) out.conflictIds.add(p.id);

    const missing = empty.map((s) => ({ pos: s.pos, family: s.family }));

    const groupCount = Object.fromEntries(GROUPS.map((g) => [g, 0]));
    for (const p of playing) groupCount[groupOf(p.position)] += 1;

    out.teams[id] = {
      id, team, formation, squad, playing, bench, spots, conflicts, missing, groupCount,
      free: formation.size - playing.length,
      balanced: conflicts.length === 0 && missing.length === 0 && playing.length === formation.size,
    };
  }

  const A = out.teams.A;
  const B = out.teams.B;
  const W = (sev, ic, text) => out.warnings.push({ sev, ic, text });
  const posName = (pos, n = 1) => `${labelOf(pos)}${n > 1 ? 's' : ''}`;

  // 1 — the point of the whole app: the same position stacked on one side.
  // The fix is always the same, so say it plainly: send one to the other team.
  for (const t of [A, B]) {
    const other = t === A ? B : A;
    for (const c of t.conflicts) {
      // Counted by family, not by position code, so a left back and a left
      // defender are recognised as the same job under two names.
      const role = FAMILY_LABEL[c.family] ?? labelOf(c.pos);
      const names = c.players.map((p) => esc(p.name)).join(' and ');
      const otherHas = other.playing.filter((p) => familyOf(p.position) === c.family).length;
      const otherRoom = other.formation.anchors.filter((a) => familyOf(a.pos) === c.family).length;

      // Only suggest the swap when it actually clears the clash rather than
      // moving it to the other side.
      let advice;
      if (otherHas + 1 <= Math.max(1, otherRoom)) {
        advice = otherHas === 0
          ? `<strong>${esc(other.team.name)}</strong> has no ${esc(role)} at all. ` +
            `<em>Move one to ${esc(other.team.name)}.</em>`
          : `<em>Move one to ${esc(other.team.name)}.</em>`;
      } else {
        const gap = t.missing.find((m) => m.pos !== 'GK');
        advice = `<strong>${esc(other.team.name)}</strong> already has ${otherHas}, so moving one across ` +
          `only shifts the clash. ` + (gap
            ? `<em>Switch one to ${esc(labelOf(gap.pos))}, which nobody is covering.</em>`
            : `<em>There are more ${esc(role)}s here than either side can field.</em>`);
      }

      // Spell out the positions when they differ, so "2 left-sided defenders"
      // does not look wrong to someone reading LB and LD on the pitch.
      const codes = [...new Set(c.players.map((p) => p.position))];
      const detail = codes.length > 1 ? ` (${codes.join(' and ')})` : '';

      W('high', '⚠️',
        `<strong>${esc(t.team.name)}</strong> has ${c.players.length} ${esc(role)}s${detail} ` +
        `competing for one spot — ${names}. ${advice}`);
    }
  }

  // 2 — one side hoarding a role even though it can field them all.
  // Two centre backs fit a two-man defence perfectly well; the problem is that
  // the other side then has none. Capacity and fair distribution are different
  // questions and the app is about the second one.
  const families = new Set([...A.playing, ...B.playing].map((p) => familyOf(p.position)));
  for (const family of families) {
    const countIn = (t) => t.playing.filter((p) => familyOf(p.position) === family).length;
    const ca = countIn(A);
    const cb = countIn(B);
    if (Math.abs(ca - cb) < 2) continue;
    const more = ca > cb ? A : B;
    const less = more === A ? B : A;
    const role = FAMILY_LABEL[family] ?? family;
    // A clash on that side already says this louder; don't say it twice.
    if (more.conflicts.some((c) => c.family === family)) continue;

    W('med', '⚖️',
      `${Math.max(ca, cb)} of the ${ca + cb} <strong>${esc(role)}s</strong> are on ` +
      `<strong>${esc(more.team.name)}</strong>; <strong>${esc(less.team.name)}</strong> ` +
      `${Math.min(ca, cb) === 0 ? 'has none' : `has ${Math.min(ca, cb)}`}. ` +
      `<em>Move one across to even it up.</em>`);
  }

  // 3 — a position in the formation nobody is covering
  for (const t of [A, B]) {
    const gaps = t.missing.filter((m) => m.pos !== 'GK');
    if (gaps.length && t.playing.length) {
      W('low', '🕳️',
        `<strong>${esc(t.team.name)}</strong> has nobody at ` +
        `${gaps.map((m) => `<strong>${esc(labelOf(m.pos))}</strong>`).join(', ')}.`);
    }
  }

  // 3 — no keeper is the one gap worth shouting about
  for (const t of [A, B]) {
    if (t.playing.length && !t.playing.some((p) => p.position === 'GK')) {
      const other = t === A ? B : A;
      const spare = other.playing.filter((p) => p.position === 'GK').length > 1;
      W('high', '🧤', `<strong>${esc(t.team.name)}</strong> has no goalkeeper.` +
        (spare ? ` <em>${esc(other.team.name)} has two — move one across.</em>` : ''));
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

/**
 * Drawing the board must never fail silently. If it does — most likely a phone
 * holding a stale copy of one script against a fresh copy of another — say so
 * and offer the fix, rather than leaving an empty shell that looks like data loss.
 */
function safeRender() {
  try {
    render();
    $('#renderError').hidden = true;
  } catch (err) {
    console.error('[render]', err);
    const box = $('#renderError');
    box.hidden = false;
    box.querySelector('.render-error-detail').textContent = err.message;
  }
}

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

  renderHistory();

  // The server refuses edits when locked; this makes it visible rather than
  // letting people discover it by being rejected.
  const frozen = state.locked && me?.role !== 'organiser';
  $('#lockBanner').hidden = !state.locked;
  $('#app').classList.toggle('is-locked', frozen);
  document.body.classList.toggle('locked', frozen);
}

function renderHistory() {
  const list = $('#historyList');
  const entries = state.history ?? [];
  if (!entries.length) {
    list.innerHTML = '<li class="history-empty">No changes yet.</li>';
    return;
  }
  const when = (at) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  list.innerHTML = entries.slice(0, 40).map((h) =>
    `<li><span class="who">${esc(h.by)}</span> ${esc(h.text)}<span class="when">${when(h.at)}</span></li>`).join('');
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
  node.innerHTML =
    `<span class="dot role-${groupOf(p.position)}" title="${esc(labelOf(p.position))}">${esc(p.position)}</span>` +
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
  name.readOnly = true;
  name.tabIndex = -1;
  name.setAttribute('aria-label', 'Team name, taken from the kit colour');
  name.title = 'Named after the kit — change the colour to rename';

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

  node.count.textContent = `${t.playing.length}/${t.formation.size}`;
  node.count.classList.toggle('over', t.playing.length !== t.formation.size);

  // A clash is the loud problem; an uncovered position is the quiet one.
  const clashes = t.conflicts.length;
  const gaps = t.missing.filter((m) => m.pos !== 'GK').length;
  const gapNote = gaps ? ` · ${gaps} position${gaps > 1 ? 's' : ''} unfilled` : '';
  node.status.className = `team-status ${clashes ? 'clash' : gaps ? 'warn' : t.balanced ? 'good' : ''}`;
  node.status.textContent = !t.playing.length ? 'Drop players here to build this side.'
    : clashes ? `⚠ ${clashes} position clash${clashes > 1 ? 'es' : ''}${gapNote}`
    : t.balanced ? '✓ Evenly spread — every position covered once'
    : gaps ? `${gaps} position${gaps > 1 ? 's' : ''} still unfilled`
    : `${t.free} spot${t.free > 1 ? 's' : ''} still open`;

  // Empty anchors — one ghost per position the formation wants but nobody plays.
  $$('.slot, .stack, .anchor-ghost', node.pitch).forEach((n) => n.remove());
  const covered = {};
  for (const p of t.playing) covered[p.position] = (covered[p.position] ?? 0) + 1;
  for (const anchor of t.formation.anchors) {
    if (covered[anchor.pos] > 0) { covered[anchor.pos] -= 1; continue; }
    const ghost = el('div', 'anchor-ghost', `<span>${esc(anchor.pos)}</span>`);
    ghost.style.left = `${anchor.x}%`;
    ghost.style.top = `${anchor.y}%`;
    ghost.dataset.anchor = anchor.pos;
    node.pitch.appendChild(ghost);
  }

  for (const spot of t.spots) node.pitch.appendChild(spotNode(t, spot, a));

  node.benchRow.innerHTML = '';
  if (!t.bench.length) {
    node.benchRow.appendChild(el('span', 'bench-empty', 'Drop a player here to bench them.'));
  } else {
    for (const p of t.bench) {
      const b = el('div', `bench-item${selectedId === p.id ? ' selected' : ''}`);
      b.dataset.player = p.id;
      b.tabIndex = 0;
      b.innerHTML = `<span class="mini role-${groupOf(p.position)}">${esc(p.position)}</span>${esc(p.name)}`;
      node.benchRow.appendChild(b);
    }
  }
}

/**
 * What to print under a player's name.
 *
 * A formation does not always contain the position someone plays — a 2-3-2 has
 * wide forwards and no central striker — so a striker fills the left forward
 * slot. Printing only their own position made the card read "ST" while the
 * player clearly stood in the left forward spot, which looked like a bug. The
 * slot they are filling comes first, with their own position beside it whenever
 * the two differ.
 */
function positionLabel(player, spot) {
  if (player.position === spot.pos) return esc(spot.pos);
  // Bracketed rather than a bare superscript, so it still reads correctly if the
  // styling is lost or the text is copied out.
  return `${esc(spot.pos)}<span class="ps-own">(${esc(player.position)})</span>`;
}

function positionAria(player, spot) {
  return player.position === spot.pos
    ? labelOf(spot.pos)
    : `${labelOf(player.position)}, covering ${labelOf(spot.pos)}`;
}

/**
 * One point on the pitch. Usually a single player; when two or more play the
 * same position they are drawn overlapping, because they are literally trying
 * to stand in the same place.
 */
function spotNode(t, spot, a) {
  const single = spot.players.length === 1;
  const node = el('div', single ? 'slot filled' : 'slot stack conflict');
  node.style.left = `${spot.x}%`;
  node.style.top = `${spot.y}%`;
  node.dataset.team = t.id;
  node.style.zIndex = single ? 1 : 3;      // a clash should never hide behind a marker

  if (single) {
    const p = spot.players[0];
    node.dataset.player = p.id;
    node.tabIndex = 0;
    if (selectedId === p.id) node.classList.add('selected');
    node.innerHTML =
      `<div class="shirt-box">${shirtSVG(t.team.color, initials(p.name))}` +
      `<button class="x" title="Send ${esc(p.name)} back to the squad" aria-label="Send ${esc(p.name)} back to the squad">✕</button></div>` +
      `<div class="plate"><div class="nm">${esc(p.name)}</div>` +
      `<div class="ps">${positionLabel(p, spot)}</div></div>`;
    node.setAttribute('aria-label', `${p.name}, ${positionAria(p, spot)}, ${t.team.name}. Press Enter for options.`);
    node.title = `${p.name}\n${positionAria(p, spot)}\n${t.team.name}`;
    if (p.position !== spot.pos) node.classList.add('covering');
    node.querySelector('.x').addEventListener('click', (e) => {
      e.stopPropagation();
      send({ type: 'player:assign', id: p.id, team: null });
    });
    return node;
  }

  // ── the clash graphic ───────────────────────────────────────────────────
  const label = labelOf(spot.pos);
  const names = spot.players.map((p) => p.name).join(' and ');

  // Each shirt in the pile is grabbable in its own right, so a stacked player
  // can be dragged out by their shirt and not only by their name plate.
  const shirts = spot.players
    .map((p, i) => `<span class="stack-shirt${selectedId === p.id ? ' selected' : ''}"
        data-player="${p.id}" tabindex="0" style="z-index:${spot.players.length - i}"
        title="${esc(p.name)} — ${esc(label)}"
        aria-label="${esc(p.name)}, ${esc(label)}, ${esc(t.team.name)}, position clash. Press Enter for options.">
        ${shirtSVG(t.team.color, initials(p.name))}</span>`)
    .join('');

  const plates = spot.players.map((p) => `
    <div class="plate${selectedId === p.id ? ' selected' : ''}" data-player="${p.id}" tabindex="0"
         title="${esc(p.name)} — ${esc(positionAria(p, spot))}"
         aria-label="${esc(p.name)}, ${esc(positionAria(p, spot))}, ${esc(t.team.name)}, position clash. Press Enter for options.">
      <div class="nm">${esc(p.name)}</div>
    </div>`).join('');

  node.innerHTML = `
    <div class="stack-shirts">
      ${shirts}
      <span class="stack-badge" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="18" height="18">
          <path d="M12 2.6 L22.4 20.6 H1.6 Z" fill="#ffc247" stroke="#7a5200" stroke-width="1.4" stroke-linejoin="round"/>
          <rect x="11" y="8.4" width="2" height="6" rx="1" fill="#4a3200"/>
          <circle cx="12" cy="17.2" r="1.2" fill="#4a3200"/>
        </svg>
        <b>${spot.players.length}</b>
      </span>
    </div>
    <div class="stack-plates">${plates}</div>
    <div class="stack-tag">${esc(spot.pos)} · clash</div>`;

  node.setAttribute('role', 'group');
  node.setAttribute('aria-label',
    `Position clash: ${spot.players.length} ${labelOf(spot.pos)}s on ${t.team.name} — ${names}.`);
  node.title = `${spot.players.length} ${label}s on ${t.team.name}\n${names}\n\nMove one to the other team.`;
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

/* ═════════════════════════════════════════════════════════════════ musings */
const musings = createMusingDeck();

function renderMusing() {
  $('#musingText').textContent = musings.next().text;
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
  if (p.team && !p.benched) items.push(['bench', 'Send to bench']);
  if (p.team && p.benched) items.push(['play', 'Bring on']);
  if (p.team) items.push(['pool', 'Back to squad list']);
  items.push(['remove', 'Remove from game']);

  // Changing the position moves them on the pitch, so it belongs here too.
  const positions = `<div class="ctx-sub">Plays</div><div class="pos-grid">` +
    POSITION_CODES.map((c) => `<button class="pos-chip role-${groupOf(c)}${c === p.position ? ' current' : ''}"
        data-pos="${c}" title="${esc(POSITIONS[c].label)}">${c}</button>`).join('') + `</div>`;

  menu.innerHTML = `<div class="ctx-head">${esc(p.name)} · ${esc(labelOf(p.position))}</div>` +
    items.map(([act, label]) =>
      `<button class="ctx-item${act === 'remove' ? ' danger' : ''}" data-act="${act}">${esc(label)}</button>`).join('') +
    positions;

  menu.hidden = false;
  const r = menu.getBoundingClientRect();
  menu.style.left = `${Math.min(x, window.innerWidth - r.width - 8)}px`;
  menu.style.top = `${Math.min(y, window.innerHeight - r.height - 8)}px`;

  menu.onclick = (e) => {
    const pos = e.target.closest('[data-pos]')?.dataset.pos;
    if (pos) {
      e.stopPropagation();
      closeCtxMenu();
      send({ type: 'player:position', id: p.id, position: pos });
      return;
    }
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (!act) return;
    e.stopPropagation();
    closeCtxMenu();
    if (act === 'assignA') send({ type: 'player:assign', id: p.id, team: 'A' });
    if (act === 'assignB') send({ type: 'player:assign', id: p.id, team: 'B' });
    if (act === 'bench') send({ type: 'player:assign', id: p.id, team: p.team, benched: true });
    if (act === 'play') send({ type: 'player:assign', id: p.id, team: p.team });
    if (act === 'pool') send({ type: 'player:assign', id: p.id, team: null });
    if (act === 'remove') removePlayer(p);
  };
}

/* ═══════════════════════════════════════════════════════════ drag & drop */
function installDragEngine() {
  let drag = null;
  let handledUpAt = -1e9;

  const clearHot = () => {
    $$('.drop-hot').forEach((n) => n.classList.remove('drop-hot'));
    $$('.anchor-target').forEach((n) => n.classList.remove('anchor-target'));
    $$('.swap-target').forEach((n) => n.classList.remove('swap-target'));
  };

  /** What is under the pointer, ignoring the ghost that follows it. */
  const under = (x, y) => {
    if (drag?.ghost) drag.ghost.style.display = 'none';
    const node = document.elementFromPoint(x, y);
    if (drag?.ghost) drag.ghost.style.display = '';
    return node;
  };

  const hitTest = (x, y) => under(x, y)?.closest?.('[data-drop]') ?? null;

  /**
   * Another player under the pointer, if trading places with them would mean
   * anything. Dropping onto someone already in the same place is left to fall
   * through to the ordinary drop, where it is a no-op.
   */
  const hitPlayer = (x, y, draggedId) => {
    const node = under(x, y)?.closest?.('[data-player]');
    const id = node?.dataset.player;
    if (!id || id === draggedId) return null;
    return canSwap(playerById(draggedId), playerById(id)) ? { id, node } : null;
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
    const tag = drag.ghost.querySelector('.ps');

    // Landing on another player trades their places, so that wins over the
    // pitch underneath them.
    const swap = hitPlayer(e.clientX, e.clientY, drag.id);
    if (swap) {
      swap.node.classList.add('swap-target');
      tag.textContent = `⇄ ${playerById(swap.id).name}`;
      return;
    }

    const target = hitTest(e.clientX, e.clientY);
    if (!target) { tag.textContent = drag.player.position; return; }
    target.classList.add('drop-hot');

    if (target.dataset.drop === 'pitch') {
      // Dropping on a pitch means "join this side" — the position they play
      // decides where they stand, so highlight that spot instead.
      const team = target.dataset.team;
      tag.textContent = `→ ${state.teams[team].name}`;
      target.querySelector(`.anchor-ghost[data-anchor="${drag.player.position}"]`)?.classList.add('anchor-target');
    } else {
      tag.textContent = target.dataset.drop === 'bench' ? '→ Bench' : '→ Squad';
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

    if (!d.moved) {                       // a tap: select, or act on the selection
      if (selectedId && selectedId !== d.id) {
        // Tapping a second player trades their places, matching the drag gesture.
        if (canSwap(playerById(selectedId), playerById(d.id))) swapPlayers(selectedId, d.id);
        else {
          const target = e.target?.closest?.('[data-drop]') ?? null;
          if (target) dropOn(selectedId, target);
        }
        selectedId = null;
      } else {
        selectedId = selectedId === d.id ? null : d.id;
      }
      render();
      return;
    }

    d.ghost?.remove();
    socket.emit('grab', { playerId: null });

    const swap = hitPlayer(e.clientX, e.clientY, d.id);
    if (swap) { swapPlayers(d.id, swap.id); return; }

    const target = hitTest(e.clientX, e.clientY);
    if (target) dropOn(d.id, target);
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
    dropOn(selectedId, target);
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

/** Where a player is dropped only decides their side, never their spot. */
function dropOn(playerId, target) {
  const kind = target.dataset.drop;
  if (kind === 'pool') return send({ type: 'player:assign', id: playerId, team: null });
  if (kind === 'bench') return send({ type: 'player:assign', id: playerId, team: target.dataset.team, benched: true });
  if (kind === 'pitch') return send({ type: 'player:assign', id: playerId, team: target.dataset.team });
}

/** Two players are worth trading only if they are not already in the same place. */
function canSwap(a, b) {
  if (!a || !b || a.id === b.id) return false;
  // Trading positions counts, so two players on the same side with different
  // roles can swap even though neither changes team.
  return a.team !== b.team || a.benched !== b.benched || a.position !== b.position;
}

async function swapPlayers(aId, bId) {
  const a = playerById(aId);
  const b = playerById(bId);
  if (!canSwap(a, b)) return;
  const res = await send({ type: 'player:swap', a: aId, b: bId });
  if (res?.swapped) {
    const sameSide = a.team === b.team;
    toast(sameSide
      ? `${res.swapped[0]} and ${res.swapped[1]} switched positions.`
      : `Swapped ${res.swapped[0]} and ${res.swapped[1]} — positions went with them.`);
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

/**
 * The lineup in football order — keeper first, then out from the back — listed
 * by the slot each player is filling rather than the position they nominally
 * play, so the shared team sheet matches the pitch.
 */
function inFormationOrder(t) {
  const rows = [];
  for (const spot of t.spots) {
    for (const p of spot.players) {
      rows.push({ slot: spot.pos, name: p.name, own: p.position });
    }
  }
  return rows;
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
    for (const row of inFormationOrder(t)) {
      // Note when someone is covering a slot that is not their own position.
      const covering = row.own !== row.slot ? ` (${row.own})` : '';
      L.push(`${row.slot.padEnd(3)} – ${row.name}${covering}`);
    }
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
/**
 * The shared image: one pitch, both sides facing each other, drawn portrait so
 * it fills a phone screen.
 *
 * Everything is laid out in logical units and the canvas is rendered at SCALE,
 * so the picture stays sharp when someone zooms in or a chat app re-encodes it.
 */
const PNG_SCALE = 3;

/** Where a player stands on the combined pitch, as a percentage of it. */
function combinedPoint(spot, onTop) {
  // A formation is written from its own team's view: y=90 is their goal, y=20 is
  // the opposition's. The top side defends the top of the image and attacks
  // downward, so their coordinates are flipped — and with them their left and
  // right, which is why x is mirrored too.
  return onTop
    ? { x: 100 - spot.x, y: (100 - spot.y) / 2 }
    : { x: spot.x, y: 50 + spot.y / 2 };
}

function downloadPng() {
  const a = analyse();
  const top = a.teams.A;
  const bottom = a.teams.B;

  const W = 900;
  const META_H = 46;
  const HEAD_H = 96;
  const PITCH_H = 1300;
  const benchRows = [top, bottom].filter((t) => t.bench.length).length;
  const FOOT_H = benchRows ? 16 + benchRows * 30 : 18;
  const H = META_H + HEAD_H + PITCH_H + FOOT_H;

  const c = document.createElement('canvas');
  c.width = W * PNG_SCALE;
  c.height = H * PNG_SCALE;
  const g = c.getContext('2d');
  g.scale(PNG_SCALE, PNG_SCALE);
  g.textBaseline = 'alphabetic';

  g.fillStyle = '#0b1220';
  g.fillRect(0, 0, W, H);

  // ── when and where, small, above the teams
  const meta = [state.meta.title, prettyDate(state.meta.date), prettyTime(state.meta.time), state.meta.venue]
    .filter(Boolean).join('   ·   ');
  g.fillStyle = '#93a2c4';
  g.font = '600 20px "Segoe UI", system-ui, sans-serif';
  g.textAlign = 'center';
  g.fillText(clip(g, meta, W - 40), W / 2, 30);

  drawVersusBar(g, 16, META_H, W - 32, HEAD_H - 12, top, bottom);

  const py = META_H + HEAD_H;
  drawFullPitch(g, 16, py, W - 32, PITCH_H);

  // ── shirt numbers run down the image, 1 at the top goal
  const placed = [];
  for (const [t, onTop] of [[top, true], [bottom, false]]) {
    for (const spot of t.spots) {
      placed.push({ t, spot, at: combinedPoint(spot, onTop) });
    }
  }
  placed.sort((p, q) => p.at.y - q.at.y || p.at.x - q.at.x);

  let shirt = 1;
  const px = 16;
  const pw = W - 32;
  for (const entry of placed) {
    entry.number = shirt;
    shirt += entry.spot.players.length;
  }
  for (const entry of placed) {
    drawPlayerSpot(g, entry, px, py, pw, PITCH_H);
  }

  drawBench(g, 16, py + PITCH_H + 6, W - 32, [top, bottom]);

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

/** The header: each side's kit and name, with a VS badge between them. */
function drawVersusBar(g, x, y, w, h, top, bottom) {
  const r = h / 2;
  g.save();
  roundRect(g, x, y, w, h, r);
  g.clip();

  for (const [i, t] of [top, bottom].entries()) {
    g.fillStyle = t.team.color;
    g.fillRect(x + (i * w) / 2, y, w / 2, h);
  }
  g.restore();
  g.strokeStyle = 'rgba(255,255,255,.18)';
  g.lineWidth = 1.5;
  roundRect(g, x, y, w, h, r);
  g.stroke();

  for (const [i, t] of [top, bottom].entries()) {
    const half = x + (i * w) / 2;
    const ink = textOn(t.team.color);
    drawShirtIcon(g, half + (i === 0 ? 30 : w / 2 - 74), y + h / 2 - 22, 44, t.team.color, ink);
    g.fillStyle = ink;
    g.font = '800 26px "Segoe UI", system-ui, sans-serif';
    g.textAlign = i === 0 ? 'left' : 'right';
    const label = `TEAM ${t.team.name.toUpperCase()}`;
    g.fillText(clip(g, label, w / 2 - 120), i === 0 ? half + 86 : half + w / 2 - 86, y + h / 2 + 9);
  }

  // VS badge, straddling the join
  const cx = x + w / 2;
  const cy = y + h / 2;
  g.beginPath();
  g.arc(cx, cy, r - 4, 0, Math.PI * 2);
  g.fillStyle = '#0b1220';
  g.fill();
  g.strokeStyle = 'rgba(255,255,255,.35)';
  g.lineWidth = 2;
  g.stroke();
  g.fillStyle = '#ffffff';
  g.font = '800 22px "Segoe UI", system-ui, sans-serif';
  g.textAlign = 'center';
  g.fillText('VS', cx, cy + 8);
}

function drawShirtIcon(g, x, y, size, color, ink) {
  const s = size / 48;
  g.save();
  g.translate(x, y);
  g.scale(s, s);
  g.beginPath();
  g.moveTo(12, 7); g.lineTo(18.5, 4);
  g.quadraticCurveTo(24, 8.5, 29.5, 4);
  g.lineTo(36, 7); g.lineTo(45, 13.5); g.lineTo(39.5, 20.5); g.lineTo(36.5, 18);
  g.lineTo(36.5, 44); g.lineTo(11.5, 44); g.lineTo(11.5, 18); g.lineTo(8.5, 20.5);
  g.lineTo(3, 13.5); g.closePath();
  g.fillStyle = color;
  g.fill();
  g.strokeStyle = ink === '#ffffff' ? 'rgba(255,255,255,.75)' : 'rgba(15,23,42,.65)';
  g.lineWidth = 2;
  g.stroke();
  g.restore();
}

/** A full pitch seen from above: both goals, both boxes, mown stripes. */
function drawFullPitch(g, x, y, w, h) {
  g.save();
  roundRect(g, x, y, w, h, 14);
  g.clip();

  const bands = 14;
  for (let i = 0; i < bands; i++) {
    g.fillStyle = i % 2 ? '#2a9b4f' : '#249048';
    g.fillRect(x, y + (h / bands) * i, w, h / bands + 1);
  }

  const line = 'rgba(255,255,255,.85)';
  g.strokeStyle = line;
  g.lineWidth = 3;

  const m = 22;                                   // margin from the card edge
  const px = x + m;
  const py = y + m;
  const pw = w - m * 2;
  const ph = h - m * 2;

  g.strokeRect(px, py, pw, ph);

  g.beginPath();
  g.moveTo(px, py + ph / 2);
  g.lineTo(px + pw, py + ph / 2);
  g.stroke();

  g.beginPath();
  g.arc(px + pw / 2, py + ph / 2, pw * 0.145, 0, Math.PI * 2);
  g.stroke();
  g.beginPath();
  g.arc(px + pw / 2, py + ph / 2, 5, 0, Math.PI * 2);
  g.fillStyle = line;
  g.fill();

  const boxW = pw * 0.58;
  const boxH = ph * 0.15;
  const sixW = pw * 0.30;
  const sixH = ph * 0.062;

  for (const end of [0, 1]) {
    const flip = end === 0 ? 1 : -1;
    const edge = end === 0 ? py : py + ph;

    g.strokeStyle = line;
    g.lineWidth = 3;
    g.strokeRect(px + (pw - boxW) / 2, end === 0 ? edge : edge - boxH, boxW, boxH);
    g.strokeRect(px + (pw - sixW) / 2, end === 0 ? edge : edge - sixH, sixW, sixH);

    const spotY = edge + flip * ph * 0.105;
    g.beginPath();
    g.arc(px + pw / 2, spotY, 5, 0, Math.PI * 2);
    g.fillStyle = line;
    g.fill();

    // the D outside the penalty area
    g.beginPath();
    g.arc(px + pw / 2, spotY, pw * 0.145,
      end === 0 ? 0.22 * Math.PI : 1.22 * Math.PI,
      end === 0 ? 0.78 * Math.PI : 1.78 * Math.PI);
    g.strokeStyle = line;
    g.stroke();

    // corner arcs
    for (const side of [0, 1]) {
      g.beginPath();
      g.arc(side === 0 ? px : px + pw, edge, 18,
        end === 0 ? (side === 0 ? 0 : 0.5 * Math.PI) : (side === 0 ? 1.5 * Math.PI : Math.PI),
        end === 0 ? (side === 0 ? 0.5 * Math.PI : Math.PI) : (side === 0 ? 2 * Math.PI : 1.5 * Math.PI));
      g.stroke();
    }

    drawGoal(g, px + pw / 2, edge, pw * 0.20, m * 0.8, end === 0 ? -1 : 1);
  }

  g.restore();
}

/** A goal with netting, sitting behind the goal line. */
function drawGoal(g, cx, lineY, width, depth, dir) {
  const left = cx - width / 2;
  const back = lineY + dir * depth;
  g.save();
  g.strokeStyle = 'rgba(255,255,255,.95)';
  g.lineWidth = 3;
  g.strokeRect(left, Math.min(lineY, back), width, depth);

  g.strokeStyle = 'rgba(255,255,255,.45)';
  g.lineWidth = 1;
  for (let i = 1; i < 10; i++) {
    const gx = left + (width / 10) * i;
    g.beginPath();
    g.moveTo(gx, lineY);
    g.lineTo(gx, back);
    g.stroke();
  }
  for (let i = 1; i < 4; i++) {
    const gy = lineY + (dir * depth * i) / 4;
    g.beginPath();
    g.moveTo(left, gy);
    g.lineTo(left + width, gy);
    g.stroke();
  }
  g.restore();
}

/** A numbered disc with the player's name beneath it. */
function drawPlayerSpot(g, entry, px, py, pw, ph) {
  const { t, spot, at } = entry;
  const clash = spot.players.length > 1;
  const R = 30;

  // Names hang below their disc, so the rows are squeezed into less than the
  // full height: without the bottom inset the far keeper — who stands on the
  // goal line — would have their name printed off the pitch.
  const insetTop = 42;
  const insetBottom = 96 + (spot.players.length - 1) * 39;
  const cx = px + (at.x / 100) * pw;
  const cy = py + insetTop + (at.y / 100) * (ph - insetTop - insetBottom);

  spot.players.forEach((p, i) => {
    const ox = cx + (i - (spot.players.length - 1) / 2) * 40;
    g.beginPath();
    g.arc(ox, cy, R, 0, Math.PI * 2);
    g.fillStyle = t.team.color;
    g.fill();
    g.lineWidth = clash ? 5 : 3;
    g.strokeStyle = clash ? '#ffc247' : 'rgba(255,255,255,.9)';
    g.stroke();

    g.fillStyle = textOn(t.team.color);
    g.font = '800 30px "Segoe UI", system-ui, sans-serif';
    g.textAlign = 'center';
    g.fillText(String(entry.number + i), ox, cy + 11);
  });

  // name plate — the thing people actually read
  let ny = cy + R + 10;
  for (const [i, p] of spot.players.entries()) {
    const nameText = p.name.toUpperCase();
    g.font = '800 21px "Segoe UI", system-ui, sans-serif';
    const nameW = g.measureText(nameText).width;
    g.font = '700 16px "Segoe UI", system-ui, sans-serif';
    const posW = g.measureText(spot.pos).width;

    const padX = 14;
    const gapX = 9;
    const boxW = Math.min(nameW + posW + gapX + padX * 2, pw * 0.30);
    const boxH = 34;

    g.fillStyle = clash ? 'rgba(74, 50, 0, .92)' : 'rgba(8, 18, 12, .82)';
    roundRect(g, cx - boxW / 2, ny, boxW, boxH, 8);
    g.fill();
    if (clash) {
      g.strokeStyle = '#ffc247';
      g.lineWidth = 2;
      g.stroke();
    }

    const inner = boxW - padX * 2;
    g.font = '800 21px "Segoe UI", system-ui, sans-serif';
    const shownName = clip(g, nameText, inner - posW - gapX);
    const shownW = g.measureText(shownName).width;
    const startX = cx - (shownW + gapX + posW) / 2;

    g.textAlign = 'left';
    g.fillStyle = '#ffffff';
    g.fillText(shownName, startX, ny + 23);
    g.font = '700 16px "Segoe UI", system-ui, sans-serif';
    g.fillStyle = clash ? '#ffc247' : 'rgba(255,255,255,.55)';
    g.fillText(spot.pos, startX + shownW + gapX, ny + 23);

    ny += boxH + 5;
    void i;
    void p;
  }

  if (clash) {
    const tx = cx + (spot.players.length * 40) / 2 + 6;
    const ty = cy - R - 6;
    g.beginPath();
    g.moveTo(tx, ty - 12);
    g.lineTo(tx + 13, ty + 10);
    g.lineTo(tx - 13, ty + 10);
    g.closePath();
    g.fillStyle = '#ffc247';
    g.fill();
    g.strokeStyle = '#7a5200';
    g.lineWidth = 2;
    g.stroke();
    g.fillStyle = '#4a3200';
    g.font = '800 15px "Segoe UI", system-ui, sans-serif';
    g.textAlign = 'center';
    g.fillText('!', tx, ty + 8);
  }
}

function drawBench(g, x, y, w, teams) {
  let ny = y + 22;
  g.textAlign = 'left';
  for (const t of teams) {
    if (!t.bench.length) continue;
    g.font = '700 17px "Segoe UI", system-ui, sans-serif';
    g.fillStyle = t.team.color;
    const label = `${t.team.name} bench: `;
    g.fillText(label, x + 6, ny);
    g.font = '600 17px "Segoe UI", system-ui, sans-serif';
    g.fillStyle = '#93a2c4';
    g.fillText(clip(g, t.bench.map((p) => p.name).join(', '), w - g.measureText(label).width - 20),
      x + 6 + g.measureText(label).width, ny);
    ny += 30;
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
