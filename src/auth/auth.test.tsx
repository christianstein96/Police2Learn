import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { vi, beforeEach } from 'vitest';

const signIn = vi.fn();
const invoke = vi.fn();
vi.mock('../lib/supabase', () => ({
  supabase: {
    auth: { signInWithPassword: (...a: unknown[]) => signIn(...a) },
    functions: { invoke: (...a: unknown[]) => invoke(...a) },
  },
}));

import Login from './Login';
import Invite from './Invite';
import ResetPassword from './ResetPassword';

const httpError = (code: string) => ({
  error: { context: { json: async () => ({ error: code }) } },
});

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/einladung/:token" element={<Invite />} />
        <Route path="/passwort/:token" element={<ResetPassword />} />
        <Route path="/" element={<p>Startseite</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

async function fillInvite(over: Partial<Record<string, string>> = {}) {
  const u = userEvent.setup();
  const v = { name: 'Anna', email: 'anna@example.de', pw: 'geheim123', pw2: 'geheim123', ...over };
  await u.type(screen.getByLabelText('Name'), v.name!);
  await u.type(screen.getByLabelText('E-Mail'), v.email!);
  await u.type(screen.getByLabelText('Passwort'), v.pw!);
  await u.type(screen.getByLabelText('Passwort wiederholen'), v.pw2!);
  await u.click(screen.getByRole('button', { name: 'Konto anlegen' }));
}

beforeEach(() => {
  signIn.mockReset();
  invoke.mockReset();
});

describe('Login', () => {
  async function submitLogin() {
    renderAt('/login');
    const u = userEvent.setup();
    await u.type(screen.getByLabelText('E-Mail'), 'a@b.de');
    await u.type(screen.getByLabelText('Passwort'), 'irgendwas');
    await u.click(screen.getByRole('button', { name: 'Anmelden' }));
  }
  const GENERIC = 'Es ist ein Fehler aufgetreten. Bitte später erneut versuchen.';

  it('zeigt generische Meldung bei Netzwerkfehler (status 0)', async () => {
    signIn.mockResolvedValue({ error: { name: 'AuthRetryableFetchError', message: 'Failed to fetch', status: 0 } });
    await submitLogin();
    expect(await screen.findByText(GENERIC)).toBeInTheDocument();
    expect(screen.queryByText('E-Mail oder Passwort falsch')).not.toBeInTheDocument();
  });

  it('zeigt generische Meldung ohne Status', async () => {
    signIn.mockResolvedValue({ error: { message: 'boom' } });
    await submitLogin();
    expect(await screen.findByText(GENERIC)).toBeInTheDocument();
  });

  it('zeigt generische Meldung bei 5xx', async () => {
    signIn.mockResolvedValue({ error: { name: 'AuthApiError', message: 'down', status: 503 } });
    await submitLogin();
    expect(await screen.findByText(GENERIC)).toBeInTheDocument();
  });

  it('zeigt Hinweis bei zu vielen Versuchen (429)', async () => {
    signIn.mockResolvedValue({ error: { name: 'AuthApiError', message: 'Request rate limit reached', status: 429 } });
    await submitLogin();
    expect(await screen.findByText('Zu viele Versuche, bitte kurz warten.')).toBeInTheDocument();
    expect(screen.queryByText('E-Mail oder Passwort falsch')).not.toBeInTheDocument();
  });

  it('zeigt Fehler bei falschem Passwort', async () => {
    signIn.mockResolvedValue({ error: { message: 'Invalid login credentials', status: 400 } });
    renderAt('/login');
    const u = userEvent.setup();
    await u.type(screen.getByLabelText('E-Mail'), 'a@b.de');
    await u.type(screen.getByLabelText('Passwort'), 'falsch');
    await u.click(screen.getByRole('button', { name: 'Anmelden' }));
    expect(await screen.findByText('E-Mail oder Passwort falsch')).toBeInTheDocument();
  });
});

describe('Einladung', () => {
  it('zeigt invite_used-Meldung', async () => {
    invoke.mockResolvedValue(httpError('invite_used'));
    renderAt('/einladung/tok');
    await fillInvite();
    expect(
      await screen.findByText('Dieser Einladungslink wurde bereits benutzt. Bitte beim Admin einen neuen anfordern.'),
    ).toBeInTheDocument();
  });

  it('zeigt invite_invalid und email_taken', async () => {
    invoke.mockResolvedValue(httpError('email_taken'));
    renderAt('/einladung/tok');
    await fillInvite();
    expect(await screen.findByText('Diese E-Mail ist bereits registriert.')).toBeInTheDocument();
  });

  it('zeigt generische Meldung bei Netzwerkfehler', async () => {
    invoke.mockResolvedValue({ error: { message: 'Failed to send a request' } });
    renderAt('/einladung/tok');
    await fillInvite();
    expect(
      await screen.findByText('Es ist ein Fehler aufgetreten. Bitte später erneut versuchen.'),
    ).toBeInTheDocument();
  });

  it('prüft Passwort < 8 vor dem Absenden', async () => {
    renderAt('/einladung/tok');
    await fillInvite({ pw: 'kurz', pw2: 'kurz' });
    expect(await screen.findByText('Das Passwort muss mindestens 8 Zeichen lang sein.')).toBeInTheDocument();
    expect(invoke).not.toHaveBeenCalled();
  });

  it('prüft Name, E-Mail und Wiederholung vor dem Absenden', async () => {
    renderAt('/einladung/tok');
    await fillInvite({ name: '   ', email: 'keine-mail', pw2: 'anders123' });
    expect(await screen.findByText('Bitte einen Namen eingeben.')).toBeInTheDocument();
    expect(screen.getByText('Bitte eine gültige E-Mail-Adresse eingeben.')).toBeInTheDocument();
    expect(screen.getByText('Die Passwörter stimmen nicht überein.')).toBeInTheDocument();
    expect(invoke).not.toHaveBeenCalled();
  });

  it('meldet nach Erfolg an und leitet auf Startseite', async () => {
    invoke.mockResolvedValue({ data: { ok: true }, error: null });
    signIn.mockResolvedValue({ error: null });
    renderAt('/einladung/tok');
    await fillInvite();
    expect(await screen.findByText('Startseite')).toBeInTheDocument();
    expect(invoke).toHaveBeenCalledWith('redeem-invite', {
      body: { token: 'tok', display_name: 'Anna', email: 'anna@example.de', password: 'geheim123' },
    });
    expect(signIn).toHaveBeenCalledWith({ email: 'anna@example.de', password: 'geheim123' });
  });
});

describe('Passwort setzen', () => {
  async function fill(pw: string, pw2: string) {
    const u = userEvent.setup();
    await u.type(screen.getByLabelText('Neues Passwort'), pw);
    await u.type(screen.getByLabelText('Passwort wiederholen'), pw2);
    await u.click(screen.getByRole('button', { name: 'Passwort speichern' }));
  }

  it('zeigt Meldung bei abgelaufenem Link', async () => {
    invoke.mockResolvedValue(httpError('reset_expired'));
    renderAt('/passwort/tok');
    await fill('geheim123', 'geheim123');
    expect(
      await screen.findByText('Dieser Link ist nicht mehr gültig. Bitte beim Admin einen neuen anfordern.'),
    ).toBeInTheDocument();
  });

  it('prüft Länge vor dem Absenden', async () => {
    renderAt('/passwort/tok');
    await fill('kurz', 'kurz');
    expect(await screen.findByText('Das Passwort muss mindestens 8 Zeichen lang sein.')).toBeInTheDocument();
    expect(invoke).not.toHaveBeenCalled();
  });

  it('leitet nach Erfolg auf Login', async () => {
    invoke.mockResolvedValue({ data: { ok: true }, error: null });
    renderAt('/passwort/tok');
    await fill('geheim123', 'geheim123');
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Anmelden' })).toBeInTheDocument());
    expect(screen.getByRole('status')).toHaveTextContent('Passwort geändert – bitte anmelden.');
  });
});
