import { useCallback, useEffect, useRef, useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { db } from '../offline/db';
import { queueReport, recordAnswer, syncAll } from '../offline/sync';
import { supabase } from '../lib/supabase';
import { buildQueue } from '../learning/queue';
import { createSessionClock } from '../learning/timer';
import { todayBerlin } from '../learning/leitner';
import ReportDialog from '../components/ReportDialog';
import { SESSION_CONFIG_KEY, SESSION_RESULT_KEY } from '../lib/sessionKeys';
import type { Card, Review, SessionConfig, SessionResult } from '../lib/types';


interface RouteState { config?: SessionConfig; cardIds?: string[] }

function loadConfig(state: RouteState | null): SessionConfig | null {
  if (state?.config) return state.config;
  try {
    const raw = sessionStorage.getItem(SESSION_CONFIG_KEY);
    return raw ? (JSON.parse(raw) as SessionConfig) : null;
  } catch {
    return null;
  }
}

function formatTime(ms: number): string {
  const total = Math.ceil(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

const SAVE_ERROR = 'Speichern fehlgeschlagen, bitte nochmal versuchen.';

const bigBtn: React.CSSProperties = { minHeight: 56, fontSize: '1.1rem', borderRadius: 8, border: '1px solid #1565c0', background: '#fff' };

export default function LearnSession() {
  const location = useLocation();
  const navigate = useNavigate();
  const state = location.state as RouteState | null;
  const [config] = useState(() => loadConfig(state));
  const [cardIds] = useState(() => state?.cardIds);

  const [queue, setQueue] = useState<Card[] | null>(null);
  const [index, setIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [remaining, setRemaining] = useState<number | null>(null);

  const clockRef = useRef<ReturnType<typeof createSessionClock> | null>(null);
  const reviewsRef = useRef<Review[]>([]);
  const startedRef = useRef(new Date().toISOString());
  const finishedRef = useRef(false);

  useEffect(() => {
    if (!config) return;
    let active = true;
    (async () => {
      const [cards, progress] = await Promise.all([db.cards.toArray(), db.progress.toArray()]);
      if (!active) return;
      let q: Card[];
      if (cardIds) {
        const byId = new Map(cards.filter(c => c.status === 'active').map(c => [c.id, c]));
        q = cardIds.map(id => byId.get(id)).filter((c): c is Card => !!c);
      } else {
        const lawIds = new Set(config.lawIds);
        q = buildQueue(
          cards.filter(c => lawIds.has(c.law_id)),
          new Map(progress.map(p => [p.card_id, p])),
          todayBerlin(new Date()),
          config.format,
        );
      }
      clockRef.current = createSessionClock(config.minutes, Date.now);
      startedRef.current = new Date().toISOString();
      setRemaining(clockRef.current.remainingMs());
      setQueue(q);
    })();
    return () => { active = false; };
  }, [config, cardIds]);

  useEffect(() => {
    if (!queue) return;
    const id = setInterval(() => {
      if (clockRef.current) setRemaining(clockRef.current.remainingMs());
    }, 1000);
    return () => clearInterval(id);
  }, [queue]);

  const finish = useCallback(() => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    const result: SessionResult = {
      reviews: reviewsRef.current,
      startedAt: startedRef.current,
      endedAt: new Date().toISOString(),
    };
    sessionStorage.setItem(SESSION_RESULT_KEY, JSON.stringify(result));
    void syncAll(supabase);
    navigate('/auswertung', { state: { result } });
  }, [navigate]);

  const current = queue ? queue[index] : undefined;
  const expired = clockRef.current?.expired() ?? false;

  // queue exhausted (also: empty from the start) -> summary instead of empty screen
  useEffect(() => {
    if (queue && !current) finish();
  }, [queue, current, finish]);

  function advance() {
    if (clockRef.current?.expired()) { finish(); return; }
    setRevealed(false);
    setIndex(i => i + 1);
  }

  async function answer(known: boolean) {
    if (!current || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError('');
    try {
      const review = await recordAnswer(current.id, known);
      reviewsRef.current = [...reviewsRef.current, review];
      advance();
    } catch {
      setError(SAVE_ERROR);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function sendReport(text: string) {
    // reject instead of returning: the dialog must not treat a refused send as success
    if (!current || busyRef.current) throw new Error('busy');
    busyRef.current = true;
    setBusy(true);
    try {
      await queueReport(current.id, text); // rejects -> ReportDialog shows the error
      setReporting(false);
      setNotice('Danke, die Karte wird geprüft.');
      advance();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  if (!config) return <Navigate to="/session/neu" replace />;
  if (!queue || !current) return <main style={{ padding: 16 }}><p>Laden …</p></main>;

  return (
    <main style={{ maxWidth: 480, margin: '0 auto', padding: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <strong aria-label="Restzeit">{formatTime(remaining ?? 0)}</strong>
        <span>{current.kind === 'fall' ? 'Fall' : 'Wissen'}</span>
      </div>
      {expired && <p role="status" style={{ background: '#fff3cd', padding: 8 }}>Zeit abgelaufen – Karte noch beenden</p>}
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}

      <section style={{ margin: '16px 0' }}>
        <p style={{ fontSize: '1.2rem', whiteSpace: 'pre-wrap' }}>{current.front}</p>
        {revealed && (
          <div>
            <hr />
            <p style={{ whiteSpace: 'pre-wrap' }}>{current.back}</p>
            <p><strong>{current.norm_ref}</strong></p>
            {current.explanation && <p style={{ whiteSpace: 'pre-wrap' }}>{current.explanation}</p>}
          </div>
        )}
      </section>

      {!revealed ? (
        <button type="button" onClick={() => setRevealed(true)} style={{ ...bigBtn, width: '100%', background: '#1565c0', color: '#fff' }}>
          Aufdecken
        </button>
      ) : (
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" onClick={() => void answer(false)} disabled={busy} style={{ ...bigBtn, flex: 1, borderColor: '#c62828' }}>Nicht gewusst</button>
          <button type="button" onClick={() => void answer(true)} disabled={busy} style={{ ...bigBtn, flex: 1, borderColor: '#2e7d32' }}>Gewusst</button>
        </div>
      )}

      <p style={{ marginTop: 16 }}>
        <button type="button" onClick={() => setReporting(true)} style={{ minHeight: 44 }}>Fehler melden</button>
      </p>
      <p><small>Lernhilfe – maßgeblich ist der Gesetzestext.</small></p>

      {reporting && <ReportDialog onSend={sendReport} onCancel={() => setReporting(false)} blocked={busy} />}
    </main>
  );
}
