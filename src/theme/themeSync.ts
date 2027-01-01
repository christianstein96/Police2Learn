import type { SupabaseClient } from '@supabase/supabase-js';
import { acceptServerTheme, getTheme, isThemeChoice, type ThemeChoice } from './theme';

export interface ThemeRow extends ThemeChoice { updated_at: string }

/** Server calls the theme sync needs (fakeable in tests). */
export interface ThemeBackend {
  /** null while signed out */
  getUserId(): Promise<string | null>;
  fetchTheme(userId: string): Promise<ThemeRow | null>;
  saveTheme(userId: string, row: ThemeRow): Promise<void>;
}

function supabaseThemeBackend(client: SupabaseClient): ThemeBackend {
  const fail = (e: { message: string } | null) => { if (e) throw new Error(e.message); };
  return {
    async getUserId() {
      const { data } = await client.auth.getSession();
      return data.session?.user.id ?? null;
    },
    async fetchTheme(userId) {
      const { data, error } = await client.from('user_settings').select('palette, mode, updated_at').eq('user_id', userId).maybeSingle();
      fail(error);
      return (data as ThemeRow | null) ?? null;
    },
    async saveTheme(userId, row) {
      const { error } = await client.from('user_settings').upsert({ user_id: userId, ...row }, { onConflict: 'user_id' });
      fail(error);
    },
  };
}

const toBackend = (c: SupabaseClient | ThemeBackend): ThemeBackend => ('fetchTheme' in c ? c : supabaseThemeBackend(c));

/**
 * Reconciles the local theme cache with the database. A choice made on this device and not yet saved
 * wins if it is newer than the stored one; otherwise the stored choice (from another device) is applied.
 * Never throws; returns false if the server could not be reached.
 */
export async function syncTheme(client: SupabaseClient | ThemeBackend): Promise<boolean> {
  try {
    const b = toBackend(client);
    const userId = await b.getUserId();
    if (!userId) return false;
    const local = getTheme();
    const server = await b.fetchTheme(userId);
    const ownPending = local.dirty && local.userId === userId;
    if (ownPending && (!server || Date.parse(local.changedAt) > Date.parse(server.updated_at))) {
      const row: ThemeRow = { palette: local.palette, mode: local.mode, updated_at: local.changedAt };
      await b.saveTheme(userId, row);
      // only mark clean if nothing changed meanwhile
      const now = getTheme();
      if (now.changedAt === local.changedAt) acceptServerTheme({ ...row, changedAt: row.updated_at }, userId);
      return true;
    }
    if (server && isThemeChoice(server)) {
      if (getTheme().changedAt === local.changedAt) acceptServerTheme({ palette: server.palette, mode: server.mode, changedAt: server.updated_at }, userId);
    }
    return true;
  } catch (e) {
    console.warn('theme sync failed', e);
    return false;
  }
}

/** Sync the theme on start and whenever the browser comes back online. Returns an unsubscribe function. */
export function registerThemeSync(client: SupabaseClient | ThemeBackend): () => void {
  const run = () => void syncTheme(client);
  window.addEventListener('online', run);
  run();
  return () => window.removeEventListener('online', run);
}
