import { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { db } from '../offline/db';
import { supabase } from '../lib/supabase';
import { computeStreak } from '../learning/streak';
import { todayBerlin } from '../learning/leitner';

interface CategoryStats { id: string; name: string; boxes: [number, number, number, number, number]; neu: number }
interface HomeData { stats: CategoryStats[]; streak: number }

const BOX_COLORS = ['#e57373', '#ffb74d', '#fff176', '#aed581', '#4caf50'];

async function loadHome(): Promise<HomeData> {
  const [categories, laws, cards, progress, days] = await Promise.all([
    db.categories.toArray(), db.laws.toArray(), db.cards.toArray(), db.progress.toArray(), db.reviewDays.toArray(),
  ]);
  const categoryOfLaw = new Map(laws.filter(l => l.status === 'active').map(l => [l.id, l.category_id]));
  const boxOfCard = new Map(progress.map(p => [p.card_id, p.box]));
  const byCategory = new Map<string, CategoryStats>(
    [...categories].sort((a, b) => a.sort - b.sort).map(c => [c.id, { id: c.id, name: c.name, boxes: [0, 0, 0, 0, 0], neu: 0 }]),
  );
  for (const card of cards) {
    if (card.status !== 'active') continue;
    const cat = categoryOfLaw.get(card.law_id);
    const stats = cat ? byCategory.get(cat) : undefined;
    if (!stats) continue;
    const box = boxOfCard.get(card.id);
    if (box) stats.boxes[box - 1]++;
    else stats.neu++;
  }
  return {
    stats: [...byCategory.values()],
    streak: computeStreak(days.map(d => d.day), todayBerlin(new Date())),
  };
}

function streakText(n: number): string {
  if (n <= 0) return 'Heute noch nicht gelernt';
  return n === 1 ? '1 Tag in Folge' : `${n} Tage in Folge`;
}

const srOnly: React.CSSProperties = {
  position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap',
};

function useHomeData(): HomeData | null {
  const [data, setData] = useState<HomeData | null>(null);
  useEffect(() => {
    const sub = liveQuery(loadHome).subscribe({ next: setData, error: () => undefined });
    return () => sub.unsubscribe();
  }, []);
  return data;
}

function useAdmin(): { isAdmin: boolean; openReports: number | null } {
  const [state, setState] = useState<{ isAdmin: boolean; openReports: number | null }>({ isAdmin: false, openReports: null });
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

export default function Home() {
  const data = useHomeData();
  const { isAdmin, openReports } = useAdmin();

  return (
    <main style={{ maxWidth: 480, margin: '0 auto', padding: 16 }}>
      <h1>Start</h1>
      <p>{data ? streakText(data.streak) : ''}</p>
      <a href="#/session/neu" style={{ display: 'block', padding: 14, textAlign: 'center', background: '#1565c0', color: '#fff', borderRadius: 8, textDecoration: 'none' }}>
        Lernen starten
      </a>
      {data?.stats.map(c => {
        const total = c.boxes.reduce((a, b) => a + b, 0) + c.neu;
        const segments = [...c.boxes.map((n, i) => ({ n, color: BOX_COLORS[i] })), { n: c.neu, color: '#cfd8dc' }];
        return (
          <section key={c.id} role="group" aria-label={c.name} style={{ margin: '16px 0' }}>
            <h2 style={{ fontSize: '1rem', margin: '0 0 4px' }}>{c.name}</h2>
            <div aria-hidden="true" style={{ display: 'flex', height: 14, borderRadius: 7, overflow: 'hidden', background: '#eceff1' }}>
              {total > 0 && segments.map((s, i) => s.n > 0 && <div key={i} style={{ flex: s.n, background: s.color }} />)}
            </div>
            <p style={srOnly}>
              {c.boxes.map((n, i) => `Fach ${i + 1}: ${n}`).join(', ')}, neu: {c.neu}
            </p>
            <small aria-hidden="true">{c.boxes.map((n, i) => `${i + 1}: ${n}`).join(' · ')} · neu: {c.neu}</small>
          </section>
        );
      })}
      {isAdmin && (
        <a href="#/admin" style={{ display: 'block', margin: '16px 0' }}>
          Verwaltung{openReports ? <> <span aria-label={`${openReports} offene Meldungen`}>{openReports}</span></> : null}
        </a>
      )}
      <p><small>Lernhilfe – maßgeblich ist der Gesetzestext.</small></p>
      <button type="button" onClick={() => { void supabase.auth.signOut(); }}>Abmelden</button>
    </main>
  );
}
