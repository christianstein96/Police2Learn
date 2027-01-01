import type { SupabaseClient } from '@supabase/supabase-js';
import { acceptServerTheme, getTheme, isThemeChoice, markThemeSaved, setThemeUser, type ThemeChoice } from './theme';

/** updated_at is always the database clock (trigger, migration 0014). */
export interface ThemeRow extends ThemeChoice { updated_at: string }
export interface SaveResult extends ThemeRow { applied: boolean }

/** Server calls the theme sync needs (fakeable in tests). */
export interface ThemeBackend {
  /** null while signed out */
  getUserId(): Promise<string | null>;
  fetchTheme(userId: string): Promise<ThemeRow | null>;
  /**
   * Compare-and-set: writes only if the row's updated_at still equals `base` (or base is null).
   * Returns the row as stored now; applied=false means another device saved in between.
   */
  saveTheme(choice: ThemeChoice, base: string | null): Promise<SaveResult>;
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
    async saveTheme(choice, base) {
      const { data, error } = await client.rpc('set_user_settings', { p_palette: choice.palette, p_mode: choice.mode, p_base: base });
      fail(error);
      const row = (Array.isArray(data) ? data[0] : data) as SaveResult | undefined;
      if (!row) throw new Error('set_user_settings returned nothing');
      return row;
    },
  };
}

const toBackend = (c: SupabaseClient | ThemeBackend): ThemeBackend => ('fetchTheme' in c ? c : supabaseThemeBackend(c));

async function runOnce(b: ThemeBackend): Promise<boolean> {
  const userId = await b.getUserId();
  if (!userId) return false;
  setThemeUser(userId); // claims a choice made before the user was known
  const local = getTheme();
  if (local.dirty && local.userId === userId) {
    const base = local.serverUser === userId ? local.serverAt : null;
    const res = await b.saveTheme({ palette: local.palette, mode: local.mode }, base);
    if (res.applied) markThemeSaved(local.rev, res.updated_at, userId);
    else if (getTheme().rev === local.rev && isThemeChoice(res)) acceptServerTheme(res, userId); // another device saved later
    else markThemeSaved(-1, res.updated_at, userId); // chosen again meanwhile: next run saves on the new base
    return true;
  }
  const server = await b.fetchTheme(userId);
  const now = getTheme();
  if (server && isThemeChoice(server) && now.rev === local.rev && !(now.dirty && now.userId === userId)) {
    acceptServerTheme(server, userId);
  }
  return true;
}

let running: Promise<boolean> | null = null;
let again = false;

/**
 * Reconciles the local theme cache with the database. Order is decided by the server: an unsaved choice
 * is written with compare-and-set against the last row this device saw, so it never reverts a newer
 * choice saved by another device; otherwise the stored row is applied. Device clocks play no part.
 * Single-flight: a call during a run schedules one more run. Never throws; false if the server was not reached.
 */
export function syncTheme(client: SupabaseClient | ThemeBackend): Promise<boolean> {
  if (running) {
    again = true;
    return running;
  }
  const b = toBackend(client);
  running = (async () => {
    let ok = false;
    try {
      do {
        again = false;
        ok = await runOnce(b);
      } while (again);
    } catch (e) {
      console.warn('theme sync failed', e);
      ok = false;
    } finally {
      running = null;
    }
    return ok;
  })();
  return running;
}

/** Sync the theme on start and whenever the browser comes back online. Returns an unsubscribe function. */
export function registerThemeSync(client: SupabaseClient | ThemeBackend): () => void {
  const run = () => void syncTheme(client);
  window.addEventListener('online', run);
  run();
  return () => window.removeEventListener('online', run);
}
