// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { contrast, PAIRS, parseTokens } from './contrast';

// no @types/node in this project: load fs through a non-literal specifier
const fsName = 'node:fs';
const fs = (await import(/* @vite-ignore */ fsName)) as { readFileSync(p: URL, enc: 'utf8'): string };
const themes = parseTokens(fs.readFileSync(new URL('./tokens.css', import.meta.url), 'utf8'));

describe('design tokens', () => {
  it('define all 4 palettes x light/dark', () => {
    expect(Object.keys(themes).sort()).toEqual([
      'anthrazit/dark', 'anthrazit/light', 'blau/dark', 'blau/light',
      'bordeaux/dark', 'bordeaux/light', 'gruen/dark', 'gruen/light',
    ]);
  });

  for (const [name, t] of Object.entries(themes)) {
    it(`${name}: every text/background pair meets WCAG AA`, () => {
      for (const [fg, bg, min, what] of PAIRS) {
        expect(t[fg], `${name} --${fg}`).toBeDefined();
        expect(t[bg], `${name} --${bg}`).toBeDefined();
        const ratio = contrast(t[fg], t[bg]);
        expect(ratio, `${name} ${what} (--${fg} on --${bg}) = ${ratio.toFixed(2)}`).toBeGreaterThanOrEqual(min);
      }
    });
  }
});
