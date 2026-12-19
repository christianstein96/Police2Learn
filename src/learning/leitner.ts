import type { Progress } from '../lib/types';

export const BOX_INTERVAL_DAYS: Record<1 | 2 | 3 | 4 | 5, number> = { 1: 1, 2: 2, 3: 4, 4: 8, 5: 16 };

const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' });

/** Calendar date (YYYY-MM-DD) in Europe/Berlin. */
export function todayBerlin(d: Date): string {
  const parts = fmt.formatToParts(d);
  const get = (t: string) => parts.find(p => p.type === t)!.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** Calendar-day arithmetic on a YYYY-MM-DD string (UTC-based, DST-safe). */
export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

export function applyAnswer(prev: Progress | undefined, cardId: string, known: boolean, now: Date): Progress {
  const box = (known ? Math.min(5, (prev?.box ?? 1) + 1) : 1) as 1 | 2 | 3 | 4 | 5;
  return {
    card_id: cardId,
    box,
    due_on: addDays(todayBerlin(now), BOX_INTERVAL_DAYS[box]),
    last_reviewed_at: now.toISOString(),
  };
}
