import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../lib/supabase';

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
    // Card first: a failure leaves the report open and retryable.
    // Only reactivate cards hidden by this report, not by a law change.
    const { error: e1 } = await supabase
      .from('cards')
      .update({ status: 'active' })
      .eq('id', r.card_id)
      .eq('status', 'hidden_report');
    if (e1) return setError('Aktion fehlgeschlagen. Bitte erneut versuchen.');
    const { error: e2 } = await supabase.from('reports').update({ status: 'fixed' }).eq('id', r.id);
    if (e2) return setError('Aktion fehlgeschlagen. Bitte erneut versuchen.');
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
