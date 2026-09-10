// Where the board is kept between restarts.
//
// Two backends, chosen by whether DATABASE_URL is set:
//
//   file      — a JSON file under data/. Zero setup, perfect locally, but it
//               disappears on hosts with an ephemeral filesystem (which is every
//               free plan). The default.
//   postgres  — one row holding the whole board as JSONB. The board is small, so
//               a single row is genuinely the right shape, and it survives
//               restarts, redeploys and a service going to sleep.
//
// Both debounce writes: a drag produces a burst of changes and none of them need
// to hit storage individually.

import fs from 'node:fs';
import path from 'node:path';

const WRITE_DEBOUNCE_MS = 400;

/**
 * @param {object} opts
 * @param {string} [opts.databaseUrl]  Postgres connection string; file mode when absent.
 * @param {string} opts.file           Path to the JSON file used in file mode.
 * @param {(msg: string) => void} [opts.log]
 * @param {object} [opts.client]       Injected pg client, for tests.
 * @param {string} [opts.table]        Postgres table; each store owns one single-row table.
 */
export function createStore({ databaseUrl, file, log = () => {}, client, table = 'board' }) {
  return databaseUrl || client
    ? postgresStore({ databaseUrl, log, client, table })
    : fileStore({ file, log });
}

/* ────────────────────────────────────────────────────────────────── file */

function fileStore({ file, log }) {
  let timer = null;
  let pending = null;

  const flush = () => {
    timer = null;
    if (!pending) return;
    const snapshot = pending;
    pending = null;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(snapshot, null, 2));
      fs.renameSync(tmp, file);              // rename is atomic, so no torn file
    } catch (err) {
      log(`[storage] could not write ${file}: ${err.message}`);
    }
  };

  return {
    kind: 'file',
    describe: () => `file (${file})`,

    async load() {
      try {
        return JSON.parse(fs.readFileSync(file, 'utf8'));
      } catch {
        return null;                         // first run, or an unreadable file
      }
    },

    save(state) {
      pending = state;
      if (!timer) timer = setTimeout(flush, WRITE_DEBOUNCE_MS);
    },

    async flush() {
      if (timer) clearTimeout(timer);
      flush();
    },

    async close() {
      await this.flush();
    },
  };
}

/* ──────────────────────────────────────────────────────────── postgres */

// A table name is spliced into SQL rather than bound, so it may only ever be
// a plain identifier. Call sites are all in this repo; this is here to keep it
// that way.
const safeTable = (name) => {
  if (!/^[a-z][a-z0-9_]*$/.test(name)) throw new Error(`unsafe table name: ${name}`);
  return name;
};

const schemaFor = (table) => `
  CREATE TABLE IF NOT EXISTS ${table} (
    id         integer PRIMARY KEY DEFAULT 1,
    state      jsonb NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT ${table}_is_a_single_row CHECK (id = 1)
  );
`;

const upsertFor = (table) => `
  INSERT INTO ${table} (id, state, updated_at) VALUES (1, $1, now())
  ON CONFLICT (id) DO UPDATE SET state = EXCLUDED.state, updated_at = now();
`;

function postgresStore({ databaseUrl, log, client: injected, table = 'board' }) {
  const SCHEMA = schemaFor(safeTable(table));
  const UPSERT = upsertFor(table);
  let client = injected ?? null;
  let ready = null;
  let timer = null;
  let pending = null;
  let writing = false;
  let inFlight = null;

  async function connect() {
    if (client) return client;
    const { default: pg } = await import('pg');
    // Hosted Postgres (Neon, Supabase, Render) presents a publicly trusted
    // certificate, so verification stays on. Set PGSSL_NO_VERIFY=1 only if a
    // provider forces a private CA.
    client = new pg.Client({
      connectionString: databaseUrl,
      ssl: process.env.PGSSL_NO_VERIFY === '1' ? { rejectUnauthorized: false } : true,
    });
    await client.connect();
    return client;
  }

  async function init() {
    const c = await connect();
    await c.query(SCHEMA);
    return c;
  }

  const ensure = () => (ready ??= init());

  /**
   * Write everything that is waiting, one board at a time.
   *
   * A loop rather than a single write because a burst of changes — which is
   * what dragging a player produces — can land while a write is still in the
   * air. The debounce timer has already been cleared by then, so a change that
   * merely set `pending` and went home was never coming back: it sat there
   * until some later save happened to pick it up, and on shutdown it was lost.
   * Draining until `pending` is empty means the last board always reaches the
   * database, however the writes interleave.
   */
  async function drain() {
    timer = null;
    if (writing) return inFlight;          // the running drain will pick it up
    writing = true;
    inFlight = (async () => {
      try {
        while (pending) {
          const snapshot = pending;
          pending = null;
          try {
            const c = await ensure();
            await c.query(UPSERT, [JSON.stringify(snapshot)]);
          } catch (err) {
            log(`[storage] could not save the board: ${err.message}`);
            // Put it back so the next tick retries rather than losing the change.
            pending ??= snapshot;
            if (!timer) timer = setTimeout(drain, 2000);
            return;
          }
        }
      } finally {
        writing = false;
      }
    })();
    return inFlight;
  }

  return {
    kind: 'postgres',
    describe: () => {
      // Never log the password.
      try {
        const u = new URL(databaseUrl ?? 'postgres://injected/');
        return `postgres (${u.host}${u.pathname})`;
      } catch {
        return 'postgres';
      }
    },

    async load() {
      const c = await ensure();
      const { rows } = await c.query(`SELECT state FROM ${table} WHERE id = 1`);
      return rows.length ? rows[0].state : null;
    },

    save(state) {
      pending = state;
      if (!timer) timer = setTimeout(drain, WRITE_DEBOUNCE_MS);
    },

    async flush() {
      if (timer) { clearTimeout(timer); timer = null; }
      await inFlight;                      // let a write already in the air land
      await drain();                       // then write whatever is still queued
    },

    async close() {
      await this.flush();
      if (client && !injected) await client.end();
    },
  };
}
