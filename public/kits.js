// What each Premier League club plays in.
//
// A flat table rather than a database table: twenty rows that change once a
// season, are identical for every user, and are needed to draw a frame. Putting
// them in Postgres would mean a migration, a query and a cache for data that
// ships with the code perfectly well. If kits ever need editing without a
// deploy, this is the shape a row would take — move it then, not before.
//
// Clubs that have been up and down recently are all kept: promotion and
// relegation should not need a code change, and an unused row costs nothing.
//
// Keyed by the FPL short name, which is what the API hands back on every player
// (`bootstrap-static.teams[].short_name`) and what the projections already carry.
//
//   shirt   the body
//   sleeve  the sleeves, when they differ from the body
//   stripe  a second body colour; present means vertical stripes
//   ink     what a number printed on the shirt has to be readable against

const K = (shirt, { sleeve, stripe, ink } = {}) => ({
  shirt, sleeve: sleeve ?? shirt, stripe: stripe ?? null, ink: ink ?? null,
});

export const KITS = {
  ARS: K('#EF0107', { sleeve: '#FFFFFF' }),                        // Arsenal
  AVL: K('#95BFE5', { sleeve: '#670E36', ink: '#670E36' }),        // Aston Villa
  BOU: K('#DA291C', { stripe: '#000000' }),                        // Bournemouth
  BRE: K('#E30613', { stripe: '#FFFFFF' }),                        // Brentford
  BHA: K('#0057B8', { stripe: '#FFFFFF' }),                        // Brighton
  BUR: K('#6C1D45', { sleeve: '#99D6EA' }),                        // Burnley
  COV: K('#5FBFEF', { ink: '#1B1B1B' }),                           // Coventry City
  CHE: K('#034694'),                                               // Chelsea
  CRY: K('#1B458F', { stripe: '#C4122E' }),                        // Crystal Palace
  EVE: K('#003399'),                                               // Everton
  FUL: K('#FFFFFF', { sleeve: '#000000', ink: '#000000' }),        // Fulham
  HUL: K('#F5A12D', { stripe: '#000000', ink: '#1B1B1B' }),        // Hull City
  IPS: K('#3A64A3', { sleeve: '#FFFFFF' }),                        // Ipswich
  LEE: K('#FFFFFF', { sleeve: '#1D428A', ink: '#1D428A' }),        // Leeds
  LEI: K('#003090'),                                               // Leicester
  LIV: K('#C8102E'),                                               // Liverpool
  LUT: K('#F78F1E', { ink: '#12256A' }),                           // Luton
  MCI: K('#6CABDD', { ink: '#1C2C5B' }),                           // Manchester City
  MUN: K('#DA291C'),                                               // Manchester United
  NEW: K('#241F20', { stripe: '#FFFFFF' }),                        // Newcastle
  NFO: K('#DD0000'),                                               // Nottingham Forest
  SHU: K('#EE2737', { stripe: '#000000' }),                        // Sheffield United
  SOU: K('#D71920', { stripe: '#FFFFFF' }),                        // Southampton
  SUN: K('#EB172B', { stripe: '#FFFFFF' }),                        // Sunderland
  TOT: K('#FFFFFF', { sleeve: '#132257', ink: '#132257' }),        // Tottenham
  WHU: K('#7A263A', { sleeve: '#1BB1E7' }),                        // West Ham
  WOL: K('#FDB913', { ink: '#231F20' }),                           // Wolves
};

/** A neutral kit, so a club the table has never heard of still draws. */
export const UNKNOWN_KIT = K('#94A3B8');

export const kitFor = (short) => KITS[String(short || '').toUpperCase()] ?? UNKNOWN_KIT;

/* ─────────────────────────────────────────────────────────────── drawing */

const luminance = (hex) => {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? [...h].map((c) => c + c).join('') : h;
  const [r, g, b] = [0, 2, 4].map((i) => {
    const v = parseInt(full.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

/** Black or white, whichever can actually be read on this shirt. */
export const inkOn = (kit) => kit.ink ?? (luminance(kit.shirt) > 0.45 ? '#111827' : '#FFFFFF');

/**
 * The colour drawn *behind* the number, as a thin outline.
 *
 * A striped shirt has no single background to contrast against — a number
 * that reads on Newcastle's black stripe vanishes on the white one beside it.
 * Outlining it in the opposite of its own ink means it stays legible wherever
 * on the shirt it happens to fall.
 */
export const haloOn = (kit) => (inkOn(kit) === '#FFFFFF' ? 'rgba(0,0,0,.75)' : 'rgba(255,255,255,.85)');

/** A white kit needs an outline or it disappears into the pitch lines. */
const edgeOn = (kit) => (luminance(kit.shirt) > 0.7 ? 'rgba(15,23,42,.45)' : 'rgba(0,0,0,.35)');

/**
 * A club shirt.
 *
 * The body is drawn first, then stripes are clipped to it, then the sleeves go
 * on top — so a striped shirt keeps plain sleeves, which is how most of them
 * actually look. `label` is optional: the squad number, or nothing at all.
 */
export function shirtSVG(short, { size = 46, label = '' } = {}) {
  const kit = kitFor(short);
  const id = `k${String(short || 'x').toLowerCase()}${Math.random().toString(36).slice(2, 7)}`;
  const body = 'M12 7 L18.5 4 Q24 8.5 29.5 4 L36 7 L45 13.5 L39.5 20.5 L36.5 18 V44 H11.5 V18 L8.5 20.5 L3 13.5 Z';
  const torso = 'M11.5 8 H36.5 V44 H11.5 Z';

  const stripes = kit.stripe
    ? `<g clip-path="url(#${id})">${[0, 1, 2].map((i) =>
        `<rect x="${14.5 + i * 7}" y="3" width="3.5" height="42" fill="${kit.stripe}"/>`).join('')}</g>`
    : '';

  // Sleeves are the wing shapes either side of the torso.
  const sleeves = kit.sleeve !== kit.shirt
    ? `<path d="M12 7 L18.5 4 L18.5 18 H11.5 V18 L8.5 20.5 L3 13.5 Z" fill="${kit.sleeve}"/>
       <path d="M36 7 L29.5 4 L29.5 18 H36.5 V18 L39.5 20.5 L45 13.5 Z" fill="${kit.sleeve}"/>`
    : '';

  return `<svg viewBox="0 0 48 48" width="${size}" height="${size}" aria-hidden="true" class="kit">
    <defs><clipPath id="${id}"><path d="${torso}"/></clipPath></defs>
    <path d="${body}" fill="${kit.shirt}" stroke="${edgeOn(kit)}" stroke-width="1.1" stroke-linejoin="round"/>
    ${stripes}
    ${sleeves}
    <path d="${body}" fill="none" stroke="${edgeOn(kit)}" stroke-width="1.1" stroke-linejoin="round"/>
    <path d="M18.5 4 Q24 8.5 29.5 4 L27.5 8.5 Q24 11 20.5 8.5 Z" fill="rgba(0,0,0,.28)"/>
    ${label === '' || label == null ? '' : `<text x="24" y="35" text-anchor="middle"
       font-size="17" font-weight="800" fill="${inkOn(kit)}"
       style="paint-order:stroke" stroke="${haloOn(kit)}" stroke-width="3"
       stroke-linejoin="round">${String(label)}</text>`}
  </svg>`;
}
