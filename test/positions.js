// Pure-function checks for the position model. No server needed:
//
//   node test/positions.js

import {
  FORMATIONS, formationOf, inferClosestPosition, anchorCounts,
  clampX, clampY, SNAP_RADIUS, groupOf, DEFAULT_FORMATION,
} from '../public/formations.js';

const results = [];
const ok = (label, pass, extra = '') => {
  results.push(pass);
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${label}${extra ? `  — ${extra}` : ''}`);
};

const eight = formationOf('8:2-3-2');
const posAt = (x, y) => inferClosestPosition(eight, x, y).pos;

console.log('8-a-side position inference\n');

// Dropping exactly on an anchor must return that anchor's position.
let exact = true;
for (const anchor of eight.anchors) {
  if (posAt(anchor.x, anchor.y) !== anchor.pos) exact = false;
}
ok('every anchor infers its own position', exact);

// Dropping near an anchor still reads as that position.
ok('a drop near the centre circle is CM', posAt(49, 47) === 'CM', posAt(49, 47));
ok('deep on the left of midfield is LM', posAt(24, 52) === 'LM', posAt(24, 52));
ok('in front of the goal line is GK', posAt(52, 88) === 'GK', posAt(52, 88));
ok('high on the right is RF', posAt(68, 18) === 'RF', posAt(68, 18));
ok('a defensive drop on the left is LD', posAt(33, 70) === 'LD', posAt(33, 70));

// Halfway between two anchors it must pick one of them, never something else.
const between = posAt(50, 35);                       // between CM and the forwards
ok('a point between anchors resolves to a neighbour', ['CM', 'LF', 'RF'].includes(between), between);

// Snapping only applies close in.
const near = inferClosestPosition(eight, 68, 25);    // RF anchor is 65,22
const far = inferClosestPosition(eight, 50, 60);     // no anchor nearby
ok('a drop beside an anchor is within snap range', near.distance <= SNAP_RADIUS, `d=${near.distance.toFixed(1)}`);
ok('a drop in open space is outside snap range', far.distance > SNAP_RADIUS, `d=${far.distance.toFixed(1)}`);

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

let sane = true;
const problems = [];
for (const [key, f] of Object.entries(FORMATIONS)) {
  if (f.anchors.length !== f.size) { sane = false; problems.push(`${key} has ${f.anchors.length} anchors for ${f.size} players`); }
  if (f.anchors.filter((a) => a.pos === 'GK').length !== 1) { sane = false; problems.push(`${key} needs exactly one GK`); }
  // Every team attacks upward, so the keeper belongs at the bottom of the pitch.
  const gk = f.anchors.find((a) => a.pos === 'GK');
  if (gk.y < 60) { sane = false; problems.push(`${key} keeper is at y=${gk.y}, should be near its own goal`); }
  for (const a of f.anchors) {
    if (a.x < 0 || a.x > 100 || a.y < 0 || a.y > 100) { sane = false; problems.push(`${key} anchor ${a.pos} is off the pitch`); }
  }
}
ok(`all ${Object.keys(FORMATIONS).length} formations are well formed`, sane, problems.join('; '));

console.log('\nClamping');
ok('a drop past the left touchline is pulled back on', clampX(-40) === 6, String(clampX(-40)));
ok('a drop past the goal line is pulled back on', clampY(140) === 95, String(clampY(140)));
ok('a drop inside the pitch is left alone', clampX(50) === 50 && clampY(50) === 50);

const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
