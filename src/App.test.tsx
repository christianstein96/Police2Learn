import { act, render, screen, waitFor } from '@testing-library/react';
import { vi } from 'vitest';
import { AuthApiError, AuthRetryableFetchError } from '@supabase/supabase-js';
import App from './App';
import { supabase } from './lib/supabase';
import { bindLocalUser, registerSyncTriggers } from './offline/sync';

vi.mock('./offline/sync', () => ({
  registerSyncTriggers: vi.fn(),
  bindLocalUser: vi.fn().mockResolvedValue(false),
}));
vi.mock('./pages/Home', () => ({ default: () => <h1>Start</h1> }));

vi.mock('./lib/supabase', () => ({
  AUTH_STORAGE_KEY: 'sb-test-auth-token',
  supabase: {
    auth: {
      getSession: vi.fn().mockResolvedValue({ data: { session: null }, error: null }),
      refreshSession: vi.fn(),
      signOut: vi.fn().mockResolvedValue({ error: null }),
      onAuthStateChange: vi.fn().mockReturnValue({
        data: { subscription: { unsubscribe: vi.fn() } },
      }),
    },
  },
}));

const stored = { access_token: 'old', refresh_token: 'r1', expires_at: 1, token_type: 'bearer', user: { id: 'u1' } };

describe('App', () => {
  beforeEach(() => {
    window.location.hash = '';
    vi.mocked(registerSyncTriggers).mockReset().mockReturnValue(vi.fn());
    vi.mocked(bindLocalUser).mockReset().mockResolvedValue(false);
    vi.mocked(supabase.auth.refreshSession).mockReset();
    vi.mocked(supabase.auth.signOut).mockClear();
    localStorage.clear();
  });

  it('keeps invite route reachable when signed out', async () => {
    window.location.hash = '#/einladung/abc';
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Einladung' })).toBeInTheDocument();
    expect(registerSyncTriggers).not.toHaveBeenCalled();
  });

  it('registers sync triggers while signed in and unsubscribes on sign-out', async () => {
    const unsub = vi.fn();
    vi.mocked(registerSyncTriggers).mockReturnValue(unsub);
    vi.mocked(supabase.auth.getSession).mockResolvedValueOnce({
      data: { session: { user: { id: 'u' } } },
    } as never);
    const { unmount } = render(<App />);
    await waitFor(() => expect(registerSyncTriggers).toHaveBeenCalledWith(supabase));
    unmount();
    expect(unsub).toHaveBeenCalled();
  });

  it('renders login when signed out', async () => {
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Anmelden' })).toBeInTheDocument();
    expect(window.location.hash).toBe('#/login');
  });

  it('offline cold start with expired token keeps the learner signed in from stored session', async () => {
    localStorage.setItem('sb-test-auth-token', JSON.stringify(stored));
    vi.mocked(supabase.auth.getSession).mockResolvedValueOnce({
      data: { session: null }, error: new AuthRetryableFetchError('Failed to fetch', 0),
    } as never);
    vi.mocked(supabase.auth.refreshSession).mockResolvedValue({
      data: { session: null, user: null }, error: new AuthRetryableFetchError('Failed to fetch', 0),
    } as never);
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Start' })).toBeInTheDocument();
    expect(bindLocalUser).toHaveBeenCalledWith('u1');
    // no sync with a dead token; still signed in after a failed (retryable) refresh
    expect(registerSyncTriggers).not.toHaveBeenCalled();
    const fresh = { ...stored, access_token: 'new', expires_at: 9999999999 };
    vi.mocked(supabase.auth.refreshSession).mockResolvedValue({ data: { session: fresh, user: fresh.user }, error: null } as never);
    await act(async () => { window.dispatchEvent(new Event('online')); });
    await waitFor(() => expect(registerSyncTriggers).toHaveBeenCalledWith(supabase));
    expect(screen.getByRole('heading', { name: 'Start' })).toBeInTheDocument();
  });

  it('signs out for real when the refresh token is rejected once online', async () => {
    localStorage.setItem('sb-test-auth-token', JSON.stringify(stored));
    vi.mocked(supabase.auth.getSession).mockResolvedValueOnce({
      data: { session: null }, error: new AuthRetryableFetchError('Failed to fetch', 0),
    } as never);
    vi.mocked(supabase.auth.refreshSession).mockResolvedValue({
      data: { session: null, user: null }, error: new AuthApiError('Invalid Refresh Token', 400, 'refresh_token_not_found'),
    } as never);
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Anmelden' })).toBeInTheDocument();
    expect(supabase.auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(registerSyncTriggers).not.toHaveBeenCalled();
  });

  it('without stored session a failed getSession shows login', async () => {
    vi.mocked(supabase.auth.getSession).mockResolvedValueOnce({
      data: { session: null }, error: new AuthRetryableFetchError('Failed to fetch', 0),
    } as never);
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Anmelden' })).toBeInTheDocument();
  });

  it('binds local data to the signed-in user before syncing', async () => {
    let release!: () => void;
    vi.mocked(bindLocalUser).mockImplementation(() => new Promise(r => { release = () => r(true); }));
    vi.mocked(supabase.auth.getSession).mockResolvedValueOnce({
      data: { session: { user: { id: 'u2' } } }, error: null,
    } as never);
    render(<App />);
    await waitFor(() => expect(bindLocalUser).toHaveBeenCalledWith('u2'));
    expect(registerSyncTriggers).not.toHaveBeenCalled();
    expect(screen.queryByRole('heading', { name: 'Start' })).toBeNull();
    await act(async () => { release(); });
    await waitFor(() => expect(registerSyncTriggers).toHaveBeenCalledWith(supabase));
    expect(await screen.findByRole('heading', { name: 'Start' })).toBeInTheDocument();
  });
});
