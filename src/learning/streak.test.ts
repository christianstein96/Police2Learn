import { describe, it, expect } from 'vitest';
import { computeStreak } from './streak';

describe('streak', () => {
  it('counts consecutive days incl. today', () => expect(computeStreak(['2026-12-17','2026-12-18','2026-12-19'], '2026-12-19')).toBe(3));
  it('until yesterday still counts', () => expect(computeStreak(['2026-12-17','2026-12-18'], '2026-12-19')).toBe(2));
  it('gap breaks', () => expect(computeStreak(['2026-12-15','2026-12-18','2026-12-19'], '2026-12-19')).toBe(2));
  it('older than yesterday -> 0', () => expect(computeStreak(['2026-12-16'], '2026-12-19')).toBe(0));
  it('empty -> 0', () => expect(computeStreak([], '2026-12-19')).toBe(0));
  it('duplicates/unsorted ok', () => expect(computeStreak(['2026-12-19','2026-12-18','2026-12-19'], '2026-12-19')).toBe(2));
});
