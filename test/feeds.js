// The outside-world feeds: parsing, ranking, and refusing to fall over.
//
//   node test/feeds.js

import { parseFeed, subjectsIn, rankTransfers, createFeeds } from '../feeds.js';

const results = [];
const ok = (label, pass, extra = '') => {
  results.push(pass);
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${label}${extra ? `  — ${extra}` : ''}`);
};

/* ── reading a feed ────────────────────────────────────────────────────── */
const RSS = `<?xml version="1.0"?><rss><channel>
  <item>
    <title><![CDATA[Arsenal open talks with Leverkusen over Jarell Quansah]]></title>
    <link>https://example.com/a</link>
    <pubDate>Fri, 14 Aug 2026 10:40:24 GMT</pubDate>
  </item>
  <item>
    <title>Spurs &amp; Chelsea in &#39;£40m&#39; race</title>
    <link>https://example.com/b</link>
    <pubDate>not a date</pubDate>
  </item>
</channel></rss>`;

const items = parseFeed(RSS);
ok('an RSS feed yields its items', items.length === 2, `${items.length}`);
ok('CDATA is unwrapped', items[0].title.startsWith('Arsenal open talks'), items[0].title);
ok('entities are decoded', items[1].title === "Spurs & Chelsea in '£40m' race", items[1].title);
ok('a date is read when there is one', typeof items[0].at === 'number');
ok('an unreadable date is not fatal', items[1].at === null);

const ATOM = `<feed><entry><title>Deal agreed</title>
  <link rel="alternate" href="https://example.com/c"/><updated>2026-08-15T10:00:00Z</updated></entry></feed>`;
ok('Atom entries are read too', parseFeed(ATOM)[0]?.link === 'https://example.com/c');

ok('rubbish in gives nothing out rather than an exception',
  parseFeed('<html><body>not a feed at all</body></html>').length === 0);
ok('an empty document is survivable', parseFeed('').length === 0);

/* ── who a headline is about ───────────────────────────────────────────── */
const subjects = subjectsIn('Arsenal open talks with Bayer Leverkusen over deal for Jarell Quansah');
ok('a player is picked out of a headline', subjects.includes('Jarell Quansah'), subjects.join(', '));
ok('a surname alone counts as the same story', subjects.includes('Quansah'));
ok('the leading word of a sentence is not mistaken for a name',
  !subjectsIn('The deal is done for Rodrygo').includes('The'));
ok('a headline about nobody yields nobody', subjectsIn('deal done at last').length === 0);

/* ── which story is making the most noise ──────────────────────────────── */
const now = Date.parse('2026-08-15T12:00:00Z');
const hoursAgo = (n) => now - n * 3600000;
const ranked = rankTransfers({
  Guardian: [
    { title: 'Chelsea expect Enzo Fernández to stay after City bid', link: 'g1', at: hoursAgo(2) },
    { title: 'Everton sign Bram Ceulemans on a free transfer', link: 'g2', at: hoursAgo(1) },
  ],
  BBC: [
    { title: 'Enzo Fernández to stay at Chelsea, says Maresca', link: 'b1', at: hoursAgo(3) },
    { title: 'Rain stops play at Lords', link: 'b2', at: hoursAgo(1) },
  ],
  Sky: [
    { title: 'Fernández staying put as deal collapses', link: 's1', at: hoursAgo(4) },
  ],
}, now);

ok('a story three papers are running comes first',
  /Fern[aá]ndez/.test(ranked[0]?.title ?? ''), ranked[0]?.title);
ok('and is marked as being in three of them', ranked[0]?.outlets === 3, String(ranked[0]?.outlets));
ok('a headline about nothing to do with transfers is dropped',
  !ranked.some((r) => r.title.includes('Lords')));
ok('the same story is not listed five times',
  ranked.filter((r) => /Fern[aá]ndez/.test(r.title)).length === 1);
ok('a quieter transfer story still makes the list',
  ranked.some((r) => r.title.includes('Ceulemans')));
ok('nothing to rank is not an error', rankTransfers({}).length === 0);

/* ── never taking the board down with it ───────────────────────────────── */
const failing = createFeeds({
  isWatched: () => true,
  fetchImpl: async () => { throw new Error('network is down'); },
});
await failing.start();
failing.stop();
const afterFailure = failing.snapshot();
ok('a total outage leaves an empty card, not an exception',
  Array.isArray(afterFailure.transfers.stories) && afterFailure.transfers.stories.length === 0);
ok('and says why', typeof afterFailure.transfers.error === 'string');
ok('scores stay switched off without a key', afterFailure.scores.enabled === false);

const rubbish = createFeeds({
  isWatched: () => true,
  fetchImpl: async () => ({ ok: true, status: 200, text: async () => '<not-a-feed/>' }),
});
await rubbish.start();
rubbish.stop();
ok('a feed that parses to nothing is not an error',
  rubbish.snapshot().transfers.error === null);

// Nobody watching means nobody spends the rate limit.
let calls = 0;
const idle = createFeeds({
  apiKey: 'x',
  isWatched: () => false,
  fetchImpl: async () => { calls += 1; return { ok: true, status: 200, text: async () => '' }; },
});
await idle.start();
idle.stop();
ok('an empty room is not polled', calls === 0, `${calls} calls`);

const withKey = createFeeds({ apiKey: 'x', isWatched: () => false });
ok('a key switches scores on', withKey.snapshot().scores.enabled === true);

const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
