// Signs 17 separate people in and checks that the 17th is turned away,
// and that everyone connected sees the same board.
//
//   node test/capacity.js            (server must already be running)
//   node test/capacity.js 3000 CODE

import { io } from 'socket.io-client';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.argv[2] || process.env.PORT || 3000;
const BASE = `http://localhost:${PORT}`;
const CODE = process.argv[3]
  || process.env.ACCESS_CODE
  || JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'config.json'), 'utf8')).accessCode;

const MAX = 16;
const results = [];
const ok = (label, pass, extra = '') => {
  results.push(pass);
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${label}${extra ? `  — ${extra}` : ''}`);
};

async function login(name) {
  const res = await fetch(`${BASE}/api/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, code: CODE }),
  });
  if (!res.ok) throw new Error(`login failed for ${name}: ${(await res.json()).error}`);
  return res.headers.getSetCookie()[0].split(';')[0];
}

function connect(cookie) {
  return new Promise((resolve) => {
    const s = io(BASE, { path: '/socket.io', extraHeaders: { Cookie: cookie }, transports: ['websocket'] });
    // presence lands immediately after welcome, so latch it rather than await it
    s.on('presence', (p) => { s.lastPresence = p; });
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
  console.log(`Testing ${BASE} with access code ${CODE}\n`);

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

  // 3 — the board fills up to exactly MAX distinct people.
  // Anyone already editing (a real browser tab) counts, so measure first.
  const probe = await connect(await login('Probe'));
  sockets.push(probe.socket);
  await new Promise((r) => setTimeout(r, 250));
  const already = probe.socket.lastPresence?.users.length ?? 1;
  const room = MAX - already;
  console.log(`      (${already} already editing, ${room} slots left)`);

  let accepted = 0;
  for (let i = 1; i <= room; i++) {
    const r = await connect(await login(`Player${i}`));
    sockets.push(r.socket);
    if (r.accepted) accepted += 1;
  }
  ok(`the board fills to ${MAX} distinct people`, accepted === room, `${already + accepted} of ${MAX} in`);

  // 4 — one more than the cap is turned away
  const extra = await connect(await login('OneTooMany'));
  sockets.push(extra.socket);
  ok(`person number ${MAX + 1} is turned away`, !extra.accepted && extra.reason === 'full', extra.reason);

  // 5 — an edit from one client reaches the others
  const listener = sockets[5];
  const heard = new Promise((r) => listener.once('state', r));
  const name = `Sub-${Date.now().toString().slice(-5)}`;
  sockets[0].emit('op', { type: 'player:add', name, position: 'ST' }, (res) => {
    if (res?.player) created.push(res.player.id);
  });
  const s1 = await Promise.race([heard, new Promise((r) => setTimeout(() => r(null), 3000))]);
  ok('an edit by one person reaches the others', !!s1 && s1.players.some((p) => p.name === name));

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

  const swapped = await new Promise((r) => {
    sockets[1].once('state', r);
    sockets[0].emit('op', { type: 'player:swap', a: one.id, b: two.id });
  });
  const after = (id) => swapped.players.find((p) => p.id === id);
  ok('swapping two players trades their sides',
    after(one.id).team === 'B' && after(two.id).team === 'A',
    `${after(one.id).team}/${after(two.id).team}`);
  ok('a swap reaches the other collaborators', !!swapped);

  const self = await send(0, { type: 'player:swap', a: one.id, b: one.id });
  ok('a player cannot be swapped with themselves', !!self?.error, self?.error);

  await send(0, { type: 'player:assign', id: one.id, team: 'A', benched: true });
  await send(0, { type: 'player:assign', id: two.id, team: 'A', benched: true });
  const samePlace = await send(0, { type: 'player:swap', a: one.id, b: two.id });
  ok('swapping two players already in the same place is refused', !!samePlace?.error, samePlace?.error);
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
}

const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
