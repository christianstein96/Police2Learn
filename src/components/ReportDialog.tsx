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
    <div role="dialog" aria-modal="true" aria-label="Fehler melden" className="modal-backdrop">
      <div className="modal">
        <h2>Fehler melden</h2>
        <label htmlFor="report-text">Was ist falsch an dieser Karte?</label>
        <textarea id="report-text" className="input" value={text} maxLength={MAX_REPORT_LENGTH} rows={5}
          onChange={e => setText(e.target.value)} autoFocus />
        <small className="muted">{text.length}/{MAX_REPORT_LENGTH}</small>
        {error && <p role="alert" className="form-error">{error}</p>}
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onCancel}>Abbrechen</button>
          <button type="button" className="btn btn-primary" onClick={() => void send()} disabled={!trimmed || busy || blocked}>Senden</button>
        </div>
      </div>
    </div>
  );
}
