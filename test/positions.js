// The position model: where players stand, and when they compete for a slot.
//
//   node test/positions.js

import {
  FORMATIONS, formationOf, POSITIONS, anchorCounts, layoutTeam, missingPositions,
  groupOf, familyOf, FAMILY_LABEL, DEFAULT_FORMATION,
} from '../public/formations.js';

const results = [];
const ok = (label, pass, extra = '') => {
  results.push(pass);
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${label}${extra ? `  — ${extra}` : ''}`);
};

const eight = formationOf('8:2-3-2');
let seq = 0;
const player = (name, position) => ({ id: `p${seq++}`, name, position });
const lay = (formation, players) => layoutTeam(formation, players).spots;
const clashIn = (spots) => spots.find((s) => s.players.length > 1);

console.log('Placement follows the position played\n');

const full = [
  player('Amal', 'GK'), player('Tanmay', 'LD'), player('Pratyush', 'RD'),
  player('Sharon', 'LM'), player('Harshit', 'CM'), player('Nishant', 'RM'),
  player('Naval', 'LF'), player('Nathan', 'RF'),
];
const laidOut = lay(eight, full);

ok('a full side occupies eight separate points', laidOut.length === 8);
ok('nobody overlaps when every position is different', laidOut.every((s) => s.players.length === 1));
ok('each player lands on their own formation slot', laidOut.every((s) => {
  const anchor = eight.anchors.find((an) => an.pos === s.pos);
  return anchor && anchor.x === s.x && anchor.y === s.y;
}));
ok('the keeper is at their own end', laidOut.find((s) => s.pos === 'GK').y === 90);
ok('a full correct side has no gaps', missingPositions(eight, full).length === 0);

console.log('\nThe same job under a different name');

// This is the case the old build missed: matching on the position code alone let
// a left back and a left defender sit on one team unnoticed.
const leftPair = lay(eight, [player('Sid', 'LB'), player('Tanmay', 'LD')]);
const leftClash = clashIn(leftPair);
ok('a left back and a left defender compete for the same slot', !!leftClash,
  leftClash ? leftClash.players.map((p) => p.name).join(' + ') : 'no collision');
ok('the clash is named after the role, not one of the codes',
  leftClash && leftClash.family === 'leftDefence', leftClash && leftClash.family);
ok('a left back on their own simply fills the left defender slot',
  lay(eight, [player('Sid', 'LB')])[0].pos === 'LD');
ok('one on each side is not a clash at all',
  !clashIn(lay(eight, [player('Sid', 'LB')])) && !clashIn(lay(eight, [player('Tanmay', 'LD')])));

// CM, CDM and CAM are one job, and 2-3-2 has a single central slot.
const midPair = lay(eight, [player('Anbu', 'CAM'), player('Sharon', 'CDM')]);
ok('an attacking mid and a defensive mid compete for the one central slot', !!clashIn(midPair),
  clashIn(midPair) ? clashIn(midPair).players.map((p) => p.name).join(' + ') : 'no collision');

console.log('\nCapacity is judged against the formation, not the name');

// Two centre backs genuinely fit a two-man defence. Pretending that is a clash
// would be wrong football; the uneven-spread warning covers it instead.
const twoCBs = lay(eight, [player('Somya Panda', 'CB'), player('Tanmay', 'CB')]);
ok('two centre backs fill a two-man defence without stacking',
  twoCBs.length === 2 && twoCBs.every((s) => s.players.length === 1));
ok('a third centre back has no defensive slot left and stacks',
  !!clashIn(lay(eight, [player('A', 'CB'), player('B', 'CB'), player('C', 'CB')])));

const twoStrikers = lay(eight, [player('A', 'ST'), player('B', 'ST')]);
ok('two strikers fill the two forward slots', twoStrikers.length === 2
  && twoStrikers.every((s) => s.players.length === 1));
ok('a third striker stacks', !!clashIn(lay(eight, [player('A', 'ST'), player('B', 'ST'), player('C', 'ST')])));

ok('two keepers always clash — there is only ever one goal',
  !!clashIn(lay(eight, [player('Amal', 'GK'), player('Sherin', 'GK')])));

const backFour = formationOf('11:4-4-2');
ok('two centre backs in a 4-4-2 each get their own slot',
  lay(backFour, [player('A', 'CB'), player('B', 'CB')]).every((s) => s.players.length === 1));
ok('a back four takes four defenders and stacks the fifth',
  !!clashIn(lay(backFour, [player('A', 'CB'), player('B', 'CB'), player('C', 'CB'),
    player('D', 'LB'), player('E', 'RB')])));

console.log('\nFormation shape');

const counts = anchorCounts(eight);
ok('8-a-side has 8 anchors', eight.anchors.length === 8);
ok('8-a-side is 1 keeper, 2 defenders, 3 midfielders, 2 forwards',
  counts.GK === 1 && counts.LD === 1 && counts.RD === 1
  && counts.LM === 1 && counts.CM === 1 && counts.RM === 1
  && counts.LF === 1 && counts.RF === 1);

const groups = { goalkeeper: 0, defender: 0, midfielder: 0, forward: 0 };
for (const anchor of eight.anchors) groups[groupOf(anchor.pos)] += 1;
ok('role split is 1-2-3-2',
  groups.goalkeeper === 1 && groups.defender === 2 && groups.midfielder === 3 && groups.forward === 2,
  JSON.stringify(groups));

ok('the default formation is 8-a-side', formationOf(DEFAULT_FORMATION).size === 8);
ok('a half-filled side reports the slots nobody covers',
  missingPositions(eight, [player('Amal', 'GK'), player('Tanmay', 'LD')]).length === 6);

ok('every position belongs to a family with a readable name',
  Object.values(POSITIONS).every((p) => typeof FAMILY_LABEL[p.family] === 'string'));
ok('familyOf agrees with the table', familyOf('LB') === 'leftDefence' && familyOf('CAM') === 'centreMid');

// Whatever order players arrive in, the same squad must draw the same way.
const shuffled = [...full].reverse();
ok('the layout does not depend on the order players were added',
  JSON.stringify(lay(eight, full).map((s) => [s.pos, s.players.map((p) => p.id)]))
  === JSON.stringify(lay(eight, shuffled).map((s) => [s.pos, s.players.map((p) => p.id)])));

// Nobody may be silently dropped, whatever the squad.
let everyoneShown = true;
for (const [, f] of Object.entries(FORMATIONS)) {
  const squad = Object.keys(POSITIONS).map((code, i) => player(`P${i}`, code));
  const placed = lay(f, squad).reduce((n, s) => n + s.players.length, 0);
  if (placed !== squad.length) everyoneShown = false;
}
ok('every player is placed somewhere in every formation', everyoneShown);

const problems = [];
let sane = true;
for (const [key, f] of Object.entries(FORMATIONS)) {
  if (f.anchors.length !== f.size) { sane = false; problems.push(`${key} has ${f.anchors.length} anchors for ${f.size}`); }
  if (f.anchors.filter((an) => an.pos === 'GK').length !== 1) { sane = false; problems.push(`${key} needs exactly one GK`); }
  if (f.anchors.find((an) => an.pos === 'GK').y < 60) { sane = false; problems.push(`${key} keeper is upfield`); }
  for (const an of f.anchors) {
    if (an.x < 0 || an.x > 100 || an.y < 0 || an.y > 100) { sane = false; problems.push(`${key} ${an.pos} is off the pitch`); }
  }
}
ok(`all ${Object.keys(FORMATIONS).length} formations are well formed`, sane, problems.join('; '));

ok('every position has a home on the pitch',
  Object.values(POSITIONS).every((p) => p.home && p.home.x >= 5 && p.home.x <= 95 && p.home.y >= 5 && p.home.y <= 95));

const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
