import { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { db } from '../offline/db';
import { computeStreak } from '../learning/streak';
import { todayBerlin } from '../learning/leitner';
import { FlameIcon, PlayIcon } from '../components/Icons';

interface CategoryStats { id: string; name: string; boxes: [number, number, number, number, number]; neu: number }
interface HomeData { stats: CategoryStats[]; streak: number; due: number; neu: number }

async function loadHome(): Promise<HomeData> {
  const [categories, laws, cards, progress, days] = await Promise.all([
    db.categories.toArray(), db.laws.toArray(), db.cards.toArray(), db.progress.toArray(), db.reviewDays.toArray(),
  ]);
  const today = todayBerlin(new Date());
  const categoryOfLaw = new Map(laws.filter(l => l.status === 'active').map(l => [l.id, l.category_id]));
  const progressOfCard = new Map(progress.map(p => [p.card_id, p]));
  const byCategory = new Map<string, CategoryStats>(
    [...categories].sort((a, b) => a.sort - b.sort).map(c => [c.id, { id: c.id, name: c.name, boxes: [0, 0, 0, 0, 0], neu: 0 }]),
  );
  let due = 0;
  let neu = 0;
  for (const card of cards) {
    if (card.status !== 'active') continue;
    const cat = categoryOfLaw.get(card.law_id);
    const stats = cat ? byCategory.get(cat) : undefined;
    if (!stats) continue;
    const p = progressOfCard.get(card.id);
    if (p) {
      stats.boxes[p.box - 1]++;
      if (p.due_on <= today) due++;
    } else {
      stats.neu++;
      neu++;
    }
  }
  return {
    stats: [...byCategory.values()],
    streak: computeStreak(days.map(d => d.day), today),
    due,
    neu,
  };
}

function streakText(n: number): string {
  if (n <= 0) return 'Heute noch nicht gelernt';
  return n === 1 ? '1 Tag in Folge' : `${n} Tage in Folge`;
}

function useHomeData(): HomeData | null {
  const [data, setData] = useState<HomeData | null>(null);
  useEffect(() => {
    const sub = liveQuery(loadHome).subscribe({ next: setData, error: () => undefined });
    return () => sub.unsubscribe();
  }, []);
  return data;
}

export default function Home() {
  const data = useHomeData();

  return (
    <main className="page">
      <h1 className="sr-only">Start</h1>
      <section className="hero">
        <div className="stat-row">
          <div className="stat">
            <span className="stat-icon streak" aria-hidden="true"><FlameIcon size={22} /></span>
            <span className="stat-text">
              <span className="stat-label">Lernserie</span>
              <span className="stat-value-sm">{data ? streakText(data.streak) : ''}</span>
            </span>
          </div>
          <div className="stat">
            <span className="stat-big" aria-label="Fällige Karten">{data?.due ?? '–'}</span>
            <span className="stat-label">fällig</span>
          </div>
          <div className="stat">
            <span className="stat-big" aria-label="Neue Karten">{data?.neu ?? '–'}</span>
            <span className="stat-label">neu</span>
          </div>
        </div>
        <a href="#/session/neu" className="btn btn-primary btn-hero">
          <PlayIcon />
          Lernen starten
        </a>
      </section>

      {data && data.stats.length > 0 && <h2 className="section-title">Fortschritt</h2>}
      <div className="progress-grid">
        {data?.stats.map(c => {
          const total = c.boxes.reduce((a, b) => a + b, 0) + c.neu;
          const segments = [...c.boxes.map((n, i) => ({ n, cls: `box${i + 1}` })), { n: c.neu, cls: 'box-new' }];
          return (
            <section key={c.id} role="group" aria-label={c.name} className="panel progress-card">
              <div className="progress-head">
                <h3>{c.name}</h3>
                <span className="muted small" aria-hidden="true">{total} Karten</span>
              </div>
              <div aria-hidden="true" className="boxbar">
                {total > 0 && segments.map((s, i) => s.n > 0 && <div key={i} className={s.cls} style={{ flex: s.n }} />)}
              </div>
              <p className="sr-only">
                {c.boxes.map((n, i) => `Fach ${i + 1}: ${n}`).join(', ')}, neu: {c.neu}
              </p>
              <small aria-hidden="true" className="muted box-legend">
                {c.boxes.map((n, i) => <span key={i}><i className={`dot box${i + 1}`} />{`${i + 1}: ${n}`}</span>)}
                <span><i className="dot box-new" />neu: {c.neu}</span>
              </small>
            </section>
          );
        })}
      </div>
      <p className="disclaimer">Lernhilfe – maßgeblich ist der Gesetzestext.</p>
    </main>
  );
}
