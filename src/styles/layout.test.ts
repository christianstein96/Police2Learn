// @vitest-environment node
import { describe, expect, it } from 'vitest';

const fsName = 'node:fs';
const fs = (await import(/* @vite-ignore */ fsName)) as { readFileSync(p: URL, enc: 'utf8'): string };
const css = fs.readFileSync(new URL('./app.css', import.meta.url), 'utf8');

const px = (prop: string) => Number(new RegExp(`${prop}:\\s*(\\d+)px`).exec(css)?.[1] ?? 0);

describe('layout rules (screenshots checked by hand)', () => {
  it('focused fields scroll clear of the sticky top bar and the sticky bottom buttons (WCAG 2.4.11)', () => {
    // top bar 56px + safe margin; Start / rating bar up to 56px button + padding
    expect(px('scroll-padding-top')).toBeGreaterThanOrEqual(64);
    expect(px('scroll-padding-bottom')).toBeGreaterThanOrEqual(96);
  });

  it('the check mark of the selected palette sits on the swatch, not after the label', () => {
    expect(css).not.toMatch(/\.swatches \.choice:has\(input:checked\)::after/);
    expect(css).toMatch(/\.swatches \.choice:has\(input:checked\) \.swatch::after\s*\{[^}]*content:\s*"✓"/);
  });
});
