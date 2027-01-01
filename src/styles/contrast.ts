// WCAG 2.x contrast of the design tokens (used by contrast.test.ts and the report script).
export type Tokens = Record<string, string>;

export function parseTokens(css: string): Record<string, Tokens> {
  const out: Record<string, Tokens> = {};
  const block = /\[data-palette="(\w+)"\]\[data-theme="(\w+)"\]\s*\{([^}]*)\}/g;
  for (const m of css.matchAll(block)) {
    const tokens: Tokens = {};
    for (const d of m[3].matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6})/g)) tokens[d[1]] = d[2];
    out[`${m[1]}/${m[2]}`] = tokens;
  }
  return out;
}

function luminance(hex: string): number {
  const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

export function contrast(a: string, b: string): number {
  const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}

/** [foreground, background, minimum, what] */
export const PAIRS: [string, string, number, string][] = [
  ['text', 'bg', 4.5, 'Fließtext auf Hintergrund'],
  ['text', 'surface', 4.5, 'Fließtext auf Karte'],
  ['text', 'surface-2', 4.5, 'Fließtext auf Fläche'],
  ['muted', 'bg', 4.5, 'Nebentext auf Hintergrund'],
  ['muted', 'surface', 4.5, 'Nebentext auf Karte'],
  ['muted', 'surface-2', 4.5, 'Nebentext auf Fläche'],
  ['primary', 'surface', 4.5, 'Link/Akzent auf Karte'],
  ['primary', 'bg', 4.5, 'Link/Akzent auf Hintergrund'],
  ['on-primary', 'primary', 4.5, 'Knopftext (Primär)'],
  ['on-primary-soft', 'primary-soft', 4.5, 'Text auf Auswahlfläche'],
  ['on-bar', 'bar', 4.5, 'Kopfleiste'],
  ['fall', 'fall-soft', 4.5, 'Fall-Markierung'],
  ['fall', 'surface', 4.5, 'Fall-Akzent auf Karte'],
  ['on-ok', 'ok', 4.5, 'Knopf „Gewusst“'],
  ['bad', 'surface', 4.5, 'Knopf „Nicht gewusst“ / Fehlertext'],
  ['bad', 'bad-soft', 4.5, 'Fehlertext auf Fehlerfläche'],
  ['focus', 'surface', 3, 'Fokusrahmen (UI, 3:1)'],
  ['fall-line', 'surface', 3, 'Fall-Randlinie (UI, 3:1)'],
];
