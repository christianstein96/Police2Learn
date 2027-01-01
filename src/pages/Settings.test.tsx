import 'fake-indexeddb/auto';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import Settings from './Settings';
import { db } from '../offline/db';
import { syncAll } from '../offline/sync';
import { initTheme, THEME_KEY } from '../theme/theme';

vi.mock('../offline/sync', () => ({ syncAll: vi.fn() }));

const mocks = vi.hoisted(() => ({
  signOut: vi.fn(),
  updateUser: vi.fn(),
  rpc: vi.fn(),
  serverRow: null as null | { palette: string; mode: string; updated_at: string },
}));

vi.mock('../lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: vi.fn().mockResolvedValue({ data: { session: { user: { id: 'u1' } } } }),
      signOut: mocks.signOut,
      updateUser: mocks.updateUser,
    },
    from: vi.fn(() => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: mocks.serverRow, error: null }) }) }),
    })),
    rpc: mocks.rpc,
  },
}));

function renderSettings() {
  return render(<MemoryRouter><Settings /></MemoryRouter>);
}

const stored = () => JSON.parse(localStorage.getItem(THEME_KEY)!);

describe('Settings', () => {
  beforeEach(async () => {
    localStorage.clear();
    initTheme();
    mocks.signOut.mockReset().mockResolvedValue({ error: null });
    mocks.updateUser.mockReset().mockResolvedValue({ data: {}, error: null });
    mocks.rpc.mockReset().mockImplementation(async (_fn: string, a: { p_palette: string; p_mode: string }) =>
      ({ data: [{ palette: a.p_palette, mode: a.p_mode, updated_at: '2027-01-01T12:00:00.000001+00:00', applied: true }], error: null }));
    mocks.serverRow = null;
    vi.mocked(syncAll).mockReset().mockResolvedValue({ ok: true });
    await Promise.all([db.pendingReviews.clear(), db.pendingReports.clear()]);
  });

  it('shows Dunkelblau and Automatisch as defaults', () => {
    renderSettings();
    expect(screen.getByRole('heading', { name: 'Einstellungen' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Dunkelblau' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Automatisch' })).toBeChecked();
    for (const name of ['Grün', 'Anthrazit', 'Bordeaux', 'Hell', 'Dunkel']) {
      expect(screen.getByRole('radio', { name })).not.toBeChecked();
    }
  });

  it('switches palette at once, caches it locally and saves it for the user', async () => {
    const user = userEvent.setup();
    renderSettings();
    await user.click(screen.getByRole('radio', { name: 'Grün' }));
    expect(screen.getByRole('radio', { name: 'Grün' })).toBeChecked();
    expect(document.documentElement.dataset.palette).toBe('gruen');
    expect(stored()).toMatchObject({ palette: 'gruen', mode: 'system' });
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith('set_user_settings', { p_palette: 'gruen', p_mode: 'system', p_base: null }));
    await waitFor(() => expect(stored().dirty).toBe(false));
  });

  it('switches mode: Dunkel and Hell set the effective theme', async () => {
    const user = userEvent.setup();
    renderSettings();
    await user.click(screen.getByRole('radio', { name: 'Dunkel' }));
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(stored().mode).toBe('dunkel');
    await user.click(screen.getByRole('radio', { name: 'Hell' }));
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(stored().mode).toBe('hell');
  });

  it('keeps the choice after reload (from the local cache) and while offline', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: 'offline' } });
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const user = userEvent.setup();
    const { unmount } = renderSettings();
    await user.click(screen.getByRole('radio', { name: 'Bordeaux' }));
    await user.click(screen.getByRole('radio', { name: 'Dunkel' }));
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalled());
    unmount();
    expect(stored()).toMatchObject({ palette: 'bordeaux', mode: 'dunkel', dirty: true });
    document.documentElement.removeAttribute('data-palette');
    initTheme(); // like a fresh start
    expect(document.documentElement.dataset.palette).toBe('bordeaux');
    expect(document.documentElement.dataset.theme).toBe('dark');
    renderSettings();
    expect(screen.getByRole('radio', { name: 'Bordeaux' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Dunkel' })).toBeChecked();
  });

  it('changes the password with the same checks as the reset form', async () => {
    const user = userEvent.setup();
    renderSettings();
    const pw = screen.getByLabelText('Neues Passwort');
    const pw2 = screen.getByLabelText('Passwort wiederholen');
    await user.type(pw, 'kurz');
    await user.type(pw2, 'kurz');
    await user.click(screen.getByRole('button', { name: 'Passwort speichern' }));
    expect(await screen.findByText('Das Passwort muss mindestens 8 Zeichen lang sein.')).toBeInTheDocument();
    expect(mocks.updateUser).not.toHaveBeenCalled();
    await user.clear(pw);
    await user.clear(pw2);
    await user.type(pw, 'geheim123');
    await user.type(pw2, 'geheim123');
    await user.click(screen.getByRole('button', { name: 'Passwort speichern' }));
    await waitFor(() => expect(mocks.updateUser).toHaveBeenCalledWith({ password: 'geheim123' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Passwort geändert.');
  });

  it('shows an error when the password change fails', async () => {
    mocks.updateUser.mockResolvedValue({ data: null, error: { message: 'x', status: 500 } });
    const user = userEvent.setup();
    renderSettings();
    await user.type(screen.getByLabelText('Neues Passwort'), 'geheim123');
    await user.type(screen.getByLabelText('Passwort wiederholen'), 'geheim123');
    await user.click(screen.getByRole('button', { name: 'Passwort speichern' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Es ist ein Fehler aufgetreten');
  });

  async function submitPassword(error: Record<string, unknown>) {
    mocks.updateUser.mockResolvedValue({ data: null, error });
    const user = userEvent.setup();
    renderSettings();
    await user.type(screen.getByLabelText('Neues Passwort'), 'geheim123');
    await user.type(screen.getByLabelText('Passwort wiederholen'), 'geheim123');
    await user.click(screen.getByRole('button', { name: 'Passwort speichern' }));
    return screen.findByRole('alert');
  }

  it('maps only a too-short password to the 8-character hint', async () => {
    expect(await submitPassword({ status: 422, code: 'weak_password', reasons: ['length'] }))
      .toHaveTextContent('Das Passwort muss mindestens 8 Zeichen lang sein.');
  });

  it('explains other rejections of the password accurately', async () => {
    expect(await submitPassword({ status: 422, code: 'weak_password', reasons: ['pwned'] }))
      .toHaveTextContent('Dieses Passwort ist aus Datenlecks bekannt');
  });

  it('asks for more character types when the complexity rule rejects it', async () => {
    expect(await submitPassword({ status: 422, code: 'weak_password', reasons: ['characters'] }))
      .toHaveTextContent('Groß- und Kleinbuchstaben');
  });

  it('asks to sign in again when Supabase requires reauthentication', async () => {
    expect(await submitPassword({ status: 401, code: 'reauthentication_needed' }))
      .toHaveTextContent('Bitte abmelden, neu anmelden');
  });

  it('same password gets its own message', async () => {
    expect(await submitPassword({ status: 422, code: 'same_password' }))
      .toHaveTextContent('muss sich vom bisherigen unterscheiden');
  });

  it('an unknown 422 does not claim the password is too short', async () => {
    const alert = await submitPassword({ status: 422, code: 'something_else' });
    expect(alert).toHaveTextContent('Das neue Passwort wurde nicht angenommen');
    expect(alert).not.toHaveTextContent('8 Zeichen');
  });

  // moved from Home: sign-out now lives in the settings
  it('signs out after syncing', async () => {
    const order: string[] = [];
    vi.mocked(syncAll).mockImplementation(async () => { order.push('sync'); return { ok: true }; });
    mocks.signOut.mockImplementation(async () => { order.push('signOut'); return { error: null }; });
    const confirm = vi.spyOn(window, 'confirm');
    renderSettings();
    fireEvent.click(screen.getByRole('button', { name: 'Abmelden' }));
    await waitFor(() => expect(mocks.signOut).toHaveBeenCalled());
    expect(order).toEqual(['sync', 'signOut']);
    expect(confirm).not.toHaveBeenCalled();
    confirm.mockRestore();
  });

  it('warns about reviews that could not be sent and lets the learner cancel', async () => {
    vi.mocked(syncAll).mockResolvedValue({ ok: false });
    await db.pendingReviews.add({ client_id: 'r1', card_id: 'k1', known: true, reviewed_at: 'x', box: 2, due_on: 'y' });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    renderSettings();
    fireEvent.click(screen.getByRole('button', { name: 'Abmelden' }));
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    expect(confirm.mock.calls[0][0]).toMatch('Es gibt noch nicht übertragene Bewertungen');
    expect(mocks.signOut).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Abmelden' }));
    await waitFor(() => expect(mocks.signOut).toHaveBeenCalled());
    confirm.mockRestore();
  });

  it('falls back to local sign-out and shows an error if that fails too', async () => {
    mocks.signOut.mockResolvedValueOnce({ error: new Error('offline') });
    renderSettings();
    fireEvent.click(screen.getByRole('button', { name: 'Abmelden' }));
    await waitFor(() => expect(mocks.signOut).toHaveBeenCalledWith({ scope: 'local' }));
    expect(screen.queryByText(/Abmelden fehlgeschlagen/)).toBeNull();

    mocks.signOut.mockReset().mockResolvedValue({ error: new Error('kaputt') });
    fireEvent.click(screen.getByRole('button', { name: 'Abmelden' }));
    expect(await screen.findByText(/Abmelden fehlgeschlagen/)).toBeInTheDocument();
  });
});
