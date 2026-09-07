// Shared between the browser and the Node server (both load this as an ES module).
//
// Pitch coordinates are percentages, never pixels, so a lineup survives any
// resize. Every team attacks UPWARD: y = 100 is its own goal line, y = 0 is the
// opposition goal. That means low x is the team's left, so LD/LM/LF sit at x < 50.

// `home` is where a position naturally stands when the chosen formation has no
// slot of its own for it.
//
// `family` is what stops the clash check being fooled by vocabulary. A left back
// and a left defender are the same job under two names, so they compete for the
// same slot; matching on the position code alone would let both sit on one team
// unnoticed, which is the whole thing this app exists to catch.
export const POSITIONS = {
  GK:  { label: 'Goalkeeper',        group: 'goalkeeper', family: 'goal',          home: { x: 50, y: 90 } },

  LB:  { label: 'Left Back',         group: 'defender',   family: 'leftDefence',   home: { x: 18, y: 72 } },
  LD:  { label: 'Left Defender',     group: 'defender',   family: 'leftDefence',   home: { x: 35, y: 72 } },
  LWB: { label: 'Left Wing Back',    group: 'defender',   family: 'leftDefence',   home: { x: 12, y: 60 } },
  CB:  { label: 'Centre Back',       group: 'defender',   family: 'centreDefence', home: { x: 50, y: 74 } },
  RD:  { label: 'Right Defender',    group: 'defender',   family: 'rightDefence',  home: { x: 65, y: 72 } },
  RB:  { label: 'Right Back',        group: 'defender',   family: 'rightDefence',  home: { x: 82, y: 72 } },
  RWB: { label: 'Right Wing Back',   group: 'defender',   family: 'rightDefence',  home: { x: 88, y: 60 } },

  LM:  { label: 'Left Midfielder',   group: 'midfielder', family: 'leftMid',       home: { x: 22, y: 48 } },
  CDM: { label: 'Defensive Mid',     group: 'midfielder', family: 'centreMid',     home: { x: 50, y: 60 } },
  CM:  { label: 'Centre Midfielder', group: 'midfielder', family: 'centreMid',     home: { x: 50, y: 48 } },
  CAM: { label: 'Attacking Mid',     group: 'midfielder', family: 'centreMid',     home: { x: 50, y: 34 } },
  RM:  { label: 'Right Midfielder',  group: 'midfielder', family: 'rightMid',      home: { x: 78, y: 48 } },

  LW:  { label: 'Left Wing',         group: 'forward',    family: 'leftAttack',    home: { x: 14, y: 26 } },
  LF:  { label: 'Left Forward',      group: 'forward',    family: 'leftAttack',    home: { x: 35, y: 22 } },
  ST:  { label: 'Striker',           group: 'forward',    family: 'centreAttack',  home: { x: 50, y: 18 } },
  RF:  { label: 'Right Forward',     group: 'forward',    family: 'rightAttack',   home: { x: 65, y: 22 } },
  RW:  { label: 'Right Wing',        group: 'forward',    family: 'rightAttack',   home: { x: 86, y: 26 } },
};

export const familyOf = (code) => POSITIONS[code]?.family ?? 'centreMid';

/** Plain-English name for a family, used in warnings. */
export const FAMILY_LABEL = {
  goal: 'goalkeeper',
  leftDefence: 'left-sided defender',
  centreDefence: 'centre back',
  rightDefence: 'right-sided defender',
  leftMid: 'left-sided midfielder',
  centreMid: 'central midfielder',
  rightMid: 'right-sided midfielder',
  leftAttack: 'left-sided forward',
  centreAttack: 'central forward',
  rightAttack: 'right-sided forward',
};

export const POSITION_CODES = Object.keys(POSITIONS);
export const GROUPS = ['goalkeeper', 'defender', 'midfielder', 'forward'];
export const GROUP_LABEL = {
  goalkeeper: 'Goalkeepers', defender: 'Defenders',
  midfielder: 'Midfielders', forward: 'Forwards',
};
/** What goes on the badge above a shirt number. */
export const GROUP_ABBR = {
  goalkeeper: 'GK', defender: 'DEF', midfielder: 'MID', forward: 'FWD',
};

export const groupOf = (code) => POSITIONS[code]?.group ?? 'midfielder';
export const labelOf = (code) => POSITIONS[code]?.label ?? code;

/** An anchor is the ideal spot for one position in a formation. */
const a = (pos, x, y) => ({ pos, x, y });

export const FORMATIONS = {
  '5:1-2-1': {
    size: 5, name: '1-2-1', sideLabel: '5-a-side',
    anchors: [a('GK', 50, 90), a('CB', 50, 68), a('LM', 28, 45), a('RM', 72, 45), a('ST', 50, 20)],
  },
  '6:2-2-1': {
    size: 6, name: '2-2-1', sideLabel: '6-a-side',
    anchors: [a('GK', 50, 90), a('LD', 30, 68), a('RD', 70, 68), a('LM', 30, 44), a('RM', 70, 44), a('ST', 50, 20)],
  },
  '7:2-3-1': {
    size: 7, name: '2-3-1', sideLabel: '7-a-side',
    anchors: [a('GK', 50, 90), a('LD', 30, 68), a('RD', 70, 68),
              a('LM', 20, 45), a('CM', 50, 45), a('RM', 80, 45), a('ST', 50, 20)],
  },
  '7:3-2-1': {
    size: 7, name: '3-2-1', sideLabel: '7-a-side',
    anchors: [a('GK', 50, 90), a('LD', 22, 68), a('CB', 50, 68), a('RD', 78, 68),
              a('LM', 33, 44), a('RM', 67, 44), a('ST', 50, 20)],
  },

  // The default weekly game: 8 a side, 1 keeper / 2 defenders / 3 midfielders / 2 forwards.
  '8:2-3-2': {
    size: 8, name: '2-3-2', sideLabel: '8-a-side', default: true,
    anchors: [a('GK', 50, 90),
              a('LD', 35, 72), a('RD', 65, 72),
              a('LM', 22, 48), a('CM', 50, 48), a('RM', 78, 48),
              a('LF', 35, 22), a('RF', 65, 22)],
  },
  '8:3-2-2': {
    size: 8, name: '3-2-2', sideLabel: '8-a-side',
    anchors: [a('GK', 50, 90),
              a('LD', 22, 72), a('CB', 50, 72), a('RD', 78, 72),
              a('LM', 32, 46), a('RM', 68, 46),
              a('LF', 35, 21), a('RF', 65, 21)],
  },
  '8:3-3-1': {
    size: 8, name: '3-3-1', sideLabel: '8-a-side',
    anchors: [a('GK', 50, 90),
              a('LD', 22, 72), a('CB', 50, 72), a('RD', 78, 72),
              a('LM', 22, 46), a('CM', 50, 46), a('RM', 78, 46),
              a('ST', 50, 19)],
  },

  '9:3-3-2': {
    size: 9, name: '3-3-2', sideLabel: '9-a-side',
    anchors: [a('GK', 50, 91), a('LD', 20, 70), a('CB', 50, 70), a('RD', 80, 70),
              a('LM', 20, 45), a('CM', 50, 45), a('RM', 80, 45), a('LF', 35, 20), a('RF', 65, 20)],
  },
  '11:4-4-2': {
    size: 11, name: '4-4-2', sideLabel: '11-a-side',
    anchors: [a('GK', 50, 92), a('LB', 14, 70), a('CB', 38, 70), a('CB', 62, 70), a('RB', 86, 70),
              a('LM', 14, 45), a('CM', 38, 45), a('CM', 62, 45), a('RM', 86, 45),
              a('ST', 35, 19), a('ST', 65, 19)],
  },
  '11:4-3-3': {
    size: 11, name: '4-3-3', sideLabel: '11-a-side',
    anchors: [a('GK', 50, 92), a('LB', 14, 70), a('CB', 38, 70), a('CB', 62, 70), a('RB', 86, 70),
              a('CM', 26, 46), a('CDM', 50, 52), a('CM', 74, 46),
              a('LW', 17, 20), a('ST', 50, 17), a('RW', 83, 20)],
  },
  '11:4-2-3-1': {
    size: 11, name: '4-2-3-1', sideLabel: '11-a-side',
    anchors: [a('GK', 50, 92), a('LB', 14, 72), a('CB', 38, 72), a('CB', 62, 72), a('RB', 86, 72),
              a('CDM', 35, 52), a('CDM', 65, 52),
              a('LW', 16, 32), a('CAM', 50, 32), a('RW', 84, 32), a('ST', 50, 13)],
  },
  '11:3-5-2': {
    size: 11, name: '3-5-2', sideLabel: '11-a-side',
    anchors: [a('GK', 50, 92), a('CB', 25, 71), a('CB', 50, 71), a('CB', 75, 71),
              a('LWB', 10, 46), a('CM', 30, 44), a('CDM', 50, 50), a('CM', 70, 44), a('RWB', 90, 46),
              a('ST', 35, 19), a('ST', 65, 19)],
  },
};

export const DEFAULT_FORMATION = '8:2-3-2';
export const FORMATION_KEYS = Object.keys(FORMATIONS);
export const formationOf = (key) => FORMATIONS[key] ?? FORMATIONS[DEFAULT_FORMATION];

/** How many players each formation expects in a given position. */
export function anchorCounts(formation) {
  const counts = {};
  for (const anchor of formation.anchors) counts[anchor.pos] = (counts[anchor.pos] ?? 0) + 1;
  return counts;
}

// Where a team sheet puts its lines, as opposed to where they stand in a match.
//
// Real depth crowds the near end: a keeper is six yards out and the defence
// twenty-five, so on a shared pitch those two lines end up almost touching
// while midfield and attack have room to spare. Printed team sheets do not do
// this — they space the lines evenly, and that is what makes them readable.
//
// So the lines are spread evenly between the goal and the halfway line for
// DISPLAY only. Nothing about the model changes: `y` still says where a
// position really plays and still drives which slot a player claims; `dy` is
// only where the line is drawn.
const GOAL_ROW = 92;    // the keeper's line
const FRONT_ROW = 14;   // the furthest forward line
const ROW_TOLERANCE = 4;

export function displayRows(formation) {
  const ys = [...new Set(formation.anchors.map((a) => a.y))].sort((m, n) => n - m);

  // Anchors a few points apart are one line drawn with a slight stagger, and
  // must stay one line — pulling them apart would invent a row that is not
  // there and squeeze all the others.
  const lines = [];
  for (const y of ys) {
    const last = lines[lines.length - 1];
    if (last && last[0] - y <= ROW_TOLERANCE) last.push(y);
    else lines.push([y]);
  }

  const rows = new Map();
  const step = lines.length > 1 ? (GOAL_ROW - FRONT_ROW) / (lines.length - 1) : 0;
  lines.forEach((line, i) => {
    const base = lines.length > 1 ? GOAL_ROW - step * i : (GOAL_ROW + FRONT_ROW) / 2;
    // Keep a stagger inside a line, just a gentler one.
    const mid = (Math.max(...line) + Math.min(...line)) / 2;
    for (const y of line) rows.set(y, base + (y - mid) / 2);
  });
  return rows;
}

const distanceTo = (anchor, position) => {
  const home = POSITIONS[position]?.home ?? { x: 50, y: 50 };
  return Math.hypot(anchor.x - home.x, anchor.y - home.y);
};

/**
 * Work out where each player stands.
 *
 * A player dropped onto a spot is put there, full stop: `placed` is the slot
 * somebody chose for them by hand, and a choice made by hand outranks anything
 * worked out from a position. Everyone else claims a slot by walking down a
 * preference order: the slot with their exact position, then one in the same
 * family (a left back will take the left defender slot), then anywhere in the
 * same group, then the nearest slot going spare. Whoever cannot claim a slot of
 * their own is overflow, and gets stacked on the closest slot in their family.
 *
 * That overflow IS the warning: it means the side is carrying more of a role
 * than it can field, which is the imbalance the app exists to surface.
 */
export function layoutTeam(formation, players) {
  const rows = displayRows(formation);
  const slots = formation.anchors.map((anchor, index) => ({
    ...anchor,
    index,
    dy: rows.get(anchor.y) ?? anchor.y,
    family: familyOf(anchor.pos),
    group: groupOf(anchor.pos),
    players: [],
  }));

  // A stable starting order keeps the result identical for the same squad,
  // whatever sequence the players were added in.
  let pending = [...players].sort((a, b) =>
    a.position.localeCompare(b.position) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));

  // Hand placements, before anything is worked out. A formation may hold two
  // slots of one position, so a free one is taken first and players only pile
  // up once they have all gone — dropping two players on the same spot when
  // there is only one of it is a clash, and showing it is the point.
  const unplaced = [];
  for (const p of pending) {
    const mine = slots.filter((s) => s.pos === p.placed);
    if (!mine.length) { unplaced.push(p); continue; }
    (mine.find((s) => !s.players.length) ?? mine[0]).players.push(p);
  }
  pending = unplaced;

  // Which roles this formation actually has a place for.
  const familiesOnPitch = new Set(slots.map((s) => s.family));

  const preferences = [
    (slot, p) => slot.pos === p.position,
    (slot, p) => slot.family === familyOf(p.position),
    // Widening to the whole group is only allowed when the formation has no
    // slot for the player's role at all — a striker in a 2-3-2, which fields
    // wide forwards, has to go somewhere. If the role DOES exist and is taken,
    // the player must overflow instead, because that is the clash worth seeing:
    // a left back may not quietly become a right back.
    (slot, p) => !familiesOnPitch.has(familyOf(p.position)) && slot.group === groupOf(p.position),
  ];

  for (const matches of preferences) {
    const stillPending = [];
    for (const p of pending) {
      const options = slots.filter((s) => !s.players.length && matches(s, p));
      if (!options.length) { stillPending.push(p); continue; }
      options.sort((m, n) => distanceTo(m, p.position) - distanceTo(n, p.position) || m.index - n.index);
      options[0].players.push(p);
    }
    pending = stillPending;
  }

  // Nobody left a free slot for these: stack them where they belong best.
  for (const p of pending) {
    const nearest = (list) => list.slice()
      .sort((m, n) => distanceTo(m, p.position) - distanceTo(n, p.position) || m.index - n.index)[0];
    const home = nearest(slots.filter((s) => s.family === familyOf(p.position)))
      ?? nearest(slots.filter((s) => s.group === groupOf(p.position)))
      ?? nearest(slots);
    home.players.push(p);
  }

  return {
    spots: slots.filter((s) => s.players.length),
    empty: slots.filter((s) => !s.players.length),
  };
}

/**
 * Where a spot sits on a pitch shared by both sides, as a percentage of it.
 *
 * A formation is written from its own team's point of view: y=90 is their own
 * goal, y=20 is the opposition's. Team A always defends the near end — the top
 * of a portrait pitch, the left of a landscape one — so its coordinates are
 * turned to face the other way.
 *
 * Left and right turn with the team. A side attacking downward has its own left
 * on the right of the picture; a side attacking rightward has it at the top.
 * Getting that wrong would put every wide player on the wrong flank, so each
 * case mirrors the lateral axis to suit.
 *
 * Used by the board in both orientations and by the exported image, so all
 * three always agree.
 */
export function combinedPoint(spot, onTop, orientation = 'vertical') {
  // `dy` is the line this spot is drawn on — evenly spaced, so the sheet reads
  // cleanly. Anything without one (a bare anchor in a test) uses its true depth.
  const y = spot.dy ?? spot.y;
  if (orientation === 'horizontal') {
    return onTop
      ? { x: (100 - y) / 2, y: spot.x }               // left half, attacking right
      : { x: 50 + y / 2, y: 100 - spot.x };           // right half, attacking left
  }
  return onTop
    ? { x: 100 - spot.x, y: (100 - y) / 2 }           // top half, attacking down
    : { x: spot.x, y: 50 + y / 2 };                   // bottom half, attacking up
}

/**
 * Squad numbers, given out per side from the back: the keeper is 1, then out
 * through the defence to the forwards. Numbering by depth rather than by where
 * a marker lands means the numbers survive a change of formation or of view.
 */
export function numberSpots(spots) {
  const order = [...spots].sort((m, n) => n.y - m.y || m.x - n.x);
  const numbers = new Map();
  let next = 1;
  for (const spot of order) {
    // Players sharing a slot are a clash, not one player: each still gets a
    // number of their own, or the pair would be indistinguishable on the sheet.
    for (const p of spot.players) numbers.set(p.id, next++);
  }
  return numbers;
}

/** Slots the formation asks for that nobody on this side is covering. */
export function missingPositions(formation, players) {
  return layoutTeam(formation, players).empty.map((s) => ({ pos: s.pos, family: s.family, count: 1 }));
}

/** One goal behind the line at `lineY`, netting first and posts over the top. */
export function goalMarkings(lineY, dir, W = 100) {
  const w = W * 0.13;
  const depth = W * 0.028;
  const left = W / 2 - w / 2;
  const top = dir < 0 ? lineY - depth : lineY;
  const mesh = [];
  for (let i = 1; i < 12; i++) {
    const x = (left + (w / 12) * i).toFixed(2);
    mesh.push(`M${x} ${top.toFixed(2)} V${(top + depth).toFixed(2)}`);
  }
  for (let i = 1; i < 3; i++) {
    const y = (top + (depth / 3) * i).toFixed(2);
    mesh.push(`M${left.toFixed(2)} ${y} H${(left + w).toFixed(2)}`);
  }
  const back = dir < 0 ? top : top + depth;
  return `<g aria-hidden="true">
    <rect x="${left.toFixed(2)}" y="${top.toFixed(2)}" width="${w.toFixed(2)}" height="${depth.toFixed(2)}"
          fill="rgba(255,255,255,.12)" />
    <path d="${mesh.join(' ')}" fill="none" stroke="rgba(255,255,255,.6)" stroke-width="${(W * 0.0016).toFixed(3)}" />
    <path d="M${left.toFixed(2)} ${lineY.toFixed(2)} V${back.toFixed(2)} H${(left + w).toFixed(2)} V${lineY.toFixed(2)}"
          fill="none" stroke="#fff" stroke-width="${(W * 0.006).toFixed(3)}" stroke-linejoin="round" />
  </g>`;
}

/**
 * A full pitch: both goals, both boxes, halfway line.
 *
 * Written once for a pitch 68 wide and 104 long, then turned by `view` — a
 * portrait pitch draws it as-is, a landscape one rotates the whole group a
 * quarter turn. One set of markings for both orientations means the two views
 * can never drift apart, and the same numbers drive `drawFullPitch` in the PNG.
 */
export function pitchMarkings(view = 'vertical', ratio = 104 / 68) {
  const W = 100;                       // touchline to touchline
  const L = Math.max(W * 1.2, W * ratio);   // goal line to goal line
  const u = (n) => +(W * n).toFixed(2);     // everything is sized off the width

  const m = u(0.035);                  // grass outside the boundary
  const px = m;
  const py = m;
  const pw = W - m * 2;
  const ph = L - m * 2;
  const cx = W / 2;
  const cy = L / 2;

  const circle = u(0.135);
  const boxW = u(0.60);
  const boxD = u(0.24);
  const sixW = u(0.27);
  const sixD = u(0.08);
  const spot = u(0.16);
  const corner = u(0.04);

  const end = (goalY, dir) => {
    const boxEdge = goalY + dir * boxD;
    const spotY = goalY + dir * spot;
    // the D, drawn only where it reaches past the penalty area
    const dx = Math.sqrt(Math.max(0, circle * circle - (boxEdge - spotY) ** 2));
    return `
      <rect x="${cx - boxW / 2}" y="${dir > 0 ? goalY : goalY - boxD}" width="${boxW}" height="${boxD}" />
      <rect x="${cx - sixW / 2}" y="${dir > 0 ? goalY : goalY - sixD}" width="${sixW}" height="${sixD}" />
      <circle cx="${cx}" cy="${spotY}" r="${u(0.007)}" fill="var(--pitch-line)" stroke="none" />
      <path d="M${(cx - dx).toFixed(2)} ${boxEdge.toFixed(2)}
               A ${circle} ${circle} 0 0 ${dir > 0 ? 0 : 1} ${(cx + dx).toFixed(2)} ${boxEdge.toFixed(2)}" />
      <path d="M${px} ${(goalY + dir * corner).toFixed(2)}
               A ${corner} ${corner} 0 0 ${dir > 0 ? 0 : 1} ${(px + corner).toFixed(2)} ${goalY}" />
      <path d="M${(px + pw - corner).toFixed(2)} ${goalY}
               A ${corner} ${corner} 0 0 ${dir > 0 ? 0 : 1} ${(px + pw).toFixed(2)} ${(goalY + dir * corner).toFixed(2)}" />`;
  };

  const wide = view === 'horizontal';
  // (x, y) → (y, W − x): the near end, where team A defends, becomes the left.
  const box = wide
    ? { viewBox: `0 0 ${L} ${W}`, transform: `translate(0 ${W}) rotate(-90)` }
    : { viewBox: `0 0 ${W} ${L}`, transform: '' };

  return `<svg class="markings" viewBox="${box.viewBox}" preserveAspectRatio="none" aria-hidden="true">
    <g transform="${box.transform}">
      <g fill="none" stroke="var(--pitch-line)" stroke-width="${u(0.005)}" stroke-linejoin="round">
        <rect x="${px}" y="${py}" width="${pw}" height="${ph}" />
        <line x1="${px}" y1="${cy}" x2="${px + pw}" y2="${cy}" />
        <circle cx="${cx}" cy="${cy}" r="${circle}" />
        <circle cx="${cx}" cy="${cy}" r="${u(0.008)}" fill="var(--pitch-line)" stroke="none" />
        ${end(py, 1)}
        ${end(py + ph, -1)}
      </g>
      ${goalMarkings(py, -1, W)}
      ${goalMarkings(py + ph, 1, W)}
    </g>
  </svg>`;
}
