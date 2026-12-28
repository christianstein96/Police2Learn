import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import type { Card, CardKind, CardStatus } from '../lib/types';

/** Vermerk für vom Admin ausgeblendete Karten; Prüfung und wöchentliche Claude-Sitzung schalten sie nie frei (R16). */
export const ADMIN_NOTE = 'Vom Admin ausgeblendet';

type Form = Pick<Card, 'kind' | 'front' | 'back' | 'explanation' | 'norm_ref' | 'status'>;

export default function CardEditor() {
  const { id } = useParams();
  const [form, setForm] = useState<Form | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      const { data, error } = await supabase
        .from('cards')
        .select('kind, front, back, explanation, norm_ref, status')
        .eq('id', id)
        .single();
      if (!active) return;
      if (error || !data) setLoadError(true);
      else setForm(data as Form);
    })();
    return () => {
      active = false;
    };
  }, [id]);

  if (loadError) return <p role="alert">Karte konnte nicht geladen werden.</p>;
  if (!form) return <p>Laden …</p>;

  const set = <K extends keyof Form>(key: K, value: Form[K]) => {
    setMessage(null);
    setForm({ ...form, [key]: value });
  };

  async function save() {
    if (!form) return;
    if (!form.front.trim() || !form.back.trim() || !form.norm_ref.trim()) {
      setMessage({ ok: false, text: 'Vorderseite, Rückseite und Fundstelle dürfen nicht leer sein.' });
      return;
    }
    const { error } = await supabase
      .from('cards')
      // Freischalten löscht den Vermerk (R12). Ausblenden setzt den Vermerk des Admins (R16): Ohne ihn gäbe die
      // nächste Prüfung bzw. die wöchentliche Claude-Sitzung die Karte selbst wieder frei.
      .update({ ...form, auto_fix_note: form.status === 'active' ? null : ADMIN_NOTE })
      .eq('id', id);
    setMessage(
      error
        ? { ok: false, text: 'Speichern fehlgeschlagen. Bitte erneut versuchen.' }
        : { ok: true, text: 'Gespeichert.' },
    );
  }

  return (
    <section>
      <h1>Karte bearbeiten</h1>
      <p><Link to="/admin/meldungen">Zurück zu den Meldungen</Link></p>
      <label>
        Art
        <select value={form.kind} onChange={(e) => set('kind', e.target.value as CardKind)}>
          <option value="wissen">Wissen</option>
          <option value="fall">Fall</option>
        </select>
      </label>
      <label>
        Vorderseite
        <textarea value={form.front} onChange={(e) => set('front', e.target.value)} />
      </label>
      <label>
        Rückseite
        <textarea value={form.back} onChange={(e) => set('back', e.target.value)} />
      </label>
      <label>
        Erklärung
        <textarea value={form.explanation} onChange={(e) => set('explanation', e.target.value)} />
      </label>
      <label>
        Fundstelle
        <input value={form.norm_ref} onChange={(e) => set('norm_ref', e.target.value)} />
      </label>
      <label>
        Status
        <select value={form.status} onChange={(e) => set('status', e.target.value as CardStatus)}>
          <option value="active">Aktiv</option>
          <option value="hidden_report">Ausgeblendet (Meldung)</option>
          <option value="hidden_law_change">Ausgeblendet (Gesetzesänderung)</option>
        </select>
      </label>
      <button type="button" onClick={save}>Speichern</button>
      {message && <p role={message.ok ? 'status' : 'alert'}>{message.text}</p>}
    </section>
  );
}
