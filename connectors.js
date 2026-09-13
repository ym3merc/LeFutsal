// Where the numbers come from.
//
// The dashboard is built on open football data, and there is more of it than
// most people expect. This file is both the code for the feeds that are wired
// in and the honest record of the ones that are not, and why — because "which
// data source should I use" is the first question of any football modelling
// project and the answer is rarely the most impressive-looking option.
//
// WIRED IN
//
//   Fantasy Premier League API  (fantasy.premierleague.com/api, no key)
//     bootstrap-static  every player, every club, season totals including the
//                       expected-goals family, minutes, starts, BPS, bonus,
//                       defensive contributions, price, ownership and injury
//                       flags. The backbone: it is the only source that is
//                       definitionally correct about FPL scoring, because FPL
//                       is the thing being predicted.
//     fixtures          the whole season, with FPL's own difficulty rating and
//                       which matches have actually been played.
//     event/{gw}/live   what every player really scored in one gameweek, kept
//                       for ever and unaffected by the season moving on. This
//                       is what the recommendation is marked against.
//     element-summary/{id}
//                       per-gameweek history for one player. Not polled — it
//                       is one request per player, which is 700 requests for
//                       something the season totals already answer well enough.
//
//   ClubElo  (api.clubelo.com, no key, CC-BY licensed)
//     A continuously updated Elo rating for every European club. It sharpens
//     the fixture adjustment, because FPL's own difficulty rating has five
//     values for twenty teams, is set largely before a ball is kicked, and
//     moves rarely. Entirely optional: if the feed is unreachable, or a club
//     cannot be matched by name, the projection falls back to FPL's rating and
//     nothing else changes.
//
//   football-data.org  (key required, already used by feeds.js)
//     Live scores and league tables for the sidebar. No underlying metrics on
//     the free tier, so it plays no part in the projections.
//
// DELIBERATELY NOT WIRED IN
//
//   Understat and FBref (StatsBomb data) have richer inputs than FPL exposes —
//   shot quality by location, progressive carries, pressures — and both are
//   reachable from Python through `soccerdata` or `understatapi`. They are not
//   here because both are scraped rather than served: the shape of the page is
//   the API, it changes without notice, and the terms are not a licence to
//   poll from a server on a schedule. Their proper use in this project is
//   offline, in the backtest, where a human is present when it breaks — see
//   scripts/backtest.js and docs/fpl-moneyball.md.
//
//   vaastav/Fantasy-Premier-League on GitHub mirrors every season of FPL data
//   as per-gameweek CSVs. It is the right source for fitting and validating a
//   model over past seasons, and the wrong one for a live dashboard, since it
//   is a snapshot repository rather than a feed. Also backtest-only.
//
//   openfootball/football.json is fixtures and results only — nothing here
//   needs it that the FPL fixtures endpoint does not already give.

/* ── ClubElo ────────────────────────────────────────────────────────────── */

/** ClubElo's spelling of a club, where it differs from FPL's own. */
const ELO_ALIASES = {
  MUN: ['man united', 'manchester united'],
  TOT: ['tottenham', 'tottenham hotspur'],
  NFO: ['forest', 'nottingham forest', "nott'm forest"],
  WHU: ['west ham', 'west ham united'],
  LEE: ['leeds', 'leeds united'],
  NEW: ['newcastle', 'newcastle united'],
  WOL: ['wolves', 'wolverhampton'],
  BHA: ['brighton', 'brighton and hove albion'],
  SHU: ['sheffield united'],
  LUT: ['luton'],
  IPS: ['ipswich'],
  LEI: ['leicester'],
  SOU: ['southampton'],
};

/** Squash a club name down to something two sources can agree on. */
const normaliseClub = (s) => String(s ?? '')
  .toLowerCase()
  .replace(/&/g, ' and ')
  .replace(/[^a-z ]/g, '')
  .replace(/\b(fc|afc|cf|the)\b/g, '')
  .replace(/\s+/g, ' ')
  .trim();

/**
 * Parse ClubElo's CSV into ratings keyed by FPL team id.
 *
 * Matching is by name, which is the only join the two sources share, so it is
 * done carefully: an exact match on the normalised name first, then the alias
 * table, then a containment check for the cases where one source carries the
 * full legal name and the other does not. Anything still unmatched is simply
 * left out — a club with no rating falls back to FPL's difficulty rating and
 * is no worse off than before the feed existed.
 */
export function parseClubElo(csv, teams = []) {
  const lines = String(csv ?? '').trim().split(/\r?\n/);
  if (lines.length < 2) return new Map();
  const header = lines[0].split(',').map((h) => h.trim().toLowerCase());
  const clubAt = header.indexOf('club');
  const eloAt = header.indexOf('elo');
  if (clubAt < 0 || eloAt < 0) return new Map();

  const rated = [];
  for (const line of lines.slice(1)) {
    const cells = line.split(',');
    const elo = Number(cells[eloAt]);
    if (!Number.isFinite(elo)) continue;
    rated.push({ key: normaliseClub(cells[clubAt]), elo });
  }

  const out = new Map();
  for (const t of teams) {
    const wanted = [normaliseClub(t.name), normaliseClub(t.short_name),
                    ...(ELO_ALIASES[t.short_name] ?? []).map(normaliseClub)]
      .filter(Boolean);
    let hit = rated.find((r) => wanted.includes(r.key));
    if (!hit) {
      // "Brighton" against "brighton and hove albion", either way round, but
      // only on names long enough that the containment means something.
      hit = rated.find((r) => wanted.some((w) =>
        w.length >= 5 && (r.key.includes(w) || w.includes(r.key))));
    }
    if (hit) out.set(t.id, Math.round(hit.elo));
  }
  return out;
}

/**
 * A cached ClubElo reader.
 *
 * Ratings move once a match is played, so once every twelve hours is plenty
 * and anything more is rude to a free service. Every failure is swallowed and
 * logged: this feed sharpens a projection, it is not allowed to stop one.
 */
export function createClubElo({ fetchImpl = fetch, ttlMs = 12 * 3600 * 1000, log = () => {} } = {}) {
  let ratings = new Map();
  let fetchedAt = 0;
  let asOf = null;

  return {
    /** @returns {Promise<Map<number, number>>} FPL team id → Elo rating. */
    async get(teams = []) {
      if (Date.now() - fetchedAt < ttlMs) return ratings;
      fetchedAt = Date.now();                       // failure is cached too, or a
      try {                                         // dead feed is retried every poll
        const day = new Date().toISOString().slice(0, 10);
        const res = await fetchImpl(`https://api.clubelo.com/${day}`, {
          headers: { 'User-Agent': 'LeFutsal/1.0 (weekly kickabout team sheet)' },
          signal: AbortSignal.timeout(12000),
        });
        if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
        const parsed = parseClubElo(await res.text(), teams);
        if (parsed.size) {
          ratings = parsed;
          asOf = day;
          log(`[clubelo] ${parsed.size}/${teams.length} clubs rated`);
        }
      } catch (err) {
        log(`[clubelo] unavailable, falling back to FPL difficulty (${err?.message || err})`);
      }
      return ratings;
    },
    describe: () => (ratings.size ? { source: 'ClubElo', clubs: ratings.size, asOf } : null),
  };
}

export const __testing = { normaliseClub, ELO_ALIASES };
