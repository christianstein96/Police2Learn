import type { Card, FormatChoice, Progress } from '../lib/types';

function shuffle<T>(arr: T[], rng: () => number): T[] {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function buildQueue(
  cards: Card[],
  progress: Map<string, Progress>,
  today: string,
  format: FormatChoice,
  rng: () => number = Math.random,
): Card[] {
  const eligible = cards.filter(c => c.status === 'active' && (format === 'mix' || c.kind === format));
  const due: Card[] = [];
  const fresh: Card[] = [];
  const later: Card[] = [];
  for (const c of eligible) {
    const p = progress.get(c.id);
    if (!p) fresh.push(c);
    else if (p.due_on <= today) due.push(c);
    else later.push(c);
  }
  const d = shuffle(due, rng);
  const n = shuffle(fresh, rng);
  const out: Card[] = [];
  let di = 0, ni = 0;
  while (di < d.length) {
    out.push(d[di++]);
    if (di % 4 === 0 && ni < n.length) out.push(n[ni++]);
  }
  while (ni < n.length) out.push(n[ni++]);
  later.sort((a, b) => {
    const pa = progress.get(a.id)!, pb = progress.get(b.id)!;
    return pa.box - pb.box || (pa.due_on < pb.due_on ? -1 : pa.due_on > pb.due_on ? 1 : 0);
  });
  return out.concat(later);
}
