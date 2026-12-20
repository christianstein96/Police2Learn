import type { Session } from '@supabase/supabase-js';

/**
 * Reads the session auth-js keeps in storage. Used offline, when getSession() could not refresh an
 * expired access token: the stored session still identifies the learner for the local routes.
 * Only a session with refresh token and user id counts.
 */
export function readStoredSession(key: string, storage: Storage = localStorage): Session | null {
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    const s = JSON.parse(raw) as Partial<Session> | null;
    if (s && typeof s.refresh_token === 'string' && s.refresh_token && typeof s.user?.id === 'string') return s as Session;
  } catch {
    /* unreadable storage: treat as signed out */
  }
  return null;
}
