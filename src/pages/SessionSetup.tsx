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
    <main className="page page-narrow setup">
      <h1>Neue Session</h1>

      <section className="panel" aria-labelledby="h-inhalt">
        <h2 id="h-inhalt"><span className="step" aria-hidden="true">1</span>Inhalt</h2>
        {noContent && <p className="notice">Inhalte werden geladen – bitte kurz mit dem Internet verbinden.</p>}
        {categories.map(cat => {
          const catLaws = laws.filter(l => l.category_id === cat.id);
          if (catLaws.length === 0) return null;
          const all = catLaws.every(l => selected.has(l.id));
          const some = catLaws.filter(l => selected.has(l.id)).length;
          return (
            <div key={cat.id} className="cat-block">
              <div className="cat-head">
                <button type="button" aria-pressed={all} onClick={() => toggleCategory(catLaws)} className="tile">
                  {cat.name}
                </button>
                <span className="muted small cat-count" aria-hidden="true">{some}/{catLaws.length}</span>
              </div>
              <div className="chips">
                {catLaws.map(l => (
                  <label key={l.id} className="chip" title={l.full_name || undefined}>
                    <input type="checkbox" checked={selected.has(l.id)} onChange={() => toggleLaw(l.id)} />
                    <span>{l.short_name}</span>
                  </label>
                ))}
              </div>
            </div>
          );
        })}
      </section>

      <section className="panel" aria-labelledby="h-zeit">
        <h2 id="h-zeit"><span className="step" aria-hidden="true">2</span>Zeit</h2>
        <div className="segmented-buttons">
          {QUICK_MINUTES.map(m => (
            <button key={m} type="button" aria-pressed={custom === '' && minutes === m}
              onClick={() => { setMinutes(m); setCustom(''); }} className="tile tile-sm">
              {m} Min
            </button>
          ))}
        </div>
        <label className="inline-field">
          Eigene Minuten
          <input inputMode="numeric" value={custom} onChange={e => setCustom(e.target.value)} className="input input-short"
            aria-invalid={customInvalid || undefined} />
        </label>
        {customInvalid && <p role="alert" className="form-error">Bitte 1 bis 180 Minuten eingeben.</p>}
      </section>

      <section className="panel" aria-labelledby="h-format">
        <h2 id="h-format"><span className="step" aria-hidden="true">3</span>Format</h2>
        <div role="radiogroup" aria-label="Format" className="segmented">
          {FORMATS.map(f => (
            <label key={f.value} className="choice">
              <input type="radio" name="format" checked={format === f.value} onChange={() => setFormat(f.value)} />
              <span>{f.label}</span>
            </label>
          ))}
        </div>
      </section>

      <div className="sticky-action">
        <button type="button" onClick={start} disabled={!canStart} className="btn btn-primary btn-block btn-lg">
          Start
        </button>
      </div>
    </main>
  );
}
