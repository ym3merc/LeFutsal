// Football from the outside world: live scores, and which transfer story the
// papers are making the most noise about.
//
// Everything here is deliberately kept at arm's length from the team sheet. The
// board is the thing this app exists for, and a rate limit, an outage or a
// malformed feed must never be able to take it down, empty it, or write to it.
// So: no shared state, no throwing, no persistence. If a feed cannot be had,
// its card simply is not there and the sheet carries on.

const FIVE_MINUTES = 5 * 60 * 1000;

/** How often each feed is asked, and how stale an answer may get before it is dropped. */
const SCHEDULE = {
  // The free tier allows ten calls a minute; one a minute leaves plenty of head
  // room for several instances and never has to think about it again.
  scores: { every: 60 * 1000, stale: 15 * 60 * 1000 },
  // Papers do not file transfer stories by the second.
  transfers: { every: 10 * 60 * 1000, stale: 6 * 60 * 60 * 1000 },
};

/**
 * Where the transfer talk comes from.
 *
 * Several outlets rather than one, because the whole question is which story is
 * being told everywhere — one paper cannot tell you that. Only headlines, the
 * outlet and a link are ever kept; the articles belong to whoever wrote them.
 */
export const TRANSFER_SOURCES = [
  // A feed that is nothing but transfer stories needs no filtering; a general
  // football feed does, or the card fills up with match reports.
  { name: 'Guardian', url: 'https://www.theguardian.com/football/transfer-window/rss', transfersOnly: true },
  { name: 'BBC', url: 'https://feeds.bbci.co.uk/sport/football/rss.xml' },
  { name: 'Sky Sports', url: 'https://www.skysports.com/rss/11095' },
];

// A headline is about a transfer if it talks like one. The window has a
// vocabulary of its own beyond the obvious verbs: a story can be entirely about
// a move without once using the word, as in "expect him to stay after the
// deadline passed". Missing those was leaving real stories out of the count.
const TRANSFER_WORDS = new RegExp(
  [
    'transfer', 'sign(?:s|ed|ing)?', 'bid', 'deal', 'move', 'fee', 'medical',
    'agree(?:d|ment)?', 'join(?:s|ed|ing)?', 'swoop', 'target(?:s|ing)?', 'talks',
    'loan', 'contract', 'clause', 'release', 'swap', 'rumours?', 'links?', 'linked',
    'wants', 'approach', 'offer', 'deadline', 'stay(?:s|ing)?', 'future', 'exit',
    'quit', 'valuation', 'buy', 'sell', 'sold', 'capture', 'window', 'suitors?',
  ].map((w) => `\\b${w}\\b`).join('|') + '|[£€$]\\s?\\d',
  'i',
);

// Words that start a sentence or name an outlet, and so tell you nothing about
// who the story is really about.
const NOT_A_NAME = new Set([
  'The', 'A', 'An', 'And', 'But', 'For', 'From', 'With', 'After', 'Before', 'As', 'At', 'By',
  'In', 'On', 'Of', 'To', 'Is', 'Are', 'Was', 'Were', 'Be', 'Been', 'Will', 'Would', 'Could',
  'Should', 'Can', 'May', 'Might', 'Not', 'No', 'Yes', 'How', 'Why', 'What', 'When', 'Where',
  'Who', 'Which', 'This', 'That', 'These', 'Those', 'It', 'He', 'She', 'They', 'We', 'You',
  'Football', 'Transfer', 'Rumours', 'News', 'Live', 'Latest', 'Report', 'Reports', 'Exclusive',
  'Guardian', 'BBC', 'Sky', 'Sports', 'Premier', 'League', 'Deal', 'Done', 'Free', 'New',
  'Paper', 'Talk', 'Gossip', 'Round', 'Up', 'Full', 'Watch', 'Read', 'Why', 'One', 'Two',
]);

// Enough club names to tell a club from a player. Not a complete list and does
// not need to be: it only ever decides which of two equally-covered names makes
// the better label.
const CLUBS = new Set([
  'Arsenal', 'Aston Villa', 'Villa', 'Bournemouth', 'Brentford', 'Brighton', 'Burnley',
  'Chelsea', 'Crystal Palace', 'Palace', 'Everton', 'Fulham', 'Ipswich', 'Leeds',
  'Leicester', 'Liverpool', 'Luton', 'Manchester City', 'Man City', 'City',
  'Manchester United', 'Man Utd', 'United', 'Newcastle', 'Nottingham Forest', 'Forest',
  'Sheffield United', 'Southampton', 'Sunderland', 'Tottenham', 'Spurs', 'West Ham',
  'Wolves', 'Wolverhampton', 'Barcelona', 'Real Madrid', 'Madrid', 'Bayern', 'Juventus',
  'Inter', 'Milan', 'Napoli', 'Roma', 'Atletico', 'Dortmund', 'Leverkusen', 'Benfica',
  'Porto', 'Ajax', 'PSG', 'Paris Saint-Germain', 'Rangers', 'Celtic', 'Premier League',
]);
const isClub = (name) => CLUBS.has(name);

/* ────────────────────────────────────────────────────────────── RSS, gently */

const unescapeXml = (s) => s
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/<[^>]+>/g, '')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'")
  .replace(/&#8217;|&rsquo;/g, '’').replace(/&#8216;|&lsquo;/g, '‘')
  .replace(/&nbsp;/g, ' ')
  .replace(/&amp;/g, '&')
  .replace(/\s+/g, ' ')
  .trim();

const firstTag = (body, name) => {
  const m = body.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`, 'i'));
  return m ? unescapeXml(m[1]) : '';
};

/**
 * Pull the items out of an RSS or Atom document.
 *
 * Deliberately tolerant rather than correct: a news feed is not ours to fix, and
 * a strict parser would drop the whole thing over one stray ampersand. Anything
 * that cannot be read is skipped and the rest still shows.
 */
export function parseFeed(xml) {
  const blocks = [...String(xml).matchAll(/<(item|entry)[^>]*>([\s\S]*?)<\/\1>/gi)];
  const items = [];
  for (const [, , body] of blocks) {
    const title = firstTag(body, 'title');
    if (!title) continue;
    const link = firstTag(body, 'link')
      || (body.match(/<link[^>]*href="([^"]+)"/i)?.[1] ?? '');
    const when = firstTag(body, 'pubDate') || firstTag(body, 'published') || firstTag(body, 'updated');
    const at = Date.parse(when);
    items.push({ title, link, at: Number.isFinite(at) ? at : null });
  }
  return items;
}

/**
 * Who a headline is about: runs of capitalised words, which in a headline are
 * almost always a player or a club.
 *
 * This is a rule of thumb, not language understanding — it will occasionally
 * decide a story is about "Deadline Day". That is why the noise count is shown
 * as how many outlets are running it rather than dressed up as a score.
 */
export function subjectsIn(title) {
  const found = new Set();
  const words = String(title).replace(/[^\p{L}\p{N}'’ -]/gu, ' ').split(/\s+/);
  let run = [];
  const flush = () => {
    if (run.length) {
      const name = run.join(' ');
      if (name.length > 3) found.add(name);
      // A full name also counts as its surname, so "Enzo Fernández" and
      // "Fernández" are recognised as the same story.
      if (run.length > 1) found.add(run[run.length - 1]);
    }
    run = [];
  };
  for (const word of words) {
    const capitalised = /^\p{Lu}/u.test(word) && word.length > 2 && !NOT_A_NAME.has(word);
    if (capitalised) run.push(word);
    else flush();
  }
  flush();
  return [...found].filter((n) => n.length > 3);
}

/**
 * Rank transfer stories by how widely they are being told.
 *
 * "Most noise" is taken literally: the same name turning up across several
 * outlets is the signal, not one paper shouting. Distinct outlets count for
 * much more than repeat mentions in the same one, and recency breaks ties.
 */
export function rankTransfers(itemsBySource, now = Date.now()) {
  const transfersOnly = new Set(
    TRANSFER_SOURCES.filter((src) => src.transfersOnly).map((src) => src.name));
  const all = [];
  for (const [source, items] of Object.entries(itemsBySource)) {
    for (const item of items) {
      if (!transfersOnly.has(source) && !TRANSFER_WORDS.test(item.title)) continue;
      all.push({ ...item, source, subjects: subjectsIn(item.title) });
    }
  }

  // For each name: which outlets are running it, and how often.
  const heat = new Map();
  for (const item of all) {
    for (const subject of item.subjects) {
      if (!heat.has(subject)) heat.set(subject, { sources: new Set(), mentions: 0 });
      const h = heat.get(subject);
      h.sources.add(item.source);
      h.mentions += 1;
    }
  }

  const scored = all.map((item) => {
    // The label is what the reader sees the story filed under. A club name is
    // usually the most-mentioned thing in a transfer feed, but "Newcastle" next
    // to a headline that already says Newcastle tells them nothing — the player
    // does. So among names running in equally many outlets, the person wins.
    let outlets = 1;
    let subject = null;
    for (const s of item.subjects) {
      const h = heat.get(s);
      if (!h) continue;
      const better = h.sources.size > outlets
        || (h.sources.size === outlets && subject && isClub(subject) && !isClub(s));
      if (better) { outlets = h.sources.size; subject = s; }
    }
    const ageHours = item.at ? Math.max(0, (now - item.at) / 3600000) : 48;
    return {
      title: item.title,
      link: item.link,
      source: item.source,
      at: item.at,
      subject,
      outlets,
      score: outlets * 10 - Math.min(ageHours, 72) / 12,
    };
  });

  // One story per subject, so the list is five different things rather than
  // five tellings of the same one.
  scored.sort((a, b) => b.score - a.score || (b.at ?? 0) - (a.at ?? 0));
  const seen = new Set();
  const out = [];
  for (const item of scored) {
    const key = item.subject ?? item.title;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
    if (out.length >= 6) break;
  }
  return out;
}

/* ─────────────────────────────────────────────────────────────── live scores */

/** Only the parts of a fixture a team sheet's readers care about. */
function tidyMatches(payload) {
  const matches = Array.isArray(payload?.matches) ? payload.matches : [];
  return matches.map((m) => ({
    home: m.homeTeam?.shortName || m.homeTeam?.tla || m.homeTeam?.name || '?',
    away: m.awayTeam?.shortName || m.awayTeam?.tla || m.awayTeam?.name || '?',
    homeScore: m.score?.fullTime?.home ?? null,
    awayScore: m.score?.fullTime?.away ?? null,
    status: m.status || 'SCHEDULED',
    minute: m.minute ?? null,
    kickOff: m.utcDate ?? null,
  }));
}

const LIVE_STATUS = new Set(['IN_PLAY', 'PAUSED', 'LIVE']);

/* ──────────────────────────────────────────────────────────────── the pollers */

/**
 * @param {object} opts
 * @param {string} [opts.apiKey]   football-data.org token; without it scores stay off.
 * @param {() => boolean} opts.isWatched  whether anybody is connected — no point
 *        spending a rate limit on an empty room, and the free hosting sleeps anyway.
 * @param {() => void} opts.onUpdate  called when there is something new to send.
 */
export function createFeeds({ apiKey, isWatched = () => true, onUpdate = () => {}, fetchImpl = fetch } = {}) {
  const state = {
    scores: { enabled: Boolean(apiKey), matches: [], fetchedAt: null, error: null },
    transfers: { stories: [], fetchedAt: null, error: null },
  };
  const timers = [];
  const failures = { scores: 0, transfers: 0 };
  const nextTry = { scores: 0, transfers: 0 };

  const fetchText = async (url, headers) => {
    const res = await fetchImpl(url, {
      headers: { 'User-Agent': 'LeFutsal/1.0 (weekly kickabout team sheet)', ...headers },
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
    return res.text();
  };

  async function pollScores() {
    if (!apiKey) return;
    const today = new Date().toISOString().slice(0, 10);
    const url = `https://api.football-data.org/v4/competitions/PL/matches?dateFrom=${today}&dateTo=${today}`;
    const body = await fetchText(url, { 'X-Auth-Token': apiKey });
    const matches = tidyMatches(JSON.parse(body));
    state.scores = {
      enabled: true,
      matches,
      live: matches.some((m) => LIVE_STATUS.has(m.status)),
      fetchedAt: Date.now(),
      error: null,
    };
  }

  async function pollTransfers() {
    const bySource = {};
    const failed = [];
    await Promise.all(TRANSFER_SOURCES.map(async ({ name, url }) => {
      try {
        bySource[name] = parseFeed(await fetchText(url));
      } catch (err) {
        failed.push(name);
      }
    }));
    // One outlet is enough to show something; all of them failing is an outage.
    if (!Object.keys(bySource).length) throw new Error(`no sources reachable (${failed.join(', ')})`);
    state.transfers = {
      stories: rankTransfers(bySource),
      sources: Object.keys(bySource).length,
      fetchedAt: Date.now(),
      error: null,
    };
  }

  /**
   * Run a poller, and never let it throw into the app.
   *
   * A failure keeps whatever was last known — a score from four minutes ago is
   * far better than an empty card — until it is old enough to be misleading, at
   * which point the card goes rather than lie. Repeated failures back off, so a
   * provider having a bad morning is not hammered.
   */
  const run = async (name, fn) => {
    if (!isWatched()) return;                       // nobody is looking
    if (Date.now() < nextTry[name]) return;         // still backing off
    try {
      await fn();
      failures[name] = 0;
      nextTry[name] = 0;
      onUpdate();
    } catch (err) {
      failures[name] += 1;
      // Wait one interval longer for each failure in a row, up to six.
      nextTry[name] = Date.now() + SCHEDULE[name].every * Math.min(failures[name], 6);

      const slot = state[name];
      const age = slot.fetchedAt ? Date.now() - slot.fetchedAt : Infinity;
      if (age > SCHEDULE[name].stale) {
        const why = String(err?.message || err);
        state[name] = name === 'scores'
          ? { enabled: Boolean(apiKey), matches: [], fetchedAt: null, error: why }
          : { stories: [], fetchedAt: null, error: why };
        onUpdate();
      }
      console.warn(`[feeds] ${name}: ${err?.message || err}`);
    }
  };

  return {
    snapshot: () => ({ scores: state.scores, transfers: state.transfers }),

    /**
     * Fetch anything that has never been fetched.
     *
     * The pollers refuse to spend a rate limit on an empty room, which means at
     * boot — when nobody is connected yet — they correctly do nothing. Without
     * this the first person through the door would then wait a whole interval,
     * up to ten minutes, looking at a card with nothing in it. Called when
     * somebody arrives, and a no-op once there is something to show.
     */
    wake() {
      if (!state.transfers.fetchedAt) run('transfers', pollTransfers);
      if (apiKey && !state.scores.fetchedAt) run('scores', pollScores);
    },

    async start() {
      await run('transfers', pollTransfers);
      await run('scores', pollScores);
      timers.push(setInterval(() => run('scores', pollScores), SCHEDULE.scores.every));
      timers.push(setInterval(() => run('transfers', pollTransfers), SCHEDULE.transfers.every));
      for (const t of timers) t.unref?.();
    },
    stop() {
      for (const t of timers) clearInterval(t);
      timers.length = 0;
    },
  };
}

export const _internals = { FIVE_MINUTES, LIVE_STATUS };
