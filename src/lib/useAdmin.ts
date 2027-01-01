import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { supabase } from './supabase';

export interface AdminState { isAdmin: boolean; openReports: number | null }
const NOT_ADMIN: AdminState = { isAdmin: false, openReports: null };

/**
 * Same rule as before (and as AdminLayout): role 'admin' in the own profile; offline -> no admin extras.
 * Re-checked on every route change, when the device comes back online and when the signed-in user changes,
 * so the link appears after an offline start and the open-report badge stays current.
 */
export function useAdmin(): AdminState {
  const { pathname } = useLocation();
  const [tick, setTick] = useState(0);
  const [state, setState] = useState<AdminState>(NOT_ADMIN);

  useEffect(() => {
    const bump = () => setTick(t => t + 1);
    window.addEventListener('online', bump);
    let unsubscribe: (() => void) | undefined;
    try {
      // only schedule a re-check here: no supabase calls inside the auth callback
      const { data } = supabase.auth.onAuthStateChange(event => {
        if (event !== 'INITIAL_SESSION' && event !== 'TOKEN_REFRESHED') bump();
      });
      unsubscribe = () => data.subscription.unsubscribe();
    } catch {
      /* no auth events available */
    }
    return () => {
      window.removeEventListener('online', bump);
      unsubscribe?.();
    };
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const { data: s } = await supabase.auth.getSession();
        const userId = s.session?.user.id;
        if (!userId) {
          if (active) setState(NOT_ADMIN);
          return;
        }
        const { data, error } = await supabase.from('profiles').select('role').eq('id', userId).single();
        if (!active || error) return; // offline: keep what we knew
        if (data?.role !== 'admin') {
          setState(NOT_ADMIN);
          return;
        }
        setState(prev => (prev.isAdmin ? prev : { isAdmin: true, openReports: null }));
        const res = await supabase.from('reports').select('id', { count: 'exact', head: true })
          .eq('status', 'open').eq('seen_by_admin', false);
        if (active && !res.error && res.count != null) setState({ isAdmin: true, openReports: res.count });
      } catch {
        /* offline: keep what we knew */
      }
    })();
    return () => { active = false; };
  }, [pathname, tick]);

  return state;
}
