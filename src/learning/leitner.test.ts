import { describe, it, expect } from 'vitest';
import { applyAnswer, todayBerlin, addDays } from './leitner';
import type { Progress } from '../lib/types';

const now = new Date('2026-12-19T10:00:00Z');
const p = (box: 1|2|3|4|5): Progress => ({ card_id: 'c', box, due_on: '2026-12-01', last_reviewed_at: '2026-12-01T00:00:00Z' });

describe('leitner', () => {
  it('new + known -> box 2, +2', () => {
    const r = applyAnswer(undefined, 'c', true, now);
    expect(r).toEqual({ card_id: 'c', box: 2, due_on: '2026-12-21', last_reviewed_at: now.toISOString() });
  });
  it('box 5 known stays 5, +16', () => {
    const r = applyAnswer(p(5), 'c', true, now);
    expect(r.box).toBe(5); expect(r.due_on).toBe('2027-01-04');
  });
  it('box 3 unknown -> box 1, +1', () => {
    const r = applyAnswer(p(3), 'c', false, now);
    expect(r.box).toBe(1); expect(r.due_on).toBe('2026-12-20');
  });
  it('new unknown -> box 1, +1', () => {
    expect(applyAnswer(undefined, 'c', false, now).box).toBe(1);
  });
  it('uses Berlin date: 23:30 UTC on 31.12. is 01.01.', () => {
    const r = applyAnswer(undefined, 'c', false, new Date('2026-12-31T23:30:00Z'));
    expect(todayBerlin(new Date('2026-12-31T23:30:00Z'))).toBe('2027-01-01');
    expect(r.due_on).toBe('2027-01-02');
  });
  it('DST boundary: spring forward 2027-03-28 and fall back 2026-10-25', () => {
    expect(addDays('2027-03-27', 2)).toBe('2027-03-29');
    expect(addDays('2026-10-24', 2)).toBe('2026-10-26');
    const r = applyAnswer(p(3), 'c', true, new Date('2027-03-26T12:00:00Z')); // box 4 -> +8
    expect(r.due_on).toBe('2027-04-03');
    expect(todayBerlin(new Date('2027-03-27T23:30:00Z'))).toBe('2027-03-28');
    expect(todayBerlin(new Date('2026-10-24T22:30:00Z'))).toBe('2026-10-25');
  });
});
