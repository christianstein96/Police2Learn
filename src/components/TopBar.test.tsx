import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import TopBar from './TopBar';
import { supabase } from '../lib/supabase';
import { setSessionGuard } from '../lib/sessionGuard';

const mocks = vi.hoisted(() => ({
  role: 'learner' as string | null,
  roleError: false,
  count: 2 as number | null,
  countError: false,
  session: { user: { id: 'u1' } } as { user: { id: string } } | null,
  authCallback: null as null | ((event: string) => void),
}));

vi.mock('../lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: vi.fn(async () => ({ data: { session: mocks.session } })),
      onAuthStateChange: vi.fn((cb: (event: string) => void) => {
        mocks.authCallback = cb;
        return { data: { subscription: { unsubscribe: vi.fn() } } };
      }),
    },
    from: vi.fn((table: string) => {
      if (table === 'profiles') {
        return { select: () => ({ eq: () => ({ single: async () =>
          mocks.roleError ? { data: null, error: new Error('offline') } : { data: { role: mocks.role }, error: null } }) }) };
      }
      return { select: () => ({ eq: () => ({ eq: async () =>
        mocks.countError ? { count: null, error: new Error('offline') } : { count: mocks.count, error: null } }) }) };
    }),
  },
}));

const renderBar = () => render(<MemoryRouter><TopBar /></MemoryRouter>);

describe('TopBar', () => {
  beforeEach(() => {
    mocks.role = 'learner'; mocks.roleError = false; mocks.count = 2; mocks.countError = false;
    mocks.session = { user: { id: 'u1' } }; mocks.authCallback = null;
    vi.mocked(supabase.from).mockClear();
  });

  it('has the gear link to the settings and a home link', async () => {
    renderBar();
    expect(screen.getByRole('link', { name: 'Einstellungen' })).toHaveAttribute('href', '/einstellungen');
    expect(screen.getByRole('link', { name: /Recht lernen/ })).toHaveAttribute('href', '/');
    await waitFor(() => expect(supabase.from).toHaveBeenCalledWith('profiles'));
    expect(screen.queryByRole('link', { name: /Verwaltung/ })).not.toBeInTheDocument();
  });

  it('shows Verwaltung with open report counter for admin', async () => {
    mocks.role = 'admin';
    renderBar();
    const link = await screen.findByRole('link', { name: /Verwaltung/ });
    expect(link).toHaveAttribute('href', '/admin');
    await waitFor(() => expect(within(link).getByText('2')).toBeInTheDocument());
  });

  it('shows Verwaltung without counter when count fails', async () => {
    mocks.role = 'admin'; mocks.countError = true;
    renderBar();
    const link = await screen.findByRole('link', { name: /Verwaltung/ });
    await waitFor(() => expect(supabase.from).toHaveBeenCalledWith('reports'));
    expect(link).toHaveAccessibleName('Verwaltung');
  });

  it('hides Verwaltung when the role lookup fails (offline)', async () => {
    mocks.roleError = true;
    renderBar();
    await waitFor(() => expect(supabase.from).toHaveBeenCalledWith('profiles'));
    expect(screen.queryByRole('link', { name: /Verwaltung/ })).not.toBeInTheDocument();
  });

  it('refreshes the open-report badge on route change', async () => {
    mocks.role = 'admin';
    function Nav() {
      const navigate = useNavigate();
      return <button type="button" onClick={() => navigate('/admin/meldungen')}>weiter</button>;
    }
    render(
      <MemoryRouter initialEntries={['/']}>
        <TopBar />
        <Routes><Route path="*" element={<Nav />} /></Routes>
      </MemoryRouter>,
    );
    const link = await screen.findByRole('link', { name: /Verwaltung/ });
    await waitFor(() => expect(link).toHaveAccessibleName('Verwaltung, 2 offene Meldungen'));
    mocks.count = 0;
    fireEvent.click(screen.getByRole('button', { name: 'weiter' }));
    await waitFor(() => expect(screen.getByRole('link', { name: /Verwaltung/ })).toHaveAccessibleName('Verwaltung'));
  });

  it('shows Verwaltung once the device is back online after an offline start', async () => {
    mocks.role = 'admin'; mocks.roleError = true;
    renderBar();
    await waitFor(() => expect(supabase.from).toHaveBeenCalledWith('profiles'));
    expect(screen.queryByRole('link', { name: /Verwaltung/ })).not.toBeInTheDocument();
    mocks.roleError = false;
    await act(async () => { window.dispatchEvent(new Event('online')); });
    expect(await screen.findByRole('link', { name: /Verwaltung/ })).toBeInTheDocument();
  });

  it('re-checks when the signed-in user changes', async () => {
    renderBar();
    await waitFor(() => expect(mocks.authCallback).not.toBeNull());
    await waitFor(() => expect(supabase.from).toHaveBeenCalledWith('profiles'));
    expect(screen.queryByRole('link', { name: /Verwaltung/ })).not.toBeInTheDocument();
    mocks.role = 'admin';
    await act(async () => { mocks.authCallback!('SIGNED_IN'); });
    expect(await screen.findByRole('link', { name: /Verwaltung/ })).toBeInTheDocument();
    mocks.session = null;
    await act(async () => { mocks.authCallback!('SIGNED_OUT'); });
    await waitFor(() => expect(screen.queryByRole('link', { name: /Verwaltung/ })).not.toBeInTheDocument());
  });

  describe('during a running session', () => {
    function renderWithRoutes() {
      return render(
        <MemoryRouter initialEntries={['/session']}>
          <TopBar />
          <Routes>
            <Route path="/session" element={<p>SESSION</p>} />
            <Route path="/einstellungen" element={<p>SETTINGS</p>} />
            <Route path="/" element={<p>HOME</p>} />
            <Route path="/admin" element={<p>ADMIN</p>} />
          </Routes>
        </MemoryRouter>,
      );
    }

    it('asks "Sitzung beenden?" and stays when cancelled', async () => {
      const end = vi.fn();
      setSessionGuard(end);
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
      renderWithRoutes();
      for (const name of ['Einstellungen', 'Recht lernen']) {
        fireEvent.click(screen.getByRole('link', { name: new RegExp(name) }));
        expect(confirm).toHaveBeenLastCalledWith('Sitzung beenden?');
        expect(screen.getByText('SESSION')).toBeInTheDocument();
      }
      expect(end).not.toHaveBeenCalled();
      confirm.mockRestore();
      setSessionGuard(null);
    });

    it('ends the session through its normal path when confirmed (also from Verwaltung)', async () => {
      mocks.role = 'admin';
      const end = vi.fn();
      setSessionGuard(end);
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
      renderWithRoutes();
      fireEvent.click(await screen.findByRole('link', { name: /Verwaltung/ }));
      expect(confirm).toHaveBeenCalledWith('Sitzung beenden?');
      expect(end).toHaveBeenCalledTimes(1);
      expect(screen.getByText('SESSION')).toBeInTheDocument(); // the session itself navigates (to the summary)
      confirm.mockRestore();
      setSessionGuard(null);
    });

    it('navigates normally without a running session', () => {
      setSessionGuard(null);
      const confirm = vi.spyOn(window, 'confirm');
      renderWithRoutes();
      fireEvent.click(screen.getByRole('link', { name: 'Einstellungen' }));
      expect(screen.getByText('SETTINGS')).toBeInTheDocument();
      expect(confirm).not.toHaveBeenCalled();
      confirm.mockRestore();
    });
  });
});
