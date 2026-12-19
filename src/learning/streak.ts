import { addDays } from './leitner';

/** Consecutive learning days ending today, or ending yesterday if not yet learned today. */
export function computeStreak(days: string[], today: string): number {
  const set = new Set(days);
  let cursor = set.has(today) ? today : addDays(today, -1);
  let n = 0;
  while (set.has(cursor)) {
    n++;
    cursor = addDays(cursor, -1);
  }
  return n;
}
