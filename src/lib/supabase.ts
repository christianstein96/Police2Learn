import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL ?? 'http://localhost:54321';
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY ?? 'anon-key-not-set';

/** localStorage key of the auth session (same value supabase-js derives by default). */
export const AUTH_STORAGE_KEY = `sb-${new URL(url).hostname.split('.')[0]}-auth-token`;

export const supabase = createClient(url, anonKey, { auth: { storageKey: AUTH_STORAGE_KEY } });
