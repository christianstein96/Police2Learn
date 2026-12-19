import { useEffect, useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { db } from '../offline/db';
import { SESSION_CONFIG_KEY, SESSION_RESULT_KEY } from '../lib/sessionKeys';
import type { Card, SessionConfig, SessionResult } from '../lib/types';

interface RouteState { result?: SessionResult }

const OTHER = 'Sonstige';

function loadResult(state: RouteState | null): SessionResult | null {
  if (state?.result) return state.result;
  try {
    const raw = sessionStorage.getItem(SESSION_RESULT_KEY);
    return raw ? (JSON.parse(raw) as SessionResult) : null;
  } catch {
    return null;
  }
}

function loadConfig(): SessionConfig | null {
  try {
    const raw = sessionStorage.getItem(SESSION_CONFIG_KEY);
    return raw ? (JSON.parse(raw) as SessionConfig) : null;
  } catch {
    return null;
  }
}

interface Row { name: string; known: number; total: number }
interface Data { rows: Row[]; failedCards: Card[] }

const btn: React.CSSProperties = { minHeight: 48, fontSize: '1rem', borderRadius: 8, border: '1px solid #1565c0', background: '#fff', padding: '0 16px' };

export default function Summary() {
  const location = useLocation();
  const navigate = useNavigate();
  const [result] = useState(() => loadResult(location.state as RouteState | null));
  const [config] = useState(() => loadConfig());
  const [data, setData] = useState<Data | null>(null);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const toggle = (id: string) => setOpen(prev => {
    const next = new Set(prev);
    if (!next.delete(id)) next.add(id);
    return next;
  });

  useEffect(() => {
    if (!result) return;
    let active = true;
    (async () => {
      const [cards, laws, categories] = await Promise.all([db.cards.toArray(), db.laws.toArray(), db.categories.toArray()]);
      if (!active) return;
      const cardById = new Map(cards.map(c => [c.id, c]));
      const lawById = new Map(laws.map(l => [l.id, l]));
      const catById = new Map(categories.map(c => [c.id, c]));
      const sort = new Map<string, number>();
      const agg = new Map<string, Row>();
      for (const r of result.reviews) {
        const card = cardById.get(r.card_id);
        const cat = card ? catById.get(lawById.get(card.law_id)?.category_id ?? '') : undefined;
        const name = cat?.name ?? OTHER;
        sort.set(name, cat?.sort ?? Number.MAX_SAFE_INTEGER);
        const row = agg.get(name) ?? { name, known: 0, total: 0 };
        row.total += 1;
        if (r.known) row.known += 1;
        agg.set(name, row);
      }
      const rows = [...agg.values()].sort((a, b) => sort.get(a.name)! - sort.get(b.name)!);
      const failedCards = result.reviews
        .filter(r => !r.known)
        .map(r => cardById.get(r.card_id))
        .filter((c): c is Card => !!c);
      setData({ rows, failedCards });
    })();
    return () => { active = false; };
  }, [result]);

  if (!result) return <Navigate to="/" replace />;

  const total = result.reviews.length;
  const known = result.reviews.filter(r => r.known).length;
  const failedIds = [...new Set(result.reviews.filter(r => !r.known).map(r => r.card_id))];

  function retry() {
    navigate('/session', { state: { config: config ?? undefined, cardIds: failedIds } });
  }

  return (
    <main style={{ padding: 16, maxWidth: 640, margin: '0 auto' }}>
      <h1>Auswertung</h1>
      {total === 0 ? (
        <p>Keine Karten bewertet.</p>
      ) : (
        <p style={{ fontSize: '1.2rem' }}>{`${known} von ${total} gewusst (${Math.round((known / total) * 100)} %)`}</p>
      )}

      {data && data.rows.length > 0 && (
        <table style={{ width: '100%', borderCollapse: 'collapse', marginBottom: 16 }}>
          <thead>
            <tr><th style={{ textAlign: 'left' }}>Kategorie</th><th style={{ textAlign: 'right' }}>Gewusst</th></tr>
          </thead>
          <tbody>
            {data.rows.map(r => (
              <tr key={r.name}>
                <td>{r.name}</td>
                <td style={{ textAlign: 'right' }}>{`${r.known}/${r.total}`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {data && data.failedCards.length > 0 && (
        <section>
          <h2>Nicht gewusst</h2>
          {data.failedCards.map(c => (
            <div key={c.id} style={{ marginBottom: 8 }}>
              <button
                style={{ ...btn, width: '100%', textAlign: 'left', minHeight: 44 }}
                aria-expanded={open.has(c.id)}
                onClick={() => toggle(c.id)}
              >
                {c.front}
              </button>
              {open.has(c.id) && <p>{c.back}</p>}
            </div>
          ))}
        </section>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 16 }}>
        {failedIds.length > 0 && <button style={btn} onClick={retry}>Nochmal nur die Fehler</button>}
        <button style={btn} onClick={() => navigate('/')}>Zur Startseite</button>
      </div>
    </main>
  );
}
