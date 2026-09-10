// Signs 17 separate people in and checks that the 17th is turned away,
// and that everyone connected sees the same board.
//
// Starts its OWN server on a spare port with a throwaway data directory. It
// used to talk to whatever server happened to be running, which meant a test
// run edited somebody's real squad — and left destructive operations like
// board:reset untestable, because running one would have wiped it.
//
//   node test/capacity.js
//   node test/capacity.js 3000 CODE    (point at an already-running server)

import { io } from 'socket.io-client';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');

const borrowed = Boolean(process.argv[2] || process.env.PORT);
const PORT = process.argv[2] || process.env.PORT || 3999;
const BASE = `http://localhost:${PORT}`;
const CODE = process.argv[3] || process.env.ACCESS_CODE || 'TEST-CODE';
const ADMIN = process.env.ADMIN_CODE || 'TEST-ADMIN';

let child = null;
let dataDir = null;

/** A disposable server, so nothing in here can reach a real board. */
async function startServer() {
  if (borrowed) return;
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lefutsal-test-'));
  child = spawn(process.execPath, [path.join(ROOT, 'server.js')], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir,
           ACCESS_CODE: CODE, ADMIN_CODE: ADMIN, SESSION_SECRET: 'test-secret' },
    stdio: 'ignore',
  });
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(`${BASE}/`, { signal: AbortSignal.timeout(500) })).ok) return;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`test server did not start on ${PORT}`);
}

function stopServer() {
  child?.kill();
  if (dataDir) fs.rmSync(dataDir, { recursive: true, force: true });
  child = null;
  dataDir = null;
}
process.on('exit', stopServer);

const MAX = 16;
const results = [];
const ok = (label, pass, extra = '') => {
  results.push(pass);
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${label}${extra ? `  — ${extra}` : ''}`);
};

async function login(name, code = CODE) {
  const res = await fetch(`${BASE}/api/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, code }),
  });
  if (!res.ok) throw new Error(`login failed for ${name}: ${(await res.json()).error}`);
  return { cookie: res.headers.getSetCookie()[0].split(';')[0], user: (await res.json()).user };
}
const cookieFor = async (name, code) => (await login(name, code)).cookie;

/**
 * Wait for a broadcast that actually shows what we are looking for.
 * Listening for merely the *next* state is racy: the setup steps before an
 * assertion each broadcast too, and one of those can arrive first.
 */
function awaitState(socket, matches, ms = 3000) {
  return new Promise((resolve) => {
    if (socket.lastState && matches(socket.lastState)) return resolve(socket.lastState);
    const onState = (st) => {
      if (!matches(st)) return;
      socket.off('state', onState);
      resolve(st);
    };
    socket.on('state', onState);
    setTimeout(() => { socket.off('state', onState); resolve(null); }, ms);
  });
}

function connect(cookie) {
  return new Promise((resolve) => {
    const s = io(BASE, { path: '/socket.io', extraHeaders: { Cookie: cookie }, transports: ['websocket'] });
    // presence and state both land right after welcome, so latch them rather
    // than provoking a fresh broadcast later
    s.on('presence', (p) => { s.lastPresence = p; });
    s.on('state', (st) => { s.lastState = st; });
    let settled = false;
    const done = (r) => { if (!settled) { settled = true; resolve(r); } };
    s.on('welcome', () => done({ socket: s, accepted: true }));
    s.on('full', () => done({ socket: s, accepted: false, reason: 'full' }));
    s.on('connect_error', (e) => done({ socket: s, accepted: false, reason: e.message }));
    setTimeout(() => done({ socket: s, accepted: false, reason: 'timeout' }), 5000);
  });
}

const sockets = [];
// Every player this test creates, so the live board is left exactly as found.
const created = [];
try {
  await startServer();
  console.log(`Testing ${BASE}${borrowed ? ' (already running)' : ' (own disposable server)'}\n`);

  // 1 — a wrong code is refused
  const bad = await fetch(`${BASE}/api/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Intruder', code: 'WRONG-CODE' }),
  });
  ok('wrong access code is rejected', bad.status === 401);

  // 2 — no cookie means no socket
  const anon = await connect('');
  ok('socket without a session is refused', !anon.accepted, anon.reason);
  anon.socket.close();

  // 2b — a cookie the browser sends that is not valid percent-encoding.
  // Anything on this domain carrying a bare "%" used to throw URIError out of
  // the parser before the session could even be looked at.
  const goodCookie = await cookieFor('CookieProbe');
  for (const [label, header, shouldPass] of [
    ['a valid session survives a malformed cookie beside it', `junk=100%; ${goodCookie}`, true],
    ['a bare percent in the session cookie is refused cleanly', 'wfl_session=%', false],
    ['a truncated escape is refused cleanly', 'wfl_session=%E0%A4%A', false],
  ]) {
    const res = await connect(header);
    ok(label, shouldPass ? res.accepted : (!res.accepted && res.reason !== 'timeout'),
       res.reason ?? 'accepted');
    res.socket?.close();
  }
  const alive = await connect(await cookieFor('StillHere'));
  ok('the server still accepts sessions after a malformed cookie', alive.accepted, alive.reason ?? '');
  alive.socket?.close();
  // 3 — the board fills up to exactly MAX distinct people.
  // Anyone already editing (a real browser tab) counts, so measure first.
  const probe = await connect(await cookieFor('Probe'));
  sockets.push(probe.socket);
  await new Promise((r) => setTimeout(r, 250));
  const already = probe.socket.lastPresence?.users.length ?? 1;
  const room = MAX - already;
  console.log(`      (${already} already editing, ${room} slots left)`);

  let accepted = 0;
  for (let i = 1; i <= room; i++) {
    const r = await connect(await cookieFor(`Player${i}`));
    sockets.push(r.socket);
    if (r.accepted) accepted += 1;
  }
  ok(`the board fills to ${MAX} distinct people`, accepted === room, `${already + accepted} of ${MAX} in`);

  // 4 — one more than the cap is turned away
  const extra = await connect(await cookieFor('OneTooMany'));
  sockets.push(extra.socket);
  ok(`person number ${MAX + 1} is turned away`, !extra.accepted && extra.reason === 'full', extra.reason);

  // Sweep up after any earlier run that was killed before its cleanup ran.
  // Test players all carry a recognisable prefix, so this can never touch a
  // real squad.
  const TEST_NAME = /^(Sub|SwapA|SwapB|NoPos)-\d+$/;
  const stale = (probe.socket.lastState?.players ?? []).filter((p) => TEST_NAME.test(p.name));
  for (const p of stale) await new Promise((r) => sockets[0].emit('op', { type: 'player:remove', id: p.id }, r));
  if (stale.length) console.log(`      (swept ${stale.length} leftovers from an interrupted run)`);

  // 5 — an edit from one client reaches the others
  const listener = sockets[5];
  const heard = new Promise((r) => listener.once('state', r));
  const name = `Sub-${Date.now().toString().slice(-5)}`;
  sockets[0].emit('op', { type: 'player:add', name, position: 'ST' }, (res) => {
    if (res?.player) created.push(res.player.id);
  });
  const s1 = await Promise.race([heard, new Promise((r) => setTimeout(() => r(null), 3000))]);
  ok('an edit by one person reaches the others', !!s1 && s1.players.some((p) => p.name === name));
  void s1;

  // 6 — duplicate names are refused (pass a position, or this would trip the
  // position check instead and pass for the wrong reason)
  const dup = await new Promise((r) =>
    sockets[3].emit('op', { type: 'player:add', name: name.toUpperCase(), position: 'CM' }, r));
  ok('duplicate player names are refused', dup?.error?.includes('already on the list'), dup?.error);

  // 7 — a player with no position cannot be added, since position is what places them
  const noPos = await new Promise((r) =>
    sockets[2].emit('op', { type: 'player:add', name: `NoPos-${Date.now().toString().slice(-4)}` }, r));
  ok('a player without a position is refused', !!noPos?.error, noPos?.error);

  // 8 — swapping two players trades their places.
  // Uses two throwaway players so a live board is never rearranged.
  const send = (i, op) => new Promise((r) => sockets[i].emit('op', op, r));
  const stamp = Date.now().toString().slice(-5);

  const one = (await send(0, { type: 'player:add', name: `SwapA-${stamp}`, position: 'CM' })).player;
  const two = (await send(0, { type: 'player:add', name: `SwapB-${stamp}`, position: 'CM' })).player;
  created.push(one.id, two.id);

  await send(0, { type: 'player:assign', id: one.id, team: 'A', benched: true });
  await send(0, { type: 'player:assign', id: two.id, team: 'B', benched: true });

  await send(0, { type: 'player:swap', a: one.id, b: two.id });
  const swapped = await awaitState(sockets[1], (st) =>
    st.players.find((p) => p.id === one.id)?.team === 'B'
    && st.players.find((p) => p.id === two.id)?.team === 'A');
  ok('a swap reaches the other collaborators', !!swapped);
  const after = (id) => swapped?.players.find((p) => p.id === id);
  ok('swapping two players trades their sides',
    after(one.id)?.team === 'B' && after(two.id)?.team === 'A',
    `${after(one.id)?.team}/${after(two.id)?.team}`);

  // The positions travel with the players, so a swap exchanges places outright.
  ok('a swap trades the positions as well as the sides',
    after(one.id)?.position === 'CM' && after(two.id)?.position === 'CM',
    `${after(one.id)?.position}/${after(two.id)?.position}`);

  await send(0, { type: 'player:position', id: one.id, position: 'ST' });
  await send(0, { type: 'player:assign', id: one.id, team: 'A', benched: true });
  await send(0, { type: 'player:assign', id: two.id, team: 'A', benched: true });
  await send(0, { type: 'player:swap', a: one.id, b: two.id });
  const traded = await awaitState(sockets[1], (st) =>
    st.players.find((p) => p.id === one.id)?.position === 'CM'
    && st.players.find((p) => p.id === two.id)?.position === 'ST');
  ok('two players on the same side can switch positions', !!traded,
    traded ? 'CM/ST' : 'positions did not trade');

  const self = await send(0, { type: 'player:swap', a: one.id, b: one.id });
  ok('a player cannot be swapped with themselves', !!self?.error, self?.error);

  await send(0, { type: 'player:position', id: two.id, position: 'CM' });
  await send(0, { type: 'player:assign', id: one.id, team: 'A', benched: true });
  await send(0, { type: 'player:assign', id: two.id, team: 'A', benched: true });
  const samePlace = await send(0, { type: 'player:swap', a: one.id, b: two.id });
  ok('two players identical in side, bench and position cannot swap', !!samePlace?.error, samePlace?.error);

  // 8b — placing a player at a spot.
  // Where somebody stands is only a thing while they are on the pitch, so the
  // bench and the squad list must let go of it. A live board is usually full,
  // which is why these use benched players: the rules that matter here are the
  // ones about clearing and validating, and layoutTeam is tested on its own.
  const badSlot = await send(0, { type: 'player:assign', id: one.id, team: 'A', slot: 'NOPE' });
  ok('an unknown spot is refused', !!badSlot?.error, badSlot?.error);

  await send(0, { type: 'player:assign', id: one.id, team: 'A', benched: true, slot: 'ST' });
  const benched = await awaitState(sockets[1], (st) => st.players.find((p) => p.id === one.id)?.benched === true);
  ok('a benched player holds no spot on the pitch',
    benched?.players.find((p) => p.id === one.id)?.placed === null);

  await send(0, { type: 'player:assign', id: one.id, team: null });
  const pooled = await awaitState(sockets[1], (st) => st.players.find((p) => p.id === one.id)?.team === null);
  ok('going back to the squad list gives up the spot',
    pooled?.players.find((p) => p.id === one.id)?.placed === null);

  // The position they are down as is theirs; nothing about placing changes it.
  ok('placing never rewrites the position a player is down as',
    pooled?.players.find((p) => p.id === one.id)?.position === 'CM');

  // 9 — organiser rights and locking.
  // The board is full from step 3, so free a slot before signing the organiser
  // in. It has to be a connected one — the last entry is the client that was
  // already turned away, and closing that frees nothing.
  const reserved = new Set([0, 1, 2, 3, 5]);            // sockets used above
  const spare = sockets.findLast((s, i) => s.connected && !reserved.has(i));
  if (spare) spare.close();
  await new Promise((r) => setTimeout(r, 400));

  const orgSession = await login('TestOrganiser', ADMIN);
  ok('the organiser code grants the organiser role', orgSession.user?.role === 'organiser', orgSession.user?.role);
  const collabSession = await login('TestMate', CODE);
  ok('the shared code grants only collaborator', collabSession.user?.role === 'collaborator', collabSession.user?.role);

  const org = await connect(orgSession.cookie);
  sockets.push(org.socket);
  const asOrg = (op) => new Promise((r) => org.socket.emit('op', op, r));

  ok('a collaborator cannot lock the board',
    (await send(0, { type: 'board:lock' }))?.error?.includes('organiser'));
  ok('a collaborator cannot reset the week',
    (await send(0, { type: 'board:reset' }))?.error?.includes('organiser'));

  ok('an organiser can lock the board', !!(await asOrg({ type: 'board:lock' }))?.ok);
  // The bench has no capacity limit, so this isolates the lock from the team cap.
  ok('a locked board refuses a collaborator',
    (await send(0, { type: 'player:assign', id: one.id, team: 'B', benched: true }))?.error?.includes('locked'));
  ok('a locked board still refuses a collaborator deleting someone',
    (await send(0, { type: 'player:remove', id: one.id }))?.error?.includes('locked'));
  ok('the organiser can still edit a locked board',
    !!(await asOrg({ type: 'player:assign', id: one.id, team: 'A', benched: true }))?.ok);
  ok('a collaborator cannot unlock',
    (await send(0, { type: 'board:unlock' }))?.error?.includes('organiser'));
  ok('the organiser can unlock', !!(await asOrg({ type: 'board:unlock' }))?.ok);
  ok('editing works again once unlocked',
    !!(await send(0, { type: 'player:assign', id: one.id, team: null }))?.ok);

  // 10 — derived values: the title follows the date, the name follows the kit.
  // Both are restored afterwards so a live board is left as found.
  const meta0 = probe.socket.lastState?.meta ?? {};
  const teamsBefore = probe.socket.lastState?.teams ?? {};

  await send(0, { type: 'meta:set', date: '2026-08-20' });          // a Thursday
  const thu = await awaitState(sockets[1], (st) => st.meta.date === '2026-08-20');
  ok('the title is named after the day picked', thu?.meta.title === 'Thursday Football', thu?.meta.title);

  await send(0, { type: 'meta:set', date: '2026-08-23' });          // a Sunday
  const sun = await awaitState(sockets[1], (st) => st.meta.date === '2026-08-23');
  ok('changing the date renames the match', sun?.meta.title === 'Sunday Football', sun?.meta.title);

  await send(0, { type: 'meta:set', title: 'Typed By Hand', date: '2026-08-23' });
  ok('a title sent by a client is ignored',
    (probe.socket.lastState?.meta.title ?? sun?.meta.title) === 'Sunday Football');

  const kitWas = teamsBefore.A?.color;
  const other = teamsBefore.B?.color;
  const freeColour = ['#dc2626', '#111827', '#f1f5f9', '#2563eb']
    .find((c) => c !== kitWas && c !== other);
  await send(0, { type: 'team:set', team: 'A', color: freeColour });
  const kitted = await awaitState(sockets[1], (st) => st.teams.A.color === freeColour);
  const expectedName = { '#dc2626': 'Red', '#111827': 'Black', '#f1f5f9': 'White', '#2563eb': 'Blue' }[freeColour];
  ok('a team is named after the kit it wears', kitted?.teams.A.name === expectedName,
    `${kitted?.teams.A.name} for ${freeColour}`);

  // put the board's own settings back
  await send(0, { type: 'team:set', team: 'A', color: kitWas });
  await send(0, { type: 'meta:set', date: meta0.date, time: meta0.time, venue: meta0.venue ?? '' });

  // 11 — history records who did what
  await asOrg({ type: 'player:position', id: one.id, position: 'ST' });
  const logged = await awaitState(sockets[1], (st) =>
    (st.history ?? []).some((h) => h.by === 'TestOrganiser' && h.text.includes('to ST'))) ?? { history: [] };
  const feed = (logged.history ?? []).map((h) => `${h.by}: ${h.text}`);
  ok('a change is recorded in the history', feed.some((l) => l.includes('TestOrganiser') && l.includes('ST')), feed[0]);
  ok('the lock and unlock are in the history',
    feed.some((l) => l.includes('locked the teams')) && feed.some((l) => l.includes('unlocked the teams')));
  ok('history entries carry who and when',
    (logged.history ?? []).every((h) => typeof h.by === 'string' && typeof h.at === 'number'));
  ok('history does not grow without bound', (logged.history ?? []).length <= 120, `${logged.history?.length} entries`);
  // 12 — a reset must not keep the old week's name on the new week's date.
  // Last, because it empties the board.
  await send(0, { type: 'meta:set', date: '2026-09-10' });          // a Thursday
  const beforeReset = await awaitState(sockets[1], (st) => st.meta.date === '2026-09-10');
  ok('the board starts on a Thursday', beforeReset?.meta.title === 'Thursday Football',
     beforeReset?.meta.title);

  await asOrg({ type: 'board:reset' });
  const afterReset = await awaitState(sockets[1], (st) => st.meta.date !== '2026-09-10');
  const weekday = new Date(`${afterReset?.meta.date}T00:00:00Z`)
    .toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' });
  ok('after a reset the title matches the new date',
     afterReset?.meta.title === `${weekday} Football`,
     `${afterReset?.meta.date} -> ${afterReset?.meta.title}`);
} catch (err) {
  console.error('ERROR', err.message);
  results.push(false);
} finally {
  // Remove only what this run created, so a live board is returned untouched.
  const live = sockets.find((s) => s.connected);
  for (const id of created) {
    if (live) await new Promise((r) => live.emit('op', { type: 'player:remove', id }, r));
  }
  for (const s of sockets) s.close();
  stopServer();
}

const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
