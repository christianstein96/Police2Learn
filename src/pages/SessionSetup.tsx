import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { liveQuery } from 'dexie';
import { db } from '../offline/db';
import type { Category, FormatChoice, Law, SessionConfig } from '../lib/types';

import { SESSION_CONFIG_KEY } from '../lib/sessionKeys';
export { SESSION_CONFIG_KEY };
const QUICK_MINUTES = [5, 10, 15, 30];
const FORMATS: { value: FormatChoice; label: string }[] = [
  { value: 'wissen', label: 'Nur Wissen' },
  { value: 'fall', label: 'Nur Fälle' },
  { value: 'mix', label: 'Mix' },
];

const bigButton = (active: boolean): React.CSSProperties => ({
  minHeight: 48, padding: '8px 16px', borderRadius: 8, border: '1px solid #1565c0',
  background: active ? '#1565c0' : '#fff', color: active ? '#fff' : '#1565c0', fontSize: '1rem',
});

export default function SessionSetup() {
  const navigate = useNavigate();
  const [catalogue, setCatalogue] = useState<{ categories: Category[]; laws: Law[] } | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [minutes, setMinutes] = useState<number | null>(10);
  const [custom, setCustom] = useState('');
  const [format, setFormat] = useState<FormatChoice>('mix');

  useEffect(() => {
    const sub = liveQuery(async () => {
      const [c, l] = await Promise.all([db.categories.toArray(), db.laws.toArray()]);
      return {
        categories: c.sort((a, b) => a.sort - b.sort),
        laws: l.filter(x => x.status === 'active').sort((a, b) => a.sort - b.sort),
      };
    }).subscribe({ next: setCatalogue, error: () => undefined });
    return () => sub.unsubscribe();
  }, []);
  const categories = catalogue?.categories ?? [];
  const laws = catalogue?.laws ?? [];
  const noContent = catalogue != null && !categories.some(c => laws.some(l => l.category_id === c.id));

  const customInvalid = custom !== '' && !/^\d+$/.test(custom.trim())
    ? true
    : custom !== '' && (Number(custom) < 1 || Number(custom) > 180);
  const effectiveMinutes = custom !== '' ? (customInvalid ? null : Number(custom)) : minutes;
  const canStart = selected.size > 0 && effectiveMinutes != null;

  function toggleLaw(id: string) {
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  function toggleCategory(catLaws: Law[]) {
    setSelected(prev => {
      const next = new Set(prev);
      const all = catLaws.every(l => next.has(l.id));
      for (const l of catLaws) { if (all) next.delete(l.id); else next.add(l.id); }
      return next;
    });
  }

  function start() {
    if (!canStart || effectiveMinutes == null) return;
    const config: SessionConfig = { lawIds: [...selected], minutes: effectiveMinutes, format };
    sessionStorage.setItem(SESSION_CONFIG_KEY, JSON.stringify(config));
    navigate('/session', { state: { config } });
  }

  return (
    <main style={{ maxWidth: 480, margin: '0 auto', padding: 16 }}>
      <h1>Neue Session</h1>
      <h2 style={{ fontSize: '1.1rem' }}>Inhalt</h2>
      {noContent && <p>Inhalte werden geladen – bitte kurz mit dem Internet verbinden.</p>}
      {categories.map(cat => {
        const catLaws = laws.filter(l => l.category_id === cat.id);
        if (catLaws.length === 0) return null;
        const all = catLaws.every(l => selected.has(l.id));
        return (
          <section key={cat.id} style={{ margin: '12px 0' }}>
            <button type="button" aria-pressed={all} onClick={() => toggleCategory(catLaws)}
              style={{ ...bigButton(all), width: '100%', textAlign: 'left' }}>
              {cat.name}
            </button>
            {catLaws.map(l => (
              <label key={l.id} style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 44, paddingLeft: 8 }}>
                <input type="checkbox" checked={selected.has(l.id)} onChange={() => toggleLaw(l.id)}
                  style={{ width: 22, height: 22 }} />
                {l.short_name}
              </label>
            ))}
          </section>
        );
      })}

      <h2 style={{ fontSize: '1.1rem' }}>Zeit</h2>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {QUICK_MINUTES.map(m => (
          <button key={m} type="button" aria-pressed={custom === '' && minutes === m}
            onClick={() => { setMinutes(m); setCustom(''); }}
            style={bigButton(custom === '' && minutes === m)}>
            {m} Min
          </button>
        ))}
      </div>
      <p>
        <label>
          Eigene Minuten{' '}
          <input inputMode="numeric" value={custom} onChange={e => setCustom(e.target.value)}
            style={{ width: 80, minHeight: 36 }} />
        </label>
      </p>
      {customInvalid && <p role="alert">Bitte 1 bis 180 Minuten eingeben.</p>}

      <h2 style={{ fontSize: '1.1rem' }}>Format</h2>
      <div role="radiogroup" aria-label="Format" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {FORMATS.map(f => (
          <label key={f.value} style={{ display: 'flex', alignItems: 'center', gap: 6, minHeight: 44 }}>
            <input type="radio" name="format" checked={format === f.value} onChange={() => setFormat(f.value)} />
            {f.label}
          </label>
        ))}
      </div>

      <button type="button" onClick={start} disabled={!canStart}
        style={{ ...bigButton(true), width: '100%', minHeight: 56, marginTop: 16, opacity: canStart ? 1 : 0.5 }}>
        Start
      </button>
    </main>
  );
}
