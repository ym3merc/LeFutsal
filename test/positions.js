// The position model: where players stand, and when they compete for a slot.
//
//   node test/positions.js

import {
  FORMATIONS, formationOf, POSITIONS, anchorCounts, layoutTeam, missingPositions,
  groupOf, familyOf, FAMILY_LABEL, DEFAULT_FORMATION, combinedPoint, numberSpots, displayRows,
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

/* ── the shared pitch, portrait and landscape ─────────────────────────── */
// Whichever way round the pitch is drawn, both sides must land inside their own
// half, keep their keeper at their own end, and keep their wide players on the
// flank the position names them for.
for (const view of ['vertical', 'horizontal']) {
  const along = (pt) => (view === 'horizontal' ? pt.x : pt.y);
  const across = (pt) => (view === 'horizontal' ? pt.y : pt.x);

  let inHalf = true;
  let keepersHome = true;
  let onPitch = true;
  for (const [, f] of Object.entries(FORMATIONS)) {
    for (const anchor of f.anchors) {
      const a = combinedPoint(anchor, true, view);
      const b = combinedPoint(anchor, false, view);
      if (along(a) > 50 || along(b) < 50) inHalf = false;
      for (const pt of [a, b]) {
        if (pt.x < 0 || pt.x > 100 || pt.y < 0 || pt.y > 100) onPitch = false;
      }
      if (anchor.pos === 'GK' && (along(a) > 12 || along(b) < 88)) keepersHome = false;
    }
  }
  ok(`${view}: neither side strays out of its own half`, inHalf);
  ok(`${view}: every spot lands on the pitch`, onPitch);
  ok(`${view}: each keeper stands at their own end`, keepersHome);

  // A team's left wing and the opposition's left wing face each other across
  // the halfway line, so they sit on opposite flanks of the picture.
  const lw = { pos: 'LW', x: 14, y: 26 };
  ok(`${view}: the two sides' left flanks are on opposite sides`,
    (across(combinedPoint(lw, true, view)) - 50) * (across(combinedPoint(lw, false, view)) - 50) < 0);
}

ok('the default view is the portrait one',
  JSON.stringify(combinedPoint({ x: 20, y: 70 }, true))
  === JSON.stringify(combinedPoint({ x: 20, y: 70 }, true, 'vertical')));

/* ── squad numbers ─────────────────────────────────────────────────────── */
{
  const squad = ['GK', 'LD', 'CB', 'RD', 'LM', 'CM', 'RM', 'ST'].map((c, i) => player(`N${i}`, c));
  const spots = lay(formationOf('8:3-3-1'), squad);
  const numbers = numberSpots(spots);
  const keeper = squad.find((p) => p.position === 'GK');
  const striker = squad.find((p) => p.position === 'ST');

  ok('the keeper wears 1', numbers.get(keeper.id) === 1);
  ok('the furthest forward wears the highest number',
    numbers.get(striker.id) === Math.max(...[...numbers.values()]));
  ok('every player gets a number', [...numbers.keys()].length === squad.length);
  ok('no two players share a number', new Set(numbers.values()).size === squad.length);

  // Two players stacked on one slot still take a number each.
  const crowded = [...squad, player('Nx', 'CB')];
  const stacked = numberSpots(lay(formationOf('8:3-3-1'), crowded));
  ok('a clash does not cost anybody their number',
    new Set(stacked.values()).size === crowded.length);

  // The same squad in a different formation keeps the keeper at 1 and hands out
  // a full set, so switching formation cannot leave a gap or a duplicate.
  let stable = true;
  for (const [, f] of Object.entries(FORMATIONS)) {
    const ns = numberSpots(lay(f, squad));
    if (ns.get(keeper.id) !== 1 || new Set(ns.values()).size !== squad.length) stable = false;
  }
  ok('every formation numbers the same squad cleanly', stable);
}

/* ── placing a player by hand ──────────────────────────────────────────── */
// Dropping somebody on a spot must stand them there whatever they are down as,
// and the position they are down as has to survive it, because that is what
// gets printed in brackets beside the slot they are filling.
{
  const at = (spots, pos) => spots.find((s) => s.pos === pos);
  const eightThreeThreeOne = formationOf('8:3-3-1');
  const squad = ['GK', 'LD', 'CB', 'RD', 'LM', 'CM', 'RM', 'ST'].map((c) => player(`Own-${c}`, c));
  const striker = squad.find((p) => p.position === 'ST');

  striker.placed = 'CB';
  const spots = lay(eightThreeThreeOne, squad);
  ok('a placed player stands where they were put', at(spots, 'CB').players.some((p) => p.id === striker.id));
  ok('being placed does not change the position they play', striker.position === 'ST');
  ok('the player they displaced is still on the pitch',
    spots.reduce((n, s) => n + s.players.length, 0) === squad.length);

  // The centre back who would have had that slot has to go somewhere, and the
  // sheet has to say so: both are on CB, which is the clash worth seeing.
  ok('two players on one spot show up as a clash', at(spots, 'CB').players.length === 2);

  // A formation with two of a position takes two placements without stacking.
  const eleven = formationOf('11:4-4-2');
  const backs = [player('BackA', 'CB'), player('BackB', 'CB')];
  backs[0].placed = 'CB';
  backs[1].placed = 'CB';
  const twoCbs = lay(eleven, backs).filter((s) => s.pos === 'CB');
  ok('a formation with two of a slot takes two placements',
    twoCbs.length === 2 && twoCbs.every((s) => s.players.length === 1));

  // Placing into a slot this formation does not have must not lose anybody.
  const lost = player('Nomad', 'CM');
  lost.placed = 'LWB';
  const fallback = lay(eightThreeThreeOne, [lost]);
  ok('a placement the formation cannot honour falls back to the position',
    fallback.reduce((n, s) => n + s.players.length, 0) === 1);

  // Clearing the placement hands them back to the automatic layout.
  striker.placed = null;
  ok('clearing a placement returns them to their own position',
    at(lay(eightThreeThreeOne, squad), 'CB').players.length === 1);

  // Nobody may be dropped, in any formation, however they were placed.
  let allKept = true;
  for (const [, f] of Object.entries(FORMATIONS)) {
    const odd = squad.map((p) => ({ ...p, placed: 'GK' }));   // everyone on one spot
    if (lay(f, odd).reduce((n, s) => n + s.players.length, 0) !== odd.length) allKept = false;
  }
  ok('every player survives even when all are placed on one spot', allKept);
}

/* ── the lines a team sheet is drawn on ───────────────────────────── */
// Real depth crowds the keeper against the defence; a printed sheet spaces its
// lines evenly. The display mapping must do the second without disturbing the
// first, which is what decides who stands where.
{
  let ordered = true;
  let spread = true;
  let inHalf = true;
  let worst = 100;

  for (const [key, f] of Object.entries(FORMATIONS)) {
    const rows = displayRows(f);

    // A line nearer its own goal must still be drawn nearer its own goal.
    const byDepth = [...new Set(f.anchors.map((an) => an.y))].sort((m, n) => n - m);
    for (let i = 1; i < byDepth.length; i++) {
      if (rows.get(byDepth[i]) >= rows.get(byDepth[i - 1])) ordered = false;
    }

    const pts = f.anchors.map((an) => combinedPoint({ ...an, dy: rows.get(an.y) }, true));
    for (const pt of pts) {
      if (pt.y < 0 || pt.y > 50) inHalf = false;      // never past the halfway line
    }

    // The closest two lines that share a column, which is what sets how tall
    // the pitch has to be. Evening the lines out must not make it worse.
    const gapIn = (list) => {
      let g = 100;
      for (let i = 0; i < list.length; i++) {
        for (let j = i + 1; j < list.length; j++) {
          if (Math.abs(list[i].x - list[j].x) > 12) continue;
          const d = Math.abs(list[i].y - list[j].y);
          if (d > 0.5) g = Math.min(g, d);
        }
      }
      return g;
    };
    const before = gapIn(f.anchors.map((an) => combinedPoint(an, true)));
    const after = gapIn(pts);
    worst = Math.min(worst, after);
    // 3-5-2 staggers its midfield either side of the tolerance, so allow a hair.
    if (after < before - 1.5) spread = false;
  }

  ok('the lines stay in depth order', ordered);
  ok('no line is drawn past the halfway line', inHalf);
  ok('evening the lines out never crowds them further', spread);
  ok('the closest two lines still leave room', worst > 8, `${worst.toFixed(1)}% apart`);

  // A formation with one line must still land somewhere sensible.
  const single = displayRows({ anchors: [{ pos: 'GK', x: 50, y: 90 }] });
  ok('a formation with a single line is still placed', single.get(90) > 0 && single.get(90) < 100);

  // The transform is display only: the position model is untouched.
  const spots = lay(formationOf('8:3-3-1'), ['GK', 'LD', 'CB', 'RD', 'LM', 'CM', 'RM', 'ST']
    .map((c, i) => player(`Row-${i}`, c)));
  ok('every spot carries a line to be drawn on', spots.every((s) => typeof s.dy === 'number'));
  ok('the true depth is still there to work from', spots.every((s) => typeof s.y === 'number'));
}

const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
