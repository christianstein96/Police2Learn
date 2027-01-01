import { useState, type FormEvent } from 'react';
import { GENERIC_ERROR } from './invoke';

interface Props {
  /** resolves to an error text, or null on success */
  onSave: (password: string) => Promise<string | null>;
  onDone?: () => void;
  successText?: string;
  className?: string;
}

/** New password + repeat with the checks of the reset link (min. 8 characters, both equal). */
export default function PasswordForm({ onSave, onDone, successText, className = 'auth-form' }: Props) {
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  const hints = {
    password: password.length >= 8 ? null : 'Das Passwort muss mindestens 8 Zeichen lang sein.',
    repeat: password === repeat ? null : 'Die Passwörter stimmen nicht überein.',
  };

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitted(true);
    if (hints.password || hints.repeat) return;
    setBusy(true);
    try {
      const err = await onSave(password);
      if (err) {
        setError(err);
        return;
      }
      setDone(true);
      setPassword('');
      setRepeat('');
      setSubmitted(false);
      onDone?.();
    } catch {
      setError(GENERIC_ERROR);
    } finally {
      setBusy(false);
    }
  }

  if (done && successText) return <p className="form-success" role="status">{successText}</p>;

  return (
    <form className={className} onSubmit={onSubmit} noValidate>
      <label>
        Neues Passwort
        <input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        {submitted && hints.password && <span className="field-hint" role="alert">{hints.password}</span>}
      </label>
      <label>
        Passwort wiederholen
        <input type="password" autoComplete="new-password" value={repeat} onChange={(e) => setRepeat(e.target.value)} />
        {submitted && hints.repeat && <span className="field-hint" role="alert">{hints.repeat}</span>}
      </label>
      {error && <p role="alert" className="form-error">{error}</p>}
      <button type="submit" className="btn btn-primary" disabled={busy}>Passwort speichern</button>
    </form>
  );
}
