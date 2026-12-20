import { useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { GENERIC_ERROR, invokeFunction } from './invoke';
import './auth.css';

const INVALID = 'Dieser Link ist nicht mehr gültig. Bitte beim Admin einen neuen anfordern.';
const MESSAGES: Record<string, string> = {
  reset_invalid: INVALID,
  reset_used: INVALID,
  reset_expired: INVALID,
  password_too_short: 'Das Passwort muss mindestens 8 Zeichen lang sein.',
};

export default function ResetPassword() {
  const { token = '' } = useParams();
  const navigate = useNavigate();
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
      const code = await invokeFunction('redeem-reset', { token, password });
      if (code) {
        setError(MESSAGES[code] ?? GENERIC_ERROR);
        return;
      }
      setDone(true);
      navigate('/login', { replace: true, state: { notice: 'Passwort geändert – bitte anmelden.' } });
    } catch {
      setError(GENERIC_ERROR);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main>
      <h1>Passwort zurücksetzen</h1>
      {done ? (
        <p className="form-success" role="status">Passwort geändert. Bitte neu anmelden.</p>
      ) : (
        <form className="auth-form" onSubmit={onSubmit} noValidate>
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
          <button type="submit" disabled={busy}>Passwort speichern</button>
        </form>
      )}
    </main>
  );
}
