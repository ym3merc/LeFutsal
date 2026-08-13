// Shared between the browser and the Node server (both load this as an ES module).
//
// Pitch coordinates are percentages, never pixels, so a lineup survives any
// resize. Every team attacks UPWARD: y = 100 is its own goal line, y = 0 is the
// opposition goal. That means low x is the team's left, so LD/LM/LF sit at x < 50.

// `home` is where a position naturally stands when the chosen formation has no
// slot of its own for it. Two centre backs in a 2-3-2 both go to the centre of
// defence and land on top of each other, which is exactly the clash we want seen.
export const POSITIONS = {
  GK:  { label: 'Goalkeeper',        short: 'GK',  group: 'goalkeeper', home: { x: 50, y: 90 } },

  LB:  { label: 'Left Back',         short: 'LB',  group: 'defender',   home: { x: 18, y: 72 } },
  LD:  { label: 'Left Defender',     short: 'LD',  group: 'defender',   home: { x: 35, y: 72 } },
  CB:  { label: 'Centre Back',       short: 'CB',  group: 'defender',   home: { x: 50, y: 74 } },
  RD:  { label: 'Right Defender',    short: 'RD',  group: 'defender',   home: { x: 65, y: 72 } },
  RB:  { label: 'Right Back',        short: 'RB',  group: 'defender',   home: { x: 82, y: 72 } },
  LWB: { label: 'Left Wing Back',    short: 'LWB', group: 'defender',   home: { x: 12, y: 60 } },
  RWB: { label: 'Right Wing Back',   short: 'RWB', group: 'defender',   home: { x: 88, y: 60 } },

  CDM: { label: 'Defensive Mid',     short: 'CDM', group: 'midfielder', home: { x: 50, y: 60 } },
  LM:  { label: 'Left Midfielder',   short: 'LM',  group: 'midfielder', home: { x: 22, y: 48 } },
  CM:  { label: 'Centre Midfielder', short: 'CM',  group: 'midfielder', home: { x: 50, y: 48 } },
  RM:  { label: 'Right Midfielder',  short: 'RM',  group: 'midfielder', home: { x: 78, y: 48 } },
  CAM: { label: 'Attacking Mid',     short: 'CAM', group: 'midfielder', home: { x: 50, y: 34 } },

  LW:  { label: 'Left Wing',         short: 'LW',  group: 'forward',    home: { x: 14, y: 26 } },
  LF:  { label: 'Left Forward',      short: 'LF',  group: 'forward',    home: { x: 35, y: 22 } },
  ST:  { label: 'Striker',           short: 'ST',  group: 'forward',    home: { x: 50, y: 18 } },
  RF:  { label: 'Right Forward',     short: 'RF',  group: 'forward',    home: { x: 65, y: 22 } },
  RW:  { label: 'Right Wing',        short: 'RW',  group: 'forward',    home: { x: 86, y: 26 } },
};

export const POSITION_CODES = Object.keys(POSITIONS);
export const GROUPS = ['goalkeeper', 'defender', 'midfielder', 'forward'];
export const GROUP_LABEL = {
  goalkeeper: 'Goalkeepers', defender: 'Defenders',
  midfielder: 'Midfielders', forward: 'Forwards',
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

/**
 * Work out where each player stands, from the position they play — nobody is
 * positioned by hand.
 *
 * A formation may hold several slots for one position (4-4-2 has two centre
 * backs), so those are handed out one per player. Once the slots for a position
 * run out, or the formation has none at all, everyone left with that position
 * lands on the same point and is drawn stacked. That collision IS the warning:
 * it means the side is carrying more of one position than it can field.
 *
 * Returns one entry per occupied point, in formation order.
 */
export function layoutTeam(formation, players) {
  const byPosition = new Map();
  for (const player of players) {
    if (!byPosition.has(player.position)) byPosition.set(player.position, []);
    byPosition.get(player.position).push(player);
  }

  const spots = [];
  for (const [pos, group] of byPosition) {
    const slots = formation.anchors.filter((a) => a.pos === pos);
    const fallback = POSITIONS[pos]?.home ?? { x: 50, y: 50 };

    group.forEach((player, i) => {
      // One player per slot while slots last; everyone after piles onto the last
      // one, or onto the position's natural home when the formation has no slot.
      const slot = slots[i] ?? slots[slots.length - 1] ?? fallback;
      const point = spots.find((s) => s.x === slot.x && s.y === slot.y);
      if (point) point.players.push(player);
      else spots.push({ pos, x: slot.x, y: slot.y, inFormation: slots.length > 0, players: [player] });
    });
  }

  const order = (s) => {
    const i = formation.anchors.findIndex((a) => a.pos === s.pos);
    return i === -1 ? formation.anchors.length : i;
  };
  return spots.sort((a, b) => order(a) - order(b));
}

/** Positions the formation asks for that nobody on this side is covering. */
export function missingPositions(formation, players) {
  const have = {};
  for (const p of players) have[p.position] = (have[p.position] ?? 0) + 1;
  const gaps = [];
  for (const [pos, want] of Object.entries(anchorCounts(formation))) {
    const short = want - (have[pos] ?? 0);
    if (short > 0) gaps.push({ pos, count: short });
  }
  return gaps;
}
