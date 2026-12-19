import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { supabase } from '../lib/supabase';
import { GENERIC_ERROR, invokeFunction } from '../auth/invoke';

interface AdminUser {
  id: string;
  display_name: string | null;
  email: string | null;
  created_at: string;
  role: string;
  invite_label: string | null;
}
interface OpenInvite {
  token: string;
  label: string | null;
  created_at: string;
}
interface ShownLink {
  title: string;
  link: string;
  text: string;
}

const base = () => `${location.origin}${import.meta.env.BASE_URL}`;
const fmt = (iso: string) => new Date(iso).toLocaleDateString('de-DE');

function LinkBox({ shown }: { shown: ShownLink }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(shown.link);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div>
      <p>{shown.title}</p>
      <p>
        <code>{shown.link}</code>
      </p>
      <button type="button" onClick={copy}>
        Kopieren
      </button>{' '}
      <a href={'https://wa.me/?text=' + encodeURIComponent(shown.text)} target="_blank" rel="noopener noreferrer">
        Per WhatsApp teilen
      </a>
      {copied && <span role="status"> Kopiert</span>}
    </div>
  );
}

export default function Users() {
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [invites, setInvites] = useState<OpenInvite[]>([]);
  const [myId, setMyId] = useState('');
  const [label, setLabel] = useState('');
  const [shown, setShown] = useState<ShownLink | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(async () => {
    try {
      const { data: s } = await supabase.auth.getSession();
      setMyId(s.session?.user.id ?? '');
      const [u, i] = await Promise.all([
        supabase.rpc('admin_list_users'),
        supabase.from('invites').select('token,label,created_at').is('used_at', null).order('created_at', { ascending: false }),
      ]);
      if (u.error || i.error) throw u.error ?? i.error;
      setUsers((u.data ?? []) as AdminUser[]);
      setInvites((i.data ?? []) as OpenInvite[]);
    } catch {
      setError(GENERIC_ERROR);
    }
    setLoaded(true);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const createInvite = async (e: FormEvent) => {
    e.preventDefault();
    const l = label.trim();
    if (!l) return;
    const { data, error: err } = await supabase.from('invites').insert({ label: l, created_by: myId }).select('token').single();
    if (err || !data) {
      setError(GENERIC_ERROR);
      return;
    }
    const link = `${base()}#/einladung/${data.token}`;
    setShown({
      title: `Einladung für ${l}`,
      link,
      text: `Hallo! Hier ist deine persönliche Einladung zur Lern-App für Rechtsgrundlagen. Der Link funktioniert nur einmal: ${link}`,
    });
    setLabel('');
    setError(null);
    void load();
  };

  const withdraw = async (token: string) => {
    const { data, error: err } = await supabase
      .from('invites')
      .delete()
      .eq('token', token)
      .is('used_at', null)
      .select('token');
    if (err) {
      setError(GENERIC_ERROR);
      return;
    }
    setError(data && data.length > 0 ? null : 'Einladung wurde bereits verwendet.');
    void load();
  };

  const createReset = async (u: AdminUser) => {
    const { data, error: err } = await supabase.from('password_resets').insert({ user_id: u.id }).select('token').single();
    if (err || !data) {
      setError(GENERIC_ERROR);
      return;
    }
    const link = `${base()}#/passwort/${data.token}`;
    setShown({
      title: `Passwort-Link für ${u.display_name ?? u.email ?? ''}`,
      link,
      text: `Hier ist dein Link zum Zurücksetzen des Passworts (7 Tage gültig, nur einmal nutzbar): ${link}`,
    });
    setError(null);
  };

  const remove = async (id: string) => {
    const code = await invokeFunction('admin-delete-user', { user_id: id });
    setConfirmId(null);
    if (code) {
      setError(code === 'cannot_delete_self' ? 'Der eigene Zugang kann nicht entfernt werden.' : GENERIC_ERROR);
      return;
    }
    setError(null);
    void load();
  };

  return (
    <section>
      <h1>Nutzer</h1>
      {error && <p role="alert">{error}</p>}

      <h2>Kollegen einladen</h2>
      <form onSubmit={createInvite}>
        <label>
          Für wen?
          <input value={label} onChange={(e) => setLabel(e.target.value)} />
        </label>{' '}
        <button type="submit" disabled={!label.trim()}>
          Einladung erstellen
        </button>
      </form>
      {shown && <LinkBox key={shown.link} shown={shown} />}

      <h2>Offene Einladungen</h2>
      {loaded && invites.length === 0 && <p>Keine offenen Einladungen.</p>}
      <ul>
        {invites.map((i) => (
          <li key={i.token}>
            <span>{i.label}</span> – erstellt am {fmt(i.created_at)}{' '}
            <button type="button" onClick={() => withdraw(i.token)}>
              Zurückziehen
            </button>
          </li>
        ))}
      </ul>

      <h2>Nutzer</h2>
      <ul>
        {users.map((u) => (
          <li key={u.id}>
            <strong>{u.display_name}</strong> ({u.email})
            {u.invite_label && <> – über Einladung „{u.invite_label}“</>} – registriert am {fmt(u.created_at)}{' '}
            <button type="button" onClick={() => createReset(u)}>
              Passwort-Link erstellen
            </button>
            {u.id !== myId &&
              (confirmId === u.id ? (
                <>
                  {' '}
                  <span>Wirklich entfernen?</span>{' '}
                  <button type="button" onClick={() => remove(u.id)}>
                    Ja, entfernen
                  </button>{' '}
                  <button type="button" onClick={() => setConfirmId(null)}>
                    Abbrechen
                  </button>
                </>
              ) : (
                <>
                  {' '}
                  <button type="button" onClick={() => setConfirmId(u.id)}>
                    Entfernen
                  </button>
                </>
              ))}
          </li>
        ))}
      </ul>
    </section>
  );
}
