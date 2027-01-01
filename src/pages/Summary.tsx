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

  const pct = total > 0 ? Math.round((known / total) * 100) : 0;

  return (
    <main className="page page-narrow summary">
      <h1>Auswertung</h1>
      <section className="panel result-panel">
        {total === 0 ? (
          <p className="result-text">Keine Karten bewertet.</p>
        ) : (
          <>
            <div className="ring" style={{ ['--pct' as string]: pct }} aria-hidden="true"><span>{pct} %</span></div>
            <p className="result-text">{`${known} von ${total} gewusst (${pct} %)`}</p>
          </>
        )}
      </section>

      {data && data.rows.length > 0 && (
        <section className="panel">
          <table className="table">
            <thead>
              <tr><th>Kategorie</th><th className="num">Gewusst</th></tr>
            </thead>
            <tbody>
              {data.rows.map(r => (
                <tr key={r.name}>
                  <td>{r.name}</td>
                  <td className="num">{`${r.known}/${r.total}`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {data && data.failedCards.length > 0 && (
        <section className="panel">
          <h2>Nicht gewusst</h2>
          <div className="accordion">
            {data.failedCards.map(c => (
              <div key={c.id} className="accordion-item" data-kind={c.kind}>
                <button type="button" className="accordion-btn" aria-expanded={open.has(c.id)} onClick={() => toggle(c.id)}>
                  {c.front}
                </button>
                {open.has(c.id) && <p className="accordion-body">{c.back}</p>}
              </div>
            ))}
          </div>
        </section>
      )}

      <div className="action-stack">
        {failedIds.length > 0 && <button type="button" className="btn btn-primary btn-lg" onClick={retry}>Nochmal nur die Fehler</button>}
        <button type="button" className="btn btn-lg" onClick={() => navigate('/')}>Zur Startseite</button>
      </div>
    </main>
  );
}
