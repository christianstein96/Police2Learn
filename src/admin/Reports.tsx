import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { ADMIN_NOTE } from './CardEditor';

interface Report {
  id: string;
  card_id: string;
  user_id: string;
  text: string;
  status: 'open' | 'fixed' | 'rejected';
  resolution: string | null;
  seen_by_admin: boolean;
  created_at: string;
}

const STATUS_LABEL = { open: 'Offen', fixed: 'Erledigt', rejected: 'Abgelehnt' } as const;

export default function Reports() {
  const [reports, setReports] = useState<Report[]>([]);
  const [fronts, setFronts] = useState<Record<string, string>>({});
  const [names, setNames] = useState<Record<string, string>>({});
  const [openId, setOpenId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      const { data, error: err } = await supabase
        .from('reports')
        .select('*')
        .order('created_at', { ascending: false });
      if (!active) return;
      if (err || !data) {
        setError('Meldungen konnten nicht geladen werden.');
        setLoading(false);
        return;
      }
      const list = data as Report[];
      // open first, newest first within groups (stable sort keeps the DB order)
      list.sort((a, b) => Number(b.status === 'open') - Number(a.status === 'open'));
      const cardIds = [...new Set(list.map((r) => r.card_id))];
      const userIds = [...new Set(list.map((r) => r.user_id))];
      const [cards, profiles] = await Promise.all([
        cardIds.length ? supabase.from('cards').select('id, front').in('id', cardIds) : { data: [], error: null },
        userIds.length ? supabase.from('profiles').select('id, display_name').in('id', userIds) : { data: [], error: null },
      ]);
      if (!active) return;
      if (cards.error || profiles.error) setError('Meldungen konnten nicht vollständig geladen werden.');
      setFronts(Object.fromEntries(((cards.data ?? []) as { id: string; front: string }[]).map((c) => [c.id, c.front])));
      setNames(Object.fromEntries(((profiles.data ?? []) as { id: string; display_name: string }[]).map((p) => [p.id, p.display_name])));
      setReports(list);
      setLoading(false);
    })();
    return () => {
      active = false;
    };
  }, []);

  const patchLocal = (id: string, patch: Partial<Report>) =>
    setReports((rs) => rs.map((r) => (r.id === id ? { ...r, ...patch } : r)));

  async function open(r: Report) {
    if (openId === r.id) {
      setOpenId(null);
      return;
    }
    setOpenId(r.id);
    if (!r.seen_by_admin) {
      const { error: err } = await supabase.from('reports').update({ seen_by_admin: true }).eq('id', r.id);
      if (!err) patchLocal(r.id, { seen_by_admin: true });
    }
  }

  async function markFixed(r: Report) {
    setError(null);
    const failed = () => setError('Aktion fehlgeschlagen. Bitte erneut versuchen.');
    // Card first: a failure leaves the report open and retryable.
    // Like resolve_report in tools/daily/sql.mjs (M2): only a card hidden by a report is touched. It becomes active
    // only without a note of the daily session, without another open report and while none of its norms has a
    // pending change or is stale; with such a norm it moves to hidden_law_change (the daily session takes it up).
    // The admin's own note from the editor (R16) does not block the admin here and is cleared.
    const [card, links, open] = await Promise.all([
      supabase.from('cards').select('status, auto_fix_note').eq('id', r.card_id).single(),
      supabase.from('card_norms').select('norm_id').eq('card_id', r.card_id),
      supabase.from('reports').select('id').eq('card_id', r.card_id).eq('status', 'open'),
    ]);
    if (card.error || links.error || open.error) return failed();
    const c = card.data as { status: string; auto_fix_note: string | null };
    const normIds = ((links.data ?? []) as { norm_id: string }[]).map((l) => l.norm_id);
    const norms = normIds.length
      ? await supabase.from('norms').select('id, pending_hash, stale').in('id', normIds)
      : { data: [], error: null };
    if (norms.error) return failed();
    const lawChange = ((norms.data ?? []) as { pending_hash: string | null; stale: boolean }[]).some(
      (n) => n.pending_hash != null || n.stale,
    );
    const otherOpen = ((open.data ?? []) as { id: string }[]).some((o) => o.id !== r.id);
    const blockingNote = c.auto_fix_note != null && c.auto_fix_note !== ADMIN_NOTE;
    if (c.status === 'hidden_report' && !otherOpen && !blockingNote) {
      const patch = lawChange
        ? { status: 'hidden_law_change', auto_fix_note: null }
        : { status: 'active', auto_fix_note: null };
      const { error: e1 } = await supabase.from('cards').update(patch).eq('id', r.card_id).eq('status', 'hidden_report');
      if (e1) return failed();
    }
    const { error: e2 } = await supabase.from('reports').update({ status: 'fixed' }).eq('id', r.id);
    if (e2) return failed();
    patchLocal(r.id, { status: 'fixed' });
  }

  if (loading) return <p>Laden …</p>;

  return (
    <section>
      <h1>Meldungen</h1>
      {error && <p role="alert">{error}</p>}
      {reports.length === 0 && !error && <p>Keine Meldungen.</p>}
      <ul>
        {reports.map((r) => (
          <li key={r.id}>
            <p>
              <strong>{fronts[r.card_id] ?? 'Karte'}</strong>
              {!r.seen_by_admin && ' (neu)'}
            </p>
            <p>{r.text}</p>
            <p>
              {names[r.user_id] ?? 'Unbekannt'} · {new Date(r.created_at).toLocaleDateString('de-DE')} ·{' '}
              {STATUS_LABEL[r.status]}
            </p>
            {r.resolution && <p>Ergebnis: {r.resolution}</p>}
            <button type="button" onClick={() => open(r)}>
              {openId === r.id ? 'Schließen' : 'Öffnen'}
            </button>
            {openId === r.id && (
              <p>
                <Link to={`/admin/karte/${r.card_id}`}>Karte bearbeiten</Link>{' '}
                {r.status !== 'fixed' && (
                  <button type="button" onClick={() => markFixed(r)}>
                    Als erledigt markieren
                  </button>
                )}
              </p>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
