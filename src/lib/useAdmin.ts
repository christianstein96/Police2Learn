import { useEffect, useState } from 'react';
import { supabase } from './supabase';

export interface AdminState { isAdmin: boolean; openReports: number | null }

/** Same rule as before (and as AdminLayout): role 'admin' in the own profile; offline -> no admin extras. */
export function useAdmin(): AdminState {
  const [state, setState] = useState<AdminState>({ isAdmin: false, openReports: null });
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const { data: s } = await supabase.auth.getSession();
        const userId = s.session?.user.id;
        if (!userId) return;
        const { data, error } = await supabase.from('profiles').select('role').eq('id', userId).single();
        if (!active || error || data?.role !== 'admin') return;
        setState({ isAdmin: true, openReports: null });
        const res = await supabase.from('reports').select('id', { count: 'exact', head: true })
          .eq('status', 'open').eq('seen_by_admin', false);
        if (active && !res.error && res.count != null) setState({ isAdmin: true, openReports: res.count });
      } catch {
        /* offline: stay without admin extras */
      }
    })();
    return () => { active = false; };
  }, []);
  return state;
}
