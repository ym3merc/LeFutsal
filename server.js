import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

import express from 'express';
import { Server as SocketServer } from 'socket.io';

import { FORMATIONS, DEFAULT_FORMATION, formationOf, POSITIONS } from './public/formations.js';
import { TEAM_COLORS, isTeamColor, colorName } from './public/teams.js';
import { createStore } from './storage.js';
import { createFeeds } from './feeds.js';
import { createFplBoard } from './fpl.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Overridable so a test run gets its own throwaway board instead of borrowing
// whichever one this machine happens to be using.
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const STATE_FILE = path.join(DATA_DIR, 'state.json');
const CONFIG_FILE = path.join(DATA_DIR, 'config.json');

const PORT = Number(process.env.PORT || 3000);
// Live scores need a token from football-data.org. Without one the scores card
// stays off and everything else carries on exactly as before.
const FOOTBALL_API_KEY = String(process.env.FOOTBALL_API_KEY || '').trim();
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
  if (!cfg.adminCode) {
    cfg.adminCode = randomCode();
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
// A second code that grants organiser rights: locking the board, resetting the
// week, removing the game. Everyone else edits but cannot destroy.
const ADMIN_CODE = String(process.env.ADMIN_CODE || fileConfig.adminCode).trim();
const SECRET = String(process.env.SESSION_SECRET || fileConfig.sessionSecret);
// Deliberately keyed on the shared code alone. Folding the organiser code in
// here would sign the whole group out every time it changed — and on a host with
// an ephemeral disk an unset ADMIN_CODE is regenerated on every restart, which
// would have meant everyone re-entering the code after each redeploy.
// To force organiser sessions to expire, rotate SESSION_SECRET.
const CODE_VERSION = crypto.createHash('sha256').update(ACCESS_CODE).digest('hex').slice(0, 8);

/* ------------------------------------------------------------------- state */

function defaultState() {
  const date = nextSaturday();
  return {
    rev: 0,
    meta: {
      title: titleForDate(date),
      date,
      time: '07:00',
      venue: '',
    },
    teams: {
      A: { id: 'A', name: colorName(TEAM_COLORS[0].hex), color: TEAM_COLORS[0].hex, formation: DEFAULT_FORMATION },
      B: { id: 'B', name: colorName(TEAM_COLORS[3].hex), color: TEAM_COLORS[3].hex, formation: DEFAULT_FORMATION },
    },
    players: [],
    locked: false,
    history: [],
    updatedAt: Date.now(),
    updatedBy: null,
  };
}

/** Keep the feed useful without letting it grow without bound. */
const HISTORY_LIMIT = 120;

function nextSaturday() {
  const d = new Date();
  d.setDate(d.getDate() + ((6 - d.getDay() + 7) % 7 || 7));
  return d.toISOString().slice(0, 10);
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/**
 * The match title follows the date — pick Thursday and it reads "Thursday
 * Football". Derived rather than typed so it cannot drift from the date, and so
 * every collaborator sees the same thing.
 *
 * Parsed as UTC on purpose: the date is a plain calendar day, and reading it in
 * the server's local zone would name the wrong weekday either side of midnight.
 */
function titleForDate(iso) {
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return 'Weekly Football';
  return `${WEEKDAYS[d.getUTCDay()]} Football`;
}

const store = createStore({
  databaseUrl: process.env.DATABASE_URL,
  file: STATE_FILE,
  log: (msg) => console.error(msg),
});

// Top-level await: nothing should serve requests before the board is loaded.
// If storage is unreachable, say so plainly and stop — a half-started service
// that cannot save anything is worse than a failed deploy you can read.
let state;
try {
  state = hydrate(await store.load());
} catch (err) {
  console.error(`\n  Could not open the board from ${store.describe()}.\n`);
  console.error(`  ${err.message}\n`);
  if (store.kind === 'postgres') {
    console.error('  Check DATABASE_URL: it should look like');
    console.error('    postgresql://user:password@host/dbname?sslmode=require');
    console.error('  and the database must accept connections from this host.');
    console.error('  If the provider uses a private certificate authority, set PGSSL_NO_VERIFY=1.\n');
  }
  process.exit(1);
}

/** Fold a saved board onto the current defaults, dropping anything unrecognised. */
function hydrate(raw) {
  try {
    if (!raw) return defaultState();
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
      locked: raw.locked === true,
      history: Array.isArray(raw.history) ? raw.history.slice(0, HISTORY_LIMIT) : [],
    };
    for (const t of ['A', 'B']) {
      if (!FORMATIONS[merged.teams[t].formation]) merged.teams[t].formation = base.teams[t].formation;
      // Boards saved before the palette existed may hold a shade that is no
      // longer offered; snap those to the nearest palette entry.
      if (!isTeamColor(merged.teams[t].color)) merged.teams[t].color = base.teams[t].color;
      // The name follows the kit, so a board saved with a hand-typed name is
      // brought back in step rather than left disagreeing with its colour.
      merged.teams[t].name = colorName(merged.teams[t].color);
    }
    merged.meta.title = titleForDate(merged.meta.date);
    return merged;
  } catch {
    return defaultState();
  }
}

/**
 * A player is a name, the position they play, and which side they are on.
 * Where they stand is never stored — it follows from the position and the
 * team's formation, so the same squad always draws the same way.
 */
function normalisePlayer(p) {
  if (!p || typeof p.name !== 'string') return null;
  // Older saves carried `preferred` (the position) plus `pos`/`x`/`y` (where they
  // had been dragged). The position is the part worth keeping.
  const position = [p.position, p.preferred, p.pos].find((c) => POSITIONS[c]) ?? 'CM';
  return {
    id: String(p.id || newId()),
    name: p.name.slice(0, 40),
    // `position` is what they play — the one they were signed up under, shown
    // in brackets once they stand somewhere else. `placed` is the slot somebody
    // dropped them into, and is null until anyone does.
    position,
    placed: POSITIONS[p.placed] ? p.placed : null,
    team: p.team === 'A' || p.team === 'B' ? p.team : null,
    benched: p.benched === true,
    revision: Number.isInteger(p.revision) ? p.revision : 1,
    addedBy: typeof p.addedBy === 'string' ? p.addedBy : '',
  };
}

const persist = () => store.save(state);

// Give the last change a chance to land when the host shuts us down.
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, async () => {
    try { await store.close(); } catch { /* going away anyway */ }
    process.exit(0);
  });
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

/** Which role a typed code grants, or null when it matches neither. */
function roleForCode(input) {
  const given = crypto.createHash('sha256').update(String(input || '').trim().toUpperCase()).digest();
  const sameAs = (code) =>
    crypto.timingSafeEqual(given, crypto.createHash('sha256').update(code.toUpperCase()).digest());
  if (ADMIN_CODE && sameAs(ADMIN_CODE)) return 'organiser';
  if (sameAs(ACCESS_CODE)) return 'collaborator';
  return null;
}

function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const raw = part.slice(i + 1).trim();
    // A cookie is whatever the browser sends, and it need not be valid
    // percent-encoding — anything on this domain carrying a bare "%" used to
    // throw URIError out of here, before the session could even be checked.
    // An undecodable value is simply not a session we recognise.
    let value;
    try { value = decodeURIComponent(raw); } catch { value = raw; }
    out[part.slice(0, i).trim()] = value;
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

/**
 * A short id for exactly this set of front-end files.
 *
 * The page and its scripts are one ES module graph: a browser holding an old
 * app.js against a new formations.js throws while drawing and leaves an empty
 * board. Revalidation headers alone did not settle it — a restored tab can go
 * on using what it already had — so the script URL carries this id. A deploy
 * changes the URL, which no cache can serve from memory.
 */
const BUILD = (() => {
  const dir = path.join(__dirname, 'public');
  const hash = crypto.createHash('sha256');
  for (const name of fs.readdirSync(dir).sort()) {
    hash.update(name).update(fs.readFileSync(path.join(dir, name)));
  }
  return hash.digest('hex').slice(0, 8);
})();

const stamp = (name, body) => {
  if (name === 'index.html') {
    return body
      .replace('src="app.js"', `src="app.js?v=${BUILD}"`)
      .replace('href="styles.css"', `href="styles.css?v=${BUILD}"`)
      .replace('</head>', `<meta name="build" content="${BUILD}"></head>`);
  }
  // app.js reaches the rest of the graph by relative path; stamp those too.
  return body.replace(/from '\.\/([a-z]+)\.js'/g, `from './$1.js?v=${BUILD}'`);
};

// Read once in production; re-read per request otherwise, so editing a file
// during development does not need a restart to be visible.
const LIVE_EDIT = process.env.NODE_ENV !== 'production';
const cache = new Map();
function frontEndFile(name) {
  if (!LIVE_EDIT && cache.has(name)) return cache.get(name);
  const body = stamp(name, fs.readFileSync(path.join(__dirname, 'public', name), 'utf8'));
  cache.set(name, body);
  return body;
}

// The page itself is never cached, so every visit picks up the current build id
// and therefore the current scripts.
for (const route of ['/', '/index.html']) {
  app.get(route, (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.type('html').send(frontEndFile('index.html'));
  });
}

app.get('/app.js', (_req, res) => {
  res.setHeader('Cache-Control', 'no-cache');
  res.type('js').send(frontEndFile('app.js'));
});

app.get('/api/build', (_req, res) => res.json({ build: BUILD }));

app.use(express.static(path.join(__dirname, 'public'), {
  extensions: ['html'],
  setHeaders: (res) => res.setHeader('Cache-Control', 'no-cache'),
}));

/** Add Secure once we're actually on HTTPS, so localhost still works over http. */
function sessionCookie(req, value, maxAgeSeconds) {
  const secure = req.secure || req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
  return `${COOKIE_NAME}=${value}; Path=/; HttpOnly; SameSite=Lax${secure}; Max-Age=${maxAgeSeconds}`;
}

const publicUser = (u) => ({ id: u.u, name: u.n, color: u.c, role: u.r || 'collaborator' });

app.get('/api/session', (req, res) => {
  const user = verify(parseCookies(req.headers.cookie)[COOKIE_NAME]);
  res.json({ ok: !!user, user: user ? publicUser(user) : null, maxUsers: MAX_USERS, build: BUILD });
});

app.post('/api/login', (req, res) => {
  const name = String(req.body?.name || '').trim().slice(0, 24);
  const role = roleForCode(req.body?.code);
  if (name.length < 2) return res.status(400).json({ error: 'Enter your name (at least 2 characters).' });
  if (!role) return res.status(401).json({ error: 'That access code is not right.' });

  const payload = {
    u: newId(),
    n: name,
    c: USER_COLORS[crypto.randomBytes(1)[0] % USER_COLORS.length],
    r: role,
    cv: CODE_VERSION,
    t: Date.now(),
  };
  res.setHeader('Set-Cookie', sessionCookie(req, sign(payload), SESSION_TTL_MS / 1000));
  res.json({ ok: true, user: publicUser(payload) });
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

const onPitch = (teamId) => state.players.filter((p) => p.team === teamId && !p.benched);

/** Actions that can destroy a week's work, or decide who may edit it. */
const ORGANISER_ONLY = new Set(['board:reset', 'board:lock', 'board:unlock']);

/** A short, readable record of what changed, newest first. */
function recordHistory(user, text) {
  state.history.unshift({ at: Date.now(), by: user.name, text });
  if (state.history.length > HISTORY_LIMIT) state.history.length = HISTORY_LIMIT;
}

/** The formation both sides fall back to when the squad size changes. */
function defaultFormationForSize(size) {
  const preferred = formationOf(DEFAULT_FORMATION);
  if (preferred.size === size) return DEFAULT_FORMATION;
  return Object.keys(FORMATIONS).find((key) => FORMATIONS[key].size === size) ?? DEFAULT_FORMATION;
}

const OPS = {
  'player:add'(op, user) {
    const name = String(op.name || '').trim().replace(/\s+/g, ' ').slice(0, 40);
    if (name.length < 2) throw new Error('Player name is too short.');
    if (state.players.length >= 60) throw new Error('Squad limit reached (60 players).');
    if (state.players.some((p) => normName(p.name) === normName(name))) {
      throw new Error(`"${name}" is already on the list.`);
    }
    if (!POSITIONS[op.position]) throw new Error('Pick the position this player plays.');
    const player = {
      id: newId(),
      name,
      position: op.position,
      placed: null,
      team: null,
      benched: false,
      revision: 1,
      addedBy: user.name,
    };
    state.players.push(player);
    return { player, log: `added ${name} (${op.position})` };
  },

  /** Undo for a removal: put the player back exactly as they were. */
  'player:restore'(op) {
    const p = normalisePlayer(op.player);
    if (!p) throw new Error('Nothing to restore.');
    if (state.players.some((o) => normName(o.name) === normName(p.name))) {
      throw new Error(`"${p.name}" is already on the list.`);
    }
    // The side may have filled up while the toast was on screen.
    if (p.team && !p.benched && onPitch(p.team).length >= formationOf(state.teams[p.team].formation).size) {
      p.benched = true;
    }
    state.players.push(p);
    return { log: `brought ${p.name} back` };
  },

  'player:rename'(op) {
    const p = findPlayer(op.id);
    if (!p) throw new Error('That player is gone.');
    const name = String(op.name || '').trim().replace(/\s+/g, ' ').slice(0, 40);
    if (name.length < 2) throw new Error('Player name is too short.');
    if (state.players.some((o) => o.id !== p.id && normName(o.name) === normName(name))) {
      throw new Error(`"${name}" is already on the list.`);
    }
    const was = p.name;
    p.name = name;
    return { log: `renamed ${was} to ${name}` };
  },

  /**
   * Change the position someone plays — the one they are down as, which is what
   * shows in brackets when they are standing anywhere else.
   *
   * A player waiting in the squad has nowhere to be standing, so the pitch just
   * redraws around the change. One already on it keeps the spot they were put
   * in: moving them is what `player:assign` with a slot is for.
   */
  'player:position'(op) {
    const p = findPlayer(op.id);
    if (!p) throw new Error('That player is gone.');
    if (!POSITIONS[op.position]) throw new Error('Unknown position.');
    const was = p.position;
    p.position = op.position;
    p.revision += 1;
    return { log: `moved ${p.name} from ${was} to ${op.position}` };
  },

  'player:remove'(op) {
    const p = findPlayer(op.id);
    if (!p) throw new Error('That player is gone.');
    state.players = state.players.filter((o) => o.id !== op.id);
    return { removed: p, log: `removed ${p.name}` };
  },

  /**
   * Trade two players' places. Dropping one player onto another is the quickest
   * way to even the sides up, and because it is a straight exchange neither
   * squad changes size, so no capacity check is needed.
   *
   * It also covers subbing: a bench player dropped on someone playing for the
   * same side takes their place and sends them to the bench.
   */
  'player:swap'(op) {
    const a = findPlayer(op.a);
    const b = findPlayer(op.b);
    if (!a || !b) throw new Error('That player is gone.');
    if (a.id === b.id) throw new Error('Pick two different players.');
    if (a.team === b.team && a.benched === b.benched
        && a.position === b.position && a.placed === b.placed) {
      throw new Error(`${a.name} and ${b.name} are already in the same place.`);
    }

    // A swap trades everything about where the two stand: side, bench status and
    // the position each is playing. Two players on one team switching roles is a
    // swap just as much as two players trading sides, and both read as "you two
    // switch" on a pitch.
    [a.team, b.team] = [b.team, a.team];
    [a.benched, b.benched] = [b.benched, a.benched];
    [a.position, b.position] = [b.position, a.position];
    [a.placed, b.placed] = [b.placed, a.placed];
    a.revision += 1;
    b.revision += 1;

    const where = (p) => (p.team ? `${state.teams[p.team].name} ${p.position}` : `squad ${p.position}`);
    return {
      swapped: [a.name, b.name],
      log: `swapped ${a.name} and ${b.name} — ${a.name} now ${where(a)}, ${b.name} now ${where(b)}`,
    };
  },

  /**
   * Put a player on a side, on the bench, or back in the squad list.
   *
   * `slot` is where on the pitch they were dropped. Supplying it stands them
   * there whatever position they signed up as; leaving it out hands them back
   * to the layout, which works their spot out from the position they play. Off
   * the pitch there is no slot to hold, so the bench and the squad list clear it.
   */
  'player:assign'(op) {
    const p = findPlayer(op.id);
    if (!p) throw new Error('That player is gone.');

    const team = op.team === 'A' || op.team === 'B' ? op.team : null;
    if (!team) {
      p.team = null;
      p.benched = false;
      p.placed = null;
      p.revision += 1;
      return { log: `sent ${p.name} back to the squad` };
    }

    const benched = op.benched === true;
    if (!benched) {
      const formation = formationOf(state.teams[team].formation);
      const alreadyPlaying = p.team === team && !p.benched;
      if (!alreadyPlaying && onPitch(team).length >= formation.size) {
        throw new Error(`${state.teams[team].name} already has ${formation.size} players.`);
      }
    }
    if (op.slot != null && !POSITIONS[op.slot]) throw new Error('Unknown position.');

    p.team = team;
    p.benched = benched;
    p.placed = benched ? null : (op.slot ?? null);
    p.revision += 1;

    const side = state.teams[team].name;
    if (benched) return { log: `benched ${p.name} for ${side}` };
    return {
      log: p.placed && p.placed !== p.position
        ? `put ${p.name} in ${side} at ${p.placed} (plays ${p.position})`
        : `put ${p.name} in ${side}${p.placed ? ` at ${p.placed}` : ''}`,
    };
  },

  'team:set'(op) {
    const t = state.teams[op.team];
    if (!t) throw new Error('Unknown team.');
    const logs = [];
    if (typeof op.color === 'string') {
      if (!isTeamColor(op.color)) throw new Error('That is not one of the team colours.');
      const wanted = op.color.toLowerCase();
      const other = op.team === 'A' ? state.teams.B : state.teams.A;
      if (other.color.toLowerCase() === wanted) {
        throw new Error(`${other.name} is already wearing that — the two sides need different colours.`);
      }
      // Re-picking the colour a team already wears is not a change worth recording.
      if (t.color.toLowerCase() !== wanted) {
        // A team is named after the kit it wears, so picking red renames it Red.
        const was = t.name;
        t.color = wanted;
        t.name = colorName(wanted);
        logs.push(`switched ${was} to ${t.name.toLowerCase()}`);
      }
    }
    if (typeof op.formation === 'string') {
      if (!FORMATIONS[op.formation]) throw new Error('Unknown formation.');
      const formation = formationOf(op.formation);
      const otherId = op.team === 'A' ? 'B' : 'A';
      const other = state.teams[otherId];

      const fits = (teamId, size) => {
        const standing = onPitch(teamId).length;
        if (standing <= size) return null;
        return `${state.teams[teamId].name} has ${standing} players — ${formation.sideLabel} only holds ${size}.`;
      };
      const problem = fits(op.team, formation.size) ?? fits(otherId, formation.size);
      if (problem) throw new Error(problem);

      t.formation = op.formation;

      // Two sides of different sizes make every balance verdict meaningless, so
      // the other team moves to the same size rather than being left behind.
      let alsoChanged = null;
      if (formationOf(other.formation).size !== formation.size) {
        other.formation = defaultFormationForSize(formation.size);
        alsoChanged = other.name;
      }
      logs.push(`set ${t.name} to ${formation.sideLabel} ${formation.name}` +
        (alsoChanged ? `, and ${alsoChanged} to match` : ''));
      return { log: logs.join('; '), alsoChanged, sideLabel: formation.sideLabel };
    }
    return logs.length ? { log: logs.join('; ') } : {};
  },

  'meta:set'(op) {
    const changed = [];
    // `title` is deliberately absent: it is derived from the date below.
    for (const key of ['date', 'time', 'venue']) {
      if (typeof op[key] === 'string' && state.meta[key] !== op[key].slice(0, 80)) {
        state.meta[key] = op[key].slice(0, 80);
        changed.push(key);
      }
    }
    if (!changed.length) return {};

    const title = titleForDate(state.meta.date);
    const renamed = title !== state.meta.title;
    state.meta.title = title;
    return { log: `changed the ${changed.join(' and ')}${renamed ? ` — now ${title}` : ''}` };
  },

  /**
   * Split the squad so the same position never piles up on one side.
   *
   * Players are dealt position by position, alternating teams, which is the
   * whole point of the app: two centre backs end up one each rather than both
   * in the same defence. Within a position the side with fewer players goes
   * first, so the squads stay level too.
   */
  'lineup:auto'(op) {
    const everyone = op?.all === true;
    const pool = everyone ? [...state.players] : state.players.filter((p) => !p.team);
    if (!pool.length) {
      throw new Error(everyone ? 'There is nobody to sort.' : 'Everyone already has a team.');
    }

    if (everyone) for (const p of state.players) { p.team = null; p.benched = false; p.placed = null; }

    const size = {
      A: formationOf(state.teams.A.formation).size,
      B: formationOf(state.teams.B.formation).size,
    };
    const count = (t) => state.players.filter((p) => p.team === t && !p.benched).length;

    const byPosition = new Map();
    for (const p of pool) {
      if (!byPosition.has(p.position)) byPosition.set(p.position, []);
      byPosition.get(p.position).push(p);
    }

    for (const group of byPosition.values()) {
      for (const p of group) {
        // Whichever side has fewer players takes the next one of this position.
        const preferred = count('A') <= count('B') ? 'A' : 'B';
        const other = preferred === 'A' ? 'B' : 'A';
        const target = count(preferred) < size[preferred] ? preferred
          : count(other) < size[other] ? other
          : null;

        if (target) {
          p.team = target;
          p.benched = false;
          p.placed = null;
        } else {
          // Both sides are full; the rest are substitutes for the smaller bench.
          const benchA = state.players.filter((x) => x.team === 'A' && x.benched).length;
          const benchB = state.players.filter((x) => x.team === 'B' && x.benched).length;
          p.team = benchA <= benchB ? 'A' : 'B';
          p.benched = true;
          p.placed = null;
        }
        p.revision += 1;
      }
    }
    return { log: everyone ? 'rebalanced both sides' : 'auto-filled the waiting players' };
  },

  /** Clear both sides, keep the squad. */
  'lineup:clear'() {
    for (const p of state.players) {
      p.team = null;
      p.benched = false;
      p.placed = null;
      p.revision += 1;
    }
    return { log: 'cleared both sides' };
  },

  /** Freeze the board so only an organiser can change it. */
  'board:lock'() {
    if (state.locked) throw new Error('The board is already locked.');
    state.locked = true;
    return { log: 'locked the teams' };
  },

  'board:unlock'() {
    if (!state.locked) throw new Error('The board is not locked.');
    state.locked = false;
    return { log: 'unlocked the teams' };
  },

  /** Wipe everything back to an empty week. */
  'board:reset'() {
    const fresh = defaultState();
    fresh.rev = state.rev;
    // The title follows the date and defaultState() has already set both. Carrying
    // the old one across left a Saturday board still calling itself Thursday.
    fresh.teams.A = { ...state.teams.A };
    fresh.teams.B = { ...state.teams.B };
    fresh.history = state.history;
    state = fresh;
    return { log: 'reset the week' };
  },
};

/* ------------------------------------------------------------------ sockets */

io.use((socket, next) => {
  const user = verify(parseCookies(socket.handshake.headers.cookie)[COOKIE_NAME]);
  if (!user) return next(new Error('unauthorised'));
  socket.data.user = { uid: user.u, name: user.n, color: user.c, role: user.r || 'collaborator' };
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
  socket.emit('welcome', { user: { id: user.uid, name: user.name, color: user.color, role: user.role }, max: MAX_USERS });
  socket.emit('state', state);
  socket.emit('feeds', feeds.snapshot());
  socket.emit('fpl', fplBoard.snapshot());
  feeds.wake();                 // first one in gets the news fetched for them
  fplBoard.wake();
  broadcastPresence();

  socket.on('op', (op, ack) => {
    const handler = OPS[op?.type];
    if (!handler) {
      if (typeof ack === 'function') ack({ error: 'Unknown action.' });
      return;
    }
    const reject = (error) => {
      if (typeof ack === 'function') ack({ error });
      socket.emit('state', state);       // never let a refused change stick locally
    };

    // Enforced here, not in the UI: a disabled button is a hint, this is the rule.
    if (ORGANISER_ONLY.has(op.type) && user.role !== 'organiser') {
      return reject('Only an organiser can do that. Sign in with the organiser code.');
    }
    if (state.locked && user.role !== 'organiser' && op.type !== 'board:unlock') {
      return reject('The organiser has locked the teams.');
    }

    try {
      const result = handler(op, user) || {};
      if (result.log) recordHistory(user, result.log);
      broadcastState(user.name);
      if (typeof ack === 'function') ack({ ok: true, rev: state.rev, ...result });
    } catch (err) {
      reject(err.message);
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

/**
 * Football from the outside world, kept at arm's length from the board.
 *
 * Polled once here and fanned out over the socket everyone is already on. The
 * alternative — each of sixteen tabs asking for itself — would burn a free
 * tier's daily allowance in a morning. Nothing it returns can reach the sheet.
 */
const feeds = createFeeds({
  apiKey: FOOTBALL_API_KEY,
  isWatched: () => online.size > 0,
  onUpdate: () => io.emit('feeds', feeds.snapshot()),
});

/**
 * The FPL dashboard: player and team projections for the next two gameweeks,
 * built from the public Fantasy Premier League API. General advice, not tied
 * to anyone's squad, so — like `feeds` — it is fetched once here and fanned
 * out over the socket everyone is already on.
 */
// The recommendation has to be written down before a gameweek is played, or
// marking it afterwards proves nothing — so it needs somewhere that survives a
// restart. Its own single-row table, well away from the board.
const fplStore = createStore({
  databaseUrl: process.env.DATABASE_URL,
  file: path.join(DATA_DIR, 'fpl-review.json'),
  table: 'fpl_review',
  log: (msg) => console.error(msg),
});

const fplBoard = createFplBoard({
  isWatched: () => online.size > 0,
  onUpdate: () => io.emit('fpl', fplBoard.snapshot()),
  store: fplStore,
});

server.listen(PORT, () => {
  const line = '─'.repeat(52);
  console.log(`\n${line}`);
  console.log('  Weekly Football Lineup is running');
  console.log(`  Local:       http://localhost:${PORT}`);
  console.log(`  Access code: ${ACCESS_CODE}     (share this with the group)`);
  console.log(`  Organiser:   ${ADMIN_CODE}     (lock / reset — keep to yourself)`);
  console.log(`  Capacity:    ${MAX_USERS} people at once`);
  console.log(`  Board saved: ${store.describe()}`);
  console.log(line);

  // The one deployment mistake that silently loses everyone's session.
  if (store.kind === 'postgres' && (!process.env.ACCESS_CODE || !process.env.SESSION_SECRET)) {
    console.log('\n  ⚠ ACCESS_CODE / SESSION_SECRET are not set as environment variables.');
    console.log('    On a host with an ephemeral disk they are regenerated on every');
    console.log('    restart, which changes the access code and signs everyone out.');
  }
  if (!FOOTBALL_API_KEY) {
    console.log('  Live scores are off — set FOOTBALL_API_KEY to a football-data.org token.');
  }
  console.log('\n  Share the URL + access code in your group chat.\n');

  // After the board is serving, never before: the outside world is the least
  // important thing here and must not hold up what people came for.
  feeds.start();
  fplBoard.start();
});
