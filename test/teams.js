// Kit palette and the daily musing. No server needed:
//
//   node test/teams.js

import { TEAM_COLORS, isTeamColor, textOn, isLight, outlineOn, colorName } from '../public/teams.js';
import { FACTS, factForToday } from '../public/facts.js';

const results = [];
const ok = (label, pass, extra = '') => {
  results.push(pass);
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${label}${extra ? `  — ${extra}` : ''}`);
};

console.log('Kit palette\n');

ok('the palette is red, black, white and blue',
  TEAM_COLORS.map((c) => c.name).join(', ') === 'Red, Black, White, Blue',
  TEAM_COLORS.map((c) => c.name).join(', '));

ok('every palette colour is a valid hex',
  TEAM_COLORS.every((c) => /^#[0-9a-f]{6}$/i.test(c.hex)));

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

// Contrast ratio against the chosen ink, so no kit is borderline unreadable.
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

console.log('\nDaily musing');

ok('there are months of facts before anything repeats',
  FACTS.length >= 150, `${FACTS.length} facts — ${(FACTS.length / 30.4).toFixed(1)} months`);
ok('no fact is empty or a stub', FACTS.every((f) => typeof f === 'string' && f.trim().length > 30));
ok('facts are unique', new Set(FACTS).size === FACTS.length);

// Catch near-duplicates too — two facts differing only in punctuation would still
// read as a repeat to whoever gets them two days apart.
const fingerprints = FACTS.map((f) => f.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 60));
ok('no fact is a near-duplicate of another', new Set(fingerprints).size === fingerprints.length);

ok('the list stays small enough to ship inline',
  JSON.stringify(FACTS).length < 512 * 1024, `${(JSON.stringify(FACTS).length / 1024).toFixed(0)} KB`);

const a = factForToday();
const b = factForToday();
ok('the same day gives the same fact', a.text === b.text);
ok('stepping forward gives a different one', factForToday(1).text !== a.text);
ok('stepping wraps around instead of running out',
  factForToday(FACTS.length).text === a.text);
ok('a negative step stays in range', FACTS.includes(factForToday(-1).text));

// Walking a year must never land outside the list.
let allValid = true;
for (let d = 0; d < 400; d++) if (!FACTS.includes(factForToday(d).text)) allValid = false;
ok('every day of the year maps to a real fact', allValid);

const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
