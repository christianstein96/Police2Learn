import type { SupabaseClient } from '@supabase/supabase-js';
import { acceptServerTheme, getTheme, isThemeChoice, markThemeSaved, noteServerAt, setThemeUser, type ThemeChoice } from './theme';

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
    const choice = { palette: local.palette, mode: local.mode };
    let res = await b.saveTheme(choice, local.serverUser === userId ? local.serverAt : null);
    // An explicit tap is the newest intent: if the row changed since we last saw it (another device,
    // another tab, or our own save whose answer was lost), retry once on the current row, so the tap wins.
    if (!res.applied) res = await b.saveTheme(choice, res.updated_at);
    if (res.applied) markThemeSaved(local.rev, res.updated_at, userId);
    else noteServerAt(res.updated_at, userId); // still refused (concurrent write): stays dirty, next run retries
    return true;
  }
  const server = await b.fetchTheme(userId);
  if (!server || !isThemeChoice(server)) return true;
  const now = getTheme();
  // a stored row only overrides the local choice when this device has no unsaved tap
  if (now.dirty && now.userId === userId) noteServerAt(server.updated_at, userId);
  else if (now.rev === local.rev) acceptServerTheme(server, userId);
  return true;
}

let running: Promise<boolean> | null = null;
let again = false;

/**
 * Reconciles the local theme cache with the database. Order is decided by the server: an unsaved choice
 * is written with compare-and-set against the last row this device saw; if that row changed meanwhile the
 * save is retried once on the current row, so the last tap to reach the server wins. Without an unsaved tap
 * the stored row is applied. Device clocks play no part.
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
    do {
      again = false;
      try {
        ok = await runOnce(b);
      } catch (e) {
        // a call queued behind a failed run is not dropped: the loop runs it (again === true)
        console.warn('theme sync failed', e);
        ok = false;
      }
    } while (again);
    running = null;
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
