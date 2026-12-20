import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Card, Review } from '../lib/types';
import { db } from './db';
import { bindLocalUser, queueReport, recordAnswer, syncAll, type SyncBackend } from './sync';

const card = (id: string, updated_at: string): Card => ({
  id, law_id: 'l1', kind: 'wissen', front: 'F', back: 'B', explanation: '', norm_ref: '', status: 'active', updated_at,
});

/** In-memory server that behaves like the RPCs / RLS: learners only see active cards. */
function fakeServer() {
  const s = {
    cards: [] as Card[],
    progress: [] as { card_id: string; box: 1 | 2 | 3 | 4 | 5; due_on: string; last_reviewed_at: string }[],
    reviews: [] as Review[],
    reports: [] as { card_id: string; user_id: string; text: string }[],
    failReviews: false,
    deletedCards: new Set<string>(),
    cardSinceCalls: [] as (string | null)[],
    byIdCalls: [] as string[][],
  };
  const backend: SyncBackend = {
    async getUserId() { return 'u1'; },
    async insertReport(card_id, user_id, text) {
      if (s.deletedCards.has(card_id)) throw Object.assign(new Error('fk'), { code: '23503' });
      s.reports.push({ card_id, user_id, text }); },
    async syncReviews(rs) {
      if (s.failReviews) throw new Error('offline');
      if (rs.some(r => s.deletedCards.has(r.card_id))) throw Object.assign(new Error('fk'), { code: '23503' });
      for (const r of [...rs].sort((a, b) => a.reviewed_at.localeCompare(b.reviewed_at))) {
        if (!s.reviews.some(x => x.client_id === r.client_id)) s.reviews.push(r);
        const p = s.progress.find(x => x.card_id === r.card_id);
        if (!p) s.progress.push({ card_id: r.card_id, box: r.box, due_on: r.due_on, last_reviewed_at: r.reviewed_at });
        else if (r.reviewed_at > p.last_reviewed_at) Object.assign(p, { box: r.box, due_on: r.due_on, last_reviewed_at: r.reviewed_at });
      }
    },
    async fetchCategories() { return [{ id: 'c1', name: 'Cat', sort: 1 }]; },
    async fetchLaws() { return [{ id: 'l1', category_id: 'c1', short_name: 'L', full_name: 'Law', status: 'active', sort: 1 }]; },
    async fetchActiveCardIds() { return s.cards.filter(c => c.status === 'active').map(c => c.id); },
    async fetchCardsSince(since) {
      s.cardSinceCalls.push(since);
      return s.cards.filter(c => c.status === 'active' && (!since || c.updated_at > since));
    },
    async fetchCardsByIds(ids) {
      s.byIdCalls.push([...ids]);
      return s.cards.filter(c => c.status === 'active' && ids.includes(c.id));
    },
    async fetchProgress() { return s.progress.map(p => ({ ...p })); },
    async fetchReviewDays() { return [...new Set(s.reviews.map(r => r.reviewed_at.slice(0, 10)))]; },
  };
  return { s, backend };
}

beforeEach(async () => {
  await db.delete();
  await db.open();
});

describe('offline sync', () => {
  it('recordAnswer stores pending review and progress', async () => {
    const now = new Date('2026-12-19T10:00:00Z');
    const r = await recordAnswer('c1', true, now);
    expect(r).toMatchObject({ card_id: 'c1', known: true, box: 2, due_on: '2026-12-21' });
    expect(await db.pendingReviews.toArray()).toEqual([r]);
    expect(await db.progress.get('c1')).toMatchObject({ box: 2, last_reviewed_at: now.toISOString() });
    expect(await db.reviewDays.toArray()).toEqual([{ day: '2026-12-19' }]);
  });

  it('sync keeps newest review per card', async () => {
    const { s, backend } = fakeServer();
    // card A: local newer than server; card B: server newer than local
    s.progress.push({ card_id: 'A', box: 5, due_on: '2026-12-01', last_reviewed_at: '2026-12-01T10:00:00.000Z' });
    s.progress.push({ card_id: 'B', box: 4, due_on: '2026-12-30', last_reviewed_at: '2026-12-18T10:00:00.000Z' });
    await db.progress.put({ card_id: 'B', box: 1, due_on: '2026-12-10', last_reviewed_at: '2026-12-10T10:00:00.000Z' });
    await recordAnswer('A', false, new Date('2026-12-10T10:00:00Z'));
    // newer local review of A made on this device
    await recordAnswer('A', true, new Date('2026-12-15T10:00:00Z'));
    expect((await syncAll(backend)).ok).toBe(true);
    expect(await db.progress.get('A')).toMatchObject({ box: 2, last_reviewed_at: '2026-12-15T10:00:00.000Z' });
    expect(await db.progress.get('B')).toMatchObject({ box: 4 });
    expect(s.progress.find(p => p.card_id === 'A')).toMatchObject({ box: 2 });
    expect(await db.pendingReviews.count()).toBe(0);
    // no double counting on second sync
    await syncAll(backend);
    expect(s.reviews).toHaveLength(2);
  });

  it('sync removes hidden cards locally', async () => {
    const { s, backend } = fakeServer();
    s.cards = [card('k1', '2026-12-01T00:00:00.000Z'), card('k2', '2026-12-01T00:00:01.000Z')];
    await syncAll(backend);
    expect(await db.cards.count()).toBe(2);
    expect((await db.meta.get('lastCardSync'))?.value).toBe('2026-12-01T00:00:01.000Z');
    // admin hides k1; server no longer returns it, and no delta row reveals it
    s.cards[0] = { ...s.cards[0], status: 'hidden_law_change', updated_at: '2026-12-02T00:00:00.000Z' };
    await syncAll(backend);
    expect((await db.cards.toArray()).map(c => c.id)).toEqual(['k2']);
    expect(s.cardSinceCalls.at(-1)).toBe('2026-12-01T00:00:01.000Z');
  });

  it('queueReport removes card locally and sends on next sync', async () => {
    const { s, backend } = fakeServer();
    s.cards = [card('k1', '2026-12-01T00:00:00.000Z')];
    await syncAll(backend);
    await queueReport('k1', 'Tippfehler');
    expect(await db.cards.get('k1')).toBeUndefined();
    expect(await db.pendingReports.count()).toBe(1);
    await syncAll(backend);
    expect(s.reports).toEqual([{ card_id: 'k1', user_id: 'u1', text: 'Tippfehler' }]);
    expect(await db.pendingReports.count()).toBe(0);
  });

  it('failed sync keeps pending reviews and reports', async () => {
    const { s, backend } = fakeServer();
    s.failReviews = true;
    await recordAnswer('A', true, new Date('2026-12-15T10:00:00Z'));
    await queueReport('k1', 'x');
    // reports go first and succeed; reviews fail and stay
    expect(await syncAll(backend)).toEqual({ ok: false });
    expect(await db.pendingReviews.count()).toBe(1);
    expect(s.reports).toHaveLength(1);
    expect(await db.pendingReports.count()).toBe(0);
    // a failing report send keeps the report
    await queueReport('k2', 'y');
    expect(await syncAll({ ...backend, insertReport: async () => { throw new Error('net'); } })).toEqual({ ok: false });
    expect(await db.pendingReports.count()).toBe(1);
    expect(await db.pendingReviews.count()).toBe(1);
  });

  it('drops pending report for a card deleted on the server and still pushes reviews', async () => {
    const { s, backend } = fakeServer();
    s.deletedCards.add('gone');
    await queueReport('gone', 'x');
    await recordAnswer('A', true, new Date('2026-12-15T10:00:00Z'));
    expect((await syncAll(backend)).ok).toBe(true);
    expect(await db.pendingReports.count()).toBe(0);
    expect(s.reviews).toHaveLength(1);
  });

  it('drops pending reviews for deleted cards and retries the rest', async () => {
    const { s, backend } = fakeServer();
    s.cards = [card('A', '2026-12-01T00:00:00.000Z')];
    s.deletedCards.add('gone');
    await recordAnswer('gone', true, new Date('2026-12-15T10:00:00Z'));
    await recordAnswer('A', true, new Date('2026-12-15T11:00:00Z'));
    expect((await syncAll(backend)).ok).toBe(true);
    expect(await db.pendingReviews.count()).toBe(0);
    expect(s.reviews.map(r => r.card_id)).toEqual(['A']);
  });

  it('overlapping syncAll calls send each report once', async () => {
    const { s, backend } = fakeServer();
    await queueReport('k1', 'x');
    const [a, b] = await Promise.all([syncAll(backend), syncAll(backend)]);
    expect(a.ok && b.ok).toBe(true);
    expect(s.reports).toHaveLength(1);
  });

  it('does not re-store a card with a pending report', async () => {
    const { s, backend } = fakeServer();
    s.cards = [card('k1', '2026-12-01T00:00:00.000Z')];
    await queueReport('k1', 'x');
    await syncAll({ ...backend, insertReport: async () => { throw new Error('net'); } });
    expect(await db.cards.get('k1')).toBeUndefined();
  });

  it('backfills active cards missing locally that the delta does not return', async () => {
    const { s, backend } = fakeServer();
    s.cards = [card('k1', '2026-12-01T00:00:00.000Z'), card('k2', '2026-12-01T00:00:01.000Z'), card('k3', '2026-12-01T00:00:02.000Z')];
    await syncAll(backend);
    // k1 vanished locally (e.g. old report resolved, card reactivated without newer updated_at); k3 has a pending report
    await db.cards.delete('k1');
    await queueReport('k3', 'x');
    s.byIdCalls = [];
    await syncAll({ ...backend, insertReport: async () => { throw new Error('net'); } });
    expect(s.byIdCalls).toEqual([['k1']]);
    expect((await db.cards.toArray()).map(c => c.id).sort()).toEqual(['k1', 'k2']);
    // nothing missing -> no by-id fetch
    s.byIdCalls = [];
    await syncAll({ ...backend, insertReport: async () => { throw new Error('net'); } });
    expect(s.byIdCalls).toEqual([]);
  });

  it('bindLocalUser keeps data for the same user and clears learning data on user switch', async () => {
    const { s, backend } = fakeServer();
    s.cards = [card('k1', '2026-12-01T00:00:00.000Z'), card('k2', '2026-12-01T00:00:01.000Z')];
    await bindLocalUser('u1');
    await syncAll({ ...backend, fetchReviewDays: async () => [] });
    await recordAnswer('k1', true, new Date('2026-12-15T10:00:00Z'));
    await queueReport('k2', 'x');
    expect(await bindLocalUser('u1')).toBe(false);
    expect(await db.pendingReviews.count()).toBe(1);
    expect(await db.progress.count()).toBe(1);

    expect(await bindLocalUser('u2')).toBe(true);
    expect(await db.progress.count()).toBe(0);
    expect(await db.pendingReviews.count()).toBe(0);
    expect(await db.pendingReports.count()).toBe(0);
    expect(await db.reviewDays.count()).toBe(0);
    expect(await db.meta.get('lastCardSync')).toBeUndefined();
    expect((await db.meta.get('userId'))?.value).toBe('u2');
    // catalogue and cards stay
    expect(await db.cards.count()).toBe(1);
    expect(await db.laws.count()).toBe(1);
    // next sync loads the full card set again (k2 was removed locally by the report of u1)
    await syncAll(backend);
    expect(s.cardSinceCalls.at(-1)).toBeNull();
    expect(await db.cards.count()).toBe(2);
  });

  it('bindLocalUser claims existing data of an installation without owner', async () => {
    await recordAnswer('k1', true, new Date('2026-12-15T10:00:00Z'));
    expect(await bindLocalUser('u1')).toBe(false);
    expect(await db.pendingReviews.count()).toBe(1);
    expect((await db.meta.get('userId'))?.value).toBe('u1');
  });
});
