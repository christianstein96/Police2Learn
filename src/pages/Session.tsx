import { useCallback, useEffect, useRef, useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { db } from '../offline/db';
import { queueReport, recordAnswer, syncAll } from '../offline/sync';
import { supabase } from '../lib/supabase';
import { buildQueue } from '../learning/queue';
import { createSessionClock } from '../learning/timer';
import { todayBerlin } from '../learning/leitner';
import ReportDialog from '../components/ReportDialog';
import { CheckIcon, ClockIcon, CrossIcon, FlagIcon, TurnIcon } from '../components/Icons';
import { SESSION_CONFIG_KEY, SESSION_RESULT_KEY } from '../lib/sessionKeys';
import { setSessionGuard } from '../lib/sessionGuard';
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
  const ratingRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const focusCardNext = useRef(false);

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

  // leaving through the top bar ends the session through finish() (summary + sync), see TopBar
  const running = queue != null;
  useEffect(() => {
    if (!running) return;
    setSessionGuard(finish);
    return () => setSessionGuard(null);
  }, [running, finish]);

  const current = queue ? queue[index] : undefined;
  const expired = clockRef.current?.expired() ?? false;

  // queue exhausted (also: empty from the start) -> summary instead of empty screen
  useEffect(() => {
    if (queue && !current) finish();
  }, [queue, current, finish]);

  function advance() {
    if (clockRef.current?.expired()) { finish(); return; }
    focusCardNext.current = true;
    setRevealed(false);
    setIndex(i => i + 1);
  }

  // focus (never scrolls the page: the rating bar is sticky inside scroll-padding): after revealing -> rating area (not a button, so a held Space cannot rate); after answering -> next card
  useEffect(() => {
    if (revealed) ratingRef.current?.focus({ preventScroll: true });
  }, [revealed]);
  useEffect(() => {
    if (!focusCardNext.current) return;
    focusCardNext.current = false;
    cardRef.current?.focus({ preventScroll: true });
    // a new card always starts at the top (a long previous answer may have left the page scrolled down)
    window.scrollTo?.(0, 0);
  }, [index]);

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

  function reveal() { setRevealed(true); }

  function onCardKey(e: React.KeyboardEvent) {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    reveal();
  }

  if (!config) return <Navigate to="/session/neu" replace />;
  if (!queue || !current) return <main className="page"><p>Laden …</p></main>;

  const isFall = current.kind === 'fall';

  return (
    <main className="page page-narrow session">
      <div className="session-bar">
        <span className={`timer${expired ? ' timer-over' : ''}`}>
          <ClockIcon />
          <strong aria-label="Restzeit">{formatTime(remaining ?? 0)}</strong>
        </span>
        <span className="muted small">Karte {index + 1} von {queue.length}</span>
      </div>
      {expired && <p role="status" className="notice notice-warn">Zeit abgelaufen – Karte noch beenden</p>}
      {notice && <p role="status" className="notice notice-ok">{notice}</p>}
      {error && <p role="alert" className="form-error">{error}</p>}

      <div className="card-stage">
        <div key={current.id} ref={cardRef} role="group" aria-label="Karteikarte" tabIndex={0}
          className="flashcard" data-kind={current.kind} data-flipped={revealed ? 'true' : 'false'}
          onClick={reveal} onKeyDown={onCardKey}>
          <div className="flashcard-inner">
            <section className="face face-front" aria-hidden={revealed || undefined}>
              <span className={`kind-badge${isFall ? ' kind-fall' : ''}`}>{isFall ? 'Fall' : 'Wissen'}</span>
              <p className="card-text">{current.front}</p>
              <span className="flip-hint" aria-hidden="true"><TurnIcon /> Antippen zum Umdrehen</span>
            </section>
            {revealed && (
              <section className="face face-back">
                <span className={`kind-badge${isFall ? ' kind-fall' : ''}`} aria-hidden="true">{isFall ? 'Fall' : 'Wissen'}</span>
                <p className="card-question">{current.front}</p>
                <p className="card-answer">{current.back}</p>
                <p className="norm-ref">{current.norm_ref}</p>
                {current.explanation && <p className="card-explanation">{current.explanation}</p>}
              </section>
            )}
          </div>
        </div>
        <button type="button" className="report-btn" aria-label="Fehler melden" title="Fehler melden"
          onClick={() => setReporting(true)}>
          <FlagIcon /> <span>Melden</span>
        </button>
      </div>

      <p className="sr-only" aria-live="polite">
        {revealed ? `Antwort: ${current.back} ${current.norm_ref}` : ''}
      </p>

      <div className="answer-bar" ref={ratingRef} tabIndex={-1} role="group" aria-label="Bewertung">
        {!revealed ? (
          <button type="button" onClick={reveal} className="btn btn-primary btn-block btn-lg">
            Aufdecken
          </button>
        ) : (
          <div className="answer-buttons">
            <button type="button" onClick={() => void answer(false)} disabled={busy} className="btn btn-lg btn-bad">
              <CrossIcon /> Nicht gewusst
            </button>
            <button type="button" onClick={() => void answer(true)} disabled={busy} className="btn btn-lg btn-ok">
              <CheckIcon /> Gewusst
            </button>
          </div>
        )}
      </div>

      <p className="disclaimer">Lernhilfe – maßgeblich ist der Gesetzestext.</p>

      {reporting && <ReportDialog onSend={sendReport} onCancel={() => setReporting(false)} blocked={busy} />}
    </main>
  );
}
