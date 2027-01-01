import { useState, type FormEvent } from 'react';
import { useLocation } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { GENERIC_ERROR } from './invoke';
import AuthPage from './AuthPage';
import './auth.css';

export default function Login() {
  const notice = (useLocation().state as { notice?: string } | null)?.notice;
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const { error: err } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (err) {
        const { status, name } = err as { status?: number; name?: string };
        const credentialsRejected =
          name !== 'AuthRetryableFetchError' && typeof status === 'number' && status >= 400 && status < 500;
        if (status === 429) setError('Zu viele Versuche, bitte kurz warten.');
        else setError(credentialsRejected ? 'E-Mail oder Passwort falsch' : GENERIC_ERROR);
      }
      // Erfolg: Auth-Zustand in App leitet weiter.
    } catch {
      setError(GENERIC_ERROR);
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthPage title="Anmelden">
      {notice && <p className="form-success" role="status">{notice}</p>}
      <form className="auth-form" onSubmit={onSubmit} noValidate>
        <label>
          E-Mail
          <input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label>
          Passwort
          <input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        {error && <p role="alert" className="form-error">{error}</p>}
        <button type="submit" className="btn btn-primary" disabled={busy}>Anmelden</button>
      </form>
    </AuthPage>
  );
}
