import { describe, it, expect } from 'vitest';
import { buildQueue } from './queue';
import type { Card, Progress } from '../lib/types';

const card = (id: string, o: Partial<Card> = {}): Card => ({ id, law_id: 'l', kind: 'wissen', front: '', back: '', explanation: '', norm_ref: '', status: 'active', updated_at: '', ...o });
const prog = (id: string, box: 1|2|3|4|5, due_on: string): [string, Progress] => [id, { card_id: id, box, due_on, last_reviewed_at: '' }];
const zero = () => 0; // deterministic: shuffle keeps a stable order
const today = '2026-12-19';

describe('queue', () => {
  it('empty -> empty', () => expect(buildQueue([], new Map(), today, 'mix', zero)).toEqual([]));
  it('filters status and format', () => {
    const cards = [card('a'), card('b', { status: 'hidden_report' }), card('c', { kind: 'fall' }), card('d', { status: 'hidden_law_change' })];
    expect(buildQueue(cards, new Map(), today, 'wissen', zero).map(c => c.id)).toEqual(['a']);
    expect(buildQueue(cards, new Map(), today, 'fall', zero).map(c => c.id)).toEqual(['c']);
    expect(buildQueue(cards, new Map(), today, 'mix', zero).map(c => c.id).sort()).toEqual(['a', 'c']);
  });
  it('interleaves 1 new after 4 due', () => {
    const cards = ['d1','d2','d3','d4','d5','d6','n1','n2'].map(i => card(i));
    const progress = new Map(['d1','d2','d3','d4','d5','d6'].map(i => prog(i, 1, '2026-12-19')));
    const ids = buildQueue(cards, progress, today, 'mix', zero).map(c => c.id);
    expect(ids.slice(0, 5).filter(i => i.startsWith('d'))).toHaveLength(4);
    expect(ids[4]).toMatch(/^n/);
    expect(ids.slice(5, 7).filter(i => i.startsWith('d'))).toHaveLength(2);
    expect(ids[7]).toMatch(/^n/);
    expect(ids).toHaveLength(8);
  });
  it('remaining new after due exhausted', () => {
    const cards = [card('d1'), card('n1'), card('n2'), card('n3')];
    const ids = buildQueue(cards, new Map([prog('d1', 2, today)]), today, 'mix', zero).map(c => c.id);
    expect(ids[0]).toBe('d1'); expect(ids.slice(1).sort()).toEqual(['n1','n2','n3']);
  });
  it('not-due last, sorted by box then due_on', () => {
    const cards = [card('x'), card('y'), card('z'), card('d')];
    const progress = new Map([prog('x', 3, '2026-12-25'), prog('y', 1, '2026-12-30'), prog('z', 1, '2026-12-22'), prog('d', 2, '2026-12-18')]);
    expect(buildQueue(cards, progress, today, 'mix', zero).map(c => c.id)).toEqual(['d', 'z', 'y', 'x']);
  });
  it('does not mutate input', () => {
    const cards = [card('a'), card('b')];
    buildQueue(cards, new Map(), today, 'mix', Math.random);
    expect(cards.map(c => c.id)).toEqual(['a', 'b']);
  });
});
