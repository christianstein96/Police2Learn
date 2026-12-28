import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { supabase } from '../lib/supabase';
import { GENERIC_ERROR } from '../auth/invoke';
import type { Category, Law } from '../lib/types';

const PAGE = 1000;
const DUPLICATE = 'Gibt es schon';
const PENDING_TEXT = 'Karten werden bei der nächsten wöchentlichen Aktualisierung (sonntags) erstellt';

export default function Laws() {
  const [categories, setCategories] = useState<Category[]>([]);
  const [laws, setLaws] = useState<Law[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [catName, setCatName] = useState('');
  const [catId, setCatId] = useState('');
  const [short, setShort] = useState('');
  const [full, setFull] = useState('');

  const load = useCallback(async () => {
    try {
      const [c, l] = await Promise.all([
        supabase.from('categories').select('id,name,sort').order('sort'),
        supabase.from('laws').select('id,category_id,short_name,full_name,status,sort').order('sort'),
      ]);
      if (c.error || l.error) throw c.error ?? l.error;
      const tally: Record<string, number> = {};
      for (let from = 0; ; from += PAGE) {
        const r = await supabase.from('cards').select('law_id').order('id').range(from, from + PAGE - 1);
        if (r.error) throw r.error;
        const rows = (r.data ?? []) as { law_id: string }[];
        for (const row of rows) tally[row.law_id] = (tally[row.law_id] ?? 0) + 1;
        if (rows.length < PAGE) break;
      }
      setCategories((c.data ?? []) as Category[]);
      setLaws((l.data ?? []) as Law[]);
      setCounts(tally);
    } catch {
      setError(GENERIC_ERROR);
    }
    setLoaded(true);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const addCategory = async (e: FormEvent) => {
    e.preventDefault();
    const name = catName.trim();
    if (!name) return;
    const sort = categories.reduce((m, c) => Math.max(m, c.sort), 0) + 1;
    const { error: err } = await supabase.from('categories').insert({ name, sort });
    if (err) {
      setError(GENERIC_ERROR);
      return;
    }
    setError(null);
    setCatName('');
    void load();
  };

  const addLaw = async (e: FormEvent) => {
    e.preventDefault();
    const short_name = short.trim();
    if (!short_name || !catId) return;
    if (laws.some((l) => l.short_name.toLowerCase() === short_name.toLowerCase())) {
      setError(DUPLICATE);
      return;
    }
    const sort = laws.filter((l) => l.category_id === catId).reduce((m, l) => Math.max(m, l.sort), 0) + 1;
    const { error: err } = await supabase
      .from('laws')
      .insert({ category_id: catId, short_name, full_name: full.trim(), status: 'pending_generation', sort });
    if (err) {
      setError((err as { code?: string }).code === '23505' ? DUPLICATE : GENERIC_ERROR);
      return;
    }
    setError(null);
    setShort('');
    setFull('');
    void load();
  };

  return (
    <section>
      <h1>Gesetze</h1>
      {error && <p role="alert">{error}</p>}

      {loaded && categories.length === 0 && <p>Noch keine Oberkategorien.</p>}
      {categories.map((c) => (
        <div key={c.id}>
          <h2>{c.name}</h2>
          <ul>
            {laws
              .filter((l) => l.category_id === c.id)
              .map((l) => (
                <li key={l.id}>
                  <strong>{l.short_name}</strong>
                  {l.full_name && <> – {l.full_name}</>} –{' '}
                  {l.status === 'active' ? <span>{counts[l.id] ?? 0} Karten</span> : <span>{PENDING_TEXT}</span>}
                </li>
              ))}
          </ul>
        </div>
      ))}

      <h2>Oberkategorie hinzufügen</h2>
      <form onSubmit={addCategory}>
        <label>
          Name der Oberkategorie
          <input value={catName} onChange={(e) => setCatName(e.target.value)} />
        </label>{' '}
        <button type="submit" disabled={!catName.trim()}>
          Oberkategorie hinzufügen
        </button>
      </form>

      <h2>Gesetz hinzufügen</h2>
      <form onSubmit={addLaw}>
        <label>
          Oberkategorie
          <select value={catId} onChange={(e) => setCatId(e.target.value)}>
            <option value="">Bitte wählen</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>{' '}
        <label>
          Abkürzung
          <input value={short} onChange={(e) => setShort(e.target.value)} />
        </label>{' '}
        <label>
          Voller Name (optional)
          <input value={full} onChange={(e) => setFull(e.target.value)} />
        </label>{' '}
        <button type="submit" disabled={!short.trim() || !catId}>
          Gesetz hinzufügen
        </button>
      </form>
    </section>
  );
}
