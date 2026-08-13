// Team colours. Shared by the browser and the server so the palette is defined once.

export const TEAM_COLORS = [
  { id: 'red',   name: 'Red',   hex: '#dc2626' },
  { id: 'black', name: 'Black', hex: '#111827' },
  { id: 'white', name: 'White', hex: '#f1f5f9' },
  { id: 'blue',  name: 'Blue',  hex: '#2563eb' },
];

export const TEAM_COLOR_HEXES = TEAM_COLORS.map((c) => c.hex);
export const isTeamColor = (hex) => TEAM_COLOR_HEXES.includes(String(hex).toLowerCase());
export const colorName = (hex) =>
  TEAM_COLORS.find((c) => c.hex.toLowerCase() === String(hex).toLowerCase())?.name ?? 'Custom';

/** Perceived brightness, so a white shirt gets dark numbers and a black shirt light ones. */
function luminance(hex) {
  const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const linear = (c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const [r, g, b] = channels.map(linear);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export const isLight = (hex) => luminance(hex) > 0.45;

/** Readable text on top of a shirt of this colour. */
export const textOn = (hex) => (isLight(hex) ? '#0f172a' : '#ffffff');

/** A light shirt needs a real outline or it disappears against the name plate. */
export const outlineOn = (hex) => (isLight(hex) ? 'rgba(15,23,42,.45)' : 'rgba(0,0,0,.35)');
