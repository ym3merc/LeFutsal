// Kit palette and the musings deck. No server needed:
//
//   node test/teams.js

import { TEAM_COLORS, isTeamColor, textOn, isLight, outlineOn, colorName } from '../public/teams.js';
import { FACTS, createMusingDeck } from '../public/facts.js';

const results = [];
const ok = (label, pass, extra = '') => {
  results.push(pass);
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${label}${extra ? `  — ${extra}` : ''}`);
};

console.log('Kit palette\n');

ok('the palette is red, black, white and blue',
  TEAM_COLORS.map((c) => c.name).join(', ') === 'Red, Black, White, Blue',
  TEAM_COLORS.map((c) => c.name).join(', '));

ok('every palette colour is a valid hex', TEAM_COLORS.every((c) => /^#[0-9a-f]{6}$/i.test(c.hex)));
ok('palette colours are accepted', TEAM_COLORS.every((c) => isTeamColor(c.hex)));
ok('an off-palette colour is rejected', !isTeamColor('#123456'));
ok('colour matching ignores case', isTeamColor(TEAM_COLORS[0].hex.toUpperCase()));
ok('a colour can be named back', colorName(TEAM_COLORS[2].hex) === 'White', colorName(TEAM_COLORS[2].hex));

// A shirt is useless if you cannot read the initials on it.
ok('white is treated as a light kit', isLight('#f1f5f9'));
ok('black is treated as a dark kit', !isLight('#111827'));
ok('white shirts get dark initials', textOn('#f1f5f9') === '#0f172a', textOn('#f1f5f9'));
ok('black shirts get light initials', textOn('#111827') === '#ffffff', textOn('#111827'));
ok('red shirts get light initials', textOn('#dc2626') === '#ffffff', textOn('#dc2626'));
ok('blue shirts get light initials', textOn('#2563eb') === '#ffffff', textOn('#2563eb'));
ok('a light kit gets a firmer outline so it stays visible',
  outlineOn('#f1f5f9') !== outlineOn('#111827'));

function contrast(a, b) {
  const lum = (hex) => {
    const ch = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
const worst = TEAM_COLORS
  .map((c) => ({ name: c.name, ratio: contrast(c.hex, textOn(c.hex)) }))
  .sort((a, b) => a.ratio - b.ratio)[0];
ok('every kit reaches at least 4.5:1 contrast for its initials',
  worst.ratio >= 4.5, `worst is ${worst.name} at ${worst.ratio.toFixed(1)}:1`);

console.log('\nMusings');

ok('there are months of facts before anything repeats', FACTS.length >= 150, `${FACTS.length} facts`);
ok('no fact is empty or a stub', FACTS.every((f) => typeof f === 'string' && f.trim().length > 30));
ok('facts are unique', new Set(FACTS).size === FACTS.length);

// Two facts differing only in punctuation would still read as a repeat.
const fingerprints = FACTS.map((f) => f.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 60));
ok('no fact is a near-duplicate of another', new Set(fingerprints).size === fingerprints.length);
ok('the list stays small enough to ship inline',
  JSON.stringify(FACTS).length < 512 * 1024, `${(JSON.stringify(FACTS).length / 1024).toFixed(0)} KB`);

/** A stand-in for localStorage, so the deck can be exercised outside a browser. */
function fakeStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

// Deal the whole deck: every fact exactly once, no repeat along the way.
const deck = createMusingDeck({ storage: fakeStorage() });
const dealt = Array.from({ length: FACTS.length }, () => deck.next().index);
ok('a full deck deals every fact exactly once', new Set(dealt).size === FACTS.length,
  `${new Set(dealt).size} distinct of ${FACTS.length}`);
ok('the deck reports how many are left', deck.remaining() === 0, String(deck.remaining()));

const past = deck.next();
ok('the deck reshuffles instead of running out', typeof past.text === 'string');
ok('a reshuffle does not repeat the fact it just showed',
  past.index !== dealt[dealt.length - 1], `${dealt[dealt.length - 1]} then ${past.index}`);

// Reopening the app continues rather than starting over.
const shared = fakeStorage();
const firstVisit = createMusingDeck({ storage: shared });
const seen = [firstVisit.next().index, firstVisit.next().index, firstVisit.next().index];
const secondVisit = createMusingDeck({ storage: shared });
const afterReload = [secondVisit.next().index, secondVisit.next().index];
ok('closing and reopening continues the deck rather than restarting',
  !seen.includes(afterReload[0]) && !seen.includes(afterReload[1]),
  `saw ${seen.join(',')} then ${afterReload.join(',')}`);

// The original complaint: restarting always opened on the same fact.
const openers = new Set();
for (let i = 0; i < 12; i++) openers.add(createMusingDeck({ storage: fakeStorage() }).next().index);
ok('a fresh start does not always open on the same fact', openers.size > 1,
  `${openers.size} different openers in 12 fresh decks`);

// Private windows and Node have no localStorage; it must still work.
const noStore = createMusingDeck({ storage: null });
const withoutStorage = [noStore.next().index, noStore.next().index, noStore.next().index];
ok('it works with no storage at all', new Set(withoutStorage).size === 3);

// A corrupt or stale entry must not wedge it.
const corrupt = fakeStorage();
corrupt.setItem('wfl.musings.v1', 'not json');
ok('a corrupt saved deck is discarded quietly',
  typeof createMusingDeck({ storage: corrupt }).next().text === 'string');

const wrongSize = fakeStorage();
wrongSize.setItem('wfl.musings.v1', JSON.stringify({ order: [0, 1, 2], at: 1 }));
ok('a deck saved when the list was a different size is rebuilt',
  typeof createMusingDeck({ storage: wrongSize }).next().text === 'string');

// A fixed random source must give a repeatable deal, so this is testable at all.
const seeded = (seq) => { let i = 0; return () => seq[i++ % seq.length]; };
const a = createMusingDeck({ storage: fakeStorage(), random: seeded([0.1, 0.9, 0.5, 0.3]) });
const b = createMusingDeck({ storage: fakeStorage(), random: seeded([0.1, 0.9, 0.5, 0.3]) });
ok('the same random source deals the same deck', a.next().index === b.next().index);

const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
