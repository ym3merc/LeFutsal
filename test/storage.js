// Both storage backends. The Postgres one runs against a stub client, so this
// checks the SQL and the save/load logic without needing a database.
//
//   node test/storage.js

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createStore } from '../storage.js';

const results = [];
const ok = (label, pass, extra = '') => {
  results.push(pass);
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${label}${extra ? `  — ${extra}` : ''}`);
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const board = (title) => ({ rev: 1, meta: { title }, players: [{ name: 'Somya Panda', position: 'CB' }] });

/* ───────────────────────────────────────────────────────────── file mode */
console.log('File storage\n');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wfl-'));
const file = path.join(dir, 'nested', 'state.json');
const fileStore = createStore({ file });

ok('file mode is chosen when there is no DATABASE_URL', fileStore.kind === 'file', fileStore.kind);
ok('a missing file loads as nothing rather than throwing', (await fileStore.load()) === null);

fileStore.save(board('Thursday Football'));
await fileStore.flush();
ok('the board comes back after a save', (await fileStore.load())?.meta.title === 'Thursday Football');
ok('missing directories are created', fs.existsSync(file));

fileStore.save(board('one'));
fileStore.save(board('two'));
fileStore.save(board('three'));
await fileStore.flush();
ok('a burst of changes collapses to the last one', (await fileStore.load())?.meta.title === 'three');

fs.writeFileSync(file, '{ not json');
ok('a corrupt file loads as nothing rather than crashing', (await fileStore.load()) === null);
await fileStore.close();
fs.rmSync(dir, { recursive: true, force: true });

/* ─────────────────────────────────────────────────────── postgres mode */
console.log('\nPostgres storage');

function stubClient() {
  const queries = [];
  let stored = null;
  return {
    queries,
    connected: false,
    async connect() { this.connected = true; },
    async end() { this.connected = false; },
    async query(sql, params) {
      queries.push({ sql: sql.trim(), params });
      if (/CREATE TABLE/i.test(sql)) return { rows: [] };
      if (/^SELECT/i.test(sql.trim())) return { rows: stored ? [{ state: stored }] : [] };
      if (/^INSERT/i.test(sql.trim())) { stored = JSON.parse(params[0]); return { rows: [] }; }
      return { rows: [] };
    },
  };
}

const client = stubClient();
const pg = createStore({ client, databaseUrl: 'postgres://user:secret@db.example.com/lineup' });

ok('postgres mode is chosen when a client or URL is given', pg.kind === 'postgres', pg.kind);
ok('the password never appears in the description',
  !pg.describe().includes('secret'), pg.describe());

ok('an empty table loads as nothing', (await pg.load()) === null);
ok('the table is created on first use', client.queries.some((q) => /CREATE TABLE IF NOT EXISTS board/i.test(q.sql)));

pg.save(board('Thursday Football'));
await pg.flush();
const loaded = await pg.load();
ok('the board round-trips through the database', loaded?.meta.title === 'Thursday Football');
ok('players survive the round trip', loaded?.players[0]?.position === 'CB');

const upserts = client.queries.filter((q) => /^INSERT/i.test(q.sql));
ok('saving is an upsert, so the single row is replaced not duplicated',
  upserts.length === 1 && /ON CONFLICT \(id\) DO UPDATE/i.test(upserts[0].sql));
ok('the row is pinned to id = 1', /VALUES \(1,/.test(upserts[0].sql));

pg.save(board('a'));
pg.save(board('b'));
await pg.flush();
ok('a burst of changes writes once', client.queries.filter((q) => /^INSERT/i.test(q.sql)).length === 2);
ok('the last change is the one stored', (await pg.load())?.meta.title === 'b');

// A dropped connection must not lose the change.
const flaky = stubClient();
let failNext = true;
const realQuery = flaky.query.bind(flaky);
flaky.query = async (sql, params) => {
  if (failNext && /^INSERT/i.test(sql.trim())) { failNext = false; throw new Error('connection terminated'); }
  return realQuery(sql, params);
};
const resilient = createStore({ client: flaky, databaseUrl: 'postgres://x/y', log: () => {} });
resilient.save(board('survives'));
await resilient.flush();               // this attempt fails
await wait(2300);                      // the retry is scheduled 2s later
ok('a failed write is retried rather than dropped',
  (await resilient.load())?.meta.title === 'survives');

await pg.close();
ok('closing an injected client leaves it to its owner', client.connected === false);

/* ── a write that arrives while another is in flight ───────────────────── */
// A drag produces a burst of saves. If one lands while the previous is still
// being written, it must not be forgotten: the debounce timer has already been
// cleared by then, so nothing else will come back for it.
{
  const slow = stubClient();
  const realQuery = slow.query.bind(slow);
  let held = 0;
  let release = () => {};
  const firstWriteHeld = new Promise((r) => { release = r; });
  slow.query = async (sql, params) => {
    // Hold only the FIRST insert open; later ones go straight through.
    if (/^INSERT/i.test(sql.trim()) && held++ === 0) await firstWriteHeld;
    return realQuery(sql, params);
  };
  const store = createStore({ client: slow, databaseUrl: 'postgres://x/y' });
  await store.load();

  store.save({ rev: 1 });
  await new Promise((r) => setTimeout(r, 500));      // first write is now in flight
  store.save({ rev: 2 });                            // arrives mid-write
  await new Promise((r) => setTimeout(r, 500));
  release();                                          // let the first write finish
  await store.flush();

  const written = slow.queries.filter((q) => /^INSERT/i.test(q.sql))
    .map((q) => JSON.parse(q.params[0]).rev);
  ok('a save arriving mid-write is not forgotten', written.includes(2), `wrote revs ${written.join(',')}`);
}

// Closing must not strand a change that is still queued behind a write.
{
  const slow = stubClient();
  const store = createStore({ client: slow, databaseUrl: 'postgres://x/y' });
  await store.load();
  store.save({ rev: 10 });
  store.save({ rev: 11 });
  await store.close();
  const written = slow.queries.filter((q) => /^INSERT/i.test(q.sql))
    .map((q) => JSON.parse(q.params[0]).rev);
  ok('closing saves the newest board', written.includes(11), `wrote revs ${written.join(',')}`);
}

const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
