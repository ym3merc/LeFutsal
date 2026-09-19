import {
  FORMATIONS, POSITIONS, POSITION_CODES, GROUPS, GROUP_LABEL, GROUP_ABBR,
  formationOf, groupOf, labelOf, anchorCounts, layoutTeam, combinedPoint, numberSpots,
  familyOf, FAMILY_LABEL, pitchMarkings,
} from './formations.js';
import { TEAM_COLORS, textOn, outlineOn, isLight, colorName } from './teams.js';
import { createMusingDeck } from './facts.js';
import { renderFplDashboard } from './fpldashboard.js';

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
/**
 * What the first screen says while there is nothing to show yet.
 *
 * The gate and the app both start hidden, so anything that failed before
 * either appeared left a blank page with no way forward. This is on screen
 * from the first paint and only steps aside once there is something better.
 */
function showBoot(title, message, retry = false) {
  $('#boot').hidden = false;
  $('#bootTitle').textContent = title;
  $('#bootMsg').textContent = message;
  $('#bootRetry').hidden = !retry;
}

async function boot() {
  showBoot('Loading…', 'Fetching the team sheet.');
  let res;
  try {
    // A hung request is indistinguishable from a dead one to whoever is
    // waiting, so stop waiting and offer the retry.
    const r = await fetch('/api/session', { signal: AbortSignal.timeout(10000) });
    res = await r.json();
  } catch {
    showBoot('Can’t reach the board', 'Check your connection, then try again.', true);
    return;
  }
  $('#gateMax').textContent = res.maxUsers ?? 16;
  serverBuild = res.build ?? null;
  $('#boot').hidden = true;
  if (res.ok) {
    me = res.user;
    startApp();
  } else {
    $('#gate').hidden = false;
    $('#loginName').focus();
  }
}

$('#bootRetry').addEventListener('click', boot);

$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const errBox = $('#loginError');
  errBox.hidden = true;
  let res;
  let data;
  try {
    res = await fetch('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: $('#loginName').value, code: $('#loginCode').value }),
      signal: AbortSignal.timeout(10000),
    });
    data = await res.json();
  } catch {
    errBox.textContent = 'Could not reach the board. Check your connection and try again.';
    errBox.hidden = false;
    return;
  }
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
  // Kept out of `render`: the outside world arriving must never redraw the board
  // under somebody mid-drag, and a bad feed must not be able to blank the sheet.
  socket.on('feeds', (f) => { try { renderFeeds(f); } catch (err) { console.warn('[feeds]', err); } });
  socket.on('fpl', (f) => {
    try {
      renderFplDashboard(f);
      fitNames($('#fplView'));       // the same shrink-to-fit the board uses
    } catch (err) { console.warn('[fpl]', err); }
  });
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
  // A refused session and an unreachable network are different problems with
  // different answers. Treating both as expiry meant a phone that lost signal
  // reloaded itself over and over, which cannot fix a network and loses the
  // page while it tries.
  socket.on('connect_error', (err) => {
    if (err?.message === 'unauthorised') {
      toast('Session expired — reloading…', true);
      setTimeout(() => location.reload(), 1200);
      return;
    }
    setOffline(true);          // socket.io keeps retrying on its own
  });
  socket.on('connect', () => setOffline(false));
  socket.on('disconnect', () => setOffline(true));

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

/** Whether the board is reachable. Editing is pointless while it is not. */
function setOffline(off) {
  const banner = $('#offlineBanner');
  if (banner) banner.hidden = !off;
  document.body.classList.toggle('is-offline', off);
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

  $('#tabSwitch').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-tab]');
    if (!btn) return;
    const showFpl = btn.dataset.tab === 'fpl';
    $$('#tabSwitch .vs-btn').forEach((b) => b.classList.toggle('is-active', b === btn));
    $('.layout').hidden = showFpl;
    $('#fplView').hidden = !showFpl;
    // A hidden element measures zero, so nothing looks too wide while the tab
    // is away — the names have to be fitted once it is actually on screen.
    if (showFpl) fitNames($('#fplView'));
  });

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

  $('#btnShare').addEventListener('click', openShare);
  // The same action at the end of the rail, where the checks that gate it are.
  $('#btnSendSheet').addEventListener('click', openShare);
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
/**
 * Is this side ready to play?
 *
 * One verdict, computed once, so the pitch header and the Balance panel can
 * never disagree. They used to: the header counted unfilled positions but
 * skipped the goalkeeper, so a side with nobody in goal was congratulated as
 * "evenly spread" while Balance was warning, correctly, that it had no keeper.
 *
 * Ordered by what would ruin the game first. A missing keeper beats a clash,
 * because somebody has to go in goal; a clash beats an unfilled outfield spot,
 * because two people are standing in one place.
 */
function readinessOf(t) {
  const need = (pos) => t.formation.anchors.some((an) => an.pos === pos);
  if (!t.playing.length) return { level: 'empty', text: 'nobody on the pitch yet' };

  if (need('GK') && !t.playing.some((p) => p.position === 'GK')) {
    return { level: 'bad', text: 'needs a goalkeeper' };
  }
  if (t.conflicts.length) {
    const n = t.conflicts.length;
    return { level: 'bad', text: `${n} position clash${n > 1 ? 'es' : ''}` };
  }
  const short = t.formation.size - t.playing.length;
  if (short > 0) return { level: 'warn', text: `${short} short of ${t.formation.size}` };
  if (short < 0) return { level: 'warn', text: `${-short} too many` };

  const gaps = t.missing.length;
  if (gaps) return { level: 'warn', text: `${gaps} position${gaps > 1 ? 's' : ''} unfilled` };
  return { level: 'good', text: 'ready to play' };
}
function analyse() {
  const out = {
    teams: {},
    warnings: [],
    conflictIds: new Set(),
    outOfRole: [],
    unassigned: state.players.filter((p) => !p.team),
  };

  for (const id of ['A', 'B']) {
    const team = state.teams[id];
    const formation = formationOf(team.formation);
    const squad = state.players.filter((p) => p.team === id);
    const playing = squad.filter((p) => !p.benched);
    const bench = squad.filter((p) => p.benched);

    // Where everyone stands: by hand where somebody dropped them, otherwise
    // derived from the position they play.
    const { spots, empty } = layoutTeam(formation, playing);
    const conflicts = spots.filter((s) => s.players.length > 1);
    for (const c of conflicts) for (const p of c.players) out.conflictIds.add(p.id);

    const missing = empty.map((s) => ({ pos: s.pos, family: s.family }));
    const emptySlots = empty;

    const groupCount = Object.fromEntries(GROUPS.map((g) => [g, 0]));
    for (const p of playing) groupCount[groupOf(p.position)] += 1;

    // Who is standing somewhere that is not the job they play.
    //
    // Judged by family, not by the position code: a left back in the left
    // defender slot is the same job under two names, and calling that out would
    // bury the ones that matter. A different family is worth a note; a
    // different GROUP — a midfielder at centre back — is worth a warning,
    // because that is someone being asked to do something else entirely.
    const outOfRole = [];
    for (const s of spots) {
      for (const p of s.players) {
        if (familyOf(p.position) === s.family) continue;
        outOfRole.push({
          id: p.id, name: p.name, team: id, teamName: team.name,
          slot: s.pos, own: p.position,
          far: groupOf(p.position) !== groupOf(s.pos),
        });
      }
    }
    out.outOfRole.push(...outOfRole);

    out.teams[id] = {
      id, team, formation, squad, playing, bench, spots, emptySlots, conflicts, missing, groupCount,
      outOfRole,
      free: formation.size - playing.length,
      balanced: conflicts.length === 0 && missing.length === 0 && playing.length === formation.size,
    };
    out.teams[id].readiness = readinessOf(out.teams[id]);
  }

  const A = out.teams.A;
  const B = out.teams.B;
  // A blocker that names its own fix: `act` is either 'auto' (the same
  // auto-fill the toolbar runs) or a player id to point at on the pitch.
  // Only set where the action genuinely clears the warning — a button that
  // does not fix what it sits beside is worse than no button at all.
  const W = (sev, ic, text, act = null, fixLabel = '') => out.warnings.push({ sev, ic, text, act, fixLabel });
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
        `competing for one spot — ${names}. ${advice}`,
        c.players[0].id, 'Show me');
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

  // 2b — somebody playing a job that is not theirs.
  // Only when the group differs as well: a striker at left forward is still a
  // forward and the pitch already shows it in brackets, but a midfielder at
  // centre back is a decision somebody should have made on purpose.
  for (const t of [A, B]) {
    const far = t.outOfRole.filter((r) => r.far);
    if (!far.length) continue;
    const who = far
      .map((r) => `<strong>${esc(r.name)}</strong> (${esc(r.own)}) at ${esc(labelOf(r.slot))}`)
      .join(', ');
    W('med', '🔀',
      `<strong>${esc(t.team.name)}</strong> ${far.length === 1 ? 'has 1 player' : `has ${far.length} players`} ` +
      `out of position — ${who}. <em>Fine if it is deliberate; the pitch shows what they normally play in brackets.</em>`,
      far[0].id, 'Show me');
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
        (spare ? ` <em>${esc(other.team.name)} has two — move one across.</em>` : ''),
        out.unassigned.some((p) => p.position === 'GK') ? 'auto' : null, 'Auto-fill');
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
    W('low', '🪑', `${out.unassigned.length} player${out.unassigned.length > 1 ? 's still need' : ' still needs'} a team.`,
      'auto', 'Auto-fill');
  }

  if (!out.warnings.length) {
    W('ok', '✅', state.players.length ? 'Both formations balanced.' : 'Add some players to get started.');
  }
  return out;
}

/* ════════════════════════════════════════════════════════════════ render */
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
  // With nobody waiting the list has nothing to say and the count above it
  // already does; on a phone it was 230px of empty panel above the pitch.
  $('.squad').classList.toggle('is-empty', a.unassigned.length === 0);
  // The heading says "not ready to send", so the chip counts everything that
  // is not an all-clear — a 0 beside two open blockers reads as a bug.
  const warnCount = a.warnings.filter((w) => w.sev !== 'ok').length;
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
  const row = (h) => `<li><span class="who">${esc(h.by)}</span> ${esc(h.text)}<span class="when">${when(h.at)}</span></li>`;
  // The last few changes are what anyone is actually checking; the rest is an
  // audit trail, and an audit trail belongs behind a disclosure.
  const recent = entries.slice(0, 4);
  const rest = entries.slice(4, 40);
  list.innerHTML = recent.map(row).join('')
    + (rest.length ? `<li class="history-more"><details><summary>Full history (${rest.length} more)</summary>
        <ol class="history-list">${rest.map(row).join('')}</ol></details></li>` : '');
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

/* ══════════════════════════════════════════════════════ the shared pitch */
// Both sides live on one pitch facing each other, the way a team sheet is read.
//
// A player stands on their disc; the name plate hangs off the bottom of it and
// is not part of where they are. So a marker is pinned by the CENTRE OF ITS
// DISC, not the middle of the whole thing — centring the whole thing let the
// plate push the disc upward, and every player sat a plate's-worth above the
// spot they were filling. On a phone, where the rows are close together, that
// read as a formation out of line with itself.
//
// Which is why the rows are inset from the ends of the grass in pixels rather
// than percentages: the disc is a fixed size while the pitch is not.
const DISC = 48;                      // the disc a player stands on
const ROW_INSET_TOP = DISC / 2 + 5;   // room above the topmost disc
const EDGE_PAD = 6;                   // grass left outside the outermost marker
// A phone gets the pitch end-on, the way a portrait team sheet reads; anything
// wide enough gets it side-on, both goals in view at once. Nothing but the
// coordinate mapping changes between them — same markers, same drag handling —
// so a formation cannot come out right in one view and wrong in the other.
const WIDE_VIEW = window.matchMedia('(min-width: 900px)');
let pitchView = WIDE_VIEW.matches ? 'horizontal' : 'vertical';

let matchNode = null;
let lastLayout = null;

/**
 * Every occupied point on the shared pitch, as percentages of the current view,
 * carrying how many players stand there — a clash is drawn as several discs
 * side by side under stacked name plates, so it takes more room than one player.
 */
function allPoints(a) {
  const points = [];
  for (const [id, onTop] of [['A', true], ['B', false]]) {
    for (const s of a.teams[id].spots) {
      points.push({ ...combinedPoint(s, onTop, pitchView), players: s.players.length });
    }
    for (const s of a.teams[id].emptySlots) {
      points.push({ ...combinedPoint(s, onTop, pitchView), players: 0 });
    }
  }
  return points;
}

// A marker is a disc with a name plate hanging off it; two of them clash only
// if they are close in BOTH directions at once. A clash marker carries a plate
// per player and spreads its discs sideways, so it is both taller and wider.
const MARKER_H = 78;        // one disc and its name plate
const STACK_PLATE_H = 30;   // each further plate on a clash marker
const STACK_TAG_H = 24;     // the "LD · clash" strip under one
const STACK_EXTRA_W = 26;   // discs fanned out sideways
const MIN_CARD = 60;
const MAX_CARD = 116;

const halfWidth = (p, cardW) => (p.players === 0
  ? DISC
  : cardW + (p.players > 1 ? STACK_EXTRA_W : 0)) / 2;

/** How far a marker reaches, from the top of its disc downward. */
const markerHeight = (p) => (p.players === 0
  ? DISC
  : MARKER_H + (p.players > 1 ? (p.players - 1) * STACK_PLATE_H + STACK_TAG_H : 0));

// Every marker starts half a disc above its spot and runs downward from there,
// so two of them miss each other once the gap clears the taller of the two.
const clearance = (p, q) => Math.max(markerHeight(p), markerHeight(q));

/**
 * Size the pitch and its markers so that no two can collide.
 *
 * This is measured rather than guessed. An earlier version decided which
 * markers shared a row from their coordinates alone, which only held while the
 * pitch was portrait: turned side-on, a formation's rows become its columns and
 * the rule of thumb put a keeper on top of their own left back. Working in
 * pixels from the pitch as it actually is holds in either orientation.
 *
 * Height first, because the width that fits depends on how far apart the rows
 * end up; then the width, from the height that resulted.
 */
function fitPitch(node, a) {
  const points = allPoints(a);
  const pitchW = node.pitch.clientWidth;
  if (pitchW <= 0) return;

  // The bottom row needs room for whatever hangs below its disc, and a clash
  // hangs a good deal further down than one player does.
  const insetBottom = Math.round(Math.max(...points.map(markerHeight)) - DISC / 2 + 6);
  node.pitch.style.setProperty('--inset-top', `${ROW_INSET_TOP}px`);
  node.pitch.style.setProperty('--inset-bottom', `${insetBottom}px`);

  // How close to the touchline the widest-standing player gets. A fixed side
  // inset had to assume the worst and gave away most of a phone's width to
  // empty grass; this asks the formation instead.
  const nearest = Math.min(...points.map((p) => Math.min(p.x, 100 - p.x)), 50) / 100;
  const insetFor = (cardW) => {
    const half = Math.max(...points.map((p) => halfWidth(p, cardW)));
    const denom = 1 - 2 * nearest;
    const need = denom > 0.01 ? (half + EDGE_PAD - nearest * pitchW) / denom : half + EDGE_PAD;
    return Math.round(Math.max(EDGE_PAD, Math.min(need, pitchW / 4)));
  };

  const pairs = [];
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      pairs.push([points[i], points[j],
        Math.abs(points[i].x - points[j].x), Math.abs(points[i].y - points[j].y)]);
    }
  }

  // Anything near enough side to side to touch has to clear the plates between
  // them, measured at the narrowest a marker is ever allowed to be.
  const narrowSpan = pitchW - insetFor(MIN_CARD) * 2;
  let tallest = 0;
  for (const [p, q, dx, dy] of pairs) {
    if (dy <= 0.01) continue;
    if ((dx / 100) * narrowSpan >= halfWidth(p, MIN_CARD) + halfWidth(q, MIN_CARD)) continue;
    // A hair more than they strictly need: landing exactly on the limit leaves
    // the width pass below deciding the same pair overlaps, on a rounding error,
    // and shrinking every marker on the pitch to compensate.
    tallest = Math.max(tallest, (clearance(p, q) + 4) / (dy / 100));
  }
  const needed = tallest ? ROW_INSET_TOP + insetBottom + tallest : 0;
  node.pitch.style.minHeight = `${Math.round(Math.min(needed, 1500))}px`;

  // Now the rows are settled, take the widest marker that still clears every
  // neighbour it shares a line with.
  const usableH = node.pitch.clientHeight - ROW_INSET_TOP - insetBottom;
  const overlapsAt = (cardW) => {
    const span = pitchW - insetFor(cardW) * 2;
    return pairs.some(([p, q, dx, dy]) =>
      (dy / 100) * usableH < clearance(p, q)
      && (dx / 100) * span < halfWidth(p, cardW) + halfWidth(q, cardW) + 4);
  };

  let width = MAX_CARD;
  while (width > MIN_CARD && overlapsAt(width)) width -= 1;
  node.pitch.style.setProperty('--card-w', `${width}px`);
  node.pitch.style.setProperty('--inset-x', `${insetFor(width)}px`);
  node.pitch.classList.toggle('tight', width < 74);

  redrawMarkings(node.pitch);
}

/**
 * Shrink a name until it fits, rather than cutting it off.
 *
 * A marker is only as wide as the formation leaves room for, and a long name in
 * a crowded formation ran past the end of its plate. "Bishwad…" is no use to
 * anybody picking teams; a point smaller and spelled out is. Only the names
 * that actually overflow are touched, so everyone else stays at full size.
 */
/**
 * Shrink any name that does not fit, rather than cutting it off.
 *
 * Steps down from whatever size the element was given, so the same pass works
 * on the team sheet's plates and the FPL pitch's smaller ones without either
 * needing to know the other's type scale. "Ødegaa…" is no use to anybody
 * picking a side; a point smaller and spelled out is.
 */
function fitNames(root) {
  for (const nm of root.querySelectorAll('.nm')) {
    nm.style.fontSize = '';
    const base = parseFloat(getComputedStyle(nm).fontSize) || 13;
    for (let size = base - 0.5; size >= 8 && nm.scrollWidth > nm.clientWidth + 1; size -= 0.5) {
      nm.style.fontSize = `${size}px`;
    }
  }
}

/**
 * Redraw the pitch markings whenever the grass changes shape.
 *
 * Sixteen name plates need more room than a real pitch's proportions leave, so
 * the grass ends up longer than 105 by 68. Stretching one drawing to fit turned
 * the centre circle into an egg and the penalty areas into letterboxes, which
 * is what made the pitch look pulled about. Instead the markings are drawn to
 * whatever shape the grass actually is, sized off its WIDTH: circles stay
 * circular and the boxes keep their proportions, and the extra length simply
 * shows up as more room in midfield, the way a long pitch really would.
 */
function redrawMarkings(pitch) {
  const w = pitch.clientWidth;
  const h = pitch.clientHeight;
  if (!w || !h) return;
  const ratio = pitchView === 'horizontal' ? w / h : h / w;
  if (Math.abs((Number(pitch.dataset.ratio) || 0) - ratio) < 0.01) return;
  pitch.dataset.ratio = String(ratio);
  const svg = pitch.querySelector('svg.markings');
  const markup = pitchMarkings(pitchView, ratio);
  if (svg) svg.outerHTML = markup;
  else pitch.insertAdjacentHTML('afterbegin', markup);
}

/**
 * Keep the board in step with the window.
 *
 * Crossing the width where the pitch turns needs the whole thing redrawn — the
 * markings, every marker's coordinates and the drop halves all change together
 * — while a smaller change only affects what fits. The check is driven off the
 * plain resize event rather than the media query's own `change`, because a
 * window can end up the other side of the breakpoint without that event ever
 * arriving, which left the pitch drawn end-on inside a portrait card.
 */
function syncToViewport() {
  if (!matchNode || !lastLayout) return;
  const wanted = WIDE_VIEW.matches ? 'horizontal' : 'vertical';
  if (wanted !== pitchView) {
    pitchView = wanted;
    safeRender();
  } else {
    fitPitch(matchNode, lastLayout);
  }
}

window.addEventListener('resize', syncToViewport);
WIDE_VIEW.addEventListener('change', syncToViewport);

function renderPitches(a) {
  if (!matchNode) {
    matchNode = buildMatchCard();
    $('#pitches').appendChild(matchNode.root);
  }
  updateMatchCard(matchNode, a);
}

/**
 * Place a marker or ghost using the combined-pitch coordinates.
 *
 * `top` is the spot itself. Marker and empty slot alike are then lifted by half
 * a disc in CSS, so the disc a player stands on lands exactly where the dashed
 * circle was and nothing hanging below it drags them off the mark.
 */
function positionOnPitch(node, at) {
  node.style.left = `calc(var(--inset-x) + ${at.x / 100} * (100% - 2 * var(--inset-x)))`;
  node.style.top =
    `calc(var(--inset-top) + ${at.y / 100} * (100% - var(--inset-top) - var(--inset-bottom)))`;
}

function buildMatchCard() {
  const root = el('section', 'match-card');

  // ── header: a crest, name and formation either side of a VS badge
  const head = el('div', 'match-head');
  const sides = {};
  for (const id of ['A', 'B']) {
    const side = el('div', `match-side side-${id}`);
    const swatch = el('button', 'team-swatch');
    swatch.type = 'button';
    swatch.setAttribute('aria-haspopup', 'true');
    swatch.addEventListener('click', (e) => { e.stopPropagation(); openColorPicker(id, swatch); });

    const text = el('div', 'match-side-text');
    // The name gets the top line to itself. Sharing it with the head-count chip
    // cost it the room it needed, and a clipped team name is the one thing in
    // this header that must never happen.
    const top = el('div', 'match-side-top');
    const name = el('span', 'match-team-name');
    top.append(name);

    // Grouped by side size rather than repeating it in every label: closed, the
    // control then reads just "3-3-1", which is all that need sit under a team
    // name on a phone. The size is one line down, on the head-count chip.
    const formation = el('select', 'formation-sel');
    formation.setAttribute('aria-label', 'Formation');
    const bySide = new Map();
    for (const [key, f] of Object.entries(FORMATIONS)) {
      if (!bySide.has(f.sideLabel)) bySide.set(f.sideLabel, []);
      bySide.get(f.sideLabel).push([key, f]);
    }
    formation.innerHTML = [...bySide].map(([side, list]) =>
      `<optgroup label="${esc(side)}">` +
      list.map(([key, f]) => `<option value="${key}">${esc(f.name)}</option>`).join('') +
      `</optgroup>`).join('');
    formation.addEventListener('change', () => send({ type: 'team:set', team: id, formation: formation.value }));

    const sub = el('div', 'match-side-sub');
    const count = el('span', 'team-count');
    sub.append(formation, count);

    text.append(top, sub);
    side.append(swatch, text);
    head.appendChild(side);
    sides[id] = { side, swatch, name, count, formation };
    if (id === 'A') head.appendChild(el('div', 'match-vs', 'VS'));
  }

  const status = el('div', 'match-status');

  const pitch = el('div', 'pitch combined');
  pitch.dataset.drop = 'pitch';
  pitch.dataset.view = pitchView;
  pitch.innerHTML = pitchMarkings();

  const benches = el('div', 'benches');
  const benchNodes = {};
  for (const id of ['A', 'B']) {
    const bench = el('div', 'bench');
    bench.dataset.drop = 'bench';
    bench.dataset.team = id;
    const label = el('div', 'bench-label');
    const row = el('div', 'bench-row');
    bench.append(label, row);
    benches.appendChild(bench);
    benchNodes[id] = { bench, label, row };
  }

  const legend = el('div', 'match-legend');

  root.append(head, status, pitch, legend, benches);
  return { root, sides, status, pitch, legend, benchNodes };
}

/** The key under the pitch: who wears what, what the badges mean, how many. */
function renderLegend(node, a) {
  const kits = ['A', 'B'].map((id) => {
    const t = a.teams[id].team;
    return `<span class="legend-kit"><i style="background:${t.color};border-color:${outlineOn(t.color)}"></i>${esc(t.name)}</span>`;
  }).join('');
  const keys = GROUPS
    .map((g) => `<span class="legend-key"><b>${GROUP_ABBR[g]}</b>${esc(GROUP_LABEL[g].replace(/s$/, ''))}</span>`)
    .join('');
  const playing = a.teams.A.playing.length + a.teams.B.playing.length;
  node.legend.innerHTML =
    `<div class="legend-group legend-kits">${kits}</div>` +
    `<div class="legend-group legend-keys">${keys}</div>` +
    `<div class="legend-group legend-count">` +
      `<b>${playing} player${playing === 1 ? '' : 's'}</b>` +
      `<span>${a.teams.A.playing.length} v ${a.teams.B.playing.length}</span></div>`;
}

/**
 * A player's disc: what they are doing above, what number they wear below.
 *
 * The kit colour fills the disc and the text takes whichever of black or white
 * stays readable on it, so a white kit and a black kit are both legible without
 * either being special-cased.
 */
function discSVG(color, group, number) {
  const ink = textOn(color);
  const edge = outlineOn(color);
  const faint = isLight(color) ? 'rgba(15,23,42,.62)' : 'rgba(255,255,255,.72)';
  return `<svg viewBox="0 0 48 48" width="44" height="44" aria-hidden="true">
    <circle cx="24" cy="24" r="21" fill="${color}" stroke="${edge}" stroke-width="2"/>
    <text x="24" y="20" text-anchor="middle" font-size="11" font-weight="800"
          letter-spacing=".4" fill="${faint}">${esc(group)}</text>
    <text x="24" y="38" text-anchor="middle" font-size="19" font-weight="800"
          fill="${ink}">${esc(number)}</text>
  </svg>`;
}

/** The crest beside a team's name in the header. */
function crestSVG(color) {
  const edge = outlineOn(color);
  return `<svg viewBox="0 0 32 36" width="34" height="38" aria-hidden="true">
    <path d="M16 1.5 L30 6 V19 Q30 29 16 34.5 Q2 29 2 19 V6 Z"
          fill="${color}" stroke="${edge}" stroke-width="2" stroke-linejoin="round"/>
    <path d="M16 1.5 L30 6 V19 Q30 25 23 29 Q16 20 16 1.5 Z" fill="rgba(255,255,255,.14)"/>
  </svg>`;
}

function updateMatchCard(node, a) {
  for (const id of ['A', 'B']) {
    const t = a.teams[id];
    const s = node.sides[id];
    s.swatch.innerHTML = crestSVG(t.team.color);
    s.swatch.title = `${t.team.name} kit: ${colorName(t.team.color)} — click to change`;
    s.swatch.setAttribute('aria-label', `${t.team.name} kit colour, ${colorName(t.team.color)}. Click to change.`);
    s.name.textContent = t.team.name;
    s.count.textContent = `${t.playing.length}/${t.formation.size}`;
    s.count.classList.toggle('over', t.playing.length !== t.formation.size);
    if (document.activeElement !== s.formation) s.formation.value = t.team.formation;
  }

  // one line covering both sides, straight from the shared verdict
  const MARK = { good: '✓', warn: '!', bad: '⚠', empty: '' };
  const CLS = { good: 'good', warn: 'warn', bad: 'clash', empty: '' };
  node.status.innerHTML = ['A', 'B'].map((id) => {
    const t = a.teams[id];
    const { level, text } = t.readiness;
    const mark = MARK[level] ? `${MARK[level]} ` : '';
    return `<span class="status-part ${CLS[level]}">${esc(`${t.team.name}: ${mark}${text}`)}</span>`;
  }).join('');

  // ── the pitch
  $$('.slot, .stack, .anchor-ghost', node.pitch).forEach((n) => n.remove());
  if (node.pitch.dataset.view !== pitchView) {
    node.pitch.dataset.view = pitchView;
    node.pitch.innerHTML = pitchMarkings();
  }
  node.root.classList.toggle('wide', pitchView === 'horizontal');

  // The pitch is sized from the space this formation actually leaves between
  // players, so a crowded one shrinks its markers rather than overlapping them.
  lastLayout = a;
  fitPitch(node, a);

  for (const [id, onTop] of [['A', true], ['B', false]]) {
    const t = a.teams[id];
    const numbers = numberSpots(t.spots);

    for (const empty of t.emptySlots) {
      const ghost = el('div', 'anchor-ghost', `<span>${esc(empty.pos)}</span>`);
      positionOnPitch(ghost, combinedPoint(empty, onTop, pitchView));
      ghost.dataset.anchor = empty.pos;
      ghost.dataset.team = id;
      node.pitch.appendChild(ghost);
    }
    for (const spot of t.spots) {
      const marker = spotNode(t, spot, numbers);
      marker.dataset.anchor = spot.pos;      // so a drag can aim at a taken spot
      positionOnPitch(marker, combinedPoint(spot, onTop, pitchView));
      node.pitch.appendChild(marker);
    }
  }

  fitNames(node.pitch);
  renderLegend(node, a);

  // ── benches, one per side
  for (const id of ['A', 'B']) {
    const t = a.teams[id];
    const b = node.benchNodes[id];
    b.bench.style.setProperty('--bench-accent', t.team.color);
    b.label.textContent = `${t.team.name} bench`;
    b.row.innerHTML = '';
    if (!t.bench.length) {
      b.row.appendChild(el('span', 'bench-empty', 'Drop a player here to bench them.'));
    } else {
      for (const p of t.bench) {
        const item = el('div', `bench-item${selectedId === p.id ? ' selected' : ''}`);
        item.dataset.player = p.id;
        item.tabIndex = 0;
        item.innerHTML = `<span class="mini role-${groupOf(p.position)}">${esc(p.position)}</span>${esc(p.name)}`;
        b.row.appendChild(item);
      }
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
  return `${esc(spot.pos)}<span class="ps-own">(${esc(player.position)})</span>`;
}

function positionAria(player, spot) {
  return player.position === spot.pos
    ? labelOf(spot.pos)
    : `${labelOf(player.position)}, covering ${labelOf(spot.pos)}`;
}

/**
 * One point on the pitch. Usually a single player; when two or more compete for
 * the same slot they are drawn overlapping, because that is what is happening.
 */
function spotNode(t, spot, numbers) {
  const single = spot.players.length === 1;
  const node = el('div', single ? 'slot filled' : 'slot stack conflict');
  node.dataset.team = t.id;
  node.style.zIndex = single ? 2 : 4;
  const group = GROUP_ABBR[groupOf(spot.pos)];

  if (single) {
    const p = spot.players[0];
    node.dataset.player = p.id;
    node.tabIndex = 0;
    if (selectedId === p.id) node.classList.add('selected');
    if (p.position !== spot.pos) node.classList.add('covering');
    node.innerHTML =
      `<div class="shirt-box">${discSVG(t.team.color, group, numbers.get(p.id) ?? '')}` +
      `<button class="x" title="Send ${esc(p.name)} back to the squad" aria-label="Send ${esc(p.name)} back to the squad">✕</button></div>` +
      `<div class="plate"><div class="nm">${esc(p.name)}</div>` +
      `<div class="ps">${positionLabel(p, spot)}</div></div>`;
    node.setAttribute('aria-label', `${p.name}, number ${numbers.get(p.id)}, ${positionAria(p, spot)}, ${t.team.name}. Press Enter for options.`);
    node.title = `${p.name}\n${positionAria(p, spot)}\n${t.team.name}`;
    node.querySelector('.x').addEventListener('click', (e) => {
      e.stopPropagation();
      send({ type: 'player:assign', id: p.id, team: null });
    });
    return node;
  }

  const label = labelOf(spot.pos);
  const names = spot.players.map((p) => p.name).join(' and ');
  const shirts = spot.players
    .map((p, i) => `<span class="stack-shirt${selectedId === p.id ? ' selected' : ''}"
        data-player="${p.id}" tabindex="0" style="z-index:${spot.players.length - i}"
        title="${esc(p.name)} — ${esc(positionAria(p, spot))}"
        aria-label="${esc(p.name)}, ${esc(positionAria(p, spot))}, ${esc(t.team.name)}, position clash.">
        ${discSVG(t.team.color, group, numbers.get(p.id) ?? '')}</span>`)
    .join('');

  // Each plate carries the position that player is down as, because in a clash
  // that is the thing worth reading: it says which of the two is out of place,
  // and so which one to move.
  const plates = spot.players.map((p) => `
    <div class="plate${selectedId === p.id ? ' selected' : ''}" data-player="${p.id}" tabindex="0"
         title="${esc(p.name)} — ${esc(positionAria(p, spot))}"
         aria-label="${esc(p.name)}, ${esc(positionAria(p, spot))}, ${esc(t.team.name)}, position clash.">
      <div class="nm">${esc(p.name)}<span class="ps-own">(${esc(p.position)})</span></div>
    </div>`).join('');

  node.innerHTML = `
    <div class="stack-shirts">
      ${shirts}
      <span class="stack-badge" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="16" height="16">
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
  node.setAttribute('aria-label', `Position clash: ${spot.players.length} ${label}s on ${t.team.name} — ${names}.`);
  node.title = `${spot.players.length} ${label}s on ${t.team.name}\n${names}\n\nMove one to the other team.`;
  return node;
}

/**
 * The blockers, each with the button that clears it where there is one.
 *
 * The advice was already in the text — "move one across", "auto-fill" — but as
 * prose, which leaves the reader to find the control that does it. A warning
 * that can name its own fix should carry it.
 */
function renderBalance(a) {
  const box = $('#warnings');
  box.innerHTML = '';
  const order = { high: 0, med: 1, low: 2, ok: 3 };
  for (const w of [...a.warnings].sort((x, y) => order[x.sev] - order[y.sev])) {
    const cls = w.sev === 'high' ? 'sev-high' : w.sev === 'ok' ? 'sev-ok' : '';
    const item = el('div', `warn-item ${cls}`,
      `<span class="ic">${w.ic}</span><span>${w.text}</span>` +
      (w.act ? `<button type="button" class="warn-fix">${esc(w.fixLabel)}</button>` : ''));
    if (w.act) {
      item.querySelector('.warn-fix').addEventListener('click', () => {
        if (w.act === 'auto') $('#btnAuto').click();
        else pointAt(w.act);
      });
    }
    box.appendChild(item);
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

  renderOutOfRole(a);
}

/**
 * Who is not playing their own job, listed plainly.
 *
 * The pitch says this in brackets under each name, but only one player at a
 * time and only if you are looking at them. Someone checking whether the sides
 * are fair wants the whole list at once — and wants to see that four of the
 * eight changes are on one team, which a marker never tells you.
 */
/**
 * Put a player in front of whoever asked about them.
 *
 * The flash is the whole affordance: picking them up instead would change what
 * the next tap does, and somebody asking where a player is has not asked to
 * move them. The scroll is for a phone, where the pitch is rarely next to the
 * warning that mentions it.
 */
function pointAt(playerId) {
  // A player in a clash is drawn as a stacked shirt rather than a slot, and a
  // clash is exactly what this button is usually pointing at — so match any
  // node that claims the player, preferring the one on the pitch.
  const node = $(`.pitches [data-player="${playerId}"]`) || $(`[data-player="${playerId}"]`);
  if (!node) return;
  node.scrollIntoView({ block: 'center', behavior: 'smooth' });
  node.classList.remove('pointed');
  void node.offsetWidth;                       // restart the flash if it is still running
  node.classList.add('pointed');
  setTimeout(() => node.classList.remove('pointed'), 1600);
}

function renderOutOfRole(a) {
  const box = $('#outOfRole');
  if (!box) return;
  const rows = a.outOfRole;
  box.hidden = !rows.length;
  if (!rows.length) { box.innerHTML = ''; return; }

  const far = rows.filter((r) => r.far).length;
  box.innerHTML =
    `<div class="oor-head"><h3>Out of position</h3>` +
    `<span class="chip${far ? ' alert' : ''}">${rows.length}</span></div>` +
    rows.map((r) => `
      <div class="oor-row${r.far ? ' far' : ''}" data-player="${r.id}" tabindex="0"
           title="${esc(r.name)} plays ${esc(labelOf(r.own))} — standing at ${esc(labelOf(r.slot))} for ${esc(r.teamName)}">
        <span class="oor-name">${esc(r.name)}</span>
        <span class="oor-move"><b>${esc(r.own)}</b><i>→</i><b>${esc(r.slot)}</b></span>
        <span class="oor-team">${esc(r.teamName)}</span>
      </div>`).join('') +
    (far
      ? `<p class="oor-note">Highlighted rows are a change of role, not just a change of flank.</p>`
      : '');
}

/* ═══════════════════════════════════════════ football from the outside world */
// Two cards in the Balance column: what is happening in the league right now,
// and which transfer story the papers are all telling at once. Neither knows
// anything about the team sheet, and neither can stop it working.

const timeAgo = (ts) => {
  if (!ts) return '';
  const mins = Math.round((Date.now() - ts) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
};

const LIVE_STATUS = new Set(['IN_PLAY', 'PAUSED', 'LIVE']);

function renderFeeds(f = {}) {
  renderScores(f.scores);
  renderTransfers(f.transfers);
}

function renderScores(scores) {
  const box = $('#feedScores');
  if (!box) return;
  // No token, nothing to say — the card stays away rather than nagging.
  if (!scores?.enabled) { box.hidden = true; box.innerHTML = ''; return; }

  const matches = scores.matches ?? [];
  const live = matches.filter((m) => LIVE_STATUS.has(m.status));
  const rest = matches.filter((m) => !LIVE_STATUS.has(m.status));
  const shown = [...live, ...rest].slice(0, 8);

  box.hidden = false;
  if (!shown.length) {
    box.innerHTML = `<div class="feed-head"><h3>Premier League</h3></div>` +
      `<p class="feed-empty">${scores.error ? 'Scores are unavailable right now.' : 'No matches today.'}</p>`;
    return;
  }

  box.innerHTML =
    `<div class="feed-head"><h3>Premier League</h3>` +
    (live.length ? `<span class="feed-live">● ${live.length} live</span>`
                 : `<span class="feed-when">${esc(timeAgo(scores.fetchedAt))}</span>`) +
    `</div>` +
    shown.map((m) => {
      const playing = LIVE_STATUS.has(m.status);
      const done = m.status === 'FINISHED';
      const score = (m.homeScore ?? null) === null
        ? new Date(m.kickOff).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        : `${m.homeScore}–${m.awayScore}`;
      const note = playing ? (m.minute ? `${m.minute}'` : 'live') : done ? 'FT' : '';
      return `<div class="score-row${playing ? ' playing' : ''}">
        <span class="score-team">${esc(m.home)}</span>
        <span class="score-mark">${esc(score)}</span>
        <span class="score-team away">${esc(m.away)}</span>
        <span class="score-note">${esc(note)}</span>
      </div>`;
    }).join('');
}

// Highlighted only when every source is running it. Two out of three is the
// common case, and a card where every row is highlighted highlights nothing.
const BUZZING = 3;

function renderTransfers(transfers) {
  const box = $('#feedTransfers');
  if (!box) return;
  const stories = transfers?.stories ?? [];
  if (!stories.length) { box.hidden = true; box.innerHTML = ''; return; }

  box.hidden = false;
  box.innerHTML =
    `<div class="feed-head"><h3>Transfer buzz</h3>` +
    `<span class="feed-when">${esc(timeAgo(transfers.fetchedAt))}</span></div>` +
    stories.map((s) => `
      <a class="buzz${s.outlets >= BUZZING ? ' hot' : ''}" href="${esc(s.link)}" target="_blank" rel="noopener noreferrer">
        <span class="buzz-title">${esc(s.title)}</span>
        <span class="buzz-meta">
          ${s.subject ? `<b>${esc(s.subject)}</b>` : ''}
          <span class="buzz-src">${esc(s.source)}</span>
          ${s.at ? `<span class="buzz-age">${esc(timeAgo(s.at))}</span>` : ''}
          ${s.outlets > 1 ? `<span class="buzz-count">in ${s.outlets} papers</span>` : ''}
        </span>
      </a>`).join('') +
    `<p class="feed-note">Headlines link out to the paper that wrote them.</p>`;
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
  // Standing somewhere that is not their own position is deliberate, but it
  // should take one click to undo.
  const standing = p.team && !p.benched;
  if (standing && p.placed && p.placed !== p.position) {
    items.push(['ownPos', `Back to ${p.position} · their own position`]);
  }
  items.push(['remove', 'Remove from game']);

  // On the pitch this grid moves them; off it there is nowhere to move them to,
  // so it sets the position they are down as instead.
  const marked = standing ? (p.placed ?? '') : p.position;
  const positions =
    `<div class="ctx-sub">${standing ? 'Stand at' : 'Plays'}</div><div class="pos-grid">` +
    POSITION_CODES.map((c) => `<button class="pos-chip role-${groupOf(c)}${c === marked ? ' current' : ''}"
        data-pos="${c}" title="${esc(POSITIONS[c].label)}">${c}</button>`).join('') + `</div>`;

  const head = p.placed && p.placed !== p.position
    ? `${p.name} · ${labelOf(p.placed)} (plays ${p.position})`
    : `${p.name} · ${labelOf(p.position)}`;
  menu.innerHTML = `<div class="ctx-head">${esc(head)}</div>` +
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
      send(p.team && !p.benched
        ? { type: 'player:assign', id: p.id, team: p.team, slot: pos }
        : { type: 'player:position', id: p.id, position: pos });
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
    if (act === 'ownPos') send({ type: 'player:assign', id: p.id, team: p.team });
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
    $$('.aim-a, .aim-b').forEach((n) => n.classList.remove('aim-a', 'aim-b'));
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
        `<div class="shirt-box">${discSVG(colour, GROUP_ABBR[groupOf(p.position)], initials(p.name))}</div>` +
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
      // Say where they will land before the pointer is let go: the side from
      // the half, the spot from where it is nearest, and their own position in
      // brackets when it is not the one they are about to fill.
      const { team, slot } = spotUnder(target, e);
      const own = drag.player.position;
      tag.textContent = slot
        ? `→ ${slot}${slot === own ? '' : ` (${own})`}`
        : `→ ${state.teams[team].name}`;
      target.classList.add(team === 'A' ? 'aim-a' : 'aim-b');
      for (const n of target.querySelectorAll(
        `.anchor-ghost[data-team="${team}"][data-anchor="${slot}"], .slot[data-team="${team}"][data-anchor="${slot}"]`,
      )) n.classList.add('anchor-target');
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
          if (target) dropOn(selectedId, target, e);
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
    if (target) dropOn(d.id, target, e);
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
    dropOn(selectedId, target, e);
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

/**
 * Which half of the shared pitch a point falls in — the top and bottom of a
 * portrait pitch, the left and right of a landscape one.
 */
function halfUnder(pitchEl, at) {
  const r = pitchEl.getBoundingClientRect();
  const wide = pitchView === 'horizontal';
  const along = wide ? at?.clientX : at?.clientY;
  const middle = wide ? r.left + r.width / 2 : r.top + r.height / 2;
  return Number.isFinite(along) && along > middle ? 'B' : 'A';
}

/**
 * The spot a player would land on: the side from the half, and the position
 * from the nearest place that side's formation has to put somebody.
 *
 * Dropping is how a lineup gets built in a hurry, so it has to settle both at
 * once — asking for the side and then the position would be two steps where
 * there should be none. The point is read back through the same insets the
 * markers are drawn with, so what lands is what was aimed at.
 */
function spotUnder(pitchEl, at) {
  const team = halfUnder(pitchEl, at);
  const r = pitchEl.getBoundingClientRect();
  if (!Number.isFinite(at?.clientX) || !Number.isFinite(at?.clientY)) return { team, slot: null };

  const px = (name, fallback) => {
    const v = parseFloat(pitchEl.style.getPropertyValue(name));
    return Number.isFinite(v) ? v : fallback;
  };
  const insetBottom = px('--inset-bottom', 62);
  const insetX = px('--inset-x', 20);
  const spanX = r.width - insetX * 2;
  const spanY = r.height - ROW_INSET_TOP - insetBottom;
  if (spanX <= 0 || spanY <= 0) return { team, slot: null };
  const x = ((at.clientX - r.left - insetX) / spanX) * 100;
  const y = ((at.clientY - r.top - ROW_INSET_TOP) / spanY) * 100;

  let best = null;
  for (const anchor of formationOf(state.teams[team].formation).anchors) {
    const pt = combinedPoint(anchor, team === 'A', pitchView);
    const d = Math.hypot(pt.x - x, pt.y - y);
    if (!best || d < best.d) best = { d, slot: anchor.pos };
  }
  return { team, slot: best?.slot ?? null };
}

function dropOn(playerId, target, at) {
  const kind = target.dataset.drop;
  if (kind === 'pool') return send({ type: 'player:assign', id: playerId, team: null });
  if (kind === 'bench') return send({ type: 'player:assign', id: playerId, team: target.dataset.team, benched: true });
  if (kind === 'pitch') {
    const { team, slot } = spotUnder(target, at);
    return send({ type: 'player:assign', id: playerId, team, slot });
  }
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

function downloadPng() {
  const a = analyse();
  const top = a.teams.A;
  const bottom = a.teams.B;

  const W = 900;
  const META_H = 46;
  const HEAD_H = 104;
  const PITCH_H = 1300;
  const LEGEND_H = 84;
  const benchRows = [top, bottom].filter((t) => t.bench.length).length;
  const FOOT_H = benchRows ? 16 + benchRows * 30 : 12;

  // The balance block wraps its text, so how tall it is can only be known by
  // measuring — and the canvas needs its height before anything can be drawn on
  // it. Measure on a scratch context first, then build the real one.
  const balance = layoutBalance(scratchContext(), a, W - 32);
  const H = META_H + HEAD_H + PITCH_H + LEGEND_H + balance.height + FOOT_H;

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

  // ── each side numbered from its own keeper out, as the board shows it
  const placed = [];
  for (const [t, onTop] of [[top, true], [bottom, false]]) {
    const numbers = numberSpots(t.spots);
    for (const spot of t.spots) {
      placed.push({ t, spot, at: combinedPoint(spot, onTop), numbers });
    }
  }
  placed.sort((p, q) => p.at.y - q.at.y || p.at.x - q.at.x);

  const px = 16;
  const pw = W - 32;
  for (const entry of placed) {
    drawPlayerSpot(g, entry, px, py, pw, PITCH_H);
  }

  drawLegend(g, 16, py + PITCH_H + 12, W - 32, LEGEND_H - 18, a);
  drawBalance(g, 16, py + PITCH_H + LEGEND_H, W - 32, balance);
  drawBench(g, 16, py + PITCH_H + LEGEND_H + balance.height, W - 32, [top, bottom]);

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

/** The header: a crest, name and formation each side of a lit VS badge. */
function drawVersusBar(g, x, y, w, h, top, bottom) {
  const cy = y + h / 2;
  g.save();
  roundRect(g, x, y, w, h, 14);
  g.clip();
  const back = g.createLinearGradient(0, y, 0, y + h);
  back.addColorStop(0, '#16203a');
  back.addColorStop(1, '#0b1220');
  g.fillStyle = back;
  g.fillRect(x, y, w, h);
  g.restore();
  g.strokeStyle = 'rgba(160,190,255,.28)';
  g.lineWidth = 1.5;
  roundRect(g, x, y, w, h, 14);
  g.stroke();

  for (const [i, t] of [top, bottom].entries()) {
    const left = i === 0;
    const crestX = left ? x + 26 : x + w - 26 - 42;
    drawCrest(g, crestX, cy - 23, 42, t.team.color);

    const textX = left ? crestX + 58 : crestX - 16;
    g.textAlign = left ? 'left' : 'right';
    g.fillStyle = '#ffffff';
    g.font = '800 28px "Segoe UI", system-ui, sans-serif';
    g.fillText(clip(g, t.team.name.toUpperCase(), w / 2 - 150), textX, cy - 1);
    g.fillStyle = '#93a2c4';
    g.font = '600 17px "Segoe UI", system-ui, sans-serif';
    g.fillText(`${t.formation.name}  ·  ${t.playing.length}v${t.playing.length}`, textX, cy + 23);
  }

  // VS badge, centred and lit
  const bw = 108;
  const bh = 44;
  const cx = x + w / 2;
  const glow = g.createRadialGradient(cx, cy - bh / 2, 4, cx, cy, bw / 2);
  glow.addColorStop(0, '#22304f');
  glow.addColorStop(1, '#0b1220');
  g.fillStyle = glow;
  roundRect(g, cx - bw / 2, cy - bh / 2, bw, bh, bh / 2);
  g.fill();
  g.strokeStyle = 'rgba(160,190,255,.5)';
  g.lineWidth = 2;
  g.stroke();
  g.fillStyle = '#dfe8ff';
  g.font = '900 22px "Segoe UI", system-ui, sans-serif';
  g.textAlign = 'center';
  g.fillText('VS', cx, cy + 8);
}

/* ────────────────────────────────────────────── balance, for the group chat */
// The sheet answers "who is playing"; this answers "are the sides fair" — the
// same reading the Balance panel gives on screen, so nobody has to open the app
// to see that one team is carrying three midfielders and the other one.

const ROLE_COLOURS = {
  goalkeeper: '#fbbf24', defender: '#60a5fa', midfielder: '#34d399', forward: '#f472b6',
};

/** A throwaway context, only ever used to measure text before the real canvas exists. */
function scratchContext() {
  const c = document.createElement('canvas');
  c.width = c.height = 1;
  return c.getContext('2d');
}

/** Break a string into lines that fit, on word boundaries. */
function wrapText(g, text, maxWidth) {
  const lines = [];
  let line = '';
  for (const word of String(text).split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (line && g.measureText(next).width > maxWidth) {
      lines.push(line);
      line = word;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  return lines;
}

/** Warnings carry markup for the page; the image wants the words on their own. */
const plainText = (html) => String(html)
  .replace(/<[^>]+>/g, '')
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&#39;/g, "'")
  .replace(/\s+/g, ' ')
  .trim();

const BAL = {
  pad: 14,          // inside a panel
  gap: 12,          // between panels
  head: 26,         // a panel's own heading
  roleRow: 32,
  oorRow: 34,
  warnLine: 22,
  musingLine: 22,
  namesRow: 24,      // the two team names above their bars
};

/**
 * Work out how tall each part of the balance block wants to be, and pre-wrap
 * every piece of text, so drawing is a straight replay of these numbers.
 */
function layoutBalance(g, a, w) {
  const inner = w - BAL.pad * 2;

  // The heading and the two column names cannot share a line — "BALANCE" and
  // the first team name ran into each other — so the names get one below it.
  const roles = { height: BAL.head + BAL.namesRow + GROUPS.length * BAL.roleRow + BAL.pad * 2 };

  const outOfRole = a.outOfRole;
  const oor = {
    rows: outOfRole,
    height: outOfRole.length
      ? BAL.head + 6 + outOfRole.length * BAL.oorRow + BAL.pad * 2
      : 0,
  };

  g.font = '600 17px "Segoe UI", system-ui, sans-serif';
  const warnings = a.warnings
    .filter((x) => x.sev !== 'ok')
    .map((x) => ({ ic: x.ic, lines: wrapText(g, plainText(x.text), inner - 34) }));
  const warnHeight = warnings.length
    ? BAL.head + 6 + warnings.reduce((n, x) => n + x.lines.length * BAL.warnLine + 12, 0) + BAL.pad * 2
    : 0;

  const musingText = $('#musingText')?.textContent?.trim() ?? '';
  g.font = 'italic 400 17px "Segoe UI", system-ui, sans-serif';
  const musing = musingText ? wrapText(g, musingText, inner) : [];
  const musingHeight = musing.length ? BAL.head + 4 + musing.length * BAL.musingLine + BAL.pad * 2 : 0;

  const parts = [roles.height, oor.height, warnHeight, musingHeight].filter(Boolean);
  return {
    teams: { A: a.teams.A, B: a.teams.B },
    roles, oor,
    warnings, warnHeight,
    musing, musingHeight,
    height: 12 + parts.reduce((n, h) => n + h, 0) + (parts.length - 1) * BAL.gap + 12,
  };
}

function drawBalance(g, x, y, w, L) {
  let cy = y + 12;
  const panel = (h) => {
    g.fillStyle = '#121b30';
    roundRect(g, x, cy, w, h, 12);
    g.fill();
    g.strokeStyle = 'rgba(255,255,255,.10)';
    g.lineWidth = 1.5;
    g.stroke();
  };
  const heading = (text, chip, alert = true) => {
    g.textAlign = 'left';
    g.fillStyle = '#93a2c4';
    g.font = '800 14px "Segoe UI", system-ui, sans-serif';
    g.fillText(text, x + BAL.pad, cy + BAL.pad + 12);
    if (chip == null) return;
    g.textAlign = 'right';
    g.fillStyle = alert ? '#ffc247' : '#6b7ba0';
    g.font = '800 15px "Segoe UI", system-ui, sans-serif';
    g.fillText(String(chip), x + w - BAL.pad, cy + BAL.pad + 12);
  };

  // ── how many of each role, side by side
  panel(L.roles.height);
  heading('BALANCE');
  const colW = (w - BAL.pad * 2 - 56 - 16) / 2;
  const colX = [x + BAL.pad + 56, x + BAL.pad + 56 + colW + 16];
  g.font = '700 14px "Segoe UI", system-ui, sans-serif';
  g.fillStyle = '#6b7ba0';
  g.textAlign = 'left';
  for (const [i, id] of ['A', 'B'].entries()) {
    g.fillText(clip(g, L.teams[id].team.name.toUpperCase(), colW),
      colX[i], cy + BAL.pad + BAL.head + 12);
  }

  let ry = cy + BAL.pad + BAL.head + BAL.namesRow;
  for (const group of GROUPS) {
    const counts = ['A', 'B'].map((id) => L.teams[id].groupCount[group]);
    const most = Math.max(...counts, 1);
    g.textAlign = 'left';
    g.fillStyle = '#93a2c4';
    g.font = '800 14px "Segoe UI", system-ui, sans-serif';
    g.fillText(GROUP_ABBR[group], x + BAL.pad, ry + 16);

    counts.forEach((count, i) => {
      g.fillStyle = '#1c2841';
      roundRect(g, colX[i], ry, colW, 22, 6);
      g.fill();
      if (count) {
        g.fillStyle = ROLE_COLOURS[group];
        roundRect(g, colX[i], ry, Math.max(22, (count / most) * colW), 22, 6);
        g.fill();
      }
      // An uneven pair is the thing to notice, so it gets an outline.
      if (Math.abs(counts[0] - counts[1]) >= 2) {
        g.strokeStyle = '#ffc247';
        g.lineWidth = 1.5;
        roundRect(g, colX[i], ry, colW, 22, 6);
        g.stroke();
      }
      g.textAlign = 'center';
      g.fillStyle = count ? '#0b1220' : '#6b7ba0';
      g.font = '800 13px "Segoe UI", system-ui, sans-serif';
      g.fillText(String(count), colX[i] + Math.max(22, (count / most) * colW) / 2, ry + 16);
    });
    ry += BAL.roleRow;
  }
  cy += L.roles.height + BAL.gap;

  // ── who is not playing their own job
  if (L.oor.height) {
    panel(L.oor.height);
    heading('OUT OF POSITION', L.oor.rows.length, L.oor.rows.some((r) => r.far));
    let oy = cy + BAL.pad + BAL.head + 6;
    for (const r of L.oor.rows) {
      if (r.far) {
        g.fillStyle = 'rgba(255,194,71,.10)';
        roundRect(g, x + BAL.pad, oy - 4, w - BAL.pad * 2, BAL.oorRow - 6, 7);
        g.fill();
        g.strokeStyle = 'rgba(255,194,71,.45)';
        g.lineWidth = 1.5;
        g.stroke();
      }
      g.textAlign = 'left';
      g.fillStyle = '#e7edfb';
      g.font = '700 16px "Segoe UI", system-ui, sans-serif';
      g.fillText(clip(g, r.name, 260), x + BAL.pad + 10, oy + 15);

      g.fillStyle = '#6b7ba0';
      g.font = '600 14px "Segoe UI", system-ui, sans-serif';
      g.fillText(r.teamName, x + BAL.pad + 290, oy + 15);

      g.textAlign = 'right';
      g.font = '800 15px "Segoe UI", system-ui, sans-serif';
      g.fillStyle = r.far ? '#ffc247' : '#93a2c4';
      g.fillText(`${r.own}  →  ${r.slot}`, x + w - BAL.pad - 10, oy + 15);
      oy += BAL.oorRow;
    }
    cy += L.oor.height + BAL.gap;
  }

  // ── anything worth flagging before kick-off
  if (L.warnHeight) {
    panel(L.warnHeight);
    heading('HEADS UP', L.warnings.length);
    let wy = cy + BAL.pad + BAL.head + 6;
    for (const item of L.warnings) {
      g.textAlign = 'left';
      g.font = '600 16px "Segoe UI", system-ui, sans-serif';
      g.fillStyle = '#93a2c4';
      g.fillText(item.ic, x + BAL.pad, wy + 15);
      g.font = '600 17px "Segoe UI", system-ui, sans-serif';
      g.fillStyle = '#dfe8ff';
      for (const [i, line] of item.lines.entries()) {
        g.fillText(line, x + BAL.pad + 34, wy + 15 + i * BAL.warnLine);
      }
      wy += item.lines.length * BAL.warnLine + 12;
    }
    cy += L.warnHeight + BAL.gap;
  }

  // ── one for the group chat
  if (L.musingHeight) {
    panel(L.musingHeight);
    heading('MUSING');
    g.textAlign = 'left';
    g.font = 'italic 400 17px "Segoe UI", system-ui, sans-serif';
    g.fillStyle = '#93a2c4';
    for (const [i, line] of L.musing.entries()) {
      g.fillText(line, x + BAL.pad, cy + BAL.pad + BAL.head + 4 + 15 + i * BAL.musingLine);
    }
  }
}

/** A team crest: a shield in the kit colour. */
function drawCrest(g, x, y, size, color) {
  const s = size / 32;
  g.save();
  g.translate(x, y);
  g.scale(s, s);
  g.beginPath();
  g.moveTo(16, 1.5); g.lineTo(30, 6); g.lineTo(30, 19);
  g.quadraticCurveTo(30, 29, 16, 34.5);
  g.quadraticCurveTo(2, 29, 2, 19); g.lineTo(2, 6);
  g.closePath();
  g.fillStyle = color;
  g.fill();
  g.strokeStyle = outlineOn(color);
  g.lineWidth = 2;
  g.lineJoin = 'round';
  g.stroke();
  g.restore();
}

/** The key under the pitch: kits, what the badges mean, and how many played. */
function drawLegend(g, x, y, w, h, a) {
  const panel = (bx, bw) => {
    g.fillStyle = '#121b30';
    roundRect(g, bx, y, bw, h, 12);
    g.fill();
    g.strokeStyle = 'rgba(255,255,255,.10)';
    g.lineWidth = 1.5;
    g.stroke();
  };

  const kitW = w * 0.30;
  const countW = w * 0.22;
  const keyW = w - kitW - countW - 24;

  panel(x, kitW);
  g.textAlign = 'left';
  for (const [i, id] of ['A', 'B'].entries()) {
    const t = a.teams[id].team;
    const ky = y + 25 + i * 30;
    g.beginPath();
    g.arc(x + 26, ky - 5, 9, 0, Math.PI * 2);
    g.fillStyle = t.color;
    g.fill();
    g.strokeStyle = outlineOn(t.color);
    g.lineWidth = 2;
    g.stroke();
    g.fillStyle = '#e7edfb';
    g.font = '700 16px "Segoe UI", system-ui, sans-serif';
    g.fillText(clip(g, t.name.toUpperCase(), kitW - 60), x + 44, ky);
  }

  const kx = x + kitW + 12;
  panel(kx, keyW);
  for (const [i, gr] of GROUPS.entries()) {
    const col = i % 2;
    const row = (i - col) / 2;
    const bx = kx + 16 + col * (keyW / 2 - 8);
    const by = y + 12 + row * 30;
    g.fillStyle = '#1c2740';
    roundRect(g, bx, by, 44, 22, 6);
    g.fill();
    g.fillStyle = '#e7edfb';
    g.font = '800 13px "Segoe UI", system-ui, sans-serif';
    g.textAlign = 'center';
    g.fillText(GROUP_ABBR[gr], bx + 22, by + 16);
    g.textAlign = 'left';
    g.fillStyle = '#93a2c4';
    g.font = '600 13px "Segoe UI", system-ui, sans-serif';
    g.fillText(GROUP_LABEL[gr].replace(/s$/, '').toUpperCase(), bx + 52, by + 16);
  }

  const cx2 = x + w - countW;
  panel(cx2, countW);
  const playing = a.teams.A.playing.length + a.teams.B.playing.length;
  g.textAlign = 'center';
  g.fillStyle = '#ffffff';
  g.font = '800 20px "Segoe UI", system-ui, sans-serif';
  g.fillText(`${playing} PLAYERS`, cx2 + countW / 2, y + 30);
  g.fillStyle = '#93a2c4';
  g.font = '600 15px "Segoe UI", system-ui, sans-serif';
  g.fillText(`${a.teams.A.playing.length} v ${a.teams.B.playing.length}`, cx2 + countW / 2, y + 52);
}

/**
 * Grass grain: fine noise, drawn once into a small tile and then repeated.
 *
 * Flat colour is what makes a drawn pitch look like a diagram. The blades are
 * squashed horizontally so they lie the same way rather than looking like
 * static, and the tile is cached because it is the same for every export.
 */
let grassTile = null;
function grassPattern(g) {
  if (!grassTile) {
    const size = 120;
    const t = document.createElement('canvas');
    t.width = size;
    t.height = size;
    const tg = t.getContext('2d');
    const img = tg.createImageData(size, size);
    for (let py = 0; py < size; py++) {
      for (let pxi = 0; pxi < size; pxi++) {
        // Blades are three pixels wide, so neighbouring columns share a value.
        const seed = Math.random() * 0.55 + Math.random() * 0.45;
        const i = (py * size + pxi) * 4;
        img.data[i] = img.data[i + 1] = img.data[i + 2] = seed > 0.5 ? 255 : 0;
        img.data[i + 3] = Math.round(Math.abs(seed - 0.5) * 46);
      }
    }
    tg.putImageData(img, 0, 0);
    grassTile = t;
  }
  return g.createPattern(grassTile, 'repeat');
}

/**
 * A full pitch seen from above.
 *
 * The grass is a gradient with mown bands laid over it as translucent light and
 * dark passes, rather than two flat greens — a mower leaves subtle stripes, and
 * blocks of solid colour read as a diagram instead of a field. A soft vignette
 * darkens the edges the way a wide photograph falls off.
 */
function drawFullPitch(g, x, y, w, h) {
  g.save();
  roundRect(g, x, y, w, h, 12);
  g.clip();

  const turf = g.createLinearGradient(x, y, x + w, y + h);
  turf.addColorStop(0, '#4aab5d');
  turf.addColorStop(0.55, '#37974b');
  turf.addColorStop(1, '#2f8b43');
  g.fillStyle = turf;
  g.fillRect(x, y, w, h);

  // Stripes lie across the pitch, touchline to touchline, the way a mower goes.
  const bands = 16;
  const bandH = h / bands;
  for (let i = 0; i < bands; i++) {
    g.fillStyle = i % 2 ? 'rgba(255, 255, 255, .075)' : 'rgba(0, 40, 12, .075)';
    g.fillRect(x, y + bandH * i, w, bandH + 0.5);
  }

  g.fillStyle = grassPattern(g);
  g.fillRect(x, y, w, h);

  const vignette = g.createRadialGradient(
    x + w / 2, y + h / 2, Math.min(w, h) * 0.25,
    x + w / 2, y + h / 2, Math.max(w, h) * 0.72,
  );
  vignette.addColorStop(0, 'rgba(0, 0, 0, 0)');
  vignette.addColorStop(1, 'rgba(0, 30, 10, .30)');
  g.fillStyle = vignette;
  g.fillRect(x, y, w, h);

  // ── markings
  const m = 30;                       // room between the card edge and the goal line
  const px = x + m;
  const py = y + m;
  const pw = w - m * 2;
  const ph = h - m * 2;

  g.strokeStyle = 'rgba(255, 255, 255, .92)';
  g.lineWidth = 3;
  g.lineJoin = 'round';
  g.strokeRect(px, py, pw, ph);

  g.beginPath();
  g.moveTo(px, py + ph / 2);
  g.lineTo(px + pw, py + ph / 2);
  g.stroke();

  const centreR = pw * 0.135;
  g.beginPath();
  g.arc(px + pw / 2, py + ph / 2, centreR, 0, Math.PI * 2);
  g.stroke();
  g.beginPath();
  g.arc(px + pw / 2, py + ph / 2, 5, 0, Math.PI * 2);
  g.fillStyle = 'rgba(255, 255, 255, .92)';
  g.fill();

  const boxW = pw * 0.58;
  const boxH = ph * 0.145;
  const sixW = pw * 0.28;
  const sixH = ph * 0.055;

  for (const end of [0, 1]) {
    const towardsCentre = end === 0 ? 1 : -1;
    const edge = end === 0 ? py : py + ph;

    g.strokeRect(px + (pw - boxW) / 2, end === 0 ? edge : edge - boxH, boxW, boxH);
    g.strokeRect(px + (pw - sixW) / 2, end === 0 ? edge : edge - sixH, sixW, sixH);

    const spotY = edge + towardsCentre * ph * 0.098;
    g.beginPath();
    g.arc(px + pw / 2, spotY, 4.5, 0, Math.PI * 2);
    g.fillStyle = 'rgba(255, 255, 255, .92)';
    g.fill();

    // the D, clipped to the part outside the penalty area
    g.save();
    g.beginPath();
    const boxEdge = end === 0 ? edge + boxH : edge - boxH;
    g.rect(px, end === 0 ? boxEdge : py, pw, end === 0 ? ph : boxEdge - py);
    g.clip();
    g.beginPath();
    g.arc(px + pw / 2, spotY, centreR, 0, Math.PI * 2);
    g.stroke();
    g.restore();

    for (const side of [0, 1]) {
      const cornerX = side === 0 ? px : px + pw;
      g.beginPath();
      g.arc(cornerX, edge, 16,
        end === 0 ? (side === 0 ? 0 : 0.5 * Math.PI) : (side === 0 ? 1.5 * Math.PI : Math.PI),
        end === 0 ? (side === 0 ? 0.5 * Math.PI : Math.PI) : (side === 0 ? 2 * Math.PI : 1.5 * Math.PI));
      g.stroke();
    }

    drawGoal(g, px + pw / 2, edge, pw * 0.235, m - 8, end === 0 ? -1 : 1);
  }

  g.restore();
}

/**
 * A goal behind the line, with netting. Drawn as a frame plus a fine mesh
 * rather than a filled block, so it reads as a net at any size.
 */
function drawGoal(g, cx, lineY, width, depth, dir) {
  const left = cx - width / 2;
  const top = dir < 0 ? lineY - depth : lineY;
  g.save();

  g.fillStyle = 'rgba(255, 255, 255, .10)';
  g.fillRect(left, top, width, depth);

  g.strokeStyle = 'rgba(255, 255, 255, .55)';
  g.lineWidth = 1;
  const cols = 14;
  const rows = 4;
  for (let i = 1; i < cols; i++) {
    const gx = left + (width / cols) * i;
    g.beginPath();
    g.moveTo(gx, top);
    g.lineTo(gx, top + depth);
    g.stroke();
  }
  for (let i = 1; i < rows; i++) {
    const gy = top + (depth / rows) * i;
    g.beginPath();
    g.moveTo(left, gy);
    g.lineTo(left + width, gy);
    g.stroke();
  }

  // posts and crossbar last, so they sit over the mesh
  g.strokeStyle = '#ffffff';
  g.lineWidth = 4;
  g.lineJoin = 'round';
  g.beginPath();
  g.moveTo(left, lineY);
  g.lineTo(left, dir < 0 ? top : top + depth);
  g.lineTo(left + width, dir < 0 ? top : top + depth);
  g.lineTo(left + width, lineY);
  g.stroke();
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

  const group = GROUP_ABBR[groupOf(spot.pos)];
  const ink = textOn(t.team.color);
  const faint = isLight(t.team.color) ? 'rgba(15,23,42,.62)' : 'rgba(255,255,255,.72)';

  spot.players.forEach((p, i) => {
    const ox = cx + (i - (spot.players.length - 1) / 2) * 40;
    g.save();
    g.shadowColor = 'rgba(0,0,0,.45)';
    g.shadowBlur = 8;
    g.shadowOffsetY = 3;
    g.beginPath();
    g.arc(ox, cy, R, 0, Math.PI * 2);
    g.fillStyle = t.team.color;
    g.fill();
    g.restore();
    g.lineWidth = clash ? 5 : 3;
    g.strokeStyle = clash ? '#ffc247' : outlineOn(t.team.color);
    g.stroke();

    g.textAlign = 'center';
    g.fillStyle = faint;
    g.font = '800 15px "Segoe UI", system-ui, sans-serif';
    g.fillText(group, ox, cy - 5);
    g.fillStyle = ink;
    g.font = '800 26px "Segoe UI", system-ui, sans-serif';
    g.fillText(String(entry.numbers.get(p.id)), ox, cy + 20);
  });

  // name plate — the thing people actually read
  let ny = cy + R + 10;
  for (const [i, p] of spot.players.entries()) {
    const nameText = p.name.toUpperCase();
    // The slot they are filling, with the position they are down as beside it
    // whenever the two differ — the same reading as the board.
    const posText = p.position === spot.pos ? spot.pos : `${spot.pos} (${p.position})`;
    g.font = '800 21px "Segoe UI", system-ui, sans-serif';
    const nameW = g.measureText(nameText).width;
    g.font = '700 16px "Segoe UI", system-ui, sans-serif';
    const posW = g.measureText(posText).width;

    const padX = 16;
    const gapX = 9;
    const boxW = Math.min(nameW + posW + gapX + padX * 2, pw * 0.34);
    const boxH = 34;

    // A light pill, as on the board: dark text on white outreads white on grass.
    g.save();
    g.shadowColor = 'rgba(0,0,0,.4)';
    g.shadowBlur = 6;
    g.shadowOffsetY = 2;
    const pill = g.createLinearGradient(0, ny, 0, ny + boxH);
    pill.addColorStop(0, clash ? '#fff6e0' : '#ffffff');
    pill.addColorStop(1, clash ? '#ffe9b8' : '#e8edf6');
    g.fillStyle = pill;
    roundRect(g, cx - boxW / 2, ny, boxW, boxH, boxH / 2);
    g.fill();
    g.restore();
    if (clash) {
      g.strokeStyle = '#c98a00';
      g.lineWidth = 2;
      g.stroke();
    }

    const inner = boxW - padX * 2;
    g.font = '800 21px "Segoe UI", system-ui, sans-serif';
    const shownName = clip(g, nameText, inner - posW - gapX);
    const shownW = g.measureText(shownName).width;
    const startX = cx - (shownW + gapX + posW) / 2;

    g.textAlign = 'left';
    g.fillStyle = '#0d1526';
    g.fillText(shownName, startX, ny + 23);
    g.font = '700 16px "Segoe UI", system-ui, sans-serif';
    g.fillStyle = clash ? '#8a5c00' : '#5b678a';
    g.fillText(posText, startX + shownW + gapX, ny + 23);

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
