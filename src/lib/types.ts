export type CardKind = 'wissen' | 'fall';
export type CardStatus = 'active' | 'hidden_report' | 'hidden_law_change';
export interface Category { id: string; name: string; sort: number }
export interface Law { id: string; category_id: string; short_name: string; full_name: string; status: 'active' | 'pending_generation'; sort: number; auto_fix_note?: string | null }
export interface Card { id: string; law_id: string; kind: CardKind; front: string; back: string; explanation: string; norm_ref: string; status: CardStatus; updated_at: string; auto_fix_note?: string | null }
export interface Progress { card_id: string; box: 1|2|3|4|5; due_on: string /* YYYY-MM-DD */; last_reviewed_at: string }
export interface Review { client_id: string; card_id: string; known: boolean; reviewed_at: string; box: 1|2|3|4|5; due_on: string }
export type FormatChoice = 'wissen' | 'fall' | 'mix';
export interface SessionConfig { lawIds: string[]; minutes: number; format: FormatChoice }
export interface SessionResult { reviews: Review[]; startedAt: string; endedAt: string }
