import { supabase } from '../lib/supabase';

export const GENERIC_ERROR = 'Es ist ein Fehler aufgetreten. Bitte später erneut versuchen.';

/** Ruft eine Edge Function auf. Gibt null bei Erfolg zurück, sonst den Fehlercode ('network' bei Netzproblemen). */
export async function invokeFunction(name: string, body: Record<string, unknown>): Promise<string | null> {
  try {
    const { error } = await supabase.functions.invoke(name, { body });
    if (!error) return null;
    const ctx = (error as { context?: unknown }).context;
    if (ctx && typeof (ctx as Response).json === 'function') {
      try {
        const data = await (ctx as Response).json();
        if (data && typeof data.error === 'string') return data.error;
      } catch {
        /* fällt auf generisch zurück */
      }
    }
    return 'network';
  } catch {
    return 'network';
  }
}
