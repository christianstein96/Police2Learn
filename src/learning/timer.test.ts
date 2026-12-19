import { describe, it, expect } from 'vitest';
import { createSessionClock } from './timer';

describe('timer', () => {
  it('10 min: not expired at 9:59, expired at 10:00, never negative', () => {
    let t = 1000;
    const c = createSessionClock(10, () => t);
    expect(c.remainingMs()).toBe(600000);
    t += 599000; expect(c.expired()).toBe(false); expect(c.remainingMs()).toBe(1000);
    t += 1000; expect(c.expired()).toBe(true); expect(c.remainingMs()).toBe(0);
    t += 5000; expect(c.remainingMs()).toBe(0);
  });
});
