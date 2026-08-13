// The position model: where players stand, and when they collide.
//
//   node test/positions.js

import {
  FORMATIONS, formationOf, POSITIONS, anchorCounts, layoutTeam, missingPositions,
  groupOf, DEFAULT_FORMATION,
} from '../public/formations.js';

const results = [];
const ok = (label, pass, extra = '') => {
  results.push(pass);
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${label}${extra ? `  — ${extra}` : ''}`);
};

const eight = formationOf('8:2-3-2');
let seq = 0;
const player = (name, position) => ({ id: `p${seq++}`, name, position });

console.log('Placement follows the position played\n');

const full = [
  player('Amal', 'GK'), player('Tanmay', 'LD'), player('Pratyush', 'RD'),
  player('Sharon', 'LM'), player('Harshit', 'CM'), player('Nishant', 'RM'),
  player('Naval', 'LF'), player('Nathan', 'RF'),
];
const laidOut = layoutTeam(eight, full);

ok('a full side occupies eight separate points', laidOut.length === 8);
ok('nobody overlaps when every position is different',
  laidOut.every((s) => s.players.length === 1));
ok('each player lands on their own formation slot', laidOut.every((s) => {
  const anchor = eight.anchors.find((an) => an.pos === s.pos);
  return anchor && anchor.x === s.x && anchor.y === s.y;
}));
ok('the keeper is at their own end', laidOut.find((s) => s.pos === 'GK').y === 90);
ok('a full correct side has no gaps', missingPositions(eight, full).length === 0);

console.log('\nTwo of the same position collide');

// The scenario the app exists for: two centre backs on one team.
const twoCBs = [player('Somya Panda', 'CB'), player('Tanmay', 'CB'), player('Amal', 'GK')];
const clashLayout = layoutTeam(eight, twoCBs);
const clash = clashLayout.find((s) => s.players.length > 1);

ok('two centre backs land on a single point', !!clash, clash ? `${clash.players.length} players` : 'no collision');
ok('the collision holds both of them',
  clash && clash.players.map((p) => p.name).sort().join(' & ') === 'Somya Panda & Tanmay',
  clash && clash.players.map((p) => p.name).join(', '));
ok('the collision is reported as a centre back clash', clash && clash.pos === 'CB', clash && clash.pos);
ok('2-3-2 has no centre back slot of its own, so it uses the position home',
  clash && clash.inFormation === false
  && clash.x === POSITIONS.CB.home.x && clash.y === POSITIONS.CB.home.y);
ok('the keeper beside them is untouched',
  clashLayout.find((s) => s.pos === 'GK').players.length === 1);

// Splitting them fixes it — which is the advice the app gives.
const splitA = layoutTeam(eight, [player('Somya Panda', 'CB'), player('Amal', 'GK')]);
const splitB = layoutTeam(eight, [player('Tanmay', 'CB'), player('Sherin', 'GK')]);
ok('one centre back per side produces no collision at all',
  splitA.every((s) => s.players.length === 1) && splitB.every((s) => s.players.length === 1));

console.log('\nFormations with room for more than one');

// 4-4-2 genuinely has two centre backs, so two players is correct there.
const backFour = formationOf('11:4-4-2');
const twoInFourFourTwo = layoutTeam(backFour, [player('A', 'CB'), player('B', 'CB')]);
ok('two centre backs in a 4-4-2 each get their own slot',
  twoInFourFourTwo.length === 2 && twoInFourFourTwo.every((s) => s.players.length === 1));

const threeInFourFourTwo = layoutTeam(backFour, [player('A', 'CB'), player('B', 'CB'), player('C', 'CB')]);
const third = threeInFourFourTwo.find((s) => s.players.length > 1);
ok('a third centre back in a 4-4-2 collides with one of them', !!third && third.players.length === 2);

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

ok('a half-filled side reports the positions nobody covers',
  missingPositions(eight, [player('Amal', 'GK'), player('Tanmay', 'LD')]).length === 6);

let sane = true;
const problems = [];
for (const [key, f] of Object.entries(FORMATIONS)) {
  if (f.anchors.length !== f.size) { sane = false; problems.push(`${key} has ${f.anchors.length} anchors for ${f.size} players`); }
  if (f.anchors.filter((an) => an.pos === 'GK').length !== 1) { sane = false; problems.push(`${key} needs exactly one GK`); }
  const gk = f.anchors.find((an) => an.pos === 'GK');
  if (gk.y < 60) { sane = false; problems.push(`${key} keeper is at y=${gk.y}`); }
  for (const an of f.anchors) {
    if (an.x < 0 || an.x > 100 || an.y < 0 || an.y > 100) { sane = false; problems.push(`${key} anchor ${an.pos} is off the pitch`); }
  }
}
ok(`all ${Object.keys(FORMATIONS).length} formations are well formed`, sane, problems.join('; '));

let homesOk = true;
for (const [code, info] of Object.entries(POSITIONS)) {
  if (!info.home || info.home.x < 5 || info.home.x > 95 || info.home.y < 5 || info.home.y > 95) {
    homesOk = false;
    problems.push(`${code} has no sensible home`);
  }
}
ok('every position has a home on the pitch for formations that lack it', homesOk);

const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
