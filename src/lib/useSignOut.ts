import { useState } from 'react';
import { db } from '../offline/db';
import { supabase } from './supabase';
import { syncAll } from '../offline/sync';

const UNSENT_WARNING = 'Es gibt noch nicht übertragene Bewertungen. Sie gehen verloren, wenn sich auf diesem Gerät jemand anderes anmeldet. Trotzdem abmelden?';

export function useSignOut() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function signOut() {
    setBusy(true);
    setError('');
    try {
      await syncAll(supabase);
      const unsent = (await db.pendingReviews.count()) + (await db.pendingReports.count());
      if (unsent > 0 && !window.confirm(UNSENT_WARNING)) return;
      const { error: globalError } = await supabase.auth.signOut();
      if (globalError) {
        // offline or server trouble: at least sign out on this device
        const { error: localError } = await supabase.auth.signOut({ scope: 'local' });
        if (localError) throw localError;
      }
    } catch {
      setError('Abmelden fehlgeschlagen, bitte nochmal versuchen.');
    } finally {
      setBusy(false);
    }
  }
  return { signOut, busy, error };
}
