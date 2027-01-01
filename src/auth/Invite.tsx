import { useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { GENERIC_ERROR, invokeFunction } from './invoke';
import AuthPage from './AuthPage';
import './auth.css';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const MESSAGES: Record<string, string> = {
  invite_invalid: 'Ungültiger Einladungslink.',
  invite_used: 'Dieser Einladungslink wurde bereits benutzt. Bitte beim Admin einen neuen anfordern.',
  email_taken: 'Diese E-Mail ist bereits registriert.',
  password_too_short: 'Das Passwort muss mindestens 8 Zeichen lang sein.',
};

export default function Invite() {
  const { token = '' } = useParams();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const hints = {
    name: name.trim() ? null : 'Bitte einen Namen eingeben.',
    email: EMAIL_RE.test(email.trim()) ? null : 'Bitte eine gültige E-Mail-Adresse eingeben.',
    password: password.length >= 8 ? null : 'Das Passwort muss mindestens 8 Zeichen lang sein.',
    repeat: password === repeat ? null : 'Die Passwörter stimmen nicht überein.',
  };

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitted(true);
    if (Object.values(hints).some(Boolean)) return;
    setBusy(true);
    try {
      const code = await invokeFunction('redeem-invite', {
        token,
        display_name: name.trim(),
        email: email.trim(),
        password,
      });
      if (code) {
        setError(MESSAGES[code] ?? GENERIC_ERROR);
        return;
      }
      const { error: signErr } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (signErr) {
        navigate('/login', { replace: true });
        return;
      }
      navigate('/', { replace: true });
    } catch {
      setError(GENERIC_ERROR);
    } finally {
      setBusy(false);
    }
  }

  const hint = (key: keyof typeof hints) =>
    submitted && hints[key] ? <span className="field-hint" role="alert">{hints[key]}</span> : null;

  return (
    <AuthPage title="Einladung">
      <form className="auth-form" onSubmit={onSubmit} noValidate>
        <label>
          Name
          <input type="text" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
          {hint('name')}
        </label>
        <label>
          E-Mail
          <input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          {hint('email')}
        </label>
        <label>
          Passwort
          <input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          {hint('password')}
        </label>
        <label>
          Passwort wiederholen
          <input type="password" autoComplete="new-password" value={repeat} onChange={(e) => setRepeat(e.target.value)} />
          {hint('repeat')}
        </label>
        {error && <p role="alert" className="form-error">{error}</p>}
        <button type="submit" className="btn btn-primary" disabled={busy}>Konto anlegen</button>
      </form>
    </AuthPage>
  );
}
