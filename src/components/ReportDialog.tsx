import { useRef, useState } from 'react';

export const MAX_REPORT_LENGTH = 1000;

interface Props {
  onSend: (text: string) => void | Promise<void>;
  onCancel: () => void;
  /** e.g. while the session is still saving an answer */
  blocked?: boolean;
}

export default function ReportDialog({ onSend, onCancel, blocked = false }: Props) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const busyRef = useRef(false);
  const trimmed = text.trim();

  async function send() {
    if (!trimmed || blocked || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError('');
    try {
      await onSend(trimmed);
    } catch {
      setError('Speichern fehlgeschlagen, bitte nochmal versuchen.');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  return (
    <div role="dialog" aria-modal="true" aria-label="Fehler melden"
      style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <div style={{ background: '#fff', borderRadius: 8, padding: 16, width: '100%', maxWidth: 480 }}>
        <h2 style={{ marginTop: 0 }}>Fehler melden</h2>
        <label htmlFor="report-text">Was ist falsch an dieser Karte?</label>
        <textarea id="report-text" value={text} maxLength={MAX_REPORT_LENGTH} rows={5}
          onChange={e => setText(e.target.value)} style={{ width: '100%', boxSizing: 'border-box', marginTop: 8 }} />
        <small>{text.length}/{MAX_REPORT_LENGTH}</small>
        {error && <p role="alert">{error}</p>}
        <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
          <button type="button" onClick={onCancel} style={{ flex: 1, padding: 12 }}>Abbrechen</button>
          <button type="button" onClick={() => void send()} disabled={!trimmed || busy || blocked} style={{ flex: 1, padding: 12 }}>Senden</button>
        </div>
      </div>
    </div>
  );
}
