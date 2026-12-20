import type { SupabaseClient } from '@supabase/supabase-js';
import type { Card, Category, Law, Progress, Review } from '../lib/types';
import { applyAnswer, todayBerlin } from '../learning/leitner';
import { db } from './db';

/** Narrow set of server calls the sync needs (fakeable in tests). */
export interface SyncBackend {
  getUserId(): Promise<string>;
  insertReport(cardId: string, userId: string, text: string): Promise<void>;
  syncReviews(reviews: Review[]): Promise<void>;
  fetchCategories(): Promise<Category[]>;
  fetchLaws(): Promise<Law[]>;
  /** Ids of all cards the learner can see (status 'active'). */
  fetchActiveCardIds(): Promise<string[]>;
  /** Full rows with updated_at > since (all if null), ascending by updated_at. */
  fetchCardsSince(since: string | null): Promise<Card[]>;
  /** Full active rows for the given ids. */
  fetchCardsByIds(ids: string[]): Promise<Card[]>;
  fetchProgress(): Promise<Progress[]>;
  fetchReviewDays(): Promise<string[]>;
}

const PAGE = 1000;
const ID_CHUNK = 100;

function supabaseBackend(client: SupabaseClient): SyncBackend {
  const fail = (e: { message: string; code?: string } | null) => {
    if (e) throw Object.assign(new Error(e.message), { code: e.code });
  };
  async function all<T>(build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string; code?: string } | null }>): Promise<T[]> {
    const out: T[] = [];
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await build(from, from + PAGE - 1);
      fail(error);
      out.push(...(data ?? []));
      if (!data || data.length < PAGE) return out;
    }
  }
  return {
    async getUserId() {
      const { data, error } = await client.auth.getUser();
      fail(error);
      if (!data.user) throw new Error('not authenticated');
      return data.user.id;
    },
    async insertReport(cardId, userId, text) {
      // no .select(): learners cannot read reports
      const { error } = await client.from('reports').insert({ card_id: cardId, user_id: userId, text });
      fail(error);
    },
    async syncReviews(reviews) {
      const { error } = await client.rpc('sync_reviews', { reviews });
      fail(error);
    },
    fetchCategories: () => all<Category>((a, b) => client.from('categories').select('*').order('id').range(a, b)),
    fetchLaws: () => all<Law>((a, b) => client.from('laws').select('*').order('id').range(a, b)),
    async fetchActiveCardIds() {
      const rows = await all<{ id: string }>((a, b) => client.from('cards').select('id').eq('status', 'active').order('id').range(a, b));
      return rows.map(r => r.id);
    },
    fetchCardsSince: (since) =>
      all<Card>((a, b) => {
        let q = client.from('cards').select('*').eq('status', 'active');
        if (since) q = q.gt('updated_at', since);
        return q.order('updated_at').order('id').range(a, b);
      }),
    async fetchCardsByIds(ids) {
      const out: Card[] = [];
      for (let i = 0; i < ids.length; i += ID_CHUNK) {
        const chunk = ids.slice(i, i + ID_CHUNK);
        const { data, error } = await client.from('cards').select('*').eq('status', 'active').in('id', chunk);
        fail(error);
        out.push(...((data ?? []) as Card[]));
      }
      return out;
    },
    fetchProgress: () =>
      all<Progress>((a, b) => client.from('progress').select('card_id, box, due_on, last_reviewed_at').order('card_id').range(a, b)),
    async fetchReviewDays() {
      const { data, error } = await client.rpc('my_review_days');
      fail(error);
      return ((data ?? []) as unknown[]).map(d => (typeof d === 'string' ? d : (Object.values(d as object)[0] as string)));
    },
  };
}

function toBackend(c: SupabaseClient | SyncBackend): SyncBackend {
  return 'fetchActiveCardIds' in c ? c : supabaseBackend(c);
}

export async function recordAnswer(cardId: string, known: boolean, now: Date = new Date()): Promise<Review> {
  return db.transaction('rw', db.progress, db.pendingReviews, db.reviewDays, async () => {
    const prev = await db.progress.get(cardId);
    const p = applyAnswer(prev, cardId, known, now);
    const review: Review = {
      client_id: crypto.randomUUID(),
      card_id: cardId,
      known,
      reviewed_at: p.last_reviewed_at,
      box: p.box,
      due_on: p.due_on,
    };
    await db.progress.put(p);
    await db.pendingReviews.add(review);
    await db.reviewDays.put({ day: todayBerlin(now) });
    return review;
  });
}

export async function queueReport(cardId: string, text: string): Promise<void> {
  await db.transaction('rw', db.pendingReports, db.cards, async () => {
    await db.pendingReports.add({ card_id: cardId, text });
    await db.cards.delete(cardId);
  });
}

/**
 * Ties the local learning data to a user. When a different user signs in on this device, their
 * predecessor's progress, pending reviews/reports, review days and the card sync cursor are dropped
 * (catalogue and cards stay). An installation without owner (created before this check) is claimed
 * as is. Returns true when data was cleared.
 */
export async function bindLocalUser(userId: string): Promise<boolean> {
  return db.transaction('rw', [db.meta, db.progress, db.pendingReviews, db.pendingReports, db.reviewDays], async () => {
    const owner = (await db.meta.get('userId'))?.value;
    if (owner === userId) return false;
    const switched = owner !== undefined;
    if (switched) {
      await Promise.all([db.progress.clear(), db.pendingReviews.clear(), db.pendingReports.clear(), db.reviewDays.clear()]);
      await db.meta.delete('lastCardSync');
    }
    await db.meta.put({ key: 'userId', value: userId });
    return switched;
  });
}

const isMissingCard = (e: unknown) => (e as { code?: string } | null)?.code === '23503';

async function runSync(b: SyncBackend): Promise<boolean> {
  let clean = true;

  // 1. reports: deleted only after successful send; a report for a card deleted on the server is dropped;
  //    other failures keep the report but do not block the review push
  const reports = await db.pendingReports.toArray();
  if (reports.length > 0) {
    try {
      const userId = await b.getUserId();
      for (const r of reports) {
        try {
          await b.insertReport(r.card_id, userId, r.text);
          await db.pendingReports.delete(r.id!);
        } catch (e) {
          if (isMissingCard(e)) await db.pendingReports.delete(r.id!);
          else clean = false;
        }
      }
    } catch {
      clean = false;
    }
  }

  // 2. reviews (deleted only after sync_reviews succeeded; only those that were sent)
  let pending = await db.pendingReviews.toArray();
  if (pending.length > 0) {
    try {
      await b.syncReviews(pending);
    } catch (e) {
      if (!isMissingCard(e)) throw e;
      // a card was deleted on the server: drop reviews for cards that are no longer active, retry once
      const active = new Set(await b.fetchActiveCardIds());
      const stale = pending.filter(r => !active.has(r.card_id));
      await db.pendingReviews.bulkDelete(stale.map(r => r.client_id));
      pending = pending.filter(r => active.has(r.card_id));
      if (pending.length > 0) await b.syncReviews(pending);
    }
    await db.pendingReviews.bulkDelete(pending.map(r => r.client_id));
  }

  // 3. catalogue, then cards
  const [categories, laws, activeIds] = await Promise.all([b.fetchCategories(), b.fetchLaws(), b.fetchActiveCardIds()]);
  const since = (await db.meta.get('lastCardSync'))?.value ?? null;
  const changed = await b.fetchCardsSince(since);
  const active = new Set(activeIds);
  const localIds = (await db.cards.toCollection().primaryKeys()) as string[];
  const gone = localIds.filter(id => !active.has(id));
  let maxSeen = since;
  for (const c of changed) if (!maxSeen || c.updated_at > maxSeen) maxSeen = c.updated_at;
  // backfill: active on the server, missing locally, not covered by the delta and not reported by this learner
  const localSet = new Set(localIds);
  const changedIds = new Set(changed.map(c => c.id));
  const reportedBefore = new Set((await db.pendingReports.toArray()).map(r => r.card_id));
  const missing = activeIds.filter(id => !localSet.has(id) && !changedIds.has(id) && !reportedBefore.has(id));
  const backfilled = missing.length > 0 ? await b.fetchCardsByIds(missing) : [];

  // 4. progress and review days
  const [serverProgress, days] = await Promise.all([b.fetchProgress(), b.fetchReviewDays()]);

  await db.transaction('rw', [db.categories, db.laws, db.cards, db.progress, db.reviewDays, db.meta, db.pendingReports], async () => {
    const reported = new Set((await db.pendingReports.toArray()).map(r => r.card_id));
    const toStore = [...changed, ...backfilled].filter(c => c.status === 'active' && !reported.has(c.id));
    await db.categories.clear();
    await db.categories.bulkPut(categories);
    await db.laws.clear();
    await db.laws.bulkPut(laws);
    await db.cards.bulkDelete(gone);
    await db.cards.bulkPut(toStore);
    if (maxSeen) await db.meta.put({ key: 'lastCardSync', value: maxSeen });
    for (const sp of serverProgress) {
      const local = await db.progress.get(sp.card_id);
      if (!local || new Date(sp.last_reviewed_at) > new Date(local.last_reviewed_at)) await db.progress.put(sp);
    }
    await db.reviewDays.bulkPut(days.map(day => ({ day })));
  });
  return clean;
}

let inFlight: Promise<{ ok: boolean }> | null = null;

/** Never throws. Overlapping calls share one run (single-flight). */
export function syncAll(client: SupabaseClient | SyncBackend): Promise<{ ok: boolean }> {
  if (inFlight) return inFlight;
  const run = (async () => {
    try {
      return { ok: await runSync(toBackend(client)) };
    } catch (e) {
      console.warn('sync failed', e);
      return { ok: false };
    } finally {
      inFlight = null;
    }
  })();
  inFlight = run;
  return run;
}

/** Sync on app start and whenever the browser comes back online. Returns an unsubscribe function. */
export function registerSyncTriggers(client: SupabaseClient | SyncBackend): () => void {
  const run = () => void syncAll(client);
  window.addEventListener('online', run);
  run();
  return () => window.removeEventListener('online', run);
}
