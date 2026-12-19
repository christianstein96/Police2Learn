import Dexie, { type Table } from 'dexie';
import type { Card, Category, Law, Progress, Review } from '../lib/types';

export interface PendingReport { id?: number; card_id: string; text: string }
export interface ReviewDay { day: string }
export interface MetaRow { key: string; value: string }

export class LernDb extends Dexie {
  categories!: Table<Category, string>;
  laws!: Table<Law, string>;
  cards!: Table<Card, string>;
  progress!: Table<Progress, string>;
  pendingReviews!: Table<Review, string>;
  pendingReports!: Table<PendingReport, number>;
  reviewDays!: Table<ReviewDay, string>;
  meta!: Table<MetaRow, string>;

  constructor(name = 'police2learn') {
    super(name);
    this.version(1).stores({
      categories: 'id',
      laws: 'id, category_id',
      cards: 'id, law_id',
      progress: 'card_id, due_on',
      pendingReviews: 'client_id',
      pendingReports: '++id',
      reviewDays: 'day',
      meta: 'key',
    });
  }
}

export const db = new LernDb();
