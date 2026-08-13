import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

import express from 'express';
import { Server as SocketServer } from 'socket.io';

import {
  FORMATIONS, DEFAULT_FORMATION, formationOf, POSITIONS,
  inferClosestPosition, clampX, clampY, SNAP_RADIUS, groupOf,
} from './public/formations.js';
import { TEAM_COLORS, isTeamColor } from './public/teams.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, 'data');
const STATE_FILE = path.join(DATA_DIR, 'state.json');
const CONFIG_FILE = path.join(DATA_DIR, 'config.json');

const PORT = Number(process.env.PORT || 3000);
const MAX_USERS = Number(process.env.MAX_USERS || 16);
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const COOKIE_NAME = 'wfl_session';

fs.mkdirSync(DATA_DIR, { recursive: true });

/* ------------------------------------------------------------------ config */
// The access code and the session secret are generated once and kept in
// data/config.json so links stay valid across restarts. Override either with
// env vars (ACCESS_CODE / SESSION_SECRET) when deploying.

function loadConfig() {
  let cfg = {};
  try {
    cfg = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
  } catch {
    /* first run */
  }
  let dirty = false;
  if (!cfg.accessCode) {
    cfg.accessCode = randomCode();
    dirty = true;
  }
  if (!cfg.sessionSecret) {
    cfg.sessionSecret = crypto.randomBytes(32).toString('hex');
    dirty = true;
  }
  if (dirty) fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2));
  return cfg;
}

function randomCode() {
  // Human-friendly: no 0/O/1/I confusion, easy to type from a WhatsApp message.
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(8);
  let out = '';
  for (let i = 0; i < 8; i++) {
    if (i === 4) out += '-';
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}

const fileConfig = loadConfig();
const ACCESS_CODE = String(process.env.ACCESS_CODE || fileConfig.accessCode).trim();
const SECRET = String(process.env.SESSION_SECRET || fileConfig.sessionSecret);
// Rotating the access code invalidates every existing session.
const CODE_VERSION = crypto.createHash('sha256').update(ACCESS_CODE).digest('hex').slice(0, 8);

/* ------------------------------------------------------------------- state */

function defaultState() {
  return {
    rev: 0,
    meta: {
      title: 'Weekly Football',
      date: nextSaturday(),
      time: '07:00',
      venue: '',
    },
    teams: {
      A: { id: 'A', name: 'Red', color: TEAM_COLORS[0].hex, formation: DEFAULT_FORMATION },
      B: { id: 'B', name: 'Blue', color: TEAM_COLORS[3].hex, formation: DEFAULT_FORMATION },
    },
    players: [],
    updatedAt: Date.now(),
    updatedBy: null,
  };
}

function nextSaturday() {
  const d = new Date();
  d.setDate(d.getDate() + ((6 - d.getDay() + 7) % 7 || 7));
  return d.toISOString().slice(0, 10);
}

let state = loadState();

function loadState() {
  try {
    const raw = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    const base = defaultState();
    const merged = {
      ...base,
      ...raw,
      meta: { ...base.meta, ...(raw.meta || {}) },
      teams: {
        A: { ...base.teams.A, ...(raw.teams?.A || {}) },
        B: { ...base.teams.B, ...(raw.teams?.B || {}) },
      },
      players: Array.isArray(raw.players) ? raw.players.map(normalisePlayer).filter(Boolean) : [],
    };
    for (const t of ['A', 'B']) {
      if (!FORMATIONS[merged.teams[t].formation]) merged.teams[t].formation = base.teams[t].formation;
      // Boards saved before the palette existed may hold a shade that is no
      // longer offered; snap those to the nearest palette entry.
      if (!isTeamColor(merged.teams[t].color)) merged.teams[t].color = base.teams[t].color;
    }
    if (migrateSlots(merged.players, merged.teams)) {
      console.log('[state] migrated saved lineup from slots to pitch coordinates');
    }
    return merged;
  } catch {
    return defaultState();
  }
}

function normalisePlayer(p) {
  if (!p || typeof p.name !== 'string') return null;
  const onPitch = Number.isFinite(p.x) && Number.isFinite(p.y);
  return {
    id: String(p.id || newId()),
    name: p.name.slice(0, 40),
    // What they like to play. Separate from `pos`, which is where they actually are.
    preferred: POSITIONS[p.preferred] ? p.preferred : null,
    team: p.team === 'A' || p.team === 'B' ? p.team : null,
    x: onPitch ? clampX(p.x) : null,
    y: onPitch ? clampY(p.y) : null,
    pos: onPitch && POSITIONS[p.pos] ? p.pos : null,
    revision: Number.isInteger(p.revision) ? p.revision : 1,
    addedBy: typeof p.addedBy === 'string' ? p.addedBy : '',
    // carried only long enough for loadState to migrate it away
    slot: typeof p.slot === 'string' ? p.slot : undefined,
  };
}

/**
 * Boards saved by the previous build pinned players to named slots. Coordinates
 * replaced slots, so drop each of those players onto a free anchor instead.
 */
function migrateSlots(players, teams) {
  const needsMigration = players.some((p) => p.slot !== undefined);
  for (const p of players) {
    if (p.slot !== undefined && p.team && p.x == null) {
      const formation = formationOf(teams[p.team].formation);
      const taken = players.filter((o) => o.team === p.team && o.x != null).length;
      const anchor = formation.anchors[taken];
      if (anchor) {
        p.x = anchor.x;
        p.y = anchor.y;
        p.pos = anchor.pos;
      }
    }
    delete p.slot;
  }
  return needsMigration;
}

let saveTimer = null;
function persist() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      const tmp = `${STATE_FILE}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
      fs.renameSync(tmp, STATE_FILE);
    } catch (err) {
      console.error('[persist] failed:', err.message);
    }
  }, 400);
}

function newId() {
  return crypto.randomBytes(8).toString('hex');
}

const normName = (n) => String(n).trim().toLowerCase().replace(/\s+/g, ' ');

/* -------------------------------------------------------------------- auth */

function sign(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const mac = crypto.createHmac('sha256', SECRET).update(body).digest('base64url');
  return `${body}.${mac}`;
}

function verify(token) {
  if (typeof token !== 'string' || !token.includes('.')) return null;
  const idx = token.lastIndexOf('.');
  const body = token.slice(0, idx);
  const mac = token.slice(idx + 1);
  const expected = crypto.createHmac('sha256', SECRET).update(body).digest('base64url');
  const a = Buffer.from(mac);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (payload.cv !== CODE_VERSION) return null;
    if (!payload.t || Date.now() - payload.t > SESSION_TTL_MS) return null;
    return payload;
  } catch {
    return null;
  }
}

function codeMatches(input) {
  const given = crypto.createHash('sha256').update(String(input || '').trim().toUpperCase()).digest();
  const want = crypto.createHash('sha256').update(ACCESS_CODE.toUpperCase()).digest();
  return crypto.timingSafeEqual(given, want);
}

function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

const USER_COLORS = [
  '#ef4444', '#f97316', '#eab308', '#22c55e', '#14b8a6', '#06b6d4',
  '#3b82f6', '#6366f1', '#a855f7', '#ec4899', '#f43f5e', '#84cc16',
  '#0ea5e9', '#8b5cf6', '#d946ef', '#10b981',
];

/* ------------------------------------------------------------------ express */

const app = express();
// Render/Railway/Fly terminate TLS in front of us, so req.secure only tells the
// truth once we trust their forwarding header.
app.set('trust proxy', 1);
app.use(express.json({ limit: '64kb' }));
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));

/** Add Secure once we're actually on HTTPS, so localhost still works over http. */
function sessionCookie(req, value, maxAgeSeconds) {
  const secure = req.secure || req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
  return `${COOKIE_NAME}=${value}; Path=/; HttpOnly; SameSite=Lax${secure}; Max-Age=${maxAgeSeconds}`;
}

app.get('/api/session', (req, res) => {
  const user = verify(parseCookies(req.headers.cookie)[COOKIE_NAME]);
  res.json({ ok: !!user, user: user ? { id: user.u, name: user.n, color: user.c } : null, maxUsers: MAX_USERS });
});

app.post('/api/login', (req, res) => {
  const name = String(req.body?.name || '').trim().slice(0, 24);
  const code = String(req.body?.code || '');
  if (name.length < 2) return res.status(400).json({ error: 'Enter your name (at least 2 characters).' });
  if (!codeMatches(code)) return res.status(401).json({ error: 'That access code is not right.' });

  const uid = newId();
  const payload = {
    u: uid,
    n: name,
    c: USER_COLORS[crypto.randomBytes(1)[0] % USER_COLORS.length],
    cv: CODE_VERSION,
    t: Date.now(),
  };
  res.setHeader('Set-Cookie', sessionCookie(req, sign(payload), SESSION_TTL_MS / 1000));
  res.json({ ok: true, user: { id: uid, name, color: payload.c } });
});

app.post('/api/logout', (req, res) => {
  res.setHeader('Set-Cookie', sessionCookie(req, '', 0));
  res.json({ ok: true });
});

const server = http.createServer(app);
const io = new SocketServer(server, { path: '/socket.io' });

/* ---------------------------------------------------------------- presence */

/** socket.id -> { uid, name, color } */
const online = new Map();

function presenceList() {
  const byUid = new Map();
  for (const u of online.values()) {
    const existing = byUid.get(u.uid);
    if (existing) existing.tabs += 1;
    else byUid.set(u.uid, { id: u.uid, name: u.name, color: u.color, tabs: 1 });
  }
  return [...byUid.values()];
}

function broadcastPresence() {
  io.emit('presence', { users: presenceList(), max: MAX_USERS });
}

function broadcastState(actorName) {
  state.rev += 1;
  state.updatedAt = Date.now();
  state.updatedBy = actorName || null;
  io.emit('state', state);
  persist();
}

/* --------------------------------------------------------------- mutations */

function findPlayer(id) {
  return state.players.find((p) => p.id === id) || null;
}

const onPitch = (teamId) => state.players.filter((p) => p.team === teamId && p.x != null);

/**
 * A new formation moves the anchors, so everyone standing on that pitch may now
 * be closest to a different position. Their coordinates don't change — only the
 * name for where they're standing.
 */
function reinferPositions(teamId) {
  const formation = formationOf(state.teams[teamId].formation);
  for (const p of onPitch(teamId)) {
    p.pos = inferClosestPosition(formation, p.x, p.y).pos;
  }
}

const OPS = {
  'player:add'(op, user) {
    const name = String(op.name || '').trim().replace(/\s+/g, ' ').slice(0, 40);
    if (name.length < 2) throw new Error('Player name is too short.');
    if (state.players.length >= 60) throw new Error('Squad limit reached (60 players).');
    if (state.players.some((p) => normName(p.name) === normName(name))) {
      throw new Error(`"${name}" is already on the list.`);
    }
    state.players.push({
      id: newId(),
      name,
      preferred: POSITIONS[op.preferred] ? op.preferred : null,
      team: null,
      x: null,
      y: null,
      pos: null,
      revision: 1,
      addedBy: user.name,
    });
  },

  /** Undo for a removal: put the player back exactly as they were. */
  'player:restore'(op) {
    const p = normalisePlayer(op.player);
    if (!p) throw new Error('Nothing to restore.');
    delete p.slot;
    if (state.players.some((o) => normName(o.name) === normName(p.name))) {
      throw new Error(`"${p.name}" is already on the list.`);
    }
    if (p.team && p.x != null && onPitch(p.team).length >= formationOf(state.teams[p.team].formation).size) {
      p.x = null;
      p.y = null;
      p.pos = null;
    }
    state.players.push(p);
  },

  'player:rename'(op) {
    const p = findPlayer(op.id);
    if (!p) throw new Error('That player is gone.');
    const name = String(op.name || '').trim().replace(/\s+/g, ' ').slice(0, 40);
    if (name.length < 2) throw new Error('Player name is too short.');
    if (state.players.some((o) => o.id !== p.id && normName(o.name) === normName(name))) {
      throw new Error(`"${name}" is already on the list.`);
    }
    p.name = name;
  },

  'player:position'(op) {
    const p = findPlayer(op.id);
    if (!p) throw new Error('That player is gone.');
    if (op.preferred !== null && !POSITIONS[op.preferred]) throw new Error('Unknown position.');
    p.preferred = op.preferred;
  },

  'player:remove'(op) {
    const p = findPlayer(op.id);
    if (!p) throw new Error('That player is gone.');
    state.players = state.players.filter((o) => o.id !== op.id);
    return { removed: p };
  },

  /** Send a player to a team's bench, or back to the squad list when team is null. */
  'player:assign'(op) {
    const p = findPlayer(op.id);
    if (!p) throw new Error('That player is gone.');
    p.team = op.team === 'A' || op.team === 'B' ? op.team : null;
    p.x = null;
    p.y = null;
    p.pos = null;
    p.revision += 1;
  },

  /**
   * Drop a player anywhere on a team's pitch. Their football position is worked
   * out from where they landed, and a drop close to an anchor settles onto it.
   */
  'player:place'(op) {
    const p = findPlayer(op.id);
    if (!p) throw new Error('That player is gone.');

    const team = op.team === 'A' || op.team === 'B' ? op.team : null;
    if (!team) throw new Error('Unknown team.');
    if (!Number.isFinite(op.x) || !Number.isFinite(op.y)) throw new Error('That drop went off the pitch.');

    const formation = formationOf(state.teams[team].formation);
    const alreadyThere = p.team === team && p.x != null;
    if (!alreadyThere && onPitch(team).length >= formation.size) {
      throw new Error(`${state.teams[team].name} already has ${formation.size} players on the pitch.`);
    }

    let x = clampX(op.x);
    let y = clampY(op.y);
    const near = inferClosestPosition(formation, x, y);
    if (near.distance <= SNAP_RADIUS) {
      x = near.anchor.x;
      y = near.anchor.y;
    }

    p.team = team;
    p.x = x;
    p.y = y;
    p.pos = near.pos;
    p.revision += 1;
  },

  'team:set'(op) {
    const t = state.teams[op.team];
    if (!t) throw new Error('Unknown team.');
    if (typeof op.name === 'string') {
      const name = op.name.trim().slice(0, 24);
      if (name.length < 1) throw new Error('Team name cannot be empty.');
      t.name = name;
    }
    if (typeof op.color === 'string') {
      if (!isTeamColor(op.color)) throw new Error('That is not one of the team colours.');
      const other = op.team === 'A' ? state.teams.B : state.teams.A;
      if (other.color.toLowerCase() === op.color.toLowerCase()) {
        throw new Error(`${other.name} is already wearing that — the two sides need different colours.`);
      }
      t.color = op.color.toLowerCase();
    }
    if (typeof op.formation === 'string') {
      if (!FORMATIONS[op.formation]) throw new Error('Unknown formation.');
      const formation = formationOf(op.formation);
      const standing = onPitch(op.team);
      if (standing.length > formation.size) {
        throw new Error(
          `${t.name} has ${standing.length} players on the pitch — ${formation.sideLabel} only holds ${formation.size}.`,
        );
      }
      t.formation = op.formation;
      reinferPositions(op.team);
    }
  },

  'meta:set'(op) {
    for (const key of ['title', 'date', 'time', 'venue']) {
      if (typeof op[key] === 'string') state.meta[key] = op[key].slice(0, 80);
    }
  },

  /** Put waiting players onto free anchors, preferred position first. */
  'lineup:auto'() {
    const pool = state.players.filter((p) => p.x == null);
    if (!pool.length) throw new Error('Everyone is already on a pitch.');

    // Free anchors per team: the ones nobody is standing on yet.
    const byTeam = {};
    for (const teamId of ['A', 'B']) {
      const formation = formationOf(state.teams[teamId].formation);
      const remaining = {};
      for (const p of onPitch(teamId)) remaining[p.pos] = (remaining[p.pos] ?? 0) + 1;
      byTeam[teamId] = formation.anchors.filter((anchor) => {
        if (remaining[anchor.pos] > 0) { remaining[anchor.pos] -= 1; return false; }
        return true;
      }).map((anchor) => ({ teamId, anchor }));
    }
    if (!byTeam.A.length && !byTeam.B.length) throw new Error('There are no free spots on either pitch.');

    // Alternate sides so the two teams fill up evenly.
    const queue = [];
    let flip = 0;
    while (byTeam.A.length || byTeam.B.length) {
      const side = flip++ % 2 === 0 ? 'A' : 'B';
      const next = byTeam[side].shift() || byTeam[side === 'A' ? 'B' : 'A'].shift();
      if (next) queue.push(next);
    }

    const used = new Set();
    const pick = (test) => {
      const found = pool.find((p) => !used.has(p.id) && test(p));
      if (found) used.add(found.id);
      return found;
    };

    for (const { teamId, anchor } of queue) {
      const wantGroup = groupOf(anchor.pos);
      const p =
        pick((x) => x.preferred === anchor.pos) ||
        pick((x) => x.preferred && groupOf(x.preferred) === wantGroup) ||
        pick((x) => wantGroup !== 'goalkeeper' && x.preferred !== 'GK') ||
        pick(() => true);
      if (!p) break;
      p.team = teamId;
      p.x = anchor.x;
      p.y = anchor.y;
      p.pos = anchor.pos;
      p.revision += 1;
    }
  },

  /** Clear both pitches, keep the squad. */
  'lineup:clear'() {
    for (const p of state.players) {
      p.team = null;
      p.x = null;
      p.y = null;
      p.pos = null;
      p.revision += 1;
    }
  },

  /** Wipe everything back to an empty week. */
  'board:reset'() {
    const fresh = defaultState();
    fresh.rev = state.rev;
    fresh.meta.title = state.meta.title;
    fresh.teams.A = { ...state.teams.A };
    fresh.teams.B = { ...state.teams.B };
    state = fresh;
  },
};

/* ------------------------------------------------------------------ sockets */

io.use((socket, next) => {
  const user = verify(parseCookies(socket.handshake.headers.cookie)[COOKIE_NAME]);
  if (!user) return next(new Error('unauthorised'));
  socket.data.user = { uid: user.u, name: user.n, color: user.c };
  next();
});

io.on('connection', (socket) => {
  const user = socket.data.user;

  const distinctOthers = new Set([...online.values()].map((u) => u.uid));
  if (!distinctOthers.has(user.uid) && distinctOthers.size >= MAX_USERS) {
    socket.emit('full', { max: MAX_USERS });
    socket.disconnect(true);
    return;
  }

  online.set(socket.id, user);
  socket.emit('welcome', { user: { id: user.uid, name: user.name, color: user.color }, max: MAX_USERS });
  socket.emit('state', state);
  broadcastPresence();

  socket.on('op', (op, ack) => {
    const handler = OPS[op?.type];
    if (!handler) {
      if (typeof ack === 'function') ack({ error: 'Unknown action.' });
      return;
    }
    try {
      const result = handler(op, user) || {};
      broadcastState(user.name);
      if (typeof ack === 'function') ack({ ok: true, rev: state.rev, ...result });
    } catch (err) {
      if (typeof ack === 'function') ack({ error: err.message });
      // Re-sync the caller so a rejected optimistic update cannot stick.
      socket.emit('state', state);
    }
  });

  // Miro-style live pointers. Fire-and-forget, never persisted.
  socket.on('cursor', (c) => {
    if (!c || typeof c.x !== 'number' || typeof c.y !== 'number') return;
    socket.broadcast.emit('cursor', {
      id: user.uid,
      name: user.name,
      color: user.color,
      x: c.x,
      y: c.y,
      pane: String(c.pane || '').slice(0, 16),
    });
  });

  // Ephemeral drag preview so others watch the marker move. Never persisted —
  // only the drop that ends the drag becomes a real change.
  socket.on('drag', (d) => {
    if (!d || !Number.isFinite(d.x) || !Number.isFinite(d.y)) return;
    socket.broadcast.emit('drag', {
      playerId: typeof d.playerId === 'string' ? d.playerId : null,
      team: d.team === 'A' || d.team === 'B' ? d.team : null,
      x: clampX(d.x),
      y: clampY(d.y),
      pos: POSITIONS[d.pos] ? d.pos : null,
      by: user.uid,
    });
  });

  socket.on('grab', (g) => {
    socket.broadcast.emit('grab', {
      id: user.uid,
      name: user.name,
      color: user.color,
      playerId: g && typeof g.playerId === 'string' ? g.playerId : null,
    });
  });

  socket.on('disconnect', () => {
    online.delete(socket.id);
    socket.broadcast.emit('grab', { id: user.uid, playerId: null });
    broadcastPresence();
  });
});

server.listen(PORT, () => {
  const line = '─'.repeat(52);
  console.log(`\n${line}`);
  console.log('  Weekly Football Lineup is running');
  console.log(`  Local:       http://localhost:${PORT}`);
  console.log(`  Access code: ${ACCESS_CODE}`);
  console.log(`  Capacity:    ${MAX_USERS} people at once`);
  console.log(`${line}\n  Share the URL + access code in your group chat.\n`);
});
